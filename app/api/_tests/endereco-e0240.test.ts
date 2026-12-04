// Recusa E0240 (CEP do tomador, Contabilidade Bragantina, 02/12/2026), de ponta a ponta no banco local com o papel de
// produção (`nofiscal_service`). WhatsApp, IA, Receita, Correios (ViaCEP) e Sefin em dublê. Prova: o resumo do WhatsApp
// e o do painel mostram o endereço e aceitam a correção, que vai para a DPS e fica no cliente salvo; o CEP antigo da
// Receita é trocado pelo da rua quando os Correios têm um só; a recusa E0240 reabre o pedido do WhatsApp à espera do
// CEP, e o painel reemite a nota recusada com o endereço corrigido.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { processarMensagem, type ConversaDeps } from '../_lib/agente/conversa.js'
import type { Parsed } from '../_lib/agente/interprete.js'
import { closeSharedDb } from '../_lib/db.js'
import { handlePainelEmissao } from '../_lib/painel-emissao.js'
import { handleRelatorio } from '../_lib/relatorio-notas.js'
import type { ConsultaCep } from '../_lib/cep-tomador.js'
import type { EnderecoNacional } from '../_lib/retencao.js'
import type { SessionVerifier } from '../_lib/session.js'
import {
  allowTestUserToAssume,
  assinarTenant,
  canaisDouble,
  createEscritorio,
  createSelfServiceTenant,
  criarModelo,
  dropEscritorio,
  dropSelfServiceTenant,
  ehPerguntaDeInfo,
  interpreteDouble,
  LINKS_DE_TESTE,
  mensagemDeTexto,
  openRoleDb,
  rodarWorker,
  type Escritorio,
  type SelfServiceTenant,
} from './agente-fixtures.js'
import { correiosDouble, DA_RECEITA_JARINU } from './cep-fixtures.js'
import { sharedTestCertificate } from './certs.js'
import { openTestDb, sefinDouble } from './fixtures.js'

const admin = openTestDb()
let servico: ReturnType<typeof openRoleDb>
const tenants: SelfServiceTenant[] = []
const escritorios: Escritorio[] = []

beforeAll(async () => {
  await allowTestUserToAssume(admin.db, 'nofiscal_service')
  servico = openRoleDb('nofiscal_service')
})
afterAll(async () => {
  for (const s of tenants) await dropSelfServiceTenant(admin.db, s)
  for (const e of escritorios) await dropEscritorio(admin.db, e)
  await servico?.pool.end()
  await admin.pool.end()
  await closeSharedDb()
})

const CNPJ_TOMADOR = '12345678000195'

async function notas(tenantId: string) {
  const { rows } = await admin.db.query<{ id: string; external_id: string; status: string; payload: { tomador: { endereco?: EnderecoNacional } } }>(
    // Sem a nota de origem do cliente salvo de teste (criarModelo).
    `select id, external_id, status, payload from nofiscal.fiscal_invoices
      where tenant_id = $1 and external_id not like 'origem-modelo-%' order by created_at`,
    [tenantId],
  )
  return rows
}

async function enderecoDoModelo(tenantId: string, documento: string) {
  const { rows } = await admin.db.query<{ e: Record<string, unknown> | null }>(
    'select tomador_endereco as e from nofiscal.fiscal_models where tenant_id = $1 and tomador_documento = $2',
    [tenantId, documento],
  )
  return rows.map((r) => r.e)
}

// ---------------------------------------------------------------------------------------
// WhatsApp.

const PEDIDO = 'nota pra Omni, 1500'
const ROTEIRO: Record<string, Partial<Parsed>> = { [PEDIDO]: { tomador: 'Omni', valor: '1500.00', intencao: 'emitir' } }

