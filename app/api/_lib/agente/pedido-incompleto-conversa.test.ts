// Pedido que não fecha de primeira (Azon Contabilidade, 03/12/2026, conta Escritório sem empresa cliente):
// "Cnpj 27855368000198, R$ 430 reais" e "M. N. Marques, 430 reais" receberam as duas vezes "Para quem é a nota?".
// Agora: CNPJ sem nome → o nome vem da Receita; nome lido como prestador numa conta sem empresas a escolher → é o
// tomador; e quando ainda falta algo, a resposta diz o que foi entendido e não se repete igual. Banco local; IA,
// WhatsApp e consulta de CNPJ são dublês.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  allowTestUserToAssume,
  assinarTenant,
  canaisDouble,
  createEscritorio,
  createSelfServiceTenant,
  dropEscritorio,
  dropSelfServiceTenant,
  ehPerguntaDeInfo,
  interpreteDouble,
  LINKS_DE_TESTE,
  mensagemDeTexto,
  openRoleDb,
  pedidosDo,
  type Escritorio,
  type SelfServiceTenant,
} from '../../_tests/agente-fixtures.js'
import { sharedTestCertificate } from '../../_tests/certs.js'
import { openTestDb } from '../../_tests/fixtures.js'
import { numeroDaConversa } from './central.js'
import { processarMensagem, TEXTOS, textoDoQueFalta, type ConsultaCnpj, type ConversaDeps } from './conversa.js'
import type { Parsed } from './interprete.js'

const admin = openTestDb()
const servico = openRoleDb('nofiscal_service')
const escritorios: Escritorio[] = []
const avulsos: SelfServiceTenant[] = []

beforeAll(async () => {
  await allowTestUserToAssume(admin.db, 'nofiscal_service')
})
afterAll(async () => {
  for (const e of escritorios) await dropEscritorio(admin.db, e)
  for (const s of avulsos) await dropSelfServiceTenant(admin.db, s)
  await servico.pool.end()
  await admin.pool.end()
})

const CNPJ = '27855368000198'
const CNPJ_FORMATADO = '27.855.368/0001-98'
const RAZAO_DA_RECEITA = 'M N MARQUES SERVICOS LTDA'
const PEDIDO_CNPJ = 'Emite essa nota pra mim \n\nCnpj 27855368000198\nR$ 430 reais'
const PEDIDO_NOME = 'M. N. Marques, 430 reais'

/** O que a IA leu nas mensagens reais da Azon. */
const ROTEIRO: Record<string, Partial<Parsed> & Record<string, unknown>> = {
  [PEDIDO_CNPJ]: { documento: CNPJ, valor: '430.00', intencao: 'emitir' },
  [PEDIDO_NOME]: { prestador: 'M. N. Marques', valor: '430.00', intencao: 'emitir' },
}

function conversa(consulta: ConsultaCnpj | undefined, roteiro = ROTEIRO) {
  const canais = canaisDouble()
  const ia = interpreteDouble(roteiro)
  const deps: ConversaDeps = { db: servico.db, whatsapp: canais.whatsapp, interprete: ia.interprete, links: LINKS_DE_TESTE, consultaCnpj: consulta }
  return {
    enviar: (de: string, texto: string) => processarMensagem(deps, mensagemDeTexto(de, texto)),
    ultimaPara: (para: string) => canais.whatsapps.filter((m) => m.para === para && !ehPerguntaDeInfo(m.texto)).at(-1)?.texto ?? '',
  }
}

const receita = (nome: string | null): ConsultaCnpj => ({ razaoSocial: async (cnpj) => (cnpj === CNPJ ? nome : null) })
const receitaFora: ConsultaCnpj = {
  razaoSocial: async () => {
    throw new Error('BrasilAPI fora')
  },
}

