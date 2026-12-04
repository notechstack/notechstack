// Endereço do tomador em toda NFS-e (Robson, Contabilidade Bragantina, 24/11/2026: "inadmissível" a nota sair só com
// CNPJ e nome). Antes, o endereço só ia com ISS retido (E0237) e 31 das 33 notas de produção saíram sem `toma/end`.
//
// Regra (vale para WhatsApp, planilha, painel e API, inclusive a do parceiro):
//   1. Endereço informado pela pessoa (planilha, painel, API) prevalece sobre o da Receita.
//   2. Tomador com CNPJ e sem endereço informado: consulta pelo CNPJ (consulta-cnpj.ts, com cache em
//      `nofiscal.fiscal_tomador_enderecos`, `enderecoComCache`).
//   3. A consulta falhou: sem ISS retido a nota sai sem endereço (não trava) e fica registrado; com ISS retido a nota
//      continua barrada (ENDERECO_TOMADOR, E0237).
//   4. Tomador com CPF: só o endereço informado. Nada é inventado.
// No payload, `tomador.endereco` é o `EnderecoNacional` (retencao.ts), que o dps-builder grava em `toma/end/endNac`.
import { conferirCepDoTomador, mascaraCep, type ConsultaCep } from './cep-tomador.js'
import type { Queryable } from './db.js'
import { logEvent } from './log.js'
import { resolverMunicipio, rotuloMunicipio } from './local-prestacao.js'
import { lerCep, textoLatin1 } from './obra.js'
import { enderecoDoModelo } from './agente/modelos-cliente.js'
import { enderecoValido, type EnderecoDoTomador, type EnderecoNacional } from './retencao.js'

/** O endereço como a pessoa escreve (planilha `tomador_*`, painel, API `tomador.endereco`). Tudo opcional. */
export type EnderecoEscrito = {
  cep?: unknown
  logradouro?: unknown
  numero?: unknown
  complemento?: unknown
  bairro?: unknown
  /** Código IBGE (7 dígitos) ou "Cidade/UF". */
  municipio?: unknown
}

export const CAMPOS_DO_ENDERECO = ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'municipio'] as const

const ROTULOS = { cep: 'CEP', logradouro: 'rua', bairro: 'bairro', municipio: 'cidade' } as const
const LIMITES = { logradouro: 255, numero: 60, complemento: 156, bairro: 60 } as const

const vazio = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (typeof v === 'number' && !Number.isFinite(v))

function campo(bruto: unknown, max: number): string | null {
  if (typeof bruto !== 'string' && typeof bruto !== 'number') return null
  const t = textoLatin1(String(bruto))
  return t.length >= 1 && t.length <= max ? t : null
}

/** Célula numérica do Excel perde o zero do CEP ("9220140"): 7 dígitos voltam a ter 8. */
function cepEscrito(bruto: unknown): string | null {
  if (typeof bruto === 'number' && Number.isInteger(bruto) && bruto > 0) return lerCep(String(bruto).padStart(8, '0'))
  if (typeof bruto === 'string' && /^\d{7}$/.test(bruto.trim())) return lerCep(bruto.trim().padStart(8, '0'))
  return lerCep(bruto)
}

export type EnderecoLido = { ok: true; endereco: EnderecoNacional | null } | { ok: false; erro: string }

/**
 * Lê o endereço escrito. Tudo vazio = sem endereço. Com algum campo, valem CEP, rua, bairro e cidade (código IBGE ou
 * "Cidade/UF"); número vazio vira "S/N"; complemento é opcional.
 */
export function lerEnderecoEscrito(bruto: EnderecoEscrito | null | undefined): EnderecoLido {
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return bruto === undefined || bruto === null ? { ok: true, endereco: null } : { ok: false, erro: 'deve ser um objeto' }
  const e = bruto as Record<string, unknown>
  if (CAMPOS_DO_ENDERECO.every((k) => vazio(e[k]))) return { ok: true, endereco: null }
  let cMun: string | null = null
  if (!vazio(e.municipio)) {
    const r = resolverMunicipio(String(e.municipio))
    if (r.ok) cMun = r.municipio.ibge
    else if (r.motivo === 'ambiguo') return { ok: false, erro: `há ${r.opcoes.length} cidades chamadas ${r.nome}: escreva com a UF (por exemplo ${r.nome}/${r.opcoes[0].uf})` }
  }
  const lido = { cep: cepEscrito(e.cep), logradouro: campo(e.logradouro, LIMITES.logradouro), bairro: campo(e.bairro, LIMITES.bairro), municipio: cMun }
  const faltando = (Object.keys(lido) as (keyof typeof lido)[]).filter((k) => lido[k] === null)
  if (faltando.length) return { ok: false, erro: `endereço do cliente sem ${faltando.map((k) => ROTULOS[k]).join(', ')} (ou com formato inválido)` }
  const numero = vazio(e.numero) ? 'S/N' : campo(e.numero, LIMITES.numero)
  if (!numero) return { ok: false, erro: `número do endereço passa de ${LIMITES.numero} caracteres` }
  const complemento = vazio(e.complemento) ? null : campo(e.complemento, LIMITES.complemento)
  if (!vazio(e.complemento) && !complemento) return { ok: false, erro: `complemento do endereço passa de ${LIMITES.complemento} caracteres` }
  return {
    ok: true,
    endereco: { cMun: cMun as string, cep: lido.cep as string, logradouro: lido.logradouro as string, numero, complemento, bairro: lido.bairro as string },
  }
}

