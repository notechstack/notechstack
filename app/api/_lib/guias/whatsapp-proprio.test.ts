// WhatsApp do próprio escritório (cadastro incorporado da Meta), sem banco e sem rede: a Graph API é um `fetch` de
// dublê e o banco é um roteiro de consultas em memória. Posse, RLS e Vault ficam em
// supabase/tests/agente_fiscal_guias_whatsapp_proprio.test.sql.
import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { Db, Queryable } from '../db.js'
import { handleWhatsAppWebhook, mensagensDaNotificacao, numerosDaNotificacao } from '../agente/webhook.js'
import { rodadaDeGuias, type CanalWhatsAppGuias } from './envio.js'
import { cadastroMeta, MetaErro, pdfDeExemplo, type CadastroMeta } from './meta-cadastro.js'
import {
  conectarWhatsApp,
  entradaDoCadastro,
  eventosDaConta,
  mensagemDoErro,
  statusDoModelo,
  type ProprioDeps,
} from './whatsapp-proprio.js'

// ------------------------------------------------------------------ Dublês

type Chamada = { sql: string; valores: unknown[] }

/** Banco de roteiro: cada consulta procura a primeira regra cujo trecho aparece no SQL. */
function bancoDeRoteiro(regras: [string, (valores: unknown[]) => unknown[]][] = []) {
  const chamadas: Chamada[] = []
  const q: Queryable = {
    async query<R>(sql: string, valores: unknown[] = []) {
      chamadas.push({ sql, valores })
      const regra = regras.find(([trecho]) => sql.includes(trecho))
      const rows = (regra ? regra[1](valores) : []) as R[]
      return { rows, rowCount: rows.length }
    },
  }
  const db: Db = { ...q, transaction: (trabalho) => trabalho(q) }
  return { db, chamadas, sqls: () => chamadas.map((c) => c.sql) }
}

function metaDeDublê(opcoes: { coexistencia?: boolean; numeros?: string[]; falhar?: Partial<Record<keyof CadastroMeta, MetaErro>> } = {}) {
  const log: { metodo: keyof CadastroMeta; args: unknown[] }[] = []
  const numeros = opcoes.numeros ?? ['1111111111111']
  const registrar = <K extends keyof CadastroMeta>(metodo: K, resultado: (...args: unknown[]) => unknown) =>
    (async (...args: unknown[]) => {
      log.push({ metodo, args })
      const erro = opcoes.falhar?.[metodo]
      if (erro) throw erro
      return resultado(...args)
    }) as unknown as CadastroMeta[K]
  const meta: CadastroMeta = {
    trocarCodigo: registrar('trocarCodigo', () => 'TOKEN-NEGOCIO'),
    numeros: registrar('numeros', () => numeros.map((id) => ({ id, numero: '+55 11 3333-4444', nome: 'Contabilidade Exemplo' }))),
    numero: registrar('numero', (_t, id) => ({ id, numero: '+55 11 3333-4444', nome: 'Contabilidade Exemplo', coexistencia: opcoes.coexistencia ?? false })),
    assinar: registrar('assinar', () => undefined),
    desassinar: registrar('desassinar', () => undefined),
    registrar: registrar('registrar', () => undefined),
    subirExemplo: registrar('subirExemplo', () => 'HANDLE-EXEMPLO'),
    criarModelo: registrar('criarModelo', () => ({ id: '999', status: 'PENDING' })),
    modelos: registrar('modelos', () => []),
  }
  return { meta, log, chamados: (m: keyof CadastroMeta) => log.filter((l) => l.metodo === m) }
}

const CONTA = '11111111-1111-4111-8111-111111111111'
const USUARIO = '22222222-2222-4222-8222-222222222222'
const NUMERO_DO_NO = '5555555555555'

function proprio(meta: CadastroMeta): ProprioDeps {
  return { meta, config: { appId: '28807529712231149', configId: '123456789', versaoCadastro: 'v5', versaoSdk: 'v26.0', numeroDoNo: NUMERO_DO_NO } }
}