/** Conta Escritório sem nenhuma empresa cliente, como a Azon. */
async function escritorioSemEmpresas(): Promise<{ phone: string; tenantId: string }> {
  const e = await createEscritorio(admin.db, { certificado: sharedTestCertificate().certificado, razaoSocial: 'Azon Contabilidade Consultiva Ltda', empresas: [] })
  escritorios.push(e)
  return { phone: e.mae.ownerPhone, tenantId: e.mae.tenant.id }
}

/** Conta comum (uma empresa só). */
async function contaComum(): Promise<{ phone: string; tenantId: string }> {
  const s = await createSelfServiceTenant(admin.db, { razaoSocial: 'Clinica Bem Estar Ltda', certificado: sharedTestCertificate().certificado })
  avulsos.push(s)
  await assinarTenant(admin.db, s.tenant.id, { status: 'paga' })
  return { phone: s.ownerPhone, tenantId: s.tenant.id }
}

describe('textoDoQueFalta (sem banco)', () => {
  it('diz o que foi entendido', () => {
    expect(textoDoQueFalta({ valor: '430.00' })).toBe(
      'Entendi R$ 430,00, mas não para quem é a nota. Me mande o cliente e o valor juntos, por exemplo: nota pra Studio Lima, 350 reais.',
    )
    expect(textoDoQueFalta({ valor: '430.00', documento: CNPJ, receitaSemNome: true })).toBe(
      `Entendi R$ 430,00 para o CNPJ ${CNPJ_FORMATADO}, mas não achei o nome dessa empresa na Receita. Me mande o pedido de novo com o nome, por exemplo: nota pra NOME DO CLIENTE, CNPJ ${CNPJ_FORMATADO}, R$ 430,00.`,
    )
    expect(textoDoQueFalta({ valor: '150.00', documento: '52998224725' })).toContain('para o CPF 529.982.247-25, mas falta o nome da pessoa')
    expect(textoDoQueFalta({ documento: CNPJ, receitaSemNome: true })).toContain('na Receita, e falta o valor.')
    expect(textoDoQueFalta({ nome: 'Studio Lima' })).toBe(
      'Entendi a nota para Studio Lima, mas faltou o valor. Me mande o cliente e o valor juntos, por exemplo: nota pra Studio Lima, 350 reais.',
    )
    expect(textoDoQueFalta({})).toBe(TEXTOS.faltaTudo)
  })
})

for (const [rotulo, criar] of [
  ['Escritório sem empresa cliente', escritorioSemEmpresas],
  ['conta comum', contaComum],
] as const) {
  describe(`as mensagens reais da Azon (${rotulo})`, () => {
    it('"Cnpj 27855368000198, R$ 430 reais": o nome vem da Receita e o pedido segue para o e-mail', async () => {
      const { phone, tenantId } = await criar()
      const c = conversa(receita(RAZAO_DA_RECEITA))
      await c.enviar(phone, PEDIDO_CNPJ)
      expect(c.ultimaPara(phone)).toBe(
        `É a primeira nota para ${RAZAO_DA_RECEITA} (CNPJ ${CNPJ_FORMATADO}, nome da Receita). Me mande o e-mail de ${RAZAO_DA_RECEITA}.`,
      )
      const [pedido] = await pedidosDo(admin.db, tenantId)
      expect(pedido.etapa).toBe('dados_tomador')

      await c.enviar(phone, 'financeiro@marques.test')
      expect(c.ultimaPara(phone)).toBe(TEXTOS.perguntaDeDescricao)
      await c.enviar(phone, 'padrão')
      const resumo = c.ultimaPara(phone)
      expect(resumo).toContain('*Resumo da nota*')
      expect(resumo).toContain(RAZAO_DA_RECEITA)
      expect(resumo).toContain('*Valor:* R$ 430,00')
    })

    it('Receita sem o nome (ou fora): diz o que entendeu e pede o nome; nada fica aberto', async () => {
      const { phone, tenantId } = await criar()
      for (const consulta of [receita(null), receitaFora, undefined]) {
        const c = conversa(consulta)
        await c.enviar(phone, PEDIDO_CNPJ)
        expect(c.ultimaPara(phone)).toMatch(new RegExp(`^(Ainda não consegui montar a nota com o que você mandou\\. )?Entendi R\\$ 430,00 para o CNPJ ${CNPJ_FORMATADO.replace(/[./]/g, '\\$&')}, mas`))
      }
      expect(await pedidosDo(admin.db, tenantId)).toHaveLength(0)
    })

    it('"M. N. Marques, 430 reais" (a IA leu como prestador): é o tomador', async () => {
      const { phone, tenantId } = await criar()
      const c = conversa(receita(RAZAO_DA_RECEITA))
      await c.enviar(phone, PEDIDO_NOME)
      expect(c.ultimaPara(phone)).toBe('É a primeira nota para M. N. Marques. Me mande o CPF ou CNPJ e o e-mail de M. N. Marques.')
      expect((await pedidosDo(admin.db, tenantId))[0].etapa).toBe('dados_tomador')
    })
  })
}

