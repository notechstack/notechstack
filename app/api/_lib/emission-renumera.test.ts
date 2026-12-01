// Renumeração da DPS quando o Id já existe na Sefin, contra o banco local, com a Sefin em dublê.
// Casos reais: LESLEI SPECIE (23/11/2026, a Sefin devolveu a nota de agosto de outro sistema) e as filhas da
// Dellacont (01/12/2026, E0014 já no primeiro envio e a consulta por Id respondeu 404).
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  createTestTenant,
  dropTestTenant,
  insertQueuedInvoice,
  minutes,
  openTestDb,
  readInvoice,
  sefinDouble,
  type TestTenant,
} from '../_tests/fixtures.js'
import { closeSharedDb } from './db.js'
import { MAX_RENUMERACOES, numeroDoSalto, runEmission } from './emission.js'
import type { EmitirResultado, SefinInvoice } from './sefin.js'

const { db, pool } = openTestDb()
const tenants: TestTenant[] = []

async function tenant(options: Parameters<typeof createTestTenant>[1] = {}) {
  const created = await createTestTenant(db, options)
  tenants.push(created)
  return created
}

const run = (t: TestTenant, sefin: ReturnType<typeof sefinDouble>, at: Date) =>
  runEmission({ db, sefin: sefin.client, now: () => at, tenantId: t.id })

const numerosEmitidos = (sefin: ReturnType<typeof sefinDouble>) =>
  sefin.calls.filter((c) => c.op === 'emitir').map((c) => Number(String(c.idDps).split('-').pop()))

const proximoDaSerie = async (t: TestTenant) =>
  Number((await db.query<{ n: string }>('select next_number as n from nofiscal.fiscal_dps_series where tenant_id = $1', [t.id])).rows[0].n)

const autorizada = (invoice: SefinInvoice): EmitirResultado => ({
  kind: 'authorized',
  chaveAcesso: `CHAVE-${invoice.id_dps}`,
  xmlDps: '<DPS/>',
  xmlNfse: `<NFSe><infDPS><dhEmi>${new Date().toISOString()}</dhEmi></infDPS></NFSe>`,
})
const emUso: EmitirResultado = { kind: 'dps_em_uso', reason: 'E0014 e a consulta por Id respondeu 404' }

function eventosDeRenumeracao(spy: { mock: { calls: unknown[][] } }): Record<string, unknown>[] {
  return spy.mock.calls
    .map((args): Record<string, unknown> | null => {
      try {
        return JSON.parse(String(args[0])) as Record<string, unknown>
      } catch {
        return null
      }
    })
    .filter((e): e is Record<string, unknown> => e?.event === 'nofiscal.dps_numero_em_uso')
}

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(async () => {
  for (const t of tenants) await dropTestTenant(db, t.id)
  await pool.end()
  await closeSharedDb()
})

describe('numeroDoSalto', () => {
  it('vai para o primeiro número do bloco de mil seguinte', () => {
    expect(numeroDoSalto(1)).toBe(1001)
    expect(numeroDoSalto(2)).toBe(1001)
    expect(numeroDoSalto(999)).toBe(1001)
    expect(numeroDoSalto(1001)).toBe(2001)
    expect(numeroDoSalto(2500)).toBe(3001)
  })
})

