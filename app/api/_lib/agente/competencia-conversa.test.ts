// Competência pelo WhatsApp (Betha, 30/11/2026): "competência novembro", "referente a outubro" e "competência 10/2026"
// entram no pedido, aparecem no resumo e vão no payload; a DPS que chega à Sefin sai com dCompet no último dia do mês e
// é validada no XSD oficial. Competência futura não sai (E0015) e a próxima mensagem corrige. Banco local; IA, WhatsApp
// e Sefin de dublê; relógio fixo em 01/12/2026.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  allowTestUserToAssume,
  assinarTenant,
  canaisDouble,
  createSelfServiceTenant,
  criarModelo,
  dropSelfServiceTenant,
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
const DIA_1 = new Date('2026-12-01T12:00:00Z')

beforeAll(async () => {
  await allowTestUserToAssume(admin.db, 'nofiscal_service')
})
afterAll(async () => {
  for (const s of tenants) await dropSelfServiceTenant(admin.db, s)
  await servico.pool.end()
  await admin.pool.end()
})

const PRONTIA = { nome: 'Prontia', documento: '12345678000195', nomeTomador: 'Prontia Saúde', email: 'financeiro@prontia.test', descricao: 'Honorários contábeis' }

async function cenario(comCertificado = false) {
  const s = await createSelfServiceTenant(admin.db, comCertificado ? { certificado: sharedTestCertificate().certificado } : {})
  tenants.push(s)
  await assinarTenant(admin.db, s.tenant.id, { status: 'paga' })
  await criarModelo(admin.db, s.tenant.id, PRONTIA)
  return s
}

type Roteiro = Record<string, Partial<Parsed> & Record<string, unknown>>
function conversa(roteiro: Roteiro) {
  const canais = canaisDouble()
  const ia = interpreteDouble(roteiro)
  const deps: ConversaDeps = { db: servico.db, whatsapp: canais.whatsapp, interprete: ia.interprete, links: LINKS_DE_TESTE, now: () => DIA_1 }
  let lidas = 0
  return {
    canais,
    enviar: (de: string, texto: string) => processarMensagem(deps, mensagemDeTexto(de, texto)),
    novas(para: string): string[] {
      const todas = canais.whatsapps.filter((m) => m.para === para).map((m) => m.texto)
      const out = todas.slice(lidas)
      lidas = todas.length
      return out
    },
  }
}

const payloadDa = async (tenantId: string) => (await notasDoAgente(admin.db, tenantId)).map((n) => n.payload)
const pedido = (valor: string): Partial<Parsed> => ({ tomador: 'Prontia', modelo: 'Prontia', valor, intencao: 'emitir' })

describe('competência pelo WhatsApp', () => {
  it('"competência outubro": aparece no resumo, vai no payload e a DPS sai com dCompet 2026-10-31', async () => {
    const s = await cenario(true)
    const texto = 'nota pra Prontia 1500 competência outubro'
    const c = conversa({ [texto]: pedido('1500.00') })
    await c.enviar(s.ownerPhone, texto)
    const [resumo] = c.novas(s.ownerPhone)
    expect(resumo).toContain('*Resumo da nota*')
    expect(resumo).toContain('*Competência:* outubro/2026 (10/2026)')
    await c.enviar(s.ownerPhone, 'confirmar')
    expect(c.novas(s.ownerPhone)).toEqual([TEXTOS.emitindo])
    expect(await payloadDa(s.tenant.id)).toEqual([expect.objectContaining({ competencia: '2026-10' })])

    const sefin = fakeSefin()
    await rodarWorker(servico.db, { sefin: createSefinClient({ transport: sefin.transport }), tenantId: s.tenant.id, canais: c.canais, now: () => DIA_1 })
    const [dps] = sefin.requests.filter((r) => r.method === 'POST' && r.path === '/nfse').map((r) => r.xml ?? '')
    expect(dps).toContain('<dCompet>2026-10-31</dCompet>')
    expect(await errosXsd(dps, pacoteDaDps(dps))).toEqual([])
  })

  it('"referente a novembro" e sem competência: o mês da emissão não aparece no resumo nem no payload', async () => {
    const s = await cenario()
    const com = 'nota pra Prontia 300 referente a novembro'
    const sem = 'nota pra Prontia 200'
    const c = conversa({ [com]: pedido('300.00'), [sem]: pedido('200.00') })
    await c.enviar(s.ownerPhone, com)
    expect(c.novas(s.ownerPhone)[0]).toContain('*Competência:* novembro/2026 (11/2026)')
    await c.enviar(s.ownerPhone, 'confirmar')
    c.novas(s.ownerPhone)
    await c.enviar(s.ownerPhone, sem)
    expect(c.novas(s.ownerPhone)[0]).not.toContain('Competência')
    await c.enviar(s.ownerPhone, 'confirmar')
    const payloads = await payloadDa(s.tenant.id)
    expect(payloads.find((p) => (p as { valor: string }).valor === '300.00')).toMatchObject({ competencia: '2026-11' })
    expect(payloads.find((p) => (p as { valor: string }).valor === '200.00')).not.toHaveProperty('competencia')
  })

  it('competência futura não sai (E0015); a próxima mensagem com o mês certo volta o resumo', async () => {
    const s = await cenario()
    const texto = 'nota pra Prontia 500 competência 01/2027'
    const c = conversa({ [texto]: pedido('500.00'), 'competência 10/2026': { intencao: 'emitir' } })
    await c.enviar(s.ownerPhone, texto)
    const [recusa] = c.novas(s.ownerPhone)
    expect(recusa).toContain('Não dá para emitir com essa competência')
    expect(recusa).toContain('E0015')
    await c.enviar(s.ownerPhone, 'confirmar')
    expect(await payloadDa(s.tenant.id)).toEqual([])
    c.novas(s.ownerPhone)
    await c.enviar(s.ownerPhone, 'competência 10/2026')
    expect(c.novas(s.ownerPhone)[0]).toContain('*Competência:* outubro/2026 (10/2026)')
    await c.enviar(s.ownerPhone, 'confirmar')
    expect(await payloadDa(s.tenant.id)).toEqual([expect.objectContaining({ competencia: '2026-10', valor: '500.00' })])
  })
})
