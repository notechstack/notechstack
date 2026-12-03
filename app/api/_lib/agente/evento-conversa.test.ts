// Evento pelo WhatsApp (Robson, Contabilidade Bragantina, 03/12/2026): nota de evento (12.08.01) recusada pela Sefin
// com E0390, porque a nó não mandava o grupo `atvEvento`. Agora o agente pede o nome, a data e o local do evento antes
// do resumo, a próxima mensagem completa o pedido sem *corrigir*, e a DPS sai com `serv/atvEvento`, validada no XSD.
// Banco local, IA, WhatsApp e Sefin de dublê.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  allowTestUserToAssume,
  assinarTenant,
  canaisDouble,
  createSelfServiceTenant,
  criarModelo,
  dropSelfServiceTenant,
  ehPerguntaDeInfo,
  interpreteDouble,
  LINKS_DE_TESTE,
  mensagemDeTexto,
  notasDoAgente,
  openRoleDb,
  rodarWorker,
  type SelfServiceTenant,
} from '../../_tests/agente-fixtures.js'
import { sharedTestCertificate } from '../../_tests/certs.js'
import { openTestDb } from '../../_tests/fixtures.js'
import { fakeSefin } from '../../_tests/sefin-fake.js'
import { errosXsd, pacoteDaDps } from '../../_tests/xsd.js'
import { createSefinClient } from '../sefin-client.js'
import { processarMensagem, TEXTOS, type ConversaDeps } from './conversa.js'
import type { Parsed } from './interprete.js'

const admin = openTestDb()
const servico = openRoleDb('nofiscal_service')
const tenants: SelfServiceTenant[] = []

beforeAll(async () => {
  await allowTestUserToAssume(admin.db, 'nofiscal_service')
})
afterAll(async () => {
  for (const s of tenants) await dropSelfServiceTenant(admin.db, s)
  await servico.pool.end()
  await admin.pool.end()
})

const ASHLAND = { nome: 'Ashland', documento: '12345678000195', nomeTomador: 'Ashland Industria de Ingredientes do Brasil Ltda.', email: 'fiscal@ashland.test', descricao: 'Organização de evento', codigo: '120801' }
const ASHLAND_PARSED = { tomador: 'Ashland', modelo: 'Ashland', valor: '6000.00', intencao: 'emitir' } as const
const ENDERECO = { logradouro: 'Rua das Flores', numero: '120', bairro: 'Centro', cep: '12900-000' }
const ANO = new Date().getUTCFullYear()

async function cenario(comCertificado = false) {
  const s = await createSelfServiceTenant(admin.db, comCertificado ? { certificado: sharedTestCertificate().certificado } : {})
  tenants.push(s)
  await assinarTenant(admin.db, s.tenant.id, { status: 'paga' })
  await criarModelo(admin.db, s.tenant.id, ASHLAND)
  return s
}

type Roteiro = Record<string, Partial<Parsed> & Record<string, unknown>>
function conversa(roteiro: Roteiro) {
  const canais = canaisDouble()
  const ia = interpreteDouble(roteiro)
  const deps: ConversaDeps = { db: servico.db, whatsapp: canais.whatsapp, interprete: ia.interprete, links: LINKS_DE_TESTE }
  let lidas = 0
  return {
    canais,
    enviar: (de: string, texto: string) => processarMensagem(deps, mensagemDeTexto(de, texto)),
    novas(para: string): string[] {
      const todas = canais.whatsapps.filter((m) => m.para === para).map((m) => m.texto)
      const out = todas.slice(lidas)
      lidas = todas.length
      return out.filter((t) => !ehPerguntaDeInfo(t))
    },
  }
}

const payloads = async (tenantId: string) => (await notasDoAgente(admin.db, tenantId)).map((n) => n.payload as { servico: Record<string, unknown> })