describe('o que não muda', () => {
  it('prestador que é a própria empresa não vira tomador', async () => {
    const { phone, tenantId } = await contaComum()
    const pedido = 'nota pela Clinica Bem Estar, 430'
    const c = conversa(undefined, { [pedido]: { prestador: 'Clinica Bem Estar', valor: '430.00', intencao: 'emitir' } })
    await c.enviar(phone, pedido)
    expect(c.ultimaPara(phone)).toBe(textoDoQueFalta({ valor: '430.00' }))
    expect(await pedidosDo(admin.db, tenantId)).toHaveLength(0)
  })

  it('a mesma pergunta não sai duas vezes seguidas igual', async () => {
    const { phone } = await contaComum()
    const pedido = 'nota de 430'
    const c = conversa(undefined, { [pedido]: { valor: '430.00', intencao: 'emitir' } })
    const texto = textoDoQueFalta({ valor: '430.00' })
    // Na produção, a saída fica gravada em fiscal_messages (whatsappGravado); aqui, à mão.
    await admin.db.query(
      `insert into nofiscal.fiscal_messages (phone_e164, endereco, direcao, autor, tipo, texto, status) values ($1, $2, 'saida', 'robo', 'texto', $3, 'enviada')`,
      [numeroDaConversa(phone), phone, texto],
    )
    await c.enviar(phone, pedido)
    const resposta = c.ultimaPara(phone)
    expect(resposta).not.toBe(texto)
    expect(resposta).toBe(`Ainda não consegui montar a nota com o que você mandou. ${texto} Se preferir, emita pelo painel: ${LINKS_DE_TESTE.conta}`)
    await admin.db.query('delete from nofiscal.fiscal_messages where phone_e164 = $1', [numeroDaConversa(phone)])
  })
})

describe('conferência das boas-vindas', () => {
  it('"Certo" confirma a configuração; "emite a nota" não', async () => {
    const { phone, tenantId } = await escritorioSemEmpresas()
    const etapa = async () =>
      (await admin.db.query<{ e: string | null }>('select onboarding_etapa as e from nofiscal.fiscal_tenants where id = $1', [tenantId])).rows[0].e
    await admin.db.query(`update nofiscal.fiscal_tenants set onboarding_etapa = 'boas_vindas_conferir' where id = $1`, [tenantId])
    const c = conversa(undefined, { 'emite a nota': { intencao: 'emitir' } })
    await c.enviar(phone, 'emite a nota')
    expect(c.ultimaPara(phone)).toContain('vamos terminar a configuração')
    expect(await etapa()).toBe('boas_vindas_conferir')
    await c.enviar(phone, 'Certo')
    expect(c.ultimaPara(phone)).not.toContain('vamos terminar a configuração')
    expect(await etapa()).not.toBe('boas_vindas_conferir')
  })
})
