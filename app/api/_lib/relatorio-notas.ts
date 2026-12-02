// /api/v1/fiscal/relatorio: as tabelas de notas do painel "Minha conta" (aba Relatórios = NFS-e; lista da aba NF-e),
// com busca, período livre, paginação e download em lote (01/12/2026). Sessão do site (Authorization: Bearer) e posse
// pela conta-mãe (`donoDoUsuario` + `empresasDoDono`, a mesma regra de painel-emissao.ts e painel-nfe.ts): toda
// consulta filtra por `tenant_id = any(empresas da conta)`, e nota de outra conta é 404, sem dizer se existe.
//
// POST JSON (`acao`), sempre com `tipo` = 'nfse' | 'nfe' e os filtros `de`/`ate` (AAAA-MM-DD, dias de São Paulo; sem
// eles, o mês corrente), `tenant_id`, `situacao` e `busca`:
//   `listar`  uma página (`pagina`, `por_pagina` até 100) + `total` + `totais` do filtro (sem a situação);
//   `ids`     os ids das notas do filtro que têm arquivo para baixar (até MAX_NOTAS_DO_LOTE), para "selecionar todas do
//             filtro" e "baixar tudo do período";
//   `lote`    `ids` (até MAX_IDS_POR_PEDIDO) + `conteudo` ('xml' | 'pdf' | 'ambos'): devolve UMA PARTE do .zip.
// GET `?baixar=xml&invoice_id=<uuid>`: o XML da NFS-e (o PDF continua em /v1/fiscal/nota-pdf; DANFE e XML da NF-e, em
// /v1/fiscal/nfe).
//
// Decisão do lote (limite de 4,5 MB na resposta da função Vercel): o .zip sai EM PARTES, e o navegador junta as partes
// num arquivo só (agentes/fiscal/conta/notas-lista.js, `juntarZips`). Cada resposta leva as primeiras notas da lista
// pedida até MAX_BYTES_DA_PARTE (ou MAX_MS_DA_PARTE gerando PDF) e diz no cabeçalho `x-lote-consumidos` quantos ids
// tratou; o painel pede de novo com o resto. Sem estado no servidor, sem Storage e sem link assinado: nada da nota fica
// guardado fora do banco, e a posse é conferida a cada parte. Pasta por CNPJ do prestador/emitente, como o retorno da
// planilha (agente/lote-retorno.ts).
import { zipSync, type Zippable } from 'fflate'
import { renderDanfse } from './danfse-renderer.js'
import type { Queryable } from './db.js'
import { errorResponse, json } from './http.js'
import { logEvent } from './log.js'
import { empresasDoDono } from './agente/lote.js'
import { diaLocal } from './agente/tempo.js'
import { renderDanfe } from './nfe/danfe.js'
import { E0240 } from './endereco-tomador.js'
import { donoDoUsuario, enderecoDoFormulario, REEMISSAO } from './painel-emissao.js'
import { enderecoDoModelo } from './agente/modelos-cliente.js'
import { enderecoValido } from './retencao.js'
import type { SessionVerifier } from './session.js'

export type RelatorioDeps = {
  /** Conexão como `nofiscal_service`. */
  db: Queryable
  sessions: SessionVerifier
  now?: () => Date
  /** Trocam os renderizadores nos testes. */
  renderDanfse?: (xml: string, opcoes?: { cancelada?: boolean }) => Promise<Uint8Array>
  renderDanfe?: (xml: string, opcoes?: { cancelada?: boolean }) => Promise<Uint8Array>
  /** Limites da parte do .zip (testes). */
  maxBytesDaParte?: number
  maxMsDaParte?: number
}

export const POR_PAGINA = 50
export const MAX_POR_PAGINA = 100
/** Teto de notas num download em lote; acima disso o painel pede um período menor. */
export const MAX_NOTAS_DO_LOTE = 5000
/** Ids por pedido de `lote` (o painel manda o que falta, até este teto). */
export const MAX_IDS_POR_PEDIDO = 500
/** Bytes dos arquivos (antes de comprimir) por parte: fica abaixo dos 4,5 MB da resposta da função. */
export const MAX_BYTES_DA_PARTE = 3_000_000
/** Tempo gerando PDF por parte; com XML só, o que limita são os bytes. */
export const MAX_MS_DA_PARTE = 8_000
const MAX_NOTAS_COM_PDF_POR_PARTE = 80

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DIA = /^\d{4}-\d{2}-\d{2}$/

export type Tipo = 'nfse' | 'nfe'
export type Conteudo = 'xml' | 'pdf' | 'ambos'

