// WhatsApp do próprio escritório no módulo Guias (02/12/2026). O escritório conecta o número dele pelo cadastro
// incorporado da Meta (aba Guias › Ajustes › "Conectar com o Facebook"); a nó troca o `code` pelo token de integração
// de negócio, assina o app nó.agentes no WABA, registra o número (fora da coexistência), guarda o token e o PIN no
// Vault e submete os três modelos das guias no WABA do escritório. As guias só saem pelo número do escritório quando
// os três modelos estão aprovados; até lá (ou sem número), saem pelo número do nó.fiscal, como sempre.
//
// O webhook é o mesmo do app (mesma assinatura `WHATSAPP_APP_SECRET`): as notificações de um número de escritório
// conectado são separadas por `metadata.phone_number_id` e vão para a central do escritório
// (`guia_whatsapp_mensagens`) e para as respostas das guias daquele escritório; nunca para a conversa do agente.
//
// Variáveis (Vercel): `WHATSAPP_APP_ID` (app nó.agentes), `WHATSAPP_APP_SECRET` (já existe), `WHATSAPP_ES_CONFIG_ID`
// (configuração do cadastro incorporado), `WHATSAPP_ES_VERSAO` (padrão `v5`, coexistência ligada por padrão; `v4` manda
// `featureType: whatsapp_business_app_onboarding`). Sem as três primeiras, o botão não aparece.
import { randomInt } from 'node:crypto'
import type { Db, Queryable } from '../db.js'
import { logEvent } from '../log.js'
import type { AnexoEmail, EnviaEmail, Enviada, EnviaWhatsApp } from '../agente/canais.js'
import type { MarcaDeEnvio } from '../agente/central.js'
import type { MensagemRecebida } from '../agente/conversa.js'
import { GRAPH_VERSION, whatsappCloud, WhatsAppHttpError } from '../agente/whatsapp-cloud.js'
import type { CanalWhatsAppGuias } from './envio.js'
import { marcarEnviosDeGuia } from './marcas.js'
import { cadastroMeta, MetaErro, pdfDeExemplo, type CadastroMeta } from './meta-cadastro.js'
import { MODELOS, modeloParaMeta, type ModeloDeGuia } from './modelos.js'
import { tratarRespostaDeGuia } from './respostas.js'
import { comPosse } from './servico.js'
import type { ArmazemDeGuias } from './storage.js'

export const NOMES_DOS_MODELOS = Object.keys(MODELOS) as ModeloDeGuia['nome'][]
/** Modelos pendentes são conferidos na Meta no máximo a cada 10 minutos por escritório (o webhook costuma chegar antes). */
export const INTERVALO_DE_CONFERENCIA_MS = 10 * 60_000
export const RETENCAO_DIAS = 90

const DIGITOS = /^[0-9]{5,30}$/

// ------------------------------------------------------------------ Configuração

export type ConfigDoProprio = {
  appId: string
  configId: string
  /** Versão do cadastro incorporado (`extras.version`): `v5` (padrão) ou `v4`. */
  versaoCadastro: 'v4' | 'v5'
  /** Versão do SDK/Graph (`FB.init({ version })`). */
  versaoSdk: string
  /** `WHATSAPP_PHONE_NUMBER_ID`: o número do nó.fiscal nunca vira número de escritório. */
  numeroDoNo: string | null
}

export type ProprioDeps = { config: ConfigDoProprio; meta: CadastroMeta; graphUrl?: string; fetch?: typeof fetch }

export function proprioFromEnv(env: NodeJS.ProcessEnv = process.env): ProprioDeps | null {
  const appId = env.WHATSAPP_APP_ID
  const appSecret = env.WHATSAPP_APP_SECRET
  const configId = env.WHATSAPP_ES_CONFIG_ID
  if (!appId || !appSecret || !configId || !DIGITOS.test(appId) || !DIGITOS.test(configId)) return null
  const graphUrl = env.WHATSAPP_GRAPH_URL || undefined
  return {
    config: {
      appId,
      configId,
      versaoCadastro: env.WHATSAPP_ES_VERSAO === 'v4' ? 'v4' : 'v5',
      versaoSdk: GRAPH_VERSION,
      numeroDoNo: env.WHATSAPP_PHONE_NUMBER_ID || null,
    },
    meta: cadastroMeta({ appId, appSecret, graphUrl }),
    graphUrl,
  }
}

type Segredo = { token: string; pin: string | null }