// ------------------------------------------------------------------ Entrada do painel

describe('entradaDoCadastro', () => {
  it('lê o evento da v4 (waba_id e phone_number_id)', () => {
    expect(entradaDoCadastro({ code: 'abc', evento: 'FINISH', dados: { waba_id: '123456', phone_number_id: '7654321', business_id: '998877' } })).toEqual({
      code: 'abc', wabaId: '123456', phoneNumberId: '7654321', businessId: '998877', evento: 'FINISH',
    })
  })

  it('lê o evento da v5 (messaging_account_ids no lugar de waba_id)', () => {
    const e = entradaDoCadastro({ code: 'abc', evento: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', dados: { messaging_account_ids: ['223344'], phone_number_id: '7654321' } })
    expect(e?.wabaId).toBe('223344')
    expect(e?.evento).toBe('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING')
  })

  it('recusa sem code, com espaço no code ou com id que não é número', () => {
    expect(entradaDoCadastro({})).toBeNull()
    expect(entradaDoCadastro({ code: 'a b' })).toBeNull()
    expect(entradaDoCadastro({ code: 'x', dados: { waba_id: '12; drop' } })?.wabaId).toBeNull()
    expect(entradaDoCadastro({ code: 'x', evento: '<script>' })?.evento).toBeNull()
  })
})

// ------------------------------------------------------------------ Cliente da Graph API

describe('cadastroMeta', () => {
  function fetchDeDublê(respostas: Record<string, unknown>) {
    const pedidos: { url: string; init: RequestInit }[] = []
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url)
      pedidos.push({ url: u, init: init ?? {} })
      const chave = Object.keys(respostas).find((k) => u.includes(k))
      const corpo = chave ? respostas[chave] : {}
      if (corpo instanceof Response) return corpo
      return new Response(JSON.stringify(corpo), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    return { f: f as unknown as typeof fetch, pedidos }
  }

  it('troca o code pelo token sem pôr o segredo em cabeçalho e sem redirect_uri', async () => {
    const { f, pedidos } = fetchDeDublê({ 'oauth/access_token': { access_token: 'TOKEN', token_type: 'bearer' } })
    const meta = cadastroMeta({ appId: '28807529712231149', appSecret: 'SEGREDO', fetch: f, graphUrl: 'https://graph.teste' })
    await expect(meta.trocarCodigo('CODE-1')).resolves.toBe('TOKEN')
    const url = new URL(pedidos[0].url)
    expect(url.origin + url.pathname).toBe('https://graph.teste/v26.0/oauth/access_token')
    expect(url.searchParams.get('client_id')).toBe('28807529712231149')
    expect(url.searchParams.get('code')).toBe('CODE-1')
    expect(url.searchParams.has('redirect_uri')).toBe(false)
  })

  it('sobe o PDF de exemplo pelo upload retomável e devolve o handle', async () => {
    const { f, pedidos } = fetchDeDublê({ '/uploads?': { id: 'upload:SESSAO' }, 'upload:SESSAO': { h: 'HANDLE' } })
    const meta = cadastroMeta({ appId: '28807529712231149', appSecret: 'S', fetch: f, graphUrl: 'https://graph.teste' })
    const pdf = pdfDeExemplo()
    await expect(meta.subirExemplo('TOKEN', pdf, 'guia-exemplo.pdf')).resolves.toBe('HANDLE')
    const abrir = new URL(pedidos[0].url)
    expect(abrir.pathname).toBe('/v26.0/28807529712231149/uploads')
    expect(abrir.searchParams.get('file_type')).toBe('application/pdf')
    expect(abrir.searchParams.get('file_length')).toBe(String(pdf.byteLength))
    const envio = pedidos[1]
    expect(envio.url).toBe('https://graph.teste/v26.0/upload:SESSAO')
    expect((envio.init.headers as Record<string, string>).authorization).toBe('OAuth TOKEN')
    expect((envio.init.headers as Record<string, string>).file_offset).toBe('0')
  })

  it('registra o número com o PIN e assina o app no WABA', async () => {
    const { f, pedidos } = fetchDeDublê({ register: { success: true }, subscribed_apps: { success: true } })
    const meta = cadastroMeta({ appId: '1234567', appSecret: 'S', fetch: f })
    await meta.assinar('T', '223344')
    await meta.registrar('T', '7654321', '123456')
    expect(pedidos[0].url).toBe('https://graph.facebook.com/v26.0/223344/subscribed_apps')
    expect(pedidos[0].init.method).toBe('POST')
    expect(pedidos[1].url).toBe('https://graph.facebook.com/v26.0/7654321/register')
    expect(JSON.parse(String(pedidos[1].init.body))).toEqual({ messaging_product: 'whatsapp', pin: '123456' })
    expect((pedidos[1].init.headers as Record<string, string>).authorization).toBe('Bearer T')
  })

  it('o erro da Meta vira MetaErro com código e subcódigo, sem o token', async () => {
    const { f } = fetchDeDublê({
      register: new Response(JSON.stringify({ error: { code: 133016, error_subcode: 1, message: 'limite' } }), { status: 400 }),
    })
    const meta = cadastroMeta({ appId: '1234567', appSecret: 'S', fetch: f })
    const erro = await meta.registrar('TOKEN-SECRETO', '7654321', '123456').catch((e: unknown) => e)
    expect(erro).toBeInstanceOf(MetaErro)
    expect((erro as MetaErro).codigo).toBe(133016)
    expect(String((erro as MetaErro).message)).not.toContain('TOKEN-SECRETO')
    expect(mensagemDoErro(erro, 'registrar')).toMatch(/10 em 72 horas/)
  })

  it('o PDF de exemplo é um PDF válido de uma página', () => {
    const texto = new TextDecoder().decode(pdfDeExemplo())
    expect(texto.startsWith('%PDF-1.4')).toBe(true)
    expect(texto.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(texto).toContain('/Count 1')
  })
})

// ------------------------------------------------------------------ Conectar

describe('conectarWhatsApp', () => {
  const agora = new Date('2026-12-02T15:00:00Z')
  const entrada = { code: 'CODE', wabaId: '223344', phoneNumberId: '1111111111111', businessId: '998877', evento: 'FINISH' }

  it('número novo na Cloud API: assina o app, registra com PIN de 6 dígitos, grava o segredo e submete os três modelos', async () => {
    const { meta, chamados } = metaDeDublê()
    const banco = bancoDeRoteiro()
    const r = await conectarWhatsApp({ db: banco.db, userId: USUARIO, conta: CONTA, proprio: proprio(meta), agora }, entrada)
    expect(r).toEqual({ ok: true })
    expect(chamados('assinar')[0].args).toEqual(['TOKEN-NEGOCIO', '223344'])
    const pin = chamados('registrar')[0].args[2] as string
    expect(pin).toMatch(/^\d{6}$/)
    const gravacao = banco.chamadas.find((c) => c.sql.includes('guias_whatsapp_gravar_segredo'))
    expect(JSON.parse(gravacao?.valores[1] as string)).toEqual({ token: 'TOKEN-NEGOCIO', pin })
    // Toda escrita do painel roda com a posse do usuário ligada.
    expect(banco.sqls().filter((s) => s.includes("set_config('nofiscal.guias_usuario'")).length).toBeGreaterThan(0)
    const criados = chamados('criarModelo').map((c) => (c.args[2] as { name: string }).name)
    expect(criados.sort()).toEqual(['guia_lembrete', 'guia_nova', 'honorario_aviso'])
    // O exemplo do cabeçalho DOCUMENT sobe uma vez só e vai nos dois modelos com PDF.
    expect(chamados('subirExemplo')).toHaveLength(1)
    const guiaNova = chamados('criarModelo').find((c) => (c.args[2] as { name: string }).name === 'guia_nova')?.args[2] as { components: { type: string; example?: unknown }[] }
    expect(guiaNova.components[0]).toMatchObject({ type: 'HEADER', format: 'DOCUMENT', example: { header_handle: ['HANDLE-EXEMPLO'] } })
  })

  it('coexistência (número no app WhatsApp Business): não chama o /register e grava sem PIN', async () => {
    const { meta, chamados } = metaDeDublê({ coexistencia: true })
    const banco = bancoDeRoteiro()
    const r = await conectarWhatsApp({ db: banco.db, userId: USUARIO, conta: CONTA, proprio: proprio(meta), agora }, { ...entrada, evento: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' })
    expect(r.ok).toBe(true)
    expect(chamados('registrar')).toHaveLength(0)
    const gravacao = banco.chamadas.find((c) => c.sql.includes('guias_whatsapp_gravar_segredo'))
    expect(JSON.parse(gravacao?.valores[1] as string)).toEqual({ token: 'TOKEN-NEGOCIO', pin: null })
    const atualizacao = banco.chamadas.find((c) => c.sql.includes("set status = 'conectado'"))
    expect(atualizacao?.valores[6]).toBe(true)
  })

  it('o evento de coexistência vale mesmo se o número não diz is_on_biz_app', async () => {
    const { meta, chamados } = metaDeDublê({ coexistencia: false })
    await conectarWhatsApp({ db: bancoDeRoteiro().db, userId: USUARIO, conta: CONTA, proprio: proprio(meta), agora }, { ...entrada, evento: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' })
    expect(chamados('registrar')).toHaveLength(0)
  })

  it('sem phone_number_id no evento (v4 na coexistência), usa o número mais recente do WABA', async () => {
    const { meta, chamados } = metaDeDublê({ numeros: ['2222222222222', '1111111111111'] })
    await conectarWhatsApp({ db: bancoDeRoteiro().db, userId: USUARIO, conta: CONTA, proprio: proprio(meta), agora }, { ...entrada, phoneNumberId: null })
    expect(chamados('numero')[0].args[1]).toBe('2222222222222')
  })

  it('recusa o número do nó.fiscal e não assina nada', async () => {
    const { meta, chamados } = metaDeDublê({ numeros: [NUMERO_DO_NO] })
    const banco = bancoDeRoteiro()
    const r = await conectarWhatsApp({ db: banco.db, userId: USUARIO, conta: CONTA, proprio: proprio(meta), agora }, { ...entrada, phoneNumberId: NUMERO_DO_NO })
    expect(r).toEqual({ ok: false, mensagem: expect.stringMatching(/número do nó\.fiscal/) })
    expect(chamados('assinar')).toHaveLength(0)
    expect(banco.sqls().some((s) => s.includes('gravar_segredo'))).toBe(false)
    expect(banco.chamadas.some((c) => c.sql.includes("values ($1, 'erro', $2)"))).toBe(true)
  })

  it('recusa número já conectado a outro escritório', async () => {
    const { meta, chamados } = metaDeDublê()
    const banco = bancoDeRoteiro([['phone_number_id = $1 and status = \'conectado\'', () => [{ conta: 'outra' }]]])
    const r = await conectarWhatsApp({ db: banco.db, userId: USUARIO, conta: CONTA, proprio: proprio(meta), agora }, entrada)
    expect(r.ok).toBe(false)
    expect(chamados('assinar')).toHaveLength(0)
  })

  it('code vencido: estado de erro com o texto para clicar de novo, sem token gravado', async () => {
    const { meta } = metaDeDublê({ falhar: { trocarCodigo: new MetaErro(400, 100, 36007, 'code expirado') } })
    const banco = bancoDeRoteiro()
    const r = await conectarWhatsApp({ db: banco.db, userId: USUARIO, conta: CONTA, proprio: proprio(meta), agora }, entrada)
    expect(r).toEqual({ ok: false, mensagem: expect.stringMatching(/Conectar com o Facebook/) })
    expect(banco.sqls().some((s) => s.includes('gravar_segredo'))).toBe(false)
  })

  it('PIN de outra confirmação em duas etapas: erro explicando o que fazer', async () => {
    const { meta } = metaDeDublê({ falhar: { registrar: new MetaErro(400, 133005, null, 'PIN mismatch') } })
    const r = await conectarWhatsApp({ db: bancoDeRoteiro().db, userId: USUARIO, conta: CONTA, proprio: proprio(meta), agora }, entrada)
    expect(r).toEqual({ ok: false, mensagem: expect.stringMatching(/duas etapas/) })
  })

  it('falha nos modelos não desfaz a conexão (o worker tenta de novo)', async () => {
    const { meta } = metaDeDublê({ falhar: { criarModelo: new MetaErro(400, 100, null, 'inválido') } })
    const banco = bancoDeRoteiro()
    const r = await conectarWhatsApp({ db: banco.db, userId: USUARIO, conta: CONTA, proprio: proprio(meta), agora }, entrada)
    expect(r.ok).toBe(true)
    const erros = banco.chamadas.filter((c) => c.sql.includes('guia_whatsapp_modelos (escritorio_tenant_id') && c.valores[2] === 'erro')
    expect(erros).toHaveLength(3)
  })
})

// ------------------------------------------------------------------ Eventos da conta

describe('eventosDaConta', () => {
  it('lê a revisão do modelo e a remoção do parceiro', () => {
    const corpo = {
      object: 'whatsapp_business_account',
      entry: [
        { id: '223344', changes: [{ field: 'message_template_status_update', value: { event: 'APPROVED', message_template_id: 12, message_template_name: 'guia_nova', message_template_language: 'pt_BR', reason: 'NONE' } }] },
        { id: '223344', changes: [{ field: 'message_template_status_update', value: { event: 'REJECTED', message_template_name: 'guia_lembrete', message_template_language: 'pt_BR', reason: 'INVALID_FORMAT', rejection_info: { reason: 'Variável no fim do texto' } } }] },
        { id: '556677', changes: [{ field: 'account_update', value: { event: 'PARTNER_REMOVED', waba_info: { waba_id: '556677', owner_business_id: '1' } } }] },
      ],
    }
    const ev = eventosDaConta(corpo)
    expect(ev.modelos).toEqual([
      { wabaId: '223344', nome: 'guia_nova', idioma: 'pt_BR', status: 'aprovado', motivo: null, modeloId: '12' },
      { wabaId: '223344', nome: 'guia_lembrete', idioma: 'pt_BR', status: 'rejeitado', motivo: 'Variável no fim do texto', modeloId: null },
    ])
    expect(ev.removidos).toEqual(['556677'])
  })

  it('mapeia a situação da Meta', () => {
    expect(statusDoModelo('APPROVED')).toBe('aprovado')
    expect(statusDoModelo('PAUSED')).toBe('pausado')
    expect(statusDoModelo('DISABLED')).toBe('desativado')
    expect(statusDoModelo('qualquer')).toBe('pendente')
  })
})

// ------------------------------------------------------------------ Webhook

const SEGREDO = 'segredo-do-app'
const NUMERO_DO_ESCRITORIO = '7777777777777'

function notificacao(phoneNumberId: string, extra: Record<string, unknown> = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: '223344',
      changes: [{
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          metadata: { display_phone_number: '551133334444', phone_number_id: phoneNumberId },
          ...extra,
        },
      }],
    }],
  }
}

function pedido(corpo: unknown) {
  const texto = JSON.stringify(corpo)
  return new Request('https://app.teste/api/whatsapp/webhook', {
    method: 'POST',
    body: texto,
    headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', SEGREDO).update(texto, 'utf8').digest('hex')}` },
  })
}

describe('webhook com número de escritório', () => {
  const mensagem = { from: '5511988887777', id: 'wamid.ESC1', timestamp: '1793217000', type: 'text', text: { body: 'paguei' } }

  function deps(banco: ReturnType<typeof bancoDeRoteiro>, conversa = vi.fn()) {
    return {
      verifyToken: 'v',
      appSecret: SEGREDO,
      phoneNumberId: NUMERO_DO_NO,
      conversa: conversa as never,
      central: () => banco.db,
      escritorios: () => ({ db: banco.db, email: null, storage: null }),
    }
  }

  it('lista os números da notificação', () => {
    expect(numerosDaNotificacao(notificacao(NUMERO_DO_ESCRITORIO, { messages: [mensagem] }))).toEqual([NUMERO_DO_ESCRITORIO])
  })

  it('a mensagem para o número do escritório vai para a central dele, nunca para a conversa do agente', async () => {
    const banco = bancoDeRoteiro([
      ['from nofiscal.guia_whatsapp\n      where status', () => [{ conta: CONTA, phone_number_id: NUMERO_DO_ESCRITORIO, coexistencia: true }]],
      ['into nofiscal.guia_whatsapp_mensagens', () => [{ id: 'm1' }]],
    ])
    const conversa = vi.fn()
    const r = await handleWhatsAppWebhook(pedido(notificacao(NUMERO_DO_ESCRITORIO, { messages: [mensagem] })), deps(banco, conversa))
    expect(r.status).toBe(200)
    expect(conversa).not.toHaveBeenCalled()
    const entrada = banco.chamadas.find((c) => c.sql.includes('into nofiscal.guia_whatsapp_mensagens'))
    expect(entrada?.valores.slice(0, 3)).toEqual([CONTA, NUMERO_DO_ESCRITORIO, '+5511988887777'])
    // Nada vai para a central do agente (fiscal_messages).
    expect(banco.sqls().some((s) => s.includes('fiscal_messages'))).toBe(false)
  })

  it('número desconhecido (escritório desconectado): ignorado, sem conversa do agente', async () => {
    const banco = bancoDeRoteiro()
    const conversa = vi.fn()
    const r = await handleWhatsAppWebhook(pedido(notificacao('8888888888888', { messages: [mensagem] })), deps(banco, conversa))
    expect(r.status).toBe(200)
    expect(conversa).not.toHaveBeenCalled()
  })

  it('a marca de entrega do número do escritório atualiza o envio da guia e a central dele', async () => {
    const banco = bancoDeRoteiro([
      ['from nofiscal.guia_whatsapp\n      where status', () => [{ conta: CONTA, phone_number_id: NUMERO_DO_ESCRITORIO, coexistencia: false }]],
    ])
    const statuses = [{ id: 'wamid.G1', status: 'delivered', timestamp: '1', recipient_id: '5511988887777' }]
    const r = await handleWhatsAppWebhook(pedido(notificacao(NUMERO_DO_ESCRITORIO, { statuses })), deps(banco))
    expect(r.status).toBe(200)
    expect(banco.chamadas.some((c) => c.sql.includes('update nofiscal.guia_envios') && c.valores[0] === 'wamid.G1')).toBe(true)
    expect(banco.chamadas.some((c) => c.sql.includes('update nofiscal.guia_whatsapp_mensagens') && c.valores[0] === 'wamid.G1')).toBe(true)
    expect(banco.sqls().some((s) => s.includes('fiscal_messages'))).toBe(false)
  })

  it('o número do nó.fiscal não consulta os números de escritório', async () => {
    const banco = bancoDeRoteiro()
    const statuses = [{ id: 'wamid.N1', status: 'delivered', timestamp: '1', recipient_id: '5511988887777' }]
    await handleWhatsAppWebhook(pedido(notificacao(NUMERO_DO_NO, { statuses })), deps(banco))
    expect(banco.sqls().some((s) => s.includes('nofiscal.guia_whatsapp\n'))).toBe(false)
  })

  it('sem WHATSAPP_PHONE_NUMBER_ID, o agente fica com tudo menos o número do escritório', () => {
    const corpo = notificacao(NUMERO_DO_ESCRITORIO, { messages: [mensagem] })
    expect(mensagensDaNotificacao(corpo, (n) => n !== NUMERO_DO_ESCRITORIO)).toEqual([])
    expect(mensagensDaNotificacao(corpo)).toHaveLength(1)
  })
})

// ------------------------------------------------------------------ Envio: remetente por escritório

describe('rodadaDeGuias com o número do escritório', () => {
  const guia = {
    id: '33333333-3333-4333-8333-333333333333', conta: CONTA, tipo: 'das', competencia: '2026-11-01', valor_centavos: '12345',
    vencimento: '2026-12-20', linha_digitavel: null, pdf_path: 'a/b.pdf', pdf_nome: 'das.pdf', cor: 'verde', empresa: 'Padaria Exemplo',
    whatsapps: ['+5511988887777'], emails: [], sair_whatsapp_em: null, sair_email_em: null, escritorio: 'Contabilidade Exemplo', responder_para: null,
  }

  function canal(nome: string, log: string[]): CanalWhatsAppGuias {
    return {
      enviarTexto: async () => ({ wamid: null }),
      enviarDocumento: async () => ({ wamid: null }),
      enviarModelo: async (para, modelo) => {
        log.push(`${nome}:${modelo}:${para}`)
        return { wamid: `wamid.${nome}` }
      },
      subirMidia: async () => {
        log.push(`${nome}:midia`)
        return `media-${nome}`
      },
    }
  }

  function bancoDaRodada(usados: string[]) {
    return bancoDeRoteiro([
      ['select distinct destino from nofiscal.guia_envios', () => usados.map((destino) => ({ destino }))],
      ["where g.status = 'agendada'", () => [guia]],
      ['insert into nofiscal.guia_envios', () => [{ id: 'envio-1' }]],
      ['returning g.status', () => [{ status: 'enviada' }]],
    ])
  }

  const base = (banco: ReturnType<typeof bancoDeRoteiro>, log: string[]) => ({
    db: banco.db,
    storage: { urlDeUpload: async () => '', baixar: async () => new Uint8Array([1]), urlDeDownload: async () => '' },
    whatsapp: canal('no', log),
    email: null,
    leitor: { texto: async () => '', ia: null },
    segredo: 'x'.repeat(40),
    linkBase: 'https://app.teste',
    teto: 1,
    now: () => new Date('2026-12-02T15:00:00Z'),
  })

  it('com o número do escritório pronto, a guia e a mídia saem por ele, com o remetente gravado no envio', async () => {
    const log: string[] = []
    const banco = bancoDaRodada([])
    const resumo = await rodadaDeGuias({ ...base(banco, log), remetentes: async () => ({ canal: canal('escritorio', log), phoneNumberId: NUMERO_DO_ESCRITORIO }) })
    expect(resumo.disparadas).toBe(1)
    expect(log).toEqual(['escritorio:midia', 'escritorio:guia_nova:+5511988887777'])
    const reivindicacao = banco.chamadas.find((c) => c.sql.includes('insert into nofiscal.guia_envios'))
    expect(reivindicacao?.valores[7]).toBe(NUMERO_DO_ESCRITORIO)
  })

  it('o número do escritório não conta no teto diário do nó.fiscal', async () => {
    const log: string[] = []
    // Teto 1 já gasto com outro contato: pelo número do nó.fiscal a guia ficaria para depois.
    const resumo = await rodadaDeGuias({ ...base(bancoDaRodada(['+5511900000000']), log), remetentes: async () => ({ canal: canal('escritorio', log), phoneNumberId: NUMERO_DO_ESCRITORIO }) })
    expect(resumo.adiadas_pelo_teto).toBe(0)
    expect(resumo.disparadas).toBe(1)
  })

  it('sem número pronto, sai pelo nó.fiscal como sempre', async () => {
    const log: string[] = []
    const banco = bancoDaRodada([])
    await rodadaDeGuias({ ...base(banco, log), remetentes: async () => null })
    expect(log).toEqual(['no:midia', 'no:guia_nova:+5511988887777'])
    expect(banco.chamadas.find((c) => c.sql.includes('insert into nofiscal.guia_envios'))?.valores[7]).toBeNull()
  })

  it('falha ao montar o remetente do escritório: volta para o nó.fiscal', async () => {
    const log: string[] = []
    await rodadaDeGuias({ ...base(bancoDaRodada([]), log), remetentes: async () => { throw new Error('vault fora') } })
    expect(log[1]).toBe('no:guia_nova:+5511988887777')
  })
})