/** Situações do filtro (o que a pessoa escolhe) → status do banco. */
export const SITUACOES: Record<Tipo, Record<string, string[]>> = {
  nfse: {
    emitida: ['issued'],
    cancelada: ['cancelled', 'cancel_requested'],
    recusada: ['rejected'],
    na_fila: ['queued', 'signing', 'sent'],
    nao_emitida: ['skipped'],
  },
  nfe: {
    autorizada: ['authorized'],
    cancelada: ['cancelled', 'cancel_requested'],
    rejeitada: ['rejected', 'denied'],
    na_fila: ['queued', 'sending', 'processing'],
    inutilizada: ['voided'],
  },
}
/** Status em que a nota tem arquivo para baixar (com o XML gravado). */
const COM_ARQUIVO: Record<Tipo, string[]> = {
  nfse: ['issued', 'cancelled'],
  nfe: ['authorized', 'cancel_requested', 'cancelled', 'denied'],
}

export type Filtros = {
  tipo: Tipo
  /** Dias locais (São Paulo), os dois inclusive. */
  de: string
  ate: string
  tenantId: string | null
  situacao: string | null
  busca: string
}

const texto = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : typeof v === 'number' ? String(v) : '')

function diaValido(d: string): boolean {
  if (!DIA.test(d)) return false
  const t = new Date(`${d}T00:00:00Z`)
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d
}

/** Lê os filtros do corpo. Sem `de`/`ate`: do dia 1 do mês corrente (São Paulo) até hoje. */
export function lerFiltros(b: Record<string, unknown>, agora: Date): { ok: true; filtros: Filtros } | { ok: false; mensagem: string } {
  const tipo = b.tipo === 'nfe' ? 'nfe' : b.tipo === 'nfse' || b.tipo === undefined ? 'nfse' : null
  if (!tipo) return { ok: false, mensagem: 'tipo: nfse ou nfe' }
  const hoje = diaLocal(agora)
  const de = texto(b.de) || `${hoje.slice(0, 8)}01`
  const ate = texto(b.ate) || (texto(b.de) && texto(b.de) > hoje ? texto(b.de) : hoje)
  if (!diaValido(de) || !diaValido(ate)) return { ok: false, mensagem: 'Confira as datas do período.' }
  if (de > ate) return { ok: false, mensagem: 'A data inicial é depois da final.' }
  const tenantId = texto(b.tenant_id) || null
  if (tenantId && !UUID.test(tenantId)) return { ok: false, mensagem: 'empresa inválida' }
  const situacao = texto(b.situacao) || null
  if (situacao && !SITUACOES[tipo][situacao]) return { ok: false, mensagem: 'situação desconhecida' }
  return { ok: true, filtros: { tipo, de, ate, tenantId, situacao, busca: texto(b.busca).slice(0, 100) } }
}

/**
 * O que a busca procura. Só números e pontuação de documento ("12.345.678/0001-95", "1467"): documento, número da nota
 * e chave. Com letras: nome, descrição e razão social (sem acento, sem diferença de maiúsculas); se o texto trouxer
 * 3 dígitos ou mais, também o documento.
 */
export function termosDaBusca(busca: string): { texto: string | null; digitos: string | null } {
  const b = busca.trim()
  if (!b) return { texto: null, digitos: null }
  const digitos = b.replace(/\D/g, '')
  if (/^[\d.\-/\s]+$/.test(b)) return { texto: null, digitos: digitos || null }
  return { texto: b, digitos: digitos.length >= 3 ? digitos : null }
}

const ACENTOS = ['áàâãäåéèêëíìîïóòôõöúùûüçñ', 'aaaaaaeeeeiiiiooooouuuucn'] as const
/** Minúsculas e sem acento, no banco (sem depender da extensão unaccent). */
const semAcento = (expr: string) => `translate(lower(${expr}), '${ACENTOS[0]}', '${ACENTOS[1]}')`
export function normalizar(s: string): string {
  let r = s.toLowerCase()
  for (let i = 0; i < ACENTOS[0].length; i++) r = r.split(ACENTOS[0][i]).join(ACENTOS[1][i])
  return r
}
const curinga = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

type Sql = { where: string; params: unknown[] }