export type EnderecoResolvido = {
  endereco: EnderecoNacional | null
  /**
   * De onde veio: o que a pessoa escreveu nesta nota, o corrigido e guardado no cliente salvo, a Receita (consulta ou
   * cache), ou nada.
   */
  origem: 'informado' | 'cliente' | 'receita' | null
  /** Tomador com CNPJ cuja consulta não achou o endereço (a nota sai sem, se não houver ISS retido). */
  consultaFalhou: boolean
  /** CEP da Receita trocado pelo da rua nos Correios (cep-tomador.ts). */
  ajusteCep?: { de: string; para: string } | null
  /** O que dizer do CEP no resumo: o ajuste feito, ou que a Sefin deve recusar (E0240). */
  avisoCep?: string | null
}

/**
 * Informado > corrigido no cliente salvo > Receita (só CNPJ) > nenhum. Com `cep`, o CEP é conferido (cep-tomador.ts):
 * o da Receita pode ser trocado pelo da rua; os outros só ganham aviso. Nunca lança: a consulta que falha vira
 * `consultaFalhou`, e a conferência que falha não muda nada.
 */
export async function resolverEnderecoDoTomador(d: {
  documento: string
  informado?: EnderecoNacional | null
  salvo?: EnderecoNacional | null
  consulta?: EnderecoDoTomador | null
  /** Conferência do CEP pela rede; ausente = só a faixa da UF (sem rede). */
  cep?: ConsultaCep | null
}): Promise<EnderecoResolvido> {
  let achado: { endereco: EnderecoNacional; origem: 'informado' | 'cliente' | 'receita' } | null = null
  if (d.informado) achado = { endereco: d.informado, origem: 'informado' }
  else if (d.salvo) achado = { endereco: d.salvo, origem: 'cliente' }
  else if (/^\d{14}$/.test(d.documento)) {
    const endereco = d.consulta ? await d.consulta.endereco(d.documento).catch(() => null) : null
    if (!endereco) return { endereco: null, origem: null, consultaFalhou: true }
    achado = { endereco, origem: 'receita' }
  }
  if (!achado) return { endereco: null, origem: null, consultaFalhou: false }
  const conferido = await conferirCepDoTomador(achado.endereco, achado.origem, d.cep)
  if (conferido.ajuste || conferido.aviso) logEvent('nofiscal.cep_tomador_conferido', { origem: achado.origem, ajustado: Boolean(conferido.ajuste) })
  return {
    endereco: conferido.endereco,
    origem: achado.origem,
    consultaFalhou: false,
    ...(conferido.ajuste ? { ajusteCep: conferido.ajuste } : {}),
    ...(conferido.aviso ? { avisoCep: conferido.aviso } : {}),
  }
}

// ---------------------------------------------------------------------------------------
// Endereço corrigido guardado no cliente salvo (E0240, 02/12/2026).

/**
 * O endereço escrito ou corrigido por alguém da conta e guardado no cliente salvo (`fiscal_models.tomador_endereco`
 * com `informado: true`, gravado por `enderecoDoModelo`). O endereço importado de notas antigas (sem a marca) não
 * conta: continua só preenchendo o formulário do painel, como antes. Erro de banco = `null` (vale a Receita).
 */
export async function enderecoSalvoDoCliente(db: Queryable, tenantId: string, documento: string): Promise<EnderecoNacional | null> {
  try {
    const { rows } = await db.query<{ e: Record<string, unknown> | null }>(
      `select tomador_endereco as e from nofiscal.fiscal_models
        where tenant_id = $1 and tomador_documento = $2 and tomador_endereco ->> 'informado' = 'true'
        order by updated_at desc limit 1`,
      [tenantId, documento],
    )
    const e = rows[0]?.e
    return e ? enderecoValido({ ...e, cMun: e.codigo_municipio }) : null
  } catch {
    return null
  }
}

/** Vários de uma vez (planilha): chave `tenant:documento`. */
export async function enderecosSalvosDosClientes(db: Queryable, pares: { tenantId: string; documento: string }[]): Promise<Map<string, EnderecoNacional>> {
  const achados = new Map<string, EnderecoNacional>()
  if (!pares.length) return achados
  try {
    const { rows } = await db.query<{ tenant_id: string; documento: string; e: Record<string, unknown> }>(
      `select distinct on (tenant_id, tomador_documento) tenant_id, tomador_documento as documento, tomador_endereco as e
         from nofiscal.fiscal_models
        where tenant_id = any($1::uuid[]) and tomador_documento = any($2::text[]) and tomador_endereco ->> 'informado' = 'true'
        order by tenant_id, tomador_documento, updated_at desc`,
      [[...new Set(pares.map((p) => p.tenantId))], [...new Set(pares.map((p) => p.documento))]],
    )
    for (const r of rows) {
      const e = enderecoValido({ ...r.e, cMun: r.e.codigo_municipio })
      if (e) achados.set(`${r.tenant_id}:${r.documento}`, e)
    }
  } catch {
    // Sem os salvos, vale a Receita.
  }
  return achados
}