describe('E0014 com a consulta por Id em 404 (Dellacont, 01/12/2026)', () => {
  it('nota nova: renumera, salta para o bloco seguinte na 2ª colisão e autoriza na mesma rodada', async () => {
    const t0 = new Date()
    const t = await tenant()
    const invoice = await insertQueuedInvoice(db, t.id)
    // Outro sistema já usou a série 1 nos números 1 e 2, e a nota dele não é visível para nós.
    const sefin = sefinDouble({ emitir: ({ invoice: inv }) => (inv.dps_numero <= 2 ? emUso : autorizada(inv)) })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    await run(t, sefin, t0)

    expect(numerosEmitidos(sefin)).toEqual([1, 2, 1001])
    expect(sefin.calls.filter((c) => c.op === 'consultar')).toHaveLength(0)
    const row = await readInvoice(db, invoice.id)
    expect(row.status).toBe('issued')
    expect(Number(row.dps_numero)).toBe(1001)
    expect(row.attempts).toBe(1)
    expect(row.chave_acesso).toBe(`CHAVE-${row.id_dps}`)
    expect(await proximoDaSerie(t)).toBe(1002)
    expect(eventosDeRenumeracao(log)).toMatchObject([
      { numero_usado: 1, numero_novo: 2, motivo: 'nao_visivel', salto: false },
      { numero_usado: 2, numero_novo: 1001, motivo: 'nao_visivel', salto: true },
    ])
  })

  it('a nota seguinte do mesmo tenant continua depois do salto, sem novas colisões', async () => {
    const t0 = new Date()
    const t = await tenant()
    const a = await insertQueuedInvoice(db, t.id)
    const sefin = sefinDouble({ emitir: ({ invoice: inv }) => (inv.dps_numero <= 2 ? emUso : autorizada(inv)) })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await run(t, sefin, t0)
    const b = await insertQueuedInvoice(db, t.id)
    await run(t, sefin, minutes(t0, 1))
    expect(Number((await readInvoice(db, a.id)).dps_numero)).toBe(1001)
    expect(Number((await readInvoice(db, b.id)).dps_numero)).toBe(1002)
    expect(numerosEmitidos(sefin)).toEqual([1, 2, 1001, 1002])
  })

  it('o salto nunca recua a série', async () => {
    const t0 = new Date()
    const t = await tenant({ nextNumber: 1 })
    const invoice = await insertQueuedInvoice(db, t.id)
    const sefin = sefinDouble({
      emitir: async ({ invoice: inv }) => {
        if (inv.dps_numero === 2) {
          // Enquanto esta nota colide, outras notas do tenant já levaram a série a 5000.
          await db.query('update nofiscal.fiscal_dps_series set next_number = 5000 where tenant_id = $1', [t.id])
        }
        return inv.dps_numero <= 2 ? emUso : autorizada(inv)
      },
    })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await run(t, sefin, t0)
    // 1 → 2 (+1); 2 colide → o salto seria 1001, mas a série já está em 5000: fica em 5000.
    expect(numerosEmitidos(sefin)).toEqual([1, 2, 5000])
    expect(Number((await readInvoice(db, invoice.id)).dps_numero)).toBe(5000)
    expect(await proximoDaSerie(t)).toBe(5001)
  })

  it('Id já transmitido numa rodada anterior: não renumera, segue em retentativa (risco de nota em dobro)', async () => {
    const t0 = new Date()
    const t = await tenant()
    const invoice = await insertQueuedInvoice(db, t.id)
    let envios = 0
    const sefin = sefinDouble({
      // 1º envio: a resposta se perdeu. Daí em diante a Sefin diz E0014 e a consulta ainda não acha a nota.
      emitir: () => (++envios === 1 ? { kind: 'unavailable', reason: 'timeout' } : emUso),
      consultar: () => ({ kind: 'not_found' }),
    })
    await run(t, sefin, t0)
    await run(t, sefin, minutes(t0, 2))

    expect(sefin.calls.map((c) => c.op)).toEqual(['emitir', 'consultar', 'emitir'])
    expect(numerosEmitidos(sefin)).toEqual([1, 1])
    const row = await readInvoice(db, invoice.id)
    expect(row.status).toBe('sent')
    expect(Number(row.dps_numero)).toBe(1)
    expect(row.last_error_code).toBe('SEFIN_UNAVAILABLE')
    expect(row.last_error).toContain('não renumera')
    expect(await proximoDaSerie(t)).toBe(2)
  })

  it('para no limite de renumerações por rodada e deixa a nota em retentativa', async () => {
    const t0 = new Date()
    const t = await tenant()
    const invoice = await insertQueuedInvoice(db, t.id)
    const sefin = sefinDouble({ emitir: () => emUso })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await run(t, sefin, t0)

    const numeros = numerosEmitidos(sefin)
    expect(numeros).toHaveLength(MAX_RENUMERACOES)
    expect(numeros.slice(0, 4)).toEqual([1, 2, 1001, 2001])
    const row = await readInvoice(db, invoice.id)
    expect(row.status).toBe('sent')
    expect(row.last_error_code).toBe('SEFIN_UNAVAILABLE')
    expect(row.last_error).toContain('DPS_NUMERO_EM_USO')
  })
})