function whatsapp(opcoes: { cep?: ConsultaCep | null; agora?: () => Date } = {}) {
  const canais = canaisDouble()
  const consultas: string[] = []
  const deps: ConversaDeps = {
    db: servico.db,
    whatsapp: canais.whatsapp,
    interprete: interpreteDouble(ROTEIRO).interprete,
    links: LINKS_DE_TESTE,
    consultaCnpj: {
      razaoSocial: async () => null,
      async endereco(cnpj) {
        consultas.push(cnpj)
        return DA_RECEITA_JARINU
      },
    },
    consultaCep: opcoes.cep ?? null,
  }
  const agente = { ...deps, email: canais.email, now: opcoes.agora }
  return {
    canais,
    consultas,
    agente,
    enviar: (de: string, texto: string) => processarMensagem({ ...deps, now: opcoes.agora } as ConversaDeps, mensagemDeTexto(de, texto)),
    ultimaPara: (para: string) => canais.whatsapps.filter((m) => m.para === para && !ehPerguntaDeInfo(m.texto)).at(-1)?.texto ?? '',
  }
}

async function cenarioWhatsApp() {
  const s = await createSelfServiceTenant(admin.db)
  tenants.push(s)
  await assinarTenant(admin.db, s.tenant.id, { status: 'paga' })
  await criarModelo(admin.db, s.tenant.id, { nome: 'Omni', documento: CNPJ_TOMADOR, nomeTomador: 'OMNI PROJETOS BRASIL LTDA', email: 'fin@omni.test', descricao: 'Projetos' })
  return s
}