function lerSegredo(bruto: string | null | undefined): Segredo | null {
  if (!bruto) return null
  try {
    const s = JSON.parse(bruto) as { token?: unknown; pin?: unknown }
    return typeof s.token === 'string' && s.token ? { token: s.token, pin: typeof s.pin === 'string' ? s.pin : null } : null
  } catch {
    return null
  }
}

async function segredoDe(q: Queryable, conta: string): Promise<Segredo | null> {
  const { rows } = await q.query<{ segredo: string | null }>('select nofiscal.guias_whatsapp_segredo($1) as segredo', [conta])
  return lerSegredo(rows[0]?.segredo)
}

// ------------------------------------------------------------------ Estado (painel)

export type StatusDoModelo = 'enviando' | 'pendente' | 'aprovado' | 'rejeitado' | 'pausado' | 'desativado' | 'erro'

export type EstadoDoWhatsApp = {
  disponivel: boolean
  app_id: string | null
  config_id: string | null
  versao_sdk: string | null
  versao_cadastro: string | null
  status: 'desconectado' | 'conectado' | 'erro'
  numero: string | null
  nome: string | null
  coexistencia: boolean
  erro: string | null
  modelos: { nome: string; status: StatusDoModelo; motivo: string | null }[]
  /** As guias já saem por este número (os três modelos aprovados). */
  em_uso: boolean
}

export async function estadoDoWhatsApp(q: Queryable, conta: string, config: ConfigDoProprio | null): Promise<EstadoDoWhatsApp> {
  const { rows } = await q.query<{ status: EstadoDoWhatsApp['status']; numero_exibido: string | null; nome_verificado: string | null; coexistencia: boolean; erro: string | null }>(
    'select status, numero_exibido, nome_verificado, coexistencia, erro from nofiscal.guia_whatsapp where escritorio_tenant_id = $1',
    [conta],
  )
  const { rows: modelos } = await q.query<{ nome: string; status: StatusDoModelo; motivo: string | null }>(
    'select nome, status, motivo from nofiscal.guia_whatsapp_modelos where escritorio_tenant_id = $1 order by nome',
    [conta],
  )
  const w = rows[0]
  const conectado = w?.status === 'conectado'
  return {
    disponivel: config !== null,
    app_id: config?.appId ?? null,
    config_id: config?.configId ?? null,
    versao_sdk: config?.versaoSdk ?? null,
    versao_cadastro: config?.versaoCadastro ?? null,
    status: w?.status ?? 'desconectado',
    numero: conectado ? w.numero_exibido : null,
    nome: conectado ? w.nome_verificado : null,
    coexistencia: conectado ? w.coexistencia : false,
    erro: w?.status === 'erro' ? w.erro : null,
    modelos: conectado ? modelos : [],
    em_uso: conectado && NOMES_DOS_MODELOS.every((n) => modelos.some((m) => m.nome === n && m.status === 'aprovado')),
  }
}

// ------------------------------------------------------------------ Conectar

export type EntradaDoCadastro = {
  code: string
  wabaId: string | null
  phoneNumberId: string | null
  businessId: string | null
  /** `FINISH` ou `FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING` (coexistência), do evento `WA_EMBEDDED_SIGNUP`. */
  evento: string | null
}

/** Lê o corpo do painel: `code` do FB.login e os dados do evento `message` (v4 manda `waba_id`; v5, `messaging_account_ids`). */
export function entradaDoCadastro(corpo: Record<string, unknown>): EntradaDoCadastro | null {
  const code = typeof corpo.code === 'string' ? corpo.code.trim() : ''
  if (!code || code.length > 2000 || /\s/.test(code)) return null
  const dados = (typeof corpo.dados === 'object' && corpo.dados !== null ? corpo.dados : {}) as Record<string, unknown>
  const digitos = (v: unknown) => (typeof v === 'string' && DIGITOS.test(v) ? v : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : null)
  const contas = Array.isArray(dados.messaging_account_ids) ? dados.messaging_account_ids : Array.isArray(dados.waba_ids) ? dados.waba_ids : []
  const evento = typeof corpo.evento === 'string' && /^[A-Z_]{1,60}$/.test(corpo.evento) ? corpo.evento : null
  return {
    code,
    wabaId: digitos(dados.waba_id) ?? digitos(contas[0]),
    phoneNumberId: digitos(dados.phone_number_id),
    businessId: digitos(dados.business_id),
    evento,
  }
}