describe('E0014 com a consulta indisponível', () => {
  it('não renumera: a nota fica em sent com o mesmo número e volta na próxima rodada', async () => {
    const t0 = new Date()
    const t = await tenant()
    const invoice = await insertQueuedInvoice(db, t.id)
    const sefin = sefinDouble({
      emitir: () => ({ kind: 'unavailable', reason: 'E0014 e a consulta não achou a NFS-e (GET /dps respondeu HTTP 503)' }),
    })
    await run(t, sefin, t0)
    const row = await readInvoice(db, invoice.id)
    expect(row.status).toBe('sent')
    expect(Number(row.dps_numero)).toBe(1)
    expect(row.last_error_code).toBe('SEFIN_UNAVAILABLE')
    expect(numerosEmitidos(sefin)).toEqual([1])
    expect(await proximoDaSerie(t)).toBe(2)
  })
})

describe('Sefin devolve a nota de outro sistema (LESLEI, 23/11/2026)', () => {
  const deAgosto = (inv: SefinInvoice): EmitirResultado => ({
    kind: 'authorized',
    chaveAcesso: `CHAVE-AGOSTO-${inv.id_dps}`,
    xmlDps: '<DPS/>',
    xmlNfse: '<NFSe><infDPS><dhEmi>2026-08-20T14:37:41+00:00</dhEmi></infDPS></NFSe>',
  })

  it('renumera e autoriza com a nota certa; da 2ª colisão em diante salta de bloco', async () => {
    const t0 = new Date()
    const t = await tenant()
    const invoice = await insertQueuedInvoice(db, t.id)
    const sefin = sefinDouble({ emitir: ({ invoice: inv }) => (inv.dps_numero <= 2 ? deAgosto(inv) : autorizada(inv)) })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await run(t, sefin, t0)

    expect(numerosEmitidos(sefin)).toEqual([1, 2, 1001])
    const row = await readInvoice(db, invoice.id)
    expect(row.status).toBe('issued')
    expect(row.chave_acesso).toBe(`CHAVE-${row.id_dps}`)
    expect(eventosDeRenumeracao(log)).toMatchObject([
      { motivo: 'outro_sistema', salto: false },
      { motivo: 'outro_sistema', salto: true },
    ])
  })

  it('na retentativa, a consulta acha a nota de outro sistema: renumera e o Id novo pode renumerar de novo no 404', async () => {
    const t0 = new Date()
    const t = await tenant()
    const invoice = await insertQueuedInvoice(db, t.id)
    let envios = 0
    const sefin = sefinDouble({
      emitir: ({ invoice: inv }) => {
        envios++
        if (envios === 1) return { kind: 'unavailable', reason: 'timeout' }
        return inv.dps_numero === 2 ? emUso : autorizada(inv)
      },
      consultar: ({ idDps }) =>
        idDps.endsWith('-1')
          ? { kind: 'found', chaveAcesso: 'CHAVE-AGOSTO', xmlNfse: '<NFSe><dhEmi>2026-08-20T14:37:41+00:00</dhEmi></NFSe>' }
          : { kind: 'not_found' },
    })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await run(t, sefin, t0)
    await run(t, sefin, minutes(t0, 2))

    // nº 1 é de outro sistema (achado); nº 2 é inédito e dá E0014+404 → salta para 1001.
    expect(numerosEmitidos(sefin)).toEqual([1, 2, 1001])
    const row = await readInvoice(db, invoice.id)
    expect(row.status).toBe('issued')
    expect(Number(row.dps_numero)).toBe(1001)
  })
})