/** WHERE comum de `listar`, `ids` e dos totais. `comSituacao: false` deixa a situação de fora (totais). */
export function montarWhere(f: Filtros, empresas: string[], comSituacao = true): Sql {
  const nfse = f.tipo === 'nfse'
  const a = nfse ? 'i' : 'n'
  const data = nfse ? 'coalesce(i.issued_at, i.created_at)' : 'coalesce(n.authorized_at, n.created_at)'
  const params: unknown[] = [f.tenantId ? [f.tenantId] : empresas, f.de, f.ate]
  const partes = [
    `${a}.tenant_id = any($1::uuid[])`,
    `${data} >= ($2::date)::timestamp at time zone 'America/Sao_Paulo'`,
    `${data} < ($3::date + 1)::timestamp at time zone 'America/Sao_Paulo'`,
  ]
  if (comSituacao && f.situacao) {
    params.push(SITUACOES[f.tipo][f.situacao])
    partes.push(`${a}.status = any($${params.length}::text[])`)
  }
  const t = termosDaBusca(f.busca)
  const ou: string[] = []
  if (t.texto) {
    params.push(curinga(normalizar(t.texto)))
    const p = `$${params.length}`
    const campos = nfse
      ? [`i.payload -> 'tomador' ->> 'nome'`, `i.payload -> 'servico' ->> 'descricao'`, 't.razao_social']
      : ['n.destinatario_nome', 't.razao_social', `n.payload ->> 'naturezaOperacao'`]
    for (const c of campos) ou.push(`${semAcento(`coalesce(${c}, '')`)} like ${p}`)
    // NF-e: a "descrição" é a dos produtos da nota.
    if (!nfse) {
      ou.push(
        `exists (select 1 from jsonb_array_elements(case when jsonb_typeof(n.payload -> 'itens') = 'array' then n.payload -> 'itens' else '[]'::jsonb end) it
                  where ${semAcento(`coalesce(it ->> 'descricao', '')`)} like ${p})`,
      )
    }
  }
  if (t.digitos) {
    params.push(curinga(t.digitos))
    const p = `$${params.length}`
    params.push(t.digitos.replace(/^0+(?=\d)/, ''))
    const n = `$${params.length}`
    if (nfse) {
      ou.push(`coalesce(i.payload -> 'tomador' ->> 'cnpj', i.payload -> 'tomador' ->> 'cpf', '') like ${p}`)
      ou.push(`t.cnpj like ${p}`)
      ou.push(`i.dps_numero::text = ${n}`)
      // O número da NFS-e são os 13 dígitos da chave depois de município (7), ambiente (1), tipo (1) e inscrição (14).
      ou.push(`ltrim(substring(i.chave_acesso from 24 for 13), '0') = ${n}`)
      if (t.digitos.length >= 20) ou.push(`i.chave_acesso like ${p}`)
    } else {
      ou.push(`n.destinatario_documento like ${p}`)
      ou.push(`t.cnpj like ${p}`)
      ou.push(`n.numero::text = ${n}`)
      if (t.digitos.length >= 20) ou.push(`n.chave like ${p}`)
    }
  }
  if (ou.length) partes.push(`(${ou.join('\n        or ')})`)
  return { where: partes.join('\n   and '), params }
}

type Ctx = { deps: RelatorioDeps; db: Queryable; empresas: { id: string; cnpj: string; razao_social: string }[]; agora: Date }

export async function handleRelatorio(request: Request, deps: RelatorioDeps): Promise<Response> {
  try {
    const userId = await deps.sessions.userIdFrom(request)
    if (!userId) return errorResponse('UNAUTHORIZED', 'faça login para ver as notas')
    const dono = await donoDoUsuario(deps.db, userId)
    if (!dono) return errorResponse('CONTA_SEM_EMPRESA', 'Não achamos uma empresa nesta conta.')
    const empresas = await empresasDoDono(deps.db, dono.id)
    const ctx: Ctx = { deps, db: deps.db, empresas, agora: (deps.now ?? (() => new Date()))() }

    if (request.method === 'GET') return baixarXml(ctx, new URL(request.url))
    if (request.method !== 'POST') return errorResponse('METHOD_NOT_ALLOWED', 'use GET ou POST')
    let corpo: Record<string, unknown>
    try {
      const lido = (await request.json()) as unknown
      if (typeof lido !== 'object' || lido === null || Array.isArray(lido)) throw new Error()
      corpo = lido as Record<string, unknown>
    } catch {
      return errorResponse('INVALID_JSON', 'corpo JSON inválido')
    }
    if (corpo.acao === 'lote') return lote(ctx, corpo)
    if (corpo.acao !== 'listar' && corpo.acao !== 'ids') return errorResponse('VALIDATION_FAILED', 'ação desconhecida')
    const lidos = lerFiltros(corpo, ctx.agora)
    if (!lidos.ok) return errorResponse('VALIDATION_FAILED', lidos.mensagem)
    const f = lidos.filtros
    // Empresa de outra conta: 404, como nas outras rotas do painel.
    if (f.tenantId && !empresas.some((e) => e.id === f.tenantId)) return errorResponse('NOT_FOUND', 'Esta empresa não é da sua conta.')
    return corpo.acao === 'ids' ? ids(ctx, f) : listar(ctx, f, corpo)
  } catch (error) {
    logEvent('nofiscal.relatorio_erro', { error_name: error instanceof Error ? error.name : 'unknown' })
    return errorResponse('INTERNAL', 'erro interno')
  }
}