describe('endereço do tomador no WhatsApp', () => {
  it('o resumo mostra o endereço com o CEP da rua no lugar do antigo da Receita, e diz como corrigir', async () => {
    const s = await cenarioWhatsApp()
    const w = whatsapp({ cep: correiosDouble() })
    await w.enviar(s.ownerPhone, PEDIDO)
    const resumo = w.ultimaPara(s.ownerPhone)
    expect(resumo).toContain('*Endereço:* AVENIDA SAO LUIZ, 120 - ESTANCIA COMANDANTE BARROS, Jarinu/SP, CEP 13244-238')
    expect(resumo).toContain('O CEP da Receita (13240-000) não existe mais nos Correios; usei 13244-238')
    expect(resumo).toContain('Endereço errado? Responda *CEP do tomador*')
    await w.enviar(s.ownerPhone, 'confirmar')
    const [nota] = await notas(s.tenant.id)
    expect(nota.payload.tomador.endereco).toEqual({ ...DA_RECEITA_JARINU, cep: '13244238' })
    // O ajuste automático não vira "corrigido pela pessoa": o cliente salvo continua sem endereço.
    expect(await enderecoDoModelo(s.tenant.id, CNPJ_TOMADOR)).toEqual([null])
  })

  it('"CEP do tomador ..." no resumo: o resumo volta com o CEP novo, a DPS leva ele e o cliente salvo guarda para a próxima', async () => {
    const s = await cenarioWhatsApp()
    const w = whatsapp()
    await w.enviar(s.ownerPhone, PEDIDO)
    expect(w.ultimaPara(s.ownerPhone)).toContain('CEP 13240-000')
    // Lido por código: o dublê da IA falharia com um texto fora do roteiro.
    await w.enviar(s.ownerPhone, 'CEP do tomador 13246-014')
    const resumo = w.ultimaPara(s.ownerPhone)
    expect(resumo).toContain('*Resumo da nota*')
    expect(resumo).toContain('CEP 13246-014')
    await w.enviar(s.ownerPhone, 'confirmar')
    expect(w.ultimaPara(s.ownerPhone)).toContain('Guardei o endereço novo no cliente Omni')
    const [nota] = await notas(s.tenant.id)
    expect(nota.payload.tomador.endereco).toEqual({ ...DA_RECEITA_JARINU, cep: '13246014' })
    expect(await enderecoDoModelo(s.tenant.id, CNPJ_TOMADOR)).toEqual([
      expect.objectContaining({ cep: '13246014', codigo_municipio: '3525201', logradouro: 'AVENIDA SAO LUIZ', informado: true }),
    ])

    // Próxima nota para o cliente: vai o endereço corrigido, sem consultar a Receita.
    const antes = w.consultas.length
    await w.enviar(s.ownerPhone, PEDIDO)
    expect(w.ultimaPara(s.ownerPhone)).toContain('CEP 13246-014')
    expect(w.consultas).toHaveLength(antes)
  })

  it('endereço completo no resumo troca tudo', async () => {
    const s = await cenarioWhatsApp()
    const w = whatsapp()
    await w.enviar(s.ownerPhone, PEDIDO)
    await w.enviar(s.ownerPhone, 'endereço do tomador: Rua das Flores, 45, Centro, Bragança Paulista/SP, CEP 12900-140')
    expect(w.ultimaPara(s.ownerPhone)).toContain('*Endereço:* Rua das Flores, 45 - Centro, Bragança Paulista/SP, CEP 12900-140')
    await w.enviar(s.ownerPhone, 'confirmar')
    const [nota] = await notas(s.tenant.id)
    expect(nota.payload.tomador.endereco).toEqual({ cMun: '3507605', cep: '12900140', logradouro: 'Rua das Flores', numero: '45', complemento: null, bairro: 'Centro' })
  })

  it('recusa E0240: explica, reabre o pedido à espera do CEP e reenvia a nota com o CEP certo', async () => {
    const s = await cenarioWhatsApp()
    let agora = new Date()
    const w = whatsapp({ agora: () => agora })
    await w.enviar(s.ownerPhone, PEDIDO)
    await w.enviar(s.ownerPhone, 'confirmar')
    const { client } = sefinDouble({
      emitir: () => ({ kind: 'rejected', code: 'E0240', message: 'O CEP informado para o endereço nacional do tomador do serviço não existe ou não pertence ao município do endereço do tomador.' }),
    })
    await rodarWorker(servico.db, { sefin: client, tenantId: s.tenant.id, canais: w.canais, now: () => agora })
    const [recusada] = await notas(s.tenant.id)
    expect(recusada.status).toBe('rejected')
    const aviso = w.ultimaPara(s.ownerPhone)
    expect(aviso).toContain('Nota recusada: CEP do cliente')
    expect(aviso).toContain('CEP antigo que ainda está no cadastro da Receita')
    expect(aviso).toContain('Me mande o CEP certo do cliente')

    // *confirmar* antes do CEP: pede o CEP, não reenvia a nota igual.
    agora = new Date(agora.getTime() + 60_000)
    await w.enviar(s.ownerPhone, 'confirmar')
    expect(w.ultimaPara(s.ownerPhone)).toContain('Antes de reenviar, me mande o CEP certo do cliente')
    expect(await notas(s.tenant.id)).toHaveLength(1)

    // Só o CEP já vale (o pedido espera por ele); o resumo volta, e o *confirmar* cria a nota nova.
    await w.enviar(s.ownerPhone, '13244-238')
    expect(w.ultimaPara(s.ownerPhone)).toContain('CEP 13244-238')
    await w.enviar(s.ownerPhone, 'confirmar')
    const [, nova] = await notas(s.tenant.id)
    expect(nova.external_id).toBe(`${recusada.external_id}:1`)
    expect(nova.status).toBe('queued')
    expect(nova.payload.tomador.endereco).toEqual({ ...DA_RECEITA_JARINU, cep: '13244238' })
    expect(await enderecoDoModelo(s.tenant.id, CNPJ_TOMADOR)).toEqual([expect.objectContaining({ cep: '13244238', informado: true })])
  })

  it('recusa por outro motivo: mensagem de sempre, o pedido não reabre', async () => {
    const s = await cenarioWhatsApp()
    const w = whatsapp()
    await w.enviar(s.ownerPhone, PEDIDO)
    await w.enviar(s.ownerPhone, 'confirmar')
    const { client } = sefinDouble({ emitir: () => ({ kind: 'rejected', code: 'E0310', message: 'CPF do tomador não encontrado' }) })
    await rodarWorker(servico.db, { sefin: client, tenantId: s.tenant.id, canais: w.canais, now: () => new Date() })
    expect(w.ultimaPara(s.ownerPhone)).not.toContain('CEP')
    const { rows } = await admin.db.query<{ status: string }>('select status from nofiscal.fiscal_requests where tenant_id = $1', [s.tenant.id])
    expect(rows.map((r) => r.status)).toEqual(['confirmed'])
  })
})

