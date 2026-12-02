// Cliente da Graph API para o WhatsApp do próprio escritório (cadastro incorporado da Meta, a nó como Tech Provider).
// Fontes (developers.facebook.com, conferidas em 02/12/2026):
// - "Onboarding customers as a Tech Provider": `GET /oauth/access_token?client_id&client_secret&code` (o code vale
//   5 minutos e devolve o token de integração de negócio), `POST /<WABA_ID>/subscribed_apps` e
//   `POST /<PHONE_NUMBER_ID>/register` com `{ messaging_product: 'whatsapp', pin }` (PIN de 6 dígitos; no máximo 10
//   registros por número em 72 h, erro 133016).
// - "Onboarding WhatsApp Business app users" (coexistência): o número já está registrado, o /register é pulado;
//   `GET /<PHONE_NUMBER_ID>?fields=is_on_biz_app,platform_type` diz se é coexistência.
// - "Phone numbers": `GET /<WABA_ID>/phone_numbers` (`id`, `display_phone_number`, `verified_name`), o mais recente primeiro.
// - "Resumable Upload API": `POST /<APP_ID>/uploads?file_name&file_length&file_type` → `upload:<id>`; depois
//   `POST /upload:<id>` com `Authorization: OAuth <token>` e `file_offset: 0` → `{ h }`, o handle do exemplo de
//   cabeçalho DOCUMENT de um modelo.
// - "Message templates": `POST /<WABA_ID>/message_templates` e `GET /<WABA_ID>/message_templates?fields=…`.
// - "Subscribed apps": `DELETE /<WABA_ID>/subscribed_apps` desliga os webhooks do app naquele WABA.
// O token e o corpo das respostas nunca vão para o log.
import { GRAPH_API, GRAPH_VERSION } from '../agente/whatsapp-cloud.js'

const TIMEOUT_MS = 15_000
type FetchLike = typeof fetch

export class MetaErro extends Error {
  constructor(
    readonly status: number,
    readonly codigo: number | null = null,
    readonly subcodigo: number | null = null,
    /** Mensagem para o usuário que a Meta às vezes manda (`error_user_msg`), ou o detalhe técnico. Sem o token. */
    readonly detalhe: string | null = null,
  ) {
    super(`Graph API respondeu ${status}${codigo ? ` (${codigo})` : ''}`)
    this.name = 'MetaErro'
  }
}

async function erroDe(res: Response): Promise<MetaErro> {
  const corpo = (await res.json().catch(() => null)) as {
    error?: { code?: unknown; error_subcode?: unknown; message?: unknown; error_user_msg?: unknown; error_data?: { details?: unknown } }
  } | null
  const e = corpo?.error
  const detalhe = e?.error_user_msg ?? e?.error_data?.details ?? e?.message
  return new MetaErro(
    res.status,
    typeof e?.code === 'number' ? e.code : null,
    typeof e?.error_subcode === 'number' ? e.error_subcode : null,
    typeof detalhe === 'string' ? detalhe.slice(0, 300) : null,
  )
}

export type NumeroDoWaba = { id: string; numero: string | null; nome: string | null }
export type InfoDoNumero = NumeroDoWaba & { coexistencia: boolean }
export type ModeloNaMeta = { id: string; nome: string; idioma: string; status: string; motivo: string | null }

export interface CadastroMeta {
  trocarCodigo(code: string): Promise<string>
  numeros(token: string, wabaId: string): Promise<NumeroDoWaba[]>
  numero(token: string, phoneNumberId: string): Promise<InfoDoNumero>
  assinar(token: string, wabaId: string): Promise<void>
  desassinar(token: string, wabaId: string): Promise<void>
  registrar(token: string, phoneNumberId: string, pin: string): Promise<void>
  subirExemplo(token: string, pdf: Uint8Array, nome: string): Promise<string>
  criarModelo(token: string, wabaId: string, corpo: Record<string, unknown>): Promise<{ id: string | null; status: string | null }>
  modelos(token: string, wabaId: string): Promise<ModeloNaMeta[]>
}

export type OpcoesDoCadastro = { appId: string; appSecret: string; graphUrl?: string; versao?: string; fetch?: FetchLike }