const inteiro = (v: unknown, padrao: number, max: number) => {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : padrao
}

async function listar(ctx: Ctx, f: Filtros, b: Record<string, unknown>): Promise<Response> {
  const porPagina = inteiro(b.por_pagina, POR_PAGINA, MAX_POR_PAGINA)
  const pagina = inteiro(b.pagina, 1, 1_000_000)
  const ids = ctx.empresas.map((e) => e.id)
  const w = montarWhere(f, ids)
  const semSituacao = montarWhere(f, ids, false)
  const limites = [...w.params, porPagina, (pagina - 1) * porPagina]
  const lim = `limit $${w.params.length + 1} offset $${w.params.length + 2}`
  const base = { tipo: f.tipo, de: f.de, ate: f.ate, pagina, por_pagina: porPagina }

  if (f.tipo === 'nfse') {
    const [{ rows }, { rows: contagem }, { rows: tot }] = await Promise.all([
      ctx.db.query<Record<string, unknown>>(
        `select i.id, i.created_at, i.issued_at, i.status, i.dps_numero, i.chave_acesso, i.last_error, i.last_error_code,
                i.payload -> 'tomador' -> 'endereco' as tomador_endereco,
                case when i.status = 'rejected' and i.last_error_code = '${E0240}'
                     then exists (select 1 from nofiscal.fiscal_invoices j where j.tenant_id = i.tenant_id and j.external_id = '${REEMISSAO}' || i.id::text)
                end as reemitida,
                substring(i.xml_nfse from '<nNFSe>([0-9]+)</nNFSe>') as n_nfse,
                (i.xml_nfse is not null) as tem_xml,
                t.id as tenant_id, t.cnpj, t.razao_social, t.codigo_servico_nacional as codigo_da_empresa,
                i.payload -> 'tomador' ->> 'nome' as tomador_nome,
                coalesce(i.payload -> 'tomador' ->> 'cnpj', i.payload -> 'tomador' ->> 'cpf') as tomador_documento,
                i.payload -> 'tomador' ->> 'email' as tomador_email,
                i.payload -> 'servico' ->> 'descricao' as descricao,
                i.payload -> 'servico' ->> 'codigo_servico_nacional' as codigo,
                i.payload ->> 'valor' as valor,
                coalesce((select jsonb_agg(jsonb_build_object('canal', e.canal, 'papel', e.papel, 'destino', e.destino,
                                                              'status', e.status, 'em', e.created_at) order by e.created_at)
                            from nofiscal.fiscal_invoice_entregas e where e.invoice_id = i.id), '[]'::jsonb) as entregas
           from nofiscal.fiscal_invoices i
           join nofiscal.fiscal_tenants t on t.id = i.tenant_id
          where ${w.where}
          order by coalesce(i.issued_at, i.created_at) desc, i.id desc
          ${lim}`,
        limites,
      ),
      ctx.db.query<{ total: string; com_arquivo: string }>(
        `select count(*) as total,
                count(*) filter (where i.status in ('issued', 'cancelled') and i.xml_nfse is not null) as com_arquivo
           from nofiscal.fiscal_invoices i join nofiscal.fiscal_tenants t on t.id = i.tenant_id where ${w.where}`,
        w.params,
      ),
      ctx.db.query<Record<string, string>>(
        `select count(*) filter (where i.status = 'issued') as emitidas,
                coalesce(sum(case when (i.payload ->> 'valor') ~ '^[0-9]+(\\.[0-9]{1,2})?$' then (i.payload ->> 'valor')::numeric end)
                         filter (where i.status = 'issued'), 0) as valor_emitido,
                count(*) filter (where i.status = 'rejected') as recusadas,
                count(*) filter (where i.status in ('queued', 'signing', 'sent')) as na_fila,
                count(*) filter (where i.status in ('cancelled', 'cancel_requested')) as canceladas
           from nofiscal.fiscal_invoices i join nofiscal.fiscal_tenants t on t.id = i.tenant_id
          where ${semSituacao.where}`,
        semSituacao.params,
      ),
    ])
    const t = tot[0] ?? {}
    return json(200, {
      ...base,
      total: Number(contagem[0]?.total ?? 0),
      com_arquivo: Number(contagem[0]?.com_arquivo ?? 0),
      totais: {
        emitidas: Number(t.emitidas ?? 0),
        valor_emitido: t.valor_emitido ?? '0',
        recusadas: Number(t.recusadas ?? 0),
        na_fila: Number(t.na_fila ?? 0),
        canceladas: Number(t.canceladas ?? 0),
      },
      notas: rows.map((r) => {
        const temArquivo = COM_ARQUIVO.nfse.includes(String(r.status)) && r.tem_xml === true
        return {
          invoice_id: r.id,
          criada_em: r.created_at,
          emitida_em: r.issued_at,
          situacao: r.status,
          numero: r.n_nfse ?? r.dps_numero,
          chave_acesso: r.chave_acesso,
          empresa: { tenant_id: r.tenant_id, cnpj: r.cnpj, razao_social: r.razao_social },
          tomador: { nome: r.tomador_nome, documento: r.tomador_documento, email: r.tomador_email },
          descricao: r.descricao,
          codigo_tributacao: r.codigo ?? r.codigo_da_empresa,
          valor: r.valor,
          motivo: r.status === 'rejected' ? r.last_error : null,
          // Recusa E0240 (CEP do tomador, 02/12/2026) com tomador brasileiro, ainda não reemitida: o painel oferece
          // *Corrigir endereço* com os campos já preenchidos com o endereço que foi na nota.
          corrigir_endereco:
            r.status === 'rejected' && r.last_error_code === E0240 && r.reemitida === false && r.tomador_documento
              ? { formulario: enderecoDoFormulario(enderecoDoModelo(enderecoValido(r.tomador_endereco))) }
              : null,
          tem_pdf: temArquivo,
          tem_xml: temArquivo,
          entregas: r.entregas,
        }
      }),
    })
  }

  const [{ rows }, { rows: contagem }, { rows: tot }] = await Promise.all([
    ctx.db.query<Record<string, unknown>>(
      `select n.id, n.tenant_id, n.status, n.ambiente, n.serie, n.numero, n.chave, n.valor_total, n.destinatario_nome,
              n.destinatario_documento, n.protocolo, n.last_error_code, n.last_error, n.created_at, n.authorized_at,
              (n.xml_proc is not null) as tem_xml, t.cnpj, t.razao_social,
              (select count(*) from nofiscal.fiscal_nfe_eventos e where e.nfe_id = n.id and e.tipo = 'cce' and e.status = 'registrado') as cces
         from nofiscal.fiscal_nfe n
         join nofiscal.fiscal_tenants t on t.id = n.tenant_id
        where ${w.where}
        order by coalesce(n.authorized_at, n.created_at) desc, n.id desc
        ${lim}`,
      limites,
    ),
    ctx.db.query<{ total: string; com_arquivo: string }>(
      `select count(*) as total,
              count(*) filter (where n.status in ('authorized', 'cancel_requested', 'cancelled', 'denied') and n.xml_proc is not null) as com_arquivo
         from nofiscal.fiscal_nfe n join nofiscal.fiscal_tenants t on t.id = n.tenant_id where ${w.where}`,
      w.params,
    ),
    ctx.db.query<Record<string, string>>(
      `select count(*) filter (where n.status = 'authorized') as autorizadas,
              coalesce(sum(n.valor_total) filter (where n.status = 'authorized'), 0) as valor_autorizado,
              count(*) filter (where n.status in ('rejected', 'denied')) as rejeitadas,
              count(*) filter (where n.status in ('queued', 'sending', 'processing')) as na_fila,
              count(*) filter (where n.status in ('cancelled', 'cancel_requested')) as canceladas
         from nofiscal.fiscal_nfe n join nofiscal.fiscal_tenants t on t.id = n.tenant_id
        where ${semSituacao.where}`,
      semSituacao.params,
    ),
  ])
  const t = tot[0] ?? {}
  return json(200, {
    ...base,
    total: Number(contagem[0]?.total ?? 0),
    com_arquivo: Number(contagem[0]?.com_arquivo ?? 0),
    totais: {
      autorizadas: Number(t.autorizadas ?? 0),
      valor_autorizado: t.valor_autorizado ?? '0',
      rejeitadas: Number(t.rejeitadas ?? 0),
      na_fila: Number(t.na_fila ?? 0),
      canceladas: Number(t.canceladas ?? 0),
    },
    // Mesma forma do `listar` de painel-nfe.ts, mais a empresa e `tem_arquivo`.
    notas: rows.map((n) => ({
      nfe_id: n.id,
      tenant_id: n.tenant_id,
      empresa: { tenant_id: n.tenant_id, cnpj: n.cnpj, razao_social: n.razao_social },
      status: n.status,
      homologacao: n.ambiente === 'homologacao',
      serie: n.serie,
      numero: Number(n.numero),
      chave: n.chave,
      valor: n.valor_total,
      destinatario: n.destinatario_nome,
      documento: n.destinatario_documento,
      protocolo: n.protocolo,
      erro: n.last_error_code ? { codigo: n.last_error_code, motivo: n.last_error } : null,
      criada_em: n.created_at,
      autorizada_em: n.authorized_at,
      cartas_de_correcao: Number(n.cces),
      tem_arquivo: COM_ARQUIVO.nfe.includes(String(n.status)) && n.tem_xml === true,
    })),
  })
}