/** Texto para o escritório a partir do erro da Meta (sem o token; o detalhe técnico vai só para a tela). */
export function mensagemDoErro(error: unknown, etapa: 'codigo' | 'numero' | 'assinar' | 'registrar'): string {
  if (error instanceof MetaErro) {
    if (etapa === 'codigo') return 'O cadastro na Meta expirou ou já foi usado. Clique em "Conectar com o Facebook" de novo.'
    if (error.codigo === 133016) return 'O número passou do limite de registros da Meta (10 em 72 horas). Tente de novo mais tarde.'
    if (error.codigo === 133005 || error.codigo === 133006) {
      return 'Este número tem confirmação em duas etapas com outro PIN. Desligue a confirmação em duas etapas no WhatsApp Manager e conecte de novo.'
    }
    if (error.codigo === 190 || error.status === 401) return 'A Meta não aceitou a permissão. Conecte de novo e aceite todas as permissões pedidas.'
    return `A Meta recusou a conexão${error.detalhe ? `: ${error.detalhe}` : '.'}`
  }
  return 'Não deu para falar com a Meta agora. Tente de novo em alguns minutos.'
}

export type ConectarDeps = { db: Db; userId: string; conta: string; proprio: ProprioDeps; agora: Date }

async function gravarErro(d: ConectarDeps, mensagem: string): Promise<void> {
  await comPosse(d.db, d.userId, (q) =>
    q.query(
      `insert into nofiscal.guia_whatsapp (escritorio_tenant_id, status, erro) values ($1, 'erro', $2)
       on conflict (escritorio_tenant_id) do update set status = 'erro', erro = excluded.erro, updated_at = now()
        where nofiscal.guia_whatsapp.status <> 'conectado'`,
      [d.conta, mensagem.slice(0, 500)],
    ),
  )
}

