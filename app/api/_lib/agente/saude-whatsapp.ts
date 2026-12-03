// Alerta de robô fora do ar (Lucca, 03/12/2026). Naquele dia a Meta bloqueou a conta de desenvolvedor do
// admin do app nó.agentes por "atividade incomum" e, de 12:59 a 17:51, todo envio falhou com
// "HTTP 400 · 200 · API access blocked" e nenhuma mensagem entrou; ninguém da nó soube até um cliente
// reclamar. Esta tarefa do worker (a cada minuto, pelo pg_cron) olha a central de conversas
// (`nofiscal.fiscal_messages`) e avisa por e-mail (Resend, para `FISCAL_ALERTA_EMAIL`), um canal que não
// depende do WhatsApp do robô:
//
// - Envio fora: desde o último envio que saiu, (a) uma falha de bloqueio ou token da Meta (códigos 190, 200,
//   10, 368, 131031, ou HTTP 401/403), na hora; (b) as 3 últimas falhas com o mesmo erro, em 2 números ou
//   mais; ou (c) 3 falhas ou mais nos últimos 15 min, em 2 números ou mais, sem nenhum envio que saiu. Falha
//   que é do destinatário (número sem WhatsApp, janela de 24 h, limite de marketing) não conta.
// - Entrada parada: em horário comercial (seg a sex, 8h às 18h de Brasília), 90 min sem nenhuma mensagem
//   recebida enquanto o painel emitiu 3 notas ou mais no mesmo período, num robô que recebeu mensagem nos
//   últimos 7 dias.
//
// Um e-mail por incidente e outro quando ele fecha. O incidente aberto é a chave
// `whatsapp_fora:<canal>:<desde>` em `nofiscal.fiscal_agent_once`; o fechamento, `whatsapp_voltou:<canal>:<desde>`.
// Fecha só com prova: um envio que saiu depois do início (envio) ou uma mensagem recebida (entrada). Sem
// atividade, o incidente continua aberto. Se o e-mail não sai, a chave é desfeita e a rodada seguinte tenta
// de novo. Com o incidente de envio aberto, as falhas de envio do período não viram também um e-mail por
// minuto nos alertas da central (ficam marcadas como avisadas; a contagem vai no e-mail de "voltou").
import { createHash } from 'node:crypto'
import type { Queryable } from '../db.js'
import { logEvent, type LogFields } from '../log.js'
import { emailSaiu, type EnviaEmail } from './canais.js'
import { URL_DA_CENTRAL } from './central.js'
import { desmarcar, marcarUmaVez } from './uma-vez.js'
import { FUSO } from './tempo.js'

export const JANELA_MS = 15 * 60_000
export const FALHAS_SEGUIDAS = 3
export const NUMEROS_DISTINTOS = 2
export const AMOSTRA = 50
export const SILENCIO_MS = 90 * 60_000
export const EMISSOES_NO_SILENCIO = 3
export const ROBO_EM_USO_MS = 7 * 24 * 3600_000
export const HORARIO_COMERCIAL = { inicio: 8, fim: 18 }

/** Bloqueio da conta, do app ou do token na Meta: alerta na primeira falha. */
export const CODIGOS_CRITICOS = new Set([190, 200, 10, 368, 131031])
/** Falha que é do destinatário, não do robô: número sem WhatsApp, fora da janela de 24 h, limite ou recusa de marketing. */
export const CODIGOS_DO_DESTINATARIO = new Set([131026, 131047, 131049, 131050, 130472, 470])

const SUCESSOS = ['enviada', 'entregue', 'lida']
const PREFIXO_FORA = 'whatsapp_fora:'
const PREFIXO_VOLTOU = 'whatsapp_voltou:'

export type Canal = 'envio' | 'entrada'
export type MotivoDeEnvio = 'bloqueio' | 'falhas_seguidas' | 'falhas_na_janela'
export type Saida = { status: string; erro: string | null; phone_e164: string; created_at: Date }
export type QuedaDeEnvio = { motivo: MotivoDeEnvio; erro: string | null; falhas: number }