/** Ids das notas do filtro que têm arquivo, na ordem da lista. Acima do teto, avisa em vez de cortar em silêncio. */
async function ids(ctx: Ctx, f: Filtros): Promise<Response> {
  const w = montarWhere(f, ctx.empresas.map((e) => e.id))
  const nfse = f.tipo === 'nfse'
  w.params.push(COM_ARQUIVO[f.tipo])
  const arquivo = nfse
    ? `i.status = any($${w.params.length}::text[]) and i.xml_nfse is not null`
    : `n.status = any($${w.params.length}::text[]) and n.xml_proc is not null`
  const { rows } = await ctx.db.query<{ id: string }>(
    nfse
      ? `select i.id from nofiscal.fiscal_invoices i join nofiscal.fiscal_tenants t on t.id = i.tenant_id
          where ${w.where} and ${arquivo}
          order by coalesce(i.issued_at, i.created_at) desc, i.id desc limit ${MAX_NOTAS_DO_LOTE + 1}`
      : `select n.id from nofiscal.fiscal_nfe n join nofiscal.fiscal_tenants t on t.id = n.tenant_id
          where ${w.where} and ${arquivo}
          order by coalesce(n.authorized_at, n.created_at) desc, n.id desc limit ${MAX_NOTAS_DO_LOTE + 1}`,
    w.params,
  )
  const acima = rows.length > MAX_NOTAS_DO_LOTE
  return json(200, { tipo: f.tipo, ids: rows.slice(0, MAX_NOTAS_DO_LOTE).map((r) => r.id), acima_do_limite: acima, limite: MAX_NOTAS_DO_LOTE })
}