export function cadastroMeta(op: OpcoesDoCadastro): CadastroMeta {
  const doFetch = op.fetch ?? fetch
  const raiz = (op.graphUrl || GRAPH_API).replace(/\/+$/, '')
  const base = `${raiz}/${op.versao ?? GRAPH_VERSION}`
  const id = (v: string) => encodeURIComponent(v)

  async function chamar<T>(metodo: 'GET' | 'POST' | 'DELETE', caminho: string, token: string | null, corpo?: unknown): Promise<T> {
    const res = await doFetch(`${base}/${caminho}`, {
      method: metodo,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) throw await erroDe(res)
    return ((await res.json().catch(() => null)) ?? {}) as T
  }

  const texto = (v: unknown) => (typeof v === 'string' && v ? v : null)

  return {
    async trocarCodigo(code) {
      const q = new URLSearchParams({ client_id: op.appId, client_secret: op.appSecret, code })
      const r = await chamar<{ access_token?: unknown }>('GET', `oauth/access_token?${q}`, null)
      const token = texto(r.access_token)
      if (!token) throw new MetaErro(502, null, null, 'A Meta não devolveu o token.')
      return token
    },
    async numeros(token, wabaId) {
      const r = await chamar<{ data?: { id?: unknown; display_phone_number?: unknown; verified_name?: unknown }[] }>(
        'GET', `${id(wabaId)}/phone_numbers?fields=id,display_phone_number,verified_name`, token,
      )
      return (r.data ?? [])
        .map((n) => ({ id: texto(n.id) ?? '', numero: texto(n.display_phone_number), nome: texto(n.verified_name) }))
        .filter((n) => /^\d+$/.test(n.id))
    },
    async numero(token, phoneNumberId) {
      const r = await chamar<{ id?: unknown; display_phone_number?: unknown; verified_name?: unknown; is_on_biz_app?: unknown }>(
        'GET', `${id(phoneNumberId)}?fields=id,display_phone_number,verified_name,is_on_biz_app,platform_type`, token,
      )
      return { id: texto(r.id) ?? phoneNumberId, numero: texto(r.display_phone_number), nome: texto(r.verified_name), coexistencia: r.is_on_biz_app === true }
    },
    async assinar(token, wabaId) {
      await chamar('POST', `${id(wabaId)}/subscribed_apps`, token, {})
    },
    async desassinar(token, wabaId) {
      await chamar('DELETE', `${id(wabaId)}/subscribed_apps`, token)
    },
    async registrar(token, phoneNumberId, pin) {
      await chamar('POST', `${id(phoneNumberId)}/register`, token, { messaging_product: 'whatsapp', pin })
    },
    async subirExemplo(token, pdf, nome) {
      const q = new URLSearchParams({ file_name: nome, file_length: String(pdf.byteLength), file_type: 'application/pdf' })
      const sessao = await chamar<{ id?: unknown }>('POST', `${id(op.appId)}/uploads?${q}`, token)
      const sessaoId = texto(sessao.id)
      if (!sessaoId || !/^upload:/.test(sessaoId)) throw new MetaErro(502, null, null, 'A Meta não abriu o upload do exemplo.')
      const res = await doFetch(`${base}/${sessaoId}`, {
        method: 'POST',
        headers: { authorization: `OAuth ${token}`, file_offset: '0', 'content-type': 'application/pdf' },
        body: Buffer.from(pdf),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (!res.ok) throw await erroDe(res)
      const r = (await res.json().catch(() => null)) as { h?: unknown } | null
      const handle = texto(r?.h)
      if (!handle) throw new MetaErro(502, null, null, 'A Meta não devolveu o handle do exemplo.')
      return handle
    },
    async criarModelo(token, wabaId, corpo) {
      const r = await chamar<{ id?: unknown; status?: unknown }>('POST', `${id(wabaId)}/message_templates`, token, corpo)
      return { id: texto(r.id), status: texto(r.status) }
    },
    async modelos(token, wabaId) {
      const r = await chamar<{ data?: { id?: unknown; name?: unknown; language?: unknown; status?: unknown; rejected_reason?: unknown }[] }>(
        'GET', `${id(wabaId)}/message_templates?fields=id,name,language,status,rejected_reason&limit=200`, token,
      )
      return (r.data ?? []).map((m) => ({
        id: texto(m.id) ?? '',
        nome: texto(m.name) ?? '',
        idioma: texto(m.language) ?? '',
        status: texto(m.status) ?? '',
        motivo: texto(m.rejected_reason) === 'NONE' ? null : texto(m.rejected_reason),
      }))
    },
  }
}

/** PDF de uma página, só para o exemplo do cabeçalho DOCUMENT que a revisão da Meta exige. */
export function pdfDeExemplo(): Uint8Array {
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  const conteudo = 'BT /F1 18 Tf 72 770 Td (Guia de exemplo) Tj ET'
  objetos[3] = `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`
  let pdf = '%PDF-1.4\n'
  const posicoes: number[] = []
  objetos.forEach((o, i) => {
    posicoes.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`
  for (const p of posicoes) pdf += `${String(p).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}