// ---------------------------------------------------------------------------------------
// Leitura do erro gravado pela central: "HTTP 400 · 200 · API access blocked" (envio recusado pela
// Cloud API) ou "131047 · Re-engagement message" (marca `failed` que a Meta devolve no webhook).

const partesDoErro = (erro: string | null) => (erro ?? '').split(' · ').map((parte) => parte.trim())

export function httpDoErro(erro: string | null): number | null {
  const m = /^HTTP (\d{3})$/.exec(partesDoErro(erro)[0] ?? '')
  return m ? Number(m[1]) : null
}

export function codigoDaMeta(erro: string | null): number | null {
  const partes = partesDoErro(erro)
  const candidato = httpDoErro(erro) !== null ? partes[1] : partes[0]
  return candidato && /^\d+$/.test(candidato) ? Number(candidato) : null
}

export function erroCritico(erro: string | null): boolean {
  const codigo = codigoDaMeta(erro)
  if (codigo !== null && CODIGOS_CRITICOS.has(codigo)) return true
  const http = httpDoErro(erro)
  return http === 401 || http === 403
}

export function erroDoDestinatario(erro: string | null): boolean {
  const codigo = codigoDaMeta(erro)
  return codigo !== null && CODIGOS_DO_DESTINATARIO.has(codigo)
}

// ---------------------------------------------------------------------------------------
// Decisão (pura): as saídas mais recentes, da mais nova para a mais velha.

export function avaliarEnvios(saidas: Saida[], agora: Date): QuedaDeEnvio | null {
  // As falhas desde o último envio que saiu, ignorando as que são do destinatário.
  const trecho: Saida[] = []
  for (const s of saidas) {
    if (s.status === 'falhou' && erroDoDestinatario(s.erro)) continue
    if (s.status !== 'falhou') break
    trecho.push(s)
  }
  if (!trecho.length) return null
  const numeros = (lista: Saida[]) => new Set(lista.map((s) => s.phone_e164)).size

  const critica = trecho.find((s) => erroCritico(s.erro))
  if (critica) return { motivo: 'bloqueio', erro: critica.erro, falhas: trecho.length }

  const ultimas = trecho.slice(0, FALHAS_SEGUIDAS)
  if (ultimas.length === FALHAS_SEGUIDAS && new Set(ultimas.map((s) => s.erro)).size === 1 && numeros(ultimas) >= NUMEROS_DISTINTOS) {
    return { motivo: 'falhas_seguidas', erro: ultimas[0].erro, falhas: trecho.length }
  }

  const naJanela = trecho.filter((s) => agora.getTime() - new Date(s.created_at).getTime() <= JANELA_MS)
  if (naJanela.length >= FALHAS_SEGUIDAS && numeros(naJanela) >= NUMEROS_DISTINTOS) {
    return { motivo: 'falhas_na_janela', erro: naJanela[0].erro, falhas: trecho.length }
  }
  return null
}

const DIAS_UTEIS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])

/** Seg a sex, das 8h às 18h de Brasília. Feriado não entra: no máximo um alerta a mais. */
export function horarioComercial(instante: Date): boolean {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: FUSO, weekday: 'short', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(instante)
      .map((p) => [p.type, p.value]),
  )
  const hora = Number(partes.hour)
  return DIAS_UTEIS.has(partes.weekday) && hora >= HORARIO_COMERCIAL.inicio && hora < HORARIO_COMERCIAL.fim
}

/** Entrada parada: silêncio longo num robô em uso, enquanto o painel trabalha. */
export function avaliarEntrada(ultimaEntrada: Date | null, emissoesNoPainel: number, agora: Date): boolean {
  if (!ultimaEntrada || !horarioComercial(agora)) return false
  const silencio = agora.getTime() - new Date(ultimaEntrada).getTime()
  return silencio >= SILENCIO_MS && silencio <= ROBO_EM_USO_MS && emissoesNoPainel >= EMISSOES_NO_SILENCIO
}

// ---------------------------------------------------------------------------------------
// Banco. `tenantIds` só nos testes (o banco local é compartilhado): em produção a checagem é do número inteiro.

type Escopo = { tenantIds: string[] | null }