// ---------------------------------------------------------------------------------------
// Arquivos

const limpo = (s: string) => s.replace(/[^0-9A-Za-z-]/g, '')

export type NotaDoZip = {
  id: string
  tipo: Tipo
  cnpj: string
  /** NFS-e: número da nota (ou da DPS); NF-e: número. */
  numero: string
  /** NF-e: a série entra no nome quando não é a 1. */
  serie?: number | null
  xml: string
  cancelada: boolean
}

/** Nome dos arquivos da nota dentro da pasta do CNPJ, sem extensão: [xml, pdf]. */
export function nomesNoZip(n: Pick<NotaDoZip, 'tipo' | 'numero' | 'serie' | 'id'>): { xml: string; pdf: string } {
  const numero = limpo(n.numero) || n.id
  if (n.tipo === 'nfse') return { xml: `nfse-${numero}`, pdf: `nfse-${numero}` }
  const serie = n.serie !== null && n.serie !== undefined && Number(n.serie) !== 1 ? `s${limpo(String(n.serie))}-` : ''
  return { xml: `nfe-${serie}${numero}`, pdf: `danfe-${serie}${numero}` }
}

export type ParteDoZip = {
  /** null: nenhuma nota coube ou tinha arquivo. */
  zip: Uint8Array | null
  /** Quantas notas da lista esta parte tratou (as que entraram no .zip e as que falharam). */
  consumidas: number
  /** Notas com pelo menos um arquivo no .zip. */
  notas: number
  /** PDFs que não deu para gerar (o XML da nota vai mesmo assim, quando pedido). */
  falhas: number
}

/**
 * Monta UMA parte do .zip: as primeiras notas da lista, pasta por CNPJ, até `maxBytes` de arquivos (antes de comprimir)
 * ou `maxMs` gerando PDF. Sempre leva pelo menos uma nota, para o download andar mesmo com uma nota enorme.
 */