export async function conectarWhatsApp(d: ConectarDeps, e: EntradaDoCadastro): Promise<{ ok: true } | { ok: false; mensagem: string }> {
  const { meta, config } = d.proprio
  const falhar = async (mensagem: string, error?: unknown) => {
    logEvent('guias.whatsapp_conexao_falhou', {
      conta: d.conta,
      error_name: error instanceof Error ? error.name : 'recusa',
      codigo: error instanceof MetaErro ? error.codigo : null,
    })
    await gravarErro(d, mensagem)
    return { ok: false as const, mensagem }
  }

  let token: string
  try {
    token = await meta.trocarCodigo(e.code)
  } catch (error) {
    return falhar(mensagemDoErro(error, 'codigo'), error)
  }

  // O número: o do evento, se for do WABA; sem ele (v4 na coexistência), o mais recente do WABA.
  let numero: { id: string; numero: string | null; nome: string | null; coexistencia: boolean }
  const wabaId = e.wabaId
  if (!wabaId) return falhar('A Meta não informou a conta do WhatsApp. Conecte de novo e conclua até o fim.')
  try {
    const doWaba = await meta.numeros(token, wabaId)
    const escolhido = e.phoneNumberId ? doWaba.find((n) => n.id === e.phoneNumberId) : doWaba[0]
    if (!escolhido) return falhar('Não achei o número escolhido nesta conta do WhatsApp. Conecte de novo e escolha o número.')
    const info = await meta.numero(token, escolhido.id)
    numero = { ...escolhido, ...info, coexistencia: info.coexistencia || e.evento === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' }
  } catch (error) {
    return falhar(mensagemDoErro(error, 'numero'), error)
  }

  if (config.numeroDoNo && numero.id === config.numeroDoNo) return falhar('Este é o número do nó.fiscal. Conecte o número do seu escritório.')
  const { rows: dono } = await d.db.query<{ conta: string }>(
    `select escritorio_tenant_id as conta from nofiscal.guia_whatsapp where phone_number_id = $1 and status = 'conectado' and escritorio_tenant_id <> $2`,
    [numero.id, d.conta],
  )
  if (dono.length) return falhar('Este número já está conectado a outra conta do nó.fiscal.')

  try {
    await meta.assinar(token, wabaId)
  } catch (error) {
    return falhar(mensagemDoErro(error, 'assinar'), error)
  }

  // Coexistência: o número segue registrado no app do celular, sem /register.
  let pin: string | null = null
  if (!numero.coexistencia) {
    pin = String(randomInt(0, 1_000_000)).padStart(6, '0')
    try {
      await meta.registrar(token, numero.id, pin)
    } catch (error) {
      return falhar(mensagemDoErro(error, 'registrar'), error)
    }
  }

  await comPosse(d.db, d.userId, async (q) => {
    await q.query('select nofiscal.guias_whatsapp_gravar_segredo($1, $2)', [d.conta, JSON.stringify({ token, pin })])
    await q.query(
      `update nofiscal.guia_whatsapp
          set status = 'conectado', waba_id = $2, phone_number_id = $3, business_id = $4, numero_exibido = $5, nome_verificado = $6,
              coexistencia = $7, erro = null, conectado_em = $8, modelos_conferidos_em = null, updated_at = now()
        where escritorio_tenant_id = $1`,
      [d.conta, wabaId, numero.id, e.businessId, numero.numero?.slice(0, 40) ?? null, numero.nome?.slice(0, 200) ?? null, numero.coexistencia, d.agora],
    )
    // Um número novo começa os modelos do zero (os do WABA anterior não valem para este).
    await q.query('delete from nofiscal.guia_whatsapp_modelos where escritorio_tenant_id = $1', [d.conta])
  })
  logEvent('guias.whatsapp_conectado', { conta: d.conta, coexistencia: numero.coexistencia })

  // Os modelos: falha aqui não desfaz a conexão; o worker tenta de novo e, até lá, as guias saem pelo nó.fiscal.
  try {
    await submeterModelos({ db: d.db, meta, userId: d.userId }, d.conta, token, wabaId)
  } catch (error) {
    logEvent('guias.whatsapp_modelos_falharam', { conta: d.conta, error_name: error instanceof Error ? error.name : 'unknown' })
  }
  return { ok: true }
}

export async function desconectarWhatsApp(d: { db: Db; userId: string; conta: string; meta: CadastroMeta | null }): Promise<void> {
  const linha = await comPosse(d.db, d.userId, async (q) => {
    const { rows } = await q.query<{ waba_id: string | null }>('select waba_id from nofiscal.guia_whatsapp where escritorio_tenant_id = $1', [d.conta])
    return { waba: rows[0]?.waba_id ?? null, segredo: await segredoDe(q, d.conta) }
  })
  // Desliga os webhooks do app neste WABA; se a Meta falhar, a desconexão vale do mesmo jeito (o envio já para aqui).
  if (d.meta && linha.waba && linha.segredo) {
    await d.meta.desassinar(linha.segredo.token, linha.waba).catch((error: unknown) =>
      logEvent('guias.whatsapp_desassinar_falhou', { conta: d.conta, error_name: error instanceof Error ? error.name : 'unknown' }),
    )
  }
  await comPosse(d.db, d.userId, async (q) => {
    await q.query('select nofiscal.guias_whatsapp_apagar_segredo($1)', [d.conta])
    await q.query(`update nofiscal.guia_whatsapp set status = 'desconectado', erro = null, updated_at = now() where escritorio_tenant_id = $1`, [d.conta])
    await q.query('delete from nofiscal.guia_whatsapp_modelos where escritorio_tenant_id = $1', [d.conta])
  })
  logEvent('guias.whatsapp_desconectado', { conta: d.conta })
}

// ------------------------------------------------------------------ Modelos no WABA do escritório

const STATUS_DA_META: Record<string, StatusDoModelo> = {
  APPROVED: 'aprovado', PENDING: 'pendente', IN_APPEAL: 'pendente', REJECTED: 'rejeitado', PAUSED: 'pausado',
  DISABLED: 'desativado', LIMIT_EXCEEDED: 'erro', ARCHIVED: 'desativado', DELETED: 'desativado', PENDING_DELETION: 'desativado',
}
export const statusDoModelo = (meta: string | null | undefined): StatusDoModelo => STATUS_DA_META[(meta ?? '').toUpperCase()] ?? 'pendente'

/** O nome já existe naquele WABA (a Meta recusa com 100/2388023 ou 2388024): vale o que já está lá. */
const jaExiste = (error: unknown) =>
  error instanceof MetaErro && (error.subcodigo === 2388023 || error.subcodigo === 2388024 || /already exists|já existe/i.test(error.detalhe ?? ''))

type ModelosDeps = { db: Db; meta: CadastroMeta; userId?: string | null }

const naPosse = <T>(d: ModelosDeps, trabalho: (q: Queryable) => Promise<T>): Promise<T> =>
  d.userId ? comPosse(d.db, d.userId, trabalho) : trabalho(d.db)

async function gravarModelo(q: Queryable, conta: string, nome: string, status: StatusDoModelo, modeloId: string | null, motivo: string | null) {
  await q.query(
    `insert into nofiscal.guia_whatsapp_modelos (escritorio_tenant_id, nome, status, modelo_id, motivo) values ($1, $2, $3, $4, $5)
     on conflict (escritorio_tenant_id, nome) do update
       set status = excluded.status, modelo_id = coalesce(excluded.modelo_id, nofiscal.guia_whatsapp_modelos.modelo_id),
           motivo = excluded.motivo, updated_at = now()`,
    [conta, nome, status, modeloId, motivo?.slice(0, 500) ?? null],
  )
}

/** Submete os modelos que faltam (ou que deram erro) e confere a situação de todos na Meta. */
export async function submeterModelos(d: ModelosDeps, conta: string, token: string, wabaId: string, ja: { nome: string; status: StatusDoModelo }[] = []) {
  let naMeta = await d.meta.modelos(token, wabaId).catch(() => [])
  let handle: string | null = null
  for (const nome of NOMES_DOS_MODELOS) {
    const existente = naMeta.find((m) => m.nome === nome && m.idioma === 'pt_BR')
    if (existente) continue
    const local = ja.find((m) => m.nome === nome)
    if (local && local.status !== 'erro' && local.status !== 'enviando') continue
    const modelo = MODELOS[nome]
    try {
      if (modelo.cabecalhoDocumento) handle ??= await d.meta.subirExemplo(token, pdfDeExemplo(), 'guia-exemplo.pdf')
      await naPosse(d, (q) => gravarModelo(q, conta, nome, 'enviando', null, null))
      const r = await d.meta.criarModelo(token, wabaId, modeloParaMeta(modelo, handle ?? undefined))
      await naPosse(d, (q) => gravarModelo(q, conta, nome, statusDoModelo(r.status), r.id, null))
    } catch (error) {
      if (jaExiste(error)) {
        await naPosse(d, (q) => gravarModelo(q, conta, nome, 'pendente', null, null))
        continue
      }
      const motivo = error instanceof MetaErro ? (error.detalhe ?? error.message) : 'falha ao submeter'
      await naPosse(d, (q) => gravarModelo(q, conta, nome, 'erro', null, motivo))
      logEvent('guias.whatsapp_modelo_falhou', { conta, modelo: nome, codigo: error instanceof MetaErro ? error.codigo : null })
    }
  }
  naMeta = await d.meta.modelos(token, wabaId).catch(() => naMeta)
  for (const m of naMeta) {
    if (!NOMES_DOS_MODELOS.includes(m.nome as ModeloDeGuia['nome']) || m.idioma !== 'pt_BR') continue
    await naPosse(d, (q) => gravarModelo(q, conta, m.nome, statusDoModelo(m.status), m.id || null, m.motivo))
  }
  await naPosse(d, (q) => q.query('update nofiscal.guia_whatsapp set modelos_conferidos_em = now() where escritorio_tenant_id = $1', [conta]))
}

/**
 * Passo do worker: confere na Meta os modelos ainda não aprovados (e submete de novo os que deram erro), no máximo a cada
 * 10 minutos por escritório, e apaga as conversas do número do escritório com mais de 90 dias.
 */
export async function sincronizarWhatsAppProprio(d: { db: Db; meta: CadastroMeta; now?: () => Date }, limite = 10): Promise<number> {
  const agora = (d.now ?? (() => new Date()))()
  await d.db.query(`delete from nofiscal.guia_whatsapp_mensagens where created_at < $1::timestamptz - make_interval(days => $2)`, [agora, RETENCAO_DIAS])
  const { rows } = await d.db.query<{ conta: string; waba_id: string }>(
    `select w.escritorio_tenant_id as conta, w.waba_id
       from nofiscal.guia_whatsapp w
      where w.status = 'conectado' and w.waba_id is not null
        and (w.modelos_conferidos_em is null or w.modelos_conferidos_em < $1::timestamptz - make_interval(secs => $2))
        and (select count(*) from nofiscal.guia_whatsapp_modelos m
              where m.escritorio_tenant_id = w.escritorio_tenant_id and m.status = 'aprovado') < $3
      order by w.modelos_conferidos_em nulls first
      limit $4`,
    [agora, INTERVALO_DE_CONFERENCIA_MS / 1000, NOMES_DOS_MODELOS.length, limite],
  )
  let n = 0
  for (const r of rows) {
    try {
      const segredo = await segredoDe(d.db, r.conta)
      if (!segredo) continue
      const { rows: ja } = await d.db.query<{ nome: string; status: StatusDoModelo }>(
        'select nome, status from nofiscal.guia_whatsapp_modelos where escritorio_tenant_id = $1',
        [r.conta],
      )
      await submeterModelos({ db: d.db, meta: d.meta }, r.conta, segredo.token, r.waba_id, ja)
      n++
    } catch (error) {
      logEvent('guias.whatsapp_sincronizar_falhou', { conta: r.conta, error_name: error instanceof Error ? error.name : 'unknown' })
    }
  }
  return n
}

// ------------------------------------------------------------------ Envio pelo número do escritório

const ate = (t: string | null | undefined, n: number) => (t == null ? null : t.slice(0, n))
const e164 = (endereco: string) => `+${endereco.replace(/\D/g, '')}`

function textoDoErro(error: unknown): string {
  if (error instanceof WhatsAppHttpError) return [`HTTP ${error.status}`, error.codigo, error.detalhe].filter((p) => p !== null && p !== '').join(' · ')
  return error instanceof Error ? error.name : 'falha'
}

/** Cada envio pelo número do escritório fica na central do escritório (com o wamid, para as marcas de entregue e lida). */
export function gravadoNoEscritorio(canal: EnviaWhatsApp & { subirMidia(anexo: AnexoEmail): Promise<string> }, db: Queryable, conta: string, phoneNumberId: string): CanalWhatsAppGuias {
  async function gravar(para: string, envio: { tipo: string; texto: string | null; arquivo: string | null }, enviar: () => Promise<Enviada | void>) {
    let r: Enviada | void
    try {
      r = await enviar()
    } catch (error) {
      await db
        .query(
          `insert into nofiscal.guia_whatsapp_mensagens (escritorio_tenant_id, phone_number_id, contato_e164, direcao, tipo, texto, arquivo, status, erro)
           values ($1, $2, $3, 'saida', $4, $5, $6, 'falhou', $7)`,
          [conta, phoneNumberId, e164(para), envio.tipo, ate(envio.texto, 8000), ate(envio.arquivo, 300), ate(textoDoErro(error), 500)],
        )
        .catch(() => logEvent('guias.whatsapp_mensagem_nao_gravada', { direcao: 'saida' }))
      throw error
    }
    await db
      .query(
        `insert into nofiscal.guia_whatsapp_mensagens (escritorio_tenant_id, phone_number_id, contato_e164, direcao, tipo, texto, arquivo, wamid, status)
         values ($1, $2, $3, 'saida', $4, $5, $6, $7, 'enviada')
         on conflict (wamid) do update set tipo = excluded.tipo, texto = excluded.texto, arquivo = excluded.arquivo`,
        [conta, phoneNumberId, e164(para), envio.tipo, ate(envio.texto, 8000), ate(envio.arquivo, 300), r?.wamid ?? null],
      )
      .catch(() => logEvent('guias.whatsapp_mensagem_nao_gravada', { direcao: 'saida' }))
    return r
  }
  return {
    enviarTexto: (para, texto) => gravar(para, { tipo: 'text', texto, arquivo: null }, () => canal.enviarTexto(para, texto)),
    enviarDocumento: (para, anexo, legenda) => gravar(para, { tipo: 'document', texto: legenda, arquivo: anexo.nome }, () => canal.enviarDocumento(para, anexo, legenda)),
    enviarModelo: (para, nome, parametros, extras) =>
      gravar(para, { tipo: 'template', texto: [nome, ...parametros].join(' · '), arquivo: extras?.documento?.nome ?? null }, () =>
        canal.enviarModelo(para, nome, parametros, extras),
      ),
    subirMidia: (anexo) => canal.subirMidia(anexo),
  }
}

export type RemetenteProprio = { canal: CanalWhatsAppGuias; phoneNumberId: string }

/**
 * O número do escritório para as guias, quando ele está conectado e (com `exigirModelos`) os três modelos estão
 * aprovados no WABA dele. `null` = segue pelo número do nó.fiscal.
 */
export async function remetenteDoEscritorio(
  db: Queryable,
  conta: string,
  opcoes: { graphUrl?: string; fetch?: typeof fetch; exigirModelos?: boolean } = {},
): Promise<RemetenteProprio | null> {
  const { rows } = await db.query<{ phone_number_id: string; segredo: string | null; aprovados: string }>(
    `select w.phone_number_id, nofiscal.guias_whatsapp_segredo(w.escritorio_tenant_id) as segredo,
            (select count(*) from nofiscal.guia_whatsapp_modelos m where m.escritorio_tenant_id = w.escritorio_tenant_id and m.status = 'aprovado')::text as aprovados
       from nofiscal.guia_whatsapp w
      where w.escritorio_tenant_id = $1 and w.status = 'conectado' and w.phone_number_id is not null`,
    [conta],
  )
  const r = rows[0]
  if (!r) return null
  if ((opcoes.exigirModelos ?? true) && Number(r.aprovados) < NOMES_DOS_MODELOS.length) return null
  const segredo = lerSegredo(r.segredo)
  if (!segredo) return null
  const cru = whatsappCloud({ token: segredo.token, phoneNumberId: r.phone_number_id, graphUrl: opcoes.graphUrl, fetch: opcoes.fetch })
  return { canal: gravadoNoEscritorio(cru, db, conta, r.phone_number_id), phoneNumberId: r.phone_number_id }
}

// ------------------------------------------------------------------ Webhook: notificações dos números de escritório

export type NumeroDeEscritorio = { conta: string; phoneNumberId: string; coexistencia: boolean }

/** Quais destes `phone_number_id` são de escritórios conectados. */
export async function escritoriosDosNumeros(db: Queryable, numeros: string[]): Promise<Map<string, NumeroDeEscritorio>> {
  const validos = numeros.filter((n) => DIGITOS.test(n))
  if (!validos.length) return new Map()
  const { rows } = await db.query<{ conta: string; phone_number_id: string; coexistencia: boolean }>(
    `select escritorio_tenant_id as conta, phone_number_id, coexistencia from nofiscal.guia_whatsapp
      where status = 'conectado' and phone_number_id = any($1::text[])`,
    [validos],
  )
  return new Map(rows.map((r) => [r.phone_number_id, { conta: r.conta, phoneNumberId: r.phone_number_id, coexistencia: r.coexistencia }]))
}

export type NoNumeroDoEscritorioDeps = {
  db: Queryable
  email: EnviaEmail | null
  storage: ArmazemDeGuias | null
  graphUrl?: string
  fetch?: typeof fetch
  now?: () => Date
}

/** A resposta volta para o endereço exato que a Meta mandou (o número pode chegar sem o 9). */
function noEnderecoRecebido(whatsapp: EnviaWhatsApp, msg: MensagemRecebida): EnviaWhatsApp {
  const original = msg.enderecoRecebido
  if (!original || original === msg.de) return whatsapp
  const para = (destino: string) => (destino === msg.de ? original : destino)
  return {
    enviarTexto: (destino, texto) => whatsapp.enviarTexto(para(destino), texto),
    enviarDocumento: (destino, anexo, legenda) => whatsapp.enviarDocumento(para(destino), anexo, legenda),
    enviarModelo: (destino, nome, parametros, extras) => whatsapp.enviarModelo(para(destino), nome, parametros, extras),
  }
}

const ORDEM: Record<string, number> = { enviada: 1, entregue: 2, lida: 3, falhou: 4 }

/**
 * Mensagens e marcas de um número de escritório: entram na central do escritório (uma vez por wamid), as marcas
 * atualizam os envios de guia, e as respostas dos clientes seguem o fluxo das guias daquele escritório, respondidas
 * pelo próprio número dele. Nada aqui chama a conversa do agente fiscal.
 */
export async function tratarNoNumeroDoEscritorio(
  deps: NoNumeroDoEscritorioDeps,
  numero: NumeroDeEscritorio,
  mensagens: MensagemRecebida[],
  marcas: MarcaDeEnvio[],
): Promise<void> {
  if (marcas.length) {
    await marcarEnviosDeGuia(deps.db, marcas)
    for (const m of marcas) {
      await deps.db.query(
        `update nofiscal.guia_whatsapp_mensagens
            set status = $2, erro = coalesce($3, erro), updated_at = now()
          where wamid = $1 and escritorio_tenant_id = $4
            and coalesce(case status when 'enviada' then 1 when 'entregue' then 2 when 'lida' then 3 when 'falhou' then 4 end, 0) < $5`,
        [m.wamid, m.status, ate(m.erro, 500), numero.conta, ORDEM[m.status]],
      )
    }
  }
  if (!mensagens.length) return
  const remetente = await remetenteDoEscritorio(deps.db, numero.conta, { graphUrl: deps.graphUrl, fetch: deps.fetch, exigirModelos: false })
  for (const msg of mensagens) {
    const { rows } = await deps.db.query<{ id: string }>(
      `insert into nofiscal.guia_whatsapp_mensagens (escritorio_tenant_id, phone_number_id, contato_e164, direcao, tipo, texto, arquivo, wamid)
       values ($1, $2, $3, 'entrada', $4, $5, $6, $7)
       on conflict (wamid) do nothing
       returning id`,
      [numero.conta, numero.phoneNumberId, msg.de, ate(msg.tipo, 40), ate(msg.texto ?? msg.botao?.texto ?? null, 8000), ate(msg.arquivo?.nome, 300), msg.id],
    )
    // Reentrega da Meta: a mensagem já foi tratada.
    if (!rows.length) continue
    if (!remetente) {
      logEvent('guias.whatsapp_sem_segredo', { conta: numero.conta })
      continue
    }
    try {
      await tratarRespostaDeGuia(
        {
          db: deps.db,
          whatsapp: noEnderecoRecebido(remetente.canal, msg),
          email: deps.email,
          storage: deps.storage,
          now: deps.now,
          escritorio: numero.conta,
          noNumeroDoEscritorio: { coexistencia: numero.coexistencia },
        },
        msg,
      )
    } catch (error) {
      logEvent('guias.resposta_falhou', { message_id: msg.id, error_name: error instanceof Error ? error.name : 'unknown' })
    }
  }
}

// ------------------------------------------------------------------ Webhook: eventos da conta (modelos, desconexão)

export type EventosDaConta = {
  modelos: { wabaId: string; nome: string; idioma: string; status: StatusDoModelo; motivo: string | null; modeloId: string | null }[]
  /** WABAs que o escritório tirou do app (`account_update` › `PARTNER_REMOVED`). */
  removidos: string[]
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : null)
const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null)