const filtroDeTenant = (coluna: string, parametro: number) => `($${parametro}::uuid[] is null or ${coluna} = any($${parametro}::uuid[]))`

// Código da Meta dentro do erro gravado, em SQL (o mesmo que `codigoDaMeta`).
const CODIGO_SQL = `(case when m.erro ~ '^HTTP [0-9]{3} · ' then split_part(m.erro, ' · ', 2) else split_part(m.erro, ' · ', 1) end)`
const NAO_E_DO_DESTINATARIO = `not (m.status = 'falhou' and coalesce(${CODIGO_SQL}, '') = any($3::text[]))`
const codigosDoDestinatario = () => [...CODIGOS_DO_DESTINATARIO].map(String)

async function saidasRecentes(db: Queryable, agora: Date, escopo: Escopo): Promise<Saida[]> {
  const { rows } = await db.query<Saida>(
    `select m.status, m.erro, m.phone_e164, m.created_at
       from nofiscal.fiscal_messages m
      where m.direcao = 'saida' and m.status is not null and m.created_at <= $1 and ${filtroDeTenant('m.tenant_id', 2)}
      order by m.created_at desc, m.id desc
      limit ${AMOSTRA}`,
    [agora, escopo.tenantIds],
  )
  return rows
}

/** Início do trecho de falhas: a primeira falha (que não é do destinatário) depois do último envio que saiu. */
async function inicioDasFalhas(db: Queryable, agora: Date, escopo: Escopo): Promise<{ desde: Date; falhas: number }> {
  const { rows } = await db.query<{ desde: Date; falhas: string }>(
    `with ultimo as (
       select max(m.created_at) as em from nofiscal.fiscal_messages m
        where m.direcao = 'saida' and m.status = any($4::text[]) and m.created_at <= $1 and ${filtroDeTenant('m.tenant_id', 2)}
     )
     select min(m.created_at) as desde, count(*) as falhas
       from nofiscal.fiscal_messages m, ultimo
      where m.direcao = 'saida' and m.status = 'falhou' and ${NAO_E_DO_DESTINATARIO}
        and m.created_at > coalesce(ultimo.em, '-infinity'::timestamptz) and m.created_at <= $1
        and ${filtroDeTenant('m.tenant_id', 2)}`,
    [agora, escopo.tenantIds, codigosDoDestinatario(), SUCESSOS],
  )
  return { desde: new Date(rows[0].desde), falhas: Number(rows[0].falhas) }
}

async function ultimaEntrada(db: Queryable, agora: Date, escopo: Escopo): Promise<Date | null> {
  const { rows } = await db.query<{ em: Date | null }>(
    `select max(m.created_at) as em from nofiscal.fiscal_messages m
      where m.direcao = 'entrada' and m.created_at <= $1 and ${filtroDeTenant('m.tenant_id', 2)}`,
    [agora, escopo.tenantIds],
  )
  return rows[0]?.em ? new Date(rows[0].em) : null
}

/** NFS-e (`external_id` 'painel:…') e NF-e (`origem` 'painel') pedidas pelo painel desde `desde`. */
async function emissoesNoPainel(db: Queryable, desde: Date, agora: Date, escopo: Escopo): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `select (select count(*) from nofiscal.fiscal_invoices i
              where i.external_id like 'painel:%' and i.created_at > $1 and i.created_at <= $2 and ${filtroDeTenant('i.tenant_id', 3)})
          + (select count(*) from nofiscal.fiscal_nfe n
              where n.origem = 'painel' and n.created_at > $1 and n.created_at <= $2 and ${filtroDeTenant('n.tenant_id', 3)}) as n`,
    [desde, agora, escopo.tenantIds],
  )
  return Number(rows[0]?.n ?? 0)
}

type Incidente = { chave: string; canal: Canal; desde: Date }