// ---------------------------------------------------------------------------------------
// Painel.

const sessions: SessionVerifier = {
  async userIdFrom(request) {
    return /^Bearer token-([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? null
  },
}
type Corpo = Record<string, unknown> & { error?: { code: string; message: string } }

async function painel(userId: string, corpo: Record<string, unknown>, opcoes: { cep?: ConsultaCep; receita?: string[] } = {}) {
  const response = await handlePainelEmissao(
    new Request('https://app.notechstack.com.br/api/v1/fiscal/emissao', {
      method: 'POST',
      headers: { authorization: `Bearer token-${userId}`, 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    }),
    {
      db: servico.db,
      sessions,
      enderecos: {
        async endereco(cnpj) {
          opcoes.receita?.push(cnpj)
          return DA_RECEITA_JARINU
        },
      },
      cep: opcoes.cep,
    },
  )
  return { status: response.status, corpo: (await response.json()) as Corpo }
}

async function relatorio(userId: string) {
  const hoje = new Date().toISOString().slice(0, 10)
  const response = await handleRelatorio(
    new Request('https://app.notechstack.com.br/api/v1/fiscal/relatorio/', {
      method: 'POST',
      headers: { authorization: `Bearer token-${userId}`, 'content-type': 'application/json' },
      body: JSON.stringify({ acao: 'listar', tipo: 'nfse', de: hoje, ate: hoje }),
    }),
    { db: servico.db, sessions },
  )
  return ((await response.json()) as { notas: { invoice_id: string; corrigir_endereco: { formulario: Record<string, string> | null } | null }[] }).notas
}

async function escritorio() {
  const certificado = sharedTestCertificate().certificado
  const e = await createEscritorio(admin.db, { certificado, empresas: [{ certificado, razaoSocial: 'Padaria Cliente Ltda' }] })
  escritorios.push(e)
  return { dono: e.mae.ownerUserId, empresa: e.empresas[0] }
}

const pedidoDoPainel = (tenantId: string, extra: Record<string, unknown> = {}) => ({
  tenant_id: tenantId,
  documento: CNPJ_TOMADOR,
  nome: 'OMNI PROJETOS BRASIL LTDA',
  valor: '1500,00',
  ...extra,
})

describe('endereço do tomador no painel', () => {
  it('conferir: o resumo traz o endereço com o CEP ajustado, o aviso e os campos para *Corrigir endereço*', async () => {
    const { dono, empresa } = await escritorio()
    const r = await painel(dono, { ...pedidoDoPainel(empresa.id), acao: 'avulsa_conferir' }, { cep: correiosDouble() })
    expect(r.status).toBe(200)
    const resumo = r.corpo.resumo as Record<string, unknown>
    expect(resumo.endereco_tomador).toEqual({ ...DA_RECEITA_JARINU, cep: '13244238' })
    expect(resumo.endereco_origem).toBe('receita')
    expect(resumo.cep_ajustado).toEqual({ de: '13240000', para: '13244238' })
    expect(resumo.endereco_formulario).toEqual({
      cep: '13244238',
      logradouro: 'AVENIDA SAO LUIZ',
      numero: '120',
      complemento: '',
      bairro: 'ESTANCIA COMANDANTE BARROS',
      municipio: 'Jarinu/SP',
    })
    expect(r.corpo.avisos).toEqual(expect.arrayContaining([expect.stringContaining('usei 13244-238')]))
  })

  it('emitir com o endereço corrigido: vai na DPS, fica no cliente salvo e vale na próxima conferência', async () => {
    const { dono, empresa } = await escritorio()
    await criarModelo(admin.db, empresa.id, { nome: 'Omni', documento: CNPJ_TOMADOR, nomeTomador: 'OMNI PROJETOS BRASIL LTDA', email: null, descricao: 'Projetos' })
    const endereco = { tomador_cep: '13246-014', tomador_logradouro: 'AVENIDA SAO LUIZ', tomador_numero: '120', tomador_bairro: 'VILA PRIMAVERA', tomador_municipio: 'Jarinu/SP' }
    const emitida = await painel(dono, { ...pedidoDoPainel(empresa.id, endereco), acao: 'avulsa_emitir', chave: randomUUID() })
    expect(emitida.status).toBe(200)
    const [nota] = await notas(empresa.id)
    expect(nota.payload.tomador.endereco).toEqual({ cMun: '3525201', cep: '13246014', logradouro: 'AVENIDA SAO LUIZ', numero: '120', complemento: null, bairro: 'VILA PRIMAVERA' })
    expect(await enderecoDoModelo(empresa.id, CNPJ_TOMADOR)).toEqual([expect.objectContaining({ cep: '13246014', informado: true })])

    const receita: string[] = []
    const de_novo = await painel(dono, { ...pedidoDoPainel(empresa.id), acao: 'avulsa_conferir' }, { receita })
    expect(de_novo.corpo.resumo).toMatchObject({ endereco_origem: 'cliente', endereco_tomador: { cep: '13246014' } })
    expect(receita).toEqual([])
  })

  it('nota recusada com E0240: Relatórios oferece *Corrigir endereço*; reemitir cria a nota nova uma vez só', async () => {
    const { dono, empresa } = await escritorio()
    const emitida = await painel(dono, { ...pedidoDoPainel(empresa.id), acao: 'avulsa_emitir', chave: randomUUID() })
    const recusadaId = emitida.corpo.invoice_id as string
    await admin.db.query(
      `update nofiscal.fiscal_invoices set status = 'rejected', last_error_code = 'E0240', last_error = 'E0240: O CEP informado...' where id = $1`,
      [recusadaId],
    )
    const antes = (await relatorio(dono)).find((n) => n.invoice_id === recusadaId)
    expect(antes?.corrigir_endereco?.formulario).toMatchObject({ cep: '13240000', municipio: 'Jarinu/SP' })

    const corpo = {
      acao: 'nota_corrigir_endereco',
      invoice_id: recusadaId,
      tomador_cep: '13240-000',
      tomador_logradouro: 'AVENIDA SAO LUIZ',
      tomador_numero: '120',
      tomador_bairro: 'ESTANCIA COMANDANTE BARROS',
      tomador_municipio: 'Jarinu/SP',
    }
    // O mesmo CEP de novo: os Correios dizem que não existe; o painel avisa e não emite.
    const conferir = await painel(dono, corpo, { cep: correiosDouble() })
    expect(conferir.corpo).toEqual({ conferir_cep: expect.stringContaining('O CEP 13240-000 não existe nos Correios') })
    expect(await notas(empresa.id)).toHaveLength(1)

    const certo = { ...corpo, tomador_cep: '13244-238' }
    const r = await painel(dono, certo, { cep: correiosDouble() })
    expect(r.status).toBe(200)
    const [, nova] = await notas(empresa.id)
    expect(nova.external_id).toBe(`reemissao:${recusadaId}`)
    expect(nova.payload.tomador.endereco).toEqual({ ...DA_RECEITA_JARINU, cep: '13244238' })
    expect(r.corpo).toMatchObject({ invoice_id: nova.id, status: 'queued' })
    // Repetir não cria outra; a recusada sai da lista de *Corrigir endereço*.
    expect((await painel(dono, certo, { cep: correiosDouble() })).corpo.invoice_id).toBe(nova.id)
    expect(await notas(empresa.id)).toHaveLength(2)
    expect((await relatorio(dono)).find((n) => n.invoice_id === recusadaId)?.corrigir_endereco).toBeNull()

    // Nota que não é recusada: não reemite.
    const errada = await painel(dono, { ...certo, invoice_id: nova.id })
    expect(errada.status).toBe(422)
  })
})