/**
 * Guarda o endereço corrigido em todo cliente salvo da empresa com este documento (o WhatsApp permite mais de um).
 * Devolve os nomes atualizados (vazio = nenhum cliente salvo com o documento).
 */
export async function gravarEnderecoNoCliente(
  db: Queryable,
  d: { tenantId: string; documento: string; endereco: EnderecoNacional; agora: Date },
): Promise<string[]> {
  const { rows } = await db.query<{ nome: string }>(
    `update nofiscal.fiscal_models set tomador_endereco = $3::jsonb, updated_at = $4
      where tenant_id = $1 and tomador_documento = $2
      returning nome`,
    [d.tenantId, d.documento, JSON.stringify(enderecoDoModelo(d.endereco)), d.agora],
  )
  return rows.map((r) => r.nome)
}

// ---------------------------------------------------------------------------------------
// Recusa E0240 da Sefin: CEP do tomador que não existe ou não é do município.

export const E0240 = 'E0240'

export const RECUSA_DE_CEP =
  'O CEP do endereço do cliente não existe nos Correios ou não é da cidade dele. Quase sempre é o CEP antigo que ainda está no cadastro da Receita (cidades que tinham um CEP só e hoje têm CEP por rua).'

/** Planilha: as colunas `tomador_*` prevalecem sobre a Receita. */
export const CORRIGIR_CEP_NA_PLANILHA =
  'CEP do cliente desatualizado na Receita: preencha as colunas tomador_cep, tomador_logradouro, tomador_numero, tomador_bairro e tomador_municipio da linha com o endereço certo e envie a linha de novo; elas valem no lugar da Receita.'

export const AVISO_SEM_ENDERECO =
  'Não achei o endereço deste CNPJ na Receita agora: a nota sai sem o endereço do cliente. Se quiser o endereço na nota, informe-o.'

/** Registra a nota que vai sair sem endereço por falha da consulta (sem o CNPJ na log). */
export function registrarSemEndereco(canal: 'whatsapp' | 'planilha' | 'painel' | 'api', dados: Record<string, unknown> = {}) {
  logEvent('nofiscal.endereco_tomador_ausente', { canal, ...dados })
}


/** "Rua das Flores, 120, sala 2 - Centro, Bragança Paulista/SP, CEP 12900-000". */
export function rotuloDoEndereco(e: EnderecoNacional): string {
  return `${e.logradouro}, ${e.numero}${e.complemento ? `, ${e.complemento}` : ''} - ${e.bairro}, ${rotuloMunicipio(e.cMun)}, CEP ${mascaraCep(e.cep)}`
}

// ---------------------------------------------------------------------------------------
// Cache por CNPJ (dado público da Receita, igual para todas as contas).

/** Endereço guardado vale 30 dias; depois, consulta de novo. Se a consulta falhar, o guardado (vencido) ainda serve. */
export const VALIDADE_DO_ENDERECO_MS = 30 * 24 * 3600_000

/**
 * Envolve a consulta com a tabela `nofiscal.fiscal_tomador_enderecos`. Erro de banco (tabela ausente, pooler) não
 * trava nada: cai na consulta direta.
 */
export function enderecoComCache(base: EnderecoDoTomador, db: Queryable, agora: () => Date = () => new Date()): EnderecoDoTomador {
  return {
    async endereco(cnpj) {
      let guardado: EnderecoNacional | null = null
      let fresco = false
      try {
        const { rows } = await db.query<{ endereco: unknown; consultado_em: Date | string }>(
          'select endereco, consultado_em from nofiscal.fiscal_tomador_enderecos where cnpj = $1',
          [cnpj],
        )
        if (rows[0]) {
          guardado = enderecoValido(rows[0].endereco)
          fresco = agora().getTime() - new Date(rows[0].consultado_em).getTime() < VALIDADE_DO_ENDERECO_MS
        }
      } catch {
        guardado = null
      }
      if (guardado && fresco) return guardado
      const novo = await base.endereco(cnpj).catch(() => null)
      if (!novo) return guardado
      try {
        await db.query(
          `insert into nofiscal.fiscal_tomador_enderecos (cnpj, endereco, consultado_em) values ($1, $2::jsonb, $3)
           on conflict (cnpj) do update set endereco = excluded.endereco, consultado_em = excluded.consultado_em`,
          [cnpj, JSON.stringify(novo), agora()],
        )
      } catch {
        // Sem cache, a próxima nota consulta de novo.
      }
      return novo
    },
  }
}