/** `message_template_status_update` e `account_update` (PARTNER_REMOVED), com o WABA em `entry[].id`. */
export function eventosDaConta(corpo: unknown): EventosDaConta {
  const ev: EventosDaConta = { modelos: [], removidos: [] }
  const raiz = obj(corpo)
  if (!raiz || raiz.object !== 'whatsapp_business_account') return ev
  for (const entrada of lista(raiz.entry)) {
    const wabaDaEntrada = str(obj(entrada)?.id)
    for (const mudanca of lista(obj(entrada)?.changes)) {
      const campo = str(obj(mudanca)?.field)
      const v = obj(obj(mudanca)?.value)
      if (!v) continue
      if (campo === 'message_template_status_update' && wabaDaEntrada) {
        const nome = str(v.message_template_name)
        if (!nome) continue
        const rejeicao = obj(v.rejection_info)
        const motivo = str(rejeicao?.reason) ?? (str(v.reason) && str(v.reason) !== 'NONE' ? str(v.reason) : null)
        ev.modelos.push({
          wabaId: wabaDaEntrada, nome, idioma: str(v.message_template_language) ?? 'pt_BR', status: statusDoModelo(str(v.event)),
          motivo, modeloId: str(v.message_template_id),
        })
      } else if (campo === 'account_update' && str(v.event) === 'PARTNER_REMOVED') {
        const waba = str(obj(v.waba_info)?.waba_id) ?? wabaDaEntrada
        if (waba) ev.removidos.push(waba)
      }
    }
  }
  return ev
}