describe('evento pelo WhatsApp (E0390)', () => {
  it('sem os dados do evento, o agente pergunta; a resposta completa o pedido e a DPS sai com serv/atvEvento', async () => {
    const s = await cenario(true)
    const resposta = 'Casamento Ana e Pedro, 06/12, Rua das Flores, 120, Centro, CEP 12900-000, Atibaia/SP'
    const c = conversa({
      'nota pra Ashland, 6000': ASHLAND_PARSED,
      [resposta]: { evento: { nome: 'Casamento Ana e Pedro', data_inicio: '06/12', ...ENDERECO, cidade: 'Atibaia/SP' }, intencao: 'outro' },
    })
    await c.enviar(s.ownerPhone, 'nota pra Ashland, 6000')
    const [pergunta] = c.novas(s.ownerPhone)
    expect(pergunta).toMatch(/^Este serviço é de eventos, e a Sefin exige os dados do evento na nota\. Nada foi emitido ainda\./)
    expect(pergunta).toContain('Me mande o nome do evento, a data')

    // "confirmar" antes dos dados do evento não emite.
    await c.enviar(s.ownerPhone, 'confirmar')
    expect(await notasDoAgente(admin.db, s.tenant.id)).toHaveLength(0)
    expect(c.novas(s.ownerPhone)[0]).toMatch(/^Este serviço é de eventos/)

    // Os dados, sem *corrigir*: o resumo sai com o evento e o local (o ISS do item 12 é devido lá).
    await c.enviar(s.ownerPhone, resposta)
    const [resumo] = c.novas(s.ownerPhone)
    expect(resumo).toContain(
      `*Local da prestação:* Atibaia/SP (o ISS deste serviço é devido nessa cidade)\n*Evento:* Casamento Ana e Pedro, 06/12/${ANO} - Rua das Flores, 120 - Centro, CEP 12900-000\n`,
    )

    await c.enviar(s.ownerPhone, 'confirmar')
    expect(c.novas(s.ownerPhone)).toEqual([TEXTOS.emitindo])
    const [payload] = await payloads(s.tenant.id)
    expect(payload.servico.evento).toEqual({
      nome: 'Casamento Ana e Pedro',
      data_inicio: `${ANO}-12-06`,
      data_fim: `${ANO}-12-06`,
      cep: '12900000',
      logradouro: 'Rua das Flores',
      numero: '120',
      bairro: 'Centro',
    })
    expect(payload.servico.municipio_prestacao_ibge).toBe('3504107')

    const sefin = fakeSefin()
    await rodarWorker(servico.db, { sefin: createSefinClient({ transport: sefin.transport }), tenantId: s.tenant.id, canais: c.canais, now: () => new Date() })
    const [dps] = sefin.requests.filter((r) => r.method === 'POST' && r.path === '/nfse').map((r) => r.xml ?? '')
    expect(dps).toContain(
      `<atvEvento><xNome>Casamento Ana e Pedro</xNome><dtIni>${ANO}-12-06</dtIni><dtFim>${ANO}-12-06</dtFim><end><CEP>12900000</CEP><xLgr>Rua das Flores</xLgr><nro>120</nro><xBairro>Centro</xBairro></end></atvEvento>`,
    )
    expect(dps).toContain('<cLocPrestacao>3504107</cLocPrestacao>')
    expect(await errosXsd(dps, pacoteDaDps(dps))).toEqual([])
  })

  it('dados no próprio pedido: resumo direto; incompletos pedem só o que falta; endereço lido como obra vale para o evento', async () => {
    const s = await cenario()
    const completo = 'nota pra Ashland, 6000, evento Formatura dia 05/12 na Rua das Flores, 120, Centro, CEP 12900-000'
    const parcial = 'nota pra Ashland, 6000, evento Formatura dia 05/12'
    const endereco = 'Rua das Flores, 120, Centro, CEP 12900-000'
    const c = conversa({
      [completo]: { ...ASHLAND_PARSED, evento: { nome: 'Formatura', data_inicio: '05/12', ...ENDERECO } },
      [parcial]: { ...ASHLAND_PARSED, evento: { nome: 'Formatura', data_inicio: '05/12' } },
      // A IA às vezes lê um endereço solto como o da obra: no pedido de evento, ele é o do evento.
      [endereco]: { obra: ENDERECO, intencao: 'outro' },
    })
    await c.enviar(s.ownerPhone, completo)
    const [resumo] = c.novas(s.ownerPhone)
    expect(resumo).toContain(`*Evento:* Formatura, 05/12/${ANO} - Rua das Flores, 120 - Centro, CEP 12900-000\n`)
    await c.enviar(s.ownerPhone, 'descartar')
    c.novas(s.ownerPhone)

    await c.enviar(s.ownerPhone, parcial)
    expect(c.novas(s.ownerPhone)).toEqual(['Para a nota do evento, faltou o CEP, a rua, o número e o bairro. Me mande o que falta, e eu monto a nota. Ou responda *descartar*.'])
    await c.enviar(s.ownerPhone, endereco)
    expect(c.novas(s.ownerPhone)[0]).toContain(`*Evento:* Formatura, 05/12/${ANO} - Rua das Flores, 120 - Centro, CEP 12900-000\n`)
    await c.enviar(s.ownerPhone, 'confirmar')
    const [payload] = await payloads(s.tenant.id)
    expect(payload.servico.evento).toMatchObject({ nome: 'Formatura', data_inicio: `${ANO}-12-05`, cep: '12900000' })
    expect(payload.servico).not.toHaveProperty('obra')
    // Sem cidade do evento, vale a da empresa: o local não entra no payload.
    expect(payload.servico.municipio_prestacao_ibge).toBeUndefined()
  })

  it('código fora do item 12 ignora os dados do evento', async () => {
    const s = await cenario()
    const pedido = 'nota pra Ashland, 6000, código 17.19.01, evento Formatura dia 05/12 na Rua das Flores, 120, Centro, CEP 12900-000'
    const c = conversa({ [pedido]: { ...ASHLAND_PARSED, codigo_servico: '171901', evento: { nome: 'Formatura', data_inicio: '05/12', ...ENDERECO } } })
    await c.enviar(s.ownerPhone, pedido)
    const [resumo] = c.novas(s.ownerPhone).slice(-1)
    expect(resumo).toContain('*Resumo da nota*')
    expect(resumo).not.toContain('Evento:')
  })
})