async function incidentesAbertos(db: Queryable, escopo: Escopo): Promise<Incidente[]> {
  const { rows } = await db.query<{ chave: string }>(
    `select o.chave from nofiscal.fiscal_agent_once o
      where left(o.chave, ${PREFIXO_FORA.length}) = $1
        and (case when $2::uuid[] is null then o.tenant_id is null else o.tenant_id = any($2::uuid[]) end)
        and not exists (select 1 from nofiscal.fiscal_agent_once v where v.chave = $3 || substr(o.chave, ${PREFIXO_FORA.length + 1}))
      order by o.created_at`,
    [PREFIXO_FORA, escopo.tenantIds, PREFIXO_VOLTOU],
  )
  return rows.flatMap(({ chave }) => {
    const [canal, ...resto] = chave.slice(PREFIXO_FORA.length).split(':')
    const desde = new Date(resto.join(':'))
    return (canal === 'envio' || canal === 'entrada') && !Number.isNaN(desde.getTime()) ? [{ chave, canal, desde }] : []
  })
}

/** A prova de que voltou: o primeiro envio que saiu (ou a primeira mensagem recebida) depois do início. */
async function provaDeQueVoltou(db: Queryable, incidente: Incidente, agora: Date, escopo: Escopo): Promise<Date | null> {
  const { rows } = await db.query<{ em: Date | null }>(
    incidente.canal === 'envio'
      ? `select min(m.created_at) as em from nofiscal.fiscal_messages m
          where m.direcao = 'saida' and m.status = any($4::text[]) and m.created_at > $1 and m.created_at <= $2 and ${filtroDeTenant('m.tenant_id', 3)}`
      : `select min(m.created_at) as em from nofiscal.fiscal_messages m
          where m.direcao = 'entrada' and m.created_at > $1 and m.created_at <= $2 and ${filtroDeTenant('m.tenant_id', 3)}`,
    incidente.canal === 'envio' ? [incidente.desde, agora, escopo.tenantIds, SUCESSOS] : [incidente.desde, agora, escopo.tenantIds],
  )
  return rows[0]?.em ? new Date(rows[0].em) : null
}

async function falhasDoPeriodo(db: Queryable, desde: Date, ate: Date, escopo: Escopo): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `select count(*) as n from nofiscal.fiscal_messages m
      where m.direcao = 'saida' and m.status = 'falhou' and m.created_at >= $1 and m.created_at <= $2 and ${filtroDeTenant('m.tenant_id', 3)}`,
    [desde, ate, escopo.tenantIds],
  )
  return Number(rows[0]?.n ?? 0)
}

/** Com o incidente de envio aberto, as falhas do período já estão cobertas: os alertas da central não as repetem. */
async function silenciarFalhasDoIncidente(db: Queryable, desde: Date, agora: Date, escopo: Escopo): Promise<void> {
  await db.query(
    `update nofiscal.fiscal_messages m set avisado_em = $2
      where m.direcao = 'saida' and m.status = 'falhou' and m.avisado_em is null and m.created_at >= $1 and m.created_at <= $2
        and ${filtroDeTenant('m.tenant_id', 3)}`,
    [desde, agora, escopo.tenantIds],
  )
}

// ---------------------------------------------------------------------------------------
// E-mails. Só o necessário: horários, o erro da Meta (sem dado pessoal) e contagens; nenhum número ou nome.

const horaLocal = (instante: Date) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(instante)

export function duracao(ms: number): string {
  const minutos = Math.max(1, Math.round(ms / 60_000))
  const h = Math.floor(minutos / 60)
  const min = minutos % 60
  return h ? `${h} h${min ? ` ${min} min` : ''}` : `${min} min`
}

const MOTIVO_NO_EMAIL: Record<MotivoDeEnvio, string> = {
  bloqueio: 'erro de bloqueio da conta, do app ou do token na Meta',
  falhas_seguidas: `${FALHAS_SEGUIDAS} falhas seguidas com o mesmo erro, para números diferentes`,
  falhas_na_janela: `${FALHAS_SEGUIDAS} falhas ou mais em ${JANELA_MS / 60_000} min, sem nenhum envio que saiu`,
}

const O_QUE_CONFERIR = [
  'O que conferir:',
  '- developers.facebook.com: o app nó.agentes e a conta de desenvolvedor do admin (aviso de bloqueio ou "atividade incomum").',
  '- business.facebook.com > Gerenciador do WhatsApp: status e qualidade do número do robô.',
  '- Vercel (projeto do app): WHATSAPP_ACCESS_TOKEN. Erro 190 é token expirado ou revogado.',
]