export async function aplicarEventosDaConta(db: Queryable, ev: EventosDaConta): Promise<void> {
  for (const m of ev.modelos) {
    if (!NOMES_DOS_MODELOS.includes(m.nome as ModeloDeGuia['nome']) || m.idioma !== 'pt_BR') continue
    await db.query(
      `update nofiscal.guia_whatsapp_modelos x
          set status = $3, motivo = $4, modelo_id = coalesce($5, x.modelo_id), updated_at = now()
         from nofiscal.guia_whatsapp w
        where w.escritorio_tenant_id = x.escritorio_tenant_id and w.status = 'conectado' and w.waba_id = $1 and x.nome = $2`,
      [m.wabaId, m.nome, m.status, ate(m.motivo, 500), m.modeloId],
    )
  }
  for (const waba of ev.removidos) {
    const { rows } = await db.query<{ conta: string }>(
      `update nofiscal.guia_whatsapp set status = 'desconectado', erro = null, updated_at = now()
        where waba_id = $1 and status = 'conectado' returning escritorio_tenant_id as conta`,
      [waba],
    )
    for (const r of rows) {
      await db.query('select nofiscal.guias_whatsapp_apagar_segredo($1)', [r.conta])
      await db.query('delete from nofiscal.guia_whatsapp_modelos where escritorio_tenant_id = $1', [r.conta])
      logEvent('guias.whatsapp_removido_pelo_escritorio', { conta: r.conta })
    }
  }
}