export async function montarParte(
  notas: NotaDoZip[],
  conteudo: Conteudo,
  opcoes: {
    renderDanfse: (xml: string, o?: { cancelada?: boolean }) => Promise<Uint8Array>
    renderDanfe: (xml: string, o?: { cancelada?: boolean }) => Promise<Uint8Array>
    maxBytes?: number
    maxMs?: number
    relogio?: () => number
  },
): Promise<ParteDoZip> {
  const maxBytes = opcoes.maxBytes ?? MAX_BYTES_DA_PARTE
  const maxMs = opcoes.maxMs ?? MAX_MS_DA_PARTE
  const relogio = opcoes.relogio ?? Date.now
  const inicio = relogio()
  const arquivos: Zippable = {}
  const usados = new Set<string>()
  const livre = (caminho: string, ext: string) => {
    let nome = `${caminho}.${ext}`
    for (let i = 2; usados.has(nome); i++) nome = `${caminho}-${i}.${ext}`
    usados.add(nome)
    return nome
  }
  let bytes = 0
  let consumidas = 0
  let comArquivo = 0
  let falhas = 0
  for (const nota of notas) {
    if (consumidas > 0 && (bytes >= maxBytes || relogio() - inicio >= maxMs)) break
    const xml = Buffer.from(nota.xml, 'utf8')
    let pdf: Uint8Array | null = null
    if (conteudo !== 'xml') {
      try {
        pdf = await (nota.tipo === 'nfse' ? opcoes.renderDanfse : opcoes.renderDanfe)(nota.xml, { cancelada: nota.cancelada })
      } catch (error) {
        falhas++
        logEvent('nofiscal.relatorio_pdf_falhou', { nota_id: nota.id, tipo: nota.tipo, error_name: error instanceof Error ? error.name : 'unknown' })
      }
    }
    const tamanho = (conteudo !== 'pdf' ? xml.byteLength : 0) + (pdf ? pdf.byteLength : 0)
    // Não cabe mais nesta parte: fica para a próxima (a primeira nota entra sempre).
    if (consumidas > 0 && bytes + tamanho > maxBytes) {
      if (conteudo !== 'xml' && !pdf) falhas--
      break
    }
    const pasta = limpo(nota.cnpj) || 'notas'
    const nomes = nomesNoZip(nota)
    let entrou = false
    if (conteudo !== 'pdf') {
      arquivos[livre(`${pasta}/${nomes.xml}`, 'xml')] = xml
      entrou = true
    }
    if (pdf) {
      // PDF já é comprimido: vai sem compressão de novo.
      arquivos[livre(`${pasta}/${nomes.pdf}`, 'pdf')] = [pdf, { level: 0 }]
      entrou = true
    }
    if (entrou) comArquivo++
    bytes += tamanho
    consumidas++
  }
  return { zip: comArquivo ? zipSync(arquivos, { level: 6 }) : null, consumidas, notas: comArquivo, falhas }
}