export function emailDeQueda(incidente: { canal: Canal; desde: Date }, detalhe: { queda?: QuedaDeEnvio; falhas?: number; emissoes?: number }) {
  if (incidente.canal === 'envio') {
    const queda = detalhe.queda!
    const codigo = codigoDaMeta(queda.erro)
    return {
      assunto: `URGENTE · nó.fiscal: o WhatsApp do robô parou de enviar (desde ${horaLocal(incidente.desde)})`,
      texto: [
        'O robô do WhatsApp do nó.fiscal não está conseguindo enviar mensagens.',
        '',
        `Desde: ${horaLocal(incidente.desde)} (horário de Brasília)`,
        `Erro da Meta: ${queda.erro ?? 'sem detalhe'}${codigo !== null && CODIGOS_CRITICOS.has(codigo) ? ` (código ${codigo}: bloqueio ou token)` : ''}`,
        `Por que o alerta: ${MOTIVO_NO_EMAIL[queda.motivo]}`,
        `Envios que falharam desde então: ${detalhe.falhas ?? queda.falhas}`,
        '',
        'Se for bloqueio da conta, as mensagens dos clientes também não chegam ao robô.',
        ...O_QUE_CONFERIR,
        '',
        `Os envios que falharam ficam na central de conversas: ${URL_DA_CENTRAL}`,
        'Você recebe outro e-mail quando um envio voltar a sair.',
      ].join('\n'),
    }
  }
  return {
    assunto: `nó.fiscal: nenhuma mensagem chega ao WhatsApp do robô desde ${horaLocal(incidente.desde)}`,
    texto: [
      'Nenhuma mensagem de cliente chegou ao robô do WhatsApp do nó.fiscal num período em que ele costuma receber.',
      '',
      `Última mensagem recebida: ${horaLocal(incidente.desde)} (horário de Brasília)`,
      `Notas emitidas pelo painel nos últimos ${SILENCIO_MS / 60_000} min: ${detalhe.emissoes ?? 0}`,
      '',
      'Pode ser só um período calmo. Se não for, o webhook da Meta parou de chegar ou a conta foi bloqueada.',
      ...O_QUE_CONFERIR,
      '- developers.facebook.com > app nó.agentes > WhatsApp > Configuração: o webhook e a assinatura do campo "messages".',
      '',
      'Você recebe outro e-mail quando uma mensagem voltar a chegar.',
    ].join('\n'),
  }
}

export function emailDeVolta(incidente: { canal: Canal; desde: Date }, voltouEm: Date, falhas: number) {
  const fora = duracao(voltouEm.getTime() - incidente.desde.getTime())
  if (incidente.canal === 'envio') {
    return {
      assunto: `nó.fiscal: o WhatsApp do robô voltou a enviar (ficou ${fora} fora)`,
      texto: [
        'O robô do WhatsApp do nó.fiscal voltou a enviar mensagens.',
        '',
        `Parou: ${horaLocal(incidente.desde)} · voltou: ${horaLocal(voltouEm)} (horário de Brasília)`,
        `Envios que falharam no período: ${falhas}`,
        '',
        `Quem ficou sem resposta ou sem a nota está na central de conversas: ${URL_DA_CENTRAL}`,
      ].join('\n'),
    }
  }
  return {
    assunto: `nó.fiscal: mensagens voltaram a chegar ao WhatsApp do robô`,
    texto: [
      'O robô do WhatsApp do nó.fiscal voltou a receber mensagens.',
      '',
      `Última antes do silêncio: ${horaLocal(incidente.desde)} · primeira depois: ${horaLocal(voltouEm)} (horário de Brasília)`,
      '',
      `Central de conversas: ${URL_DA_CENTRAL}`,
    ].join('\n'),
  }
}

const idempotencia = (chave: string) => `saude:${createHash('sha256').update(chave).digest('hex').slice(0, 40)}`

// ---------------------------------------------------------------------------------------
// Tarefa do worker.

export type SaudeDeps = { db: Queryable; email: EnviaEmail; alertaEmail?: string; now?: () => Date }