async function lote(ctx: Ctx, b: Record<string, unknown>): Promise<Response> {
  const tipo: Tipo | null = b.tipo === 'nfe' ? 'nfe' : b.tipo === 'nfse' ? 'nfse' : null
  const conteudo: Conteudo | null = b.conteudo === 'xml' || b.conteudo === 'pdf' || b.conteudo === 'ambos' ? b.conteudo : null
  if (!tipo || !conteudo) return errorResponse('VALIDATION_FAILED', 'informe tipo (nfse ou nfe) e conteudo (xml, pdf ou ambos)')
  const pedidos = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string') : []
  if (!pedidos.length || pedidos.length > MAX_IDS_POR_PEDIDO || pedidos.some((id) => !UUID.test(id))) {
    return errorResponse('VALIDATION_FAILED', `ids: de 1 a ${MAX_IDS_POR_PEDIDO} notas por pedido`)
  }
  // Só o começo da lista é lido: o resto fica para os próximos pedidos.
  const janela = pedidos.slice(0, conteudo === 'xml' ? MAX_IDS_POR_PEDIDO : MAX_NOTAS_COM_PDF_POR_PARTE)
  const empresas = ctx.empresas.map((e) => e.id)
  type Linha = { id: string; status: string; cnpj: string; xml: string; numero: string | null; serie: number | null; n_nfse: string | null }
  const { rows } = await ctx.db.query<Linha>(
    tipo === 'nfse'
      ? `select i.id, i.status, t.cnpj, i.xml_nfse as xml, i.dps_numero::text as numero, null::int as serie,
                substring(i.xml_nfse from '<nNFSe>([0-9]+)</nNFSe>') as n_nfse
           from nofiscal.fiscal_invoices i join nofiscal.fiscal_tenants t on t.id = i.tenant_id
          where i.id = any($1::uuid[]) and i.tenant_id = any($2::uuid[]) and i.status = any($3::text[]) and i.xml_nfse is not null`
      : `select n.id, n.status, t.cnpj, n.xml_proc as xml, n.numero::text as numero, n.serie, null::text as n_nfse
           from nofiscal.fiscal_nfe n join nofiscal.fiscal_tenants t on t.id = n.tenant_id
          where n.id = any($1::uuid[]) and n.tenant_id = any($2::uuid[]) and n.status = any($3::text[]) and n.xml_proc is not null`,
    [janela, empresas, COM_ARQUIVO[tipo]],
  )
  const porId = new Map(rows.map((r) => [r.id.toLowerCase(), r]))
  // Na ordem pedida; id de outra conta, sem arquivo ou inexistente só é pulado (conta como tratado, sem dizer qual é qual).
  const notas: (NotaDoZip | null)[] = janela.map((id) => {
    const r = porId.get(id.toLowerCase())
    return r
      ? { id: r.id, tipo, cnpj: r.cnpj, numero: r.n_nfse ?? r.numero ?? '', serie: r.serie, xml: r.xml, cancelada: r.status === 'cancelled' }
      : null
  })
  // Nenhuma nota desta janela é da conta: 404, como no download de uma nota só.
  if (!rows.length && janela.length === pedidos.length) return errorResponse('NOT_FOUND', 'nota não encontrada')

  const parte = await montarParte(
    notas.filter((n): n is NotaDoZip => n !== null),
    conteudo,
    {
      renderDanfse: ctx.deps.renderDanfse ?? renderDanfse,
      renderDanfe: ctx.deps.renderDanfe ?? renderDanfe,
      maxBytes: ctx.deps.maxBytesDaParte,
      maxMs: ctx.deps.maxMsDaParte,
    },
  )
  // Ids tratados = até a última nota que entrou nesta parte, contando os pulados no caminho (e os do fim, se tudo entrou).
  let consumidos = 0
  let vistas = 0
  for (const n of notas) {
    if (n && vistas === parte.consumidas) break
    if (n) vistas++
    consumidos++
  }
  logEvent('nofiscal.relatorio_lote', { tipo, conteudo, pedidos: pedidos.length, consumidos, notas: parte.notas, falhas: parte.falhas })
  const cabecalhos = {
    'cache-control': 'no-store',
    'x-lote-consumidos': String(consumidos),
    'x-lote-notas': String(parte.notas),
    'x-lote-falhas': String(parte.falhas),
  }
  if (!parte.zip) return new Response(null, { status: 204, headers: cabecalhos })
  return new Response(Buffer.from(parte.zip), {
    status: 200,
    headers: { ...cabecalhos, 'content-type': 'application/zip', 'content-disposition': `attachment; filename="notas-${tipo}-${diaLocal(ctx.agora)}.zip"` },
  })
}

/** XML da NFS-e de uma nota (o botão XML da linha). */
async function baixarXml(ctx: Ctx, url: URL): Promise<Response> {
  const id = url.searchParams.get('invoice_id') ?? ''
  if (url.searchParams.get('baixar') !== 'xml') return errorResponse('VALIDATION_FAILED', 'baixar=xml')
  if (!UUID.test(id)) return errorResponse('NOT_FOUND', 'nota não encontrada')
  const { rows } = await ctx.db.query<{ tenant_id: string; status: string; xml_nfse: string | null; dps_numero: string | null; n_nfse: string | null }>(
    `select i.tenant_id, i.status, i.xml_nfse, i.dps_numero::text as dps_numero, substring(i.xml_nfse from '<nNFSe>([0-9]+)</nNFSe>') as n_nfse
       from nofiscal.fiscal_invoices i where i.id = $1`,
    [id],
  )
  const n = rows[0]
  if (!n || !ctx.empresas.some((e) => e.id === n.tenant_id) || !n.xml_nfse || !COM_ARQUIVO.nfse.includes(n.status)) {
    return errorResponse('NOT_FOUND', 'nota não encontrada')
  }
  const nome = nomesNoZip({ tipo: 'nfse', numero: n.n_nfse ?? n.dps_numero ?? '', id }).xml
  return new Response(n.xml_nfse, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8', 'content-disposition': `attachment; filename="${nome}.xml"`, 'cache-control': 'no-store' },
  })
}