/** Devolve quantos e-mails saíram nesta rodada (queda e volta). */
export async function vigiarWhatsApp(deps: SaudeDeps, opcoes: { tenantIds?: string[] } = {}): Promise<number> {
  if (!deps.alertaEmail) return 0
  const para = deps.alertaEmail
  const agora = (deps.now ?? (() => new Date()))()
  const escopo: Escopo = { tenantIds: opcoes.tenantIds?.length ? opcoes.tenantIds : null }
  const tenantDaMarca = escopo.tenantIds?.[0] ?? null
  const abertos = await incidentesAbertos(deps.db, escopo)
  const aberto = (canal: Canal) => abertos.find((i) => i.canal === canal)
  let enviados = 0

  async function avisar(chave: string, mensagem: { assunto: string; texto: string }, evento: string, campos: LogFields) {
    if (!(await marcarUmaVez(deps.db, chave, tenantDaMarca))) return
    const saiu = await emailSaiu(deps.email, { para, ...mensagem, idempotencia: idempotencia(chave) })
    if (!saiu) {
      await desmarcar(deps.db, chave)
      logEvent('agente.saude_whatsapp_email_falhou', { evento })
      return
    }
    enviados++
    logEvent(evento, campos)
  }

  // Envio.
  const queda = avaliarEnvios(await saidasRecentes(deps.db, agora, escopo), agora)
  const envioAberto = aberto('envio')
  if (queda) {
    const { desde, falhas } = envioAberto ? { desde: envioAberto.desde, falhas: 0 } : await inicioDasFalhas(deps.db, agora, escopo)
    if (!envioAberto) {
      const incidente = { canal: 'envio' as const, desde }
      await avisar(`${PREFIXO_FORA}envio:${desde.toISOString()}`, emailDeQueda(incidente, { queda, falhas }), 'agente.whatsapp_fora', {
        canal: 'envio',
        motivo: queda.motivo,
        codigo: codigoDaMeta(queda.erro),
        desde: desde.toISOString(),
      })
    }
    if ((await incidentesAbertos(deps.db, escopo)).some((i) => i.canal === 'envio')) {
      await silenciarFalhasDoIncidente(deps.db, desde, agora, escopo)
    }
  } else if (envioAberto) {
    const voltouEm = await provaDeQueVoltou(deps.db, envioAberto, agora, escopo)
    if (voltouEm) {
      const falhas = await falhasDoPeriodo(deps.db, envioAberto.desde, voltouEm, escopo)
      await avisar(`${PREFIXO_VOLTOU}${envioAberto.chave.slice(PREFIXO_FORA.length)}`, emailDeVolta(envioAberto, voltouEm, falhas), 'agente.whatsapp_voltou', {
        canal: 'envio',
        fora_ms: voltouEm.getTime() - envioAberto.desde.getTime(),
        falhas,
      })
    }
  }

  // Entrada.
  const entradaAberta = aberto('entrada')
  if (entradaAberta) {
    const voltouEm = await provaDeQueVoltou(deps.db, entradaAberta, agora, escopo)
    if (voltouEm) {
      await avisar(`${PREFIXO_VOLTOU}${entradaAberta.chave.slice(PREFIXO_FORA.length)}`, emailDeVolta(entradaAberta, voltouEm, 0), 'agente.whatsapp_voltou', {
        canal: 'entrada',
        fora_ms: voltouEm.getTime() - entradaAberta.desde.getTime(),
      })
    }
  } else if (horarioComercial(agora)) {
    const ultima = await ultimaEntrada(deps.db, agora, escopo)
    if (ultima) {
      const emissoes = await emissoesNoPainel(deps.db, new Date(agora.getTime() - SILENCIO_MS), agora, escopo)
      if (avaliarEntrada(ultima, emissoes, agora)) {
        const incidente = { canal: 'entrada' as const, desde: ultima }
        await avisar(`${PREFIXO_FORA}entrada:${ultima.toISOString()}`, emailDeQueda(incidente, { emissoes }), 'agente.whatsapp_fora', {
          canal: 'entrada',
          emissoes,
          desde: ultima.toISOString(),
        })
      }
    }
  }
  return enviados
}
