// C39: nenhuma rota em app/api/ aceita PFX ou senha (critério 31).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { NFSE_ROUTES } from '../_lib/nfse-routes.js'
import { closeSharedDb } from '../_lib/db.js'
import { createTestTenant, dropTestTenant, openTestDb, TEST_DATABASE_URL, validPayload, type TestTenant } from './fixtures.js'

process.env.NOFISCAL_DATABASE_URL = TEST_DATABASE_URL
const { default: entry } = await import('../v1/nfse.js')

type ApiBody = { error: { code: string } }
const read = async (res: Response) => (await res.json()) as ApiBody

const APP_DIR = fileURLToPath(new URL('../../', import.meta.url))
const API_DIR = join(APP_DIR, 'api')
const CERTIFICATE_WORDS = /cert|pfx|p12|senha|password|passphrase/i

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

const posix = (path: string) => relative(APP_DIR, path).split(sep).join('/')

// Mesma regra da Vercel: vira função todo arquivo de código em api/ cujo caminho não tem
// segmento começando com "_" ou "." (fs-detectors, maybeGetApiBuilder).
const functionFiles = () =>
  walk(API_DIR)
    .map(posix)
    .filter((path) => /\.(?:[cm]?[jt]s|tsx?)$/.test(path) && !path.endsWith('.d.ts'))
    .filter((path) => !path.split('/').some((segment) => segment.startsWith('_') || segment.startsWith('.')))
    .sort()

const { db, pool } = openTestDb()
const tenants: TestTenant[] = []

afterAll(async () => {
  for (const t of tenants) await dropTestTenant(db, t.id)
  await pool.end()
  await closeSharedDb()
})

describe('rotas do Nó Fiscal', () => {
  it('nenhuma rota de certificado', async () => {
    // O critério 31 foi substituído pelo agente fiscal (Impact da tarefa e Landing de
    // .checks/agente-fiscal-whatsapp.md, lote A): a única rota que recebe A1 é a do cadastro,
    // autenticada e gravando por nofiscal.onboarding_set_certificate. O lote B acrescenta o
    // webhook da Meta (Landing, "Provas do motor que esta feature muda"). A v2 (.checks/agente-fiscal-v2.md)
    // acrescenta a ativação do WhatsApp (lote C), que não recebe A1, e a base de clientes do
    // onboarding (lote D), que lê o A1 só por `read_certificate`, como o motor. A central de conversas
    // (29/10/2026) lê e manda mensagens do WhatsApp e não toca no A1. O PDF da nota no painel do
    // Escritório (05/11/2026) só lê o XML da nota emitida. A procuração do cadastro (11/11/2026) só grava a
    // declaração e confere no ADN com o A1 do procurador, lido por `read_certificate`, sem receber certificado.
    // A emissão pelo painel (16/11/2026) só cria a nota na fila, como o "confirmar" do agente: quem assina é o worker.
    // A NF-e pelo painel (17/11/2026, .design/agente-fiscal-nfe.md) também só cria a nota na fila e lê o XML autorizado;
    // o A1 da própria empresa é lido pelo worker por `read_certificate`, e a rota nunca recebe certificado.
    // O módulo Guias (19/11/2026) assina URLs do Storage para os PDFs das guias e serve o link /g/<token>; nenhuma das
    // duas rotas recebe arquivo nem toca no A1. As tabelas de notas do painel (01/12/2026, relatorio-notas.ts) só leem o
    // XML das notas emitidas (lista, XML da NFS-e e .zip em partes).
    const ONBOARDING_CERTIFICATE = 'api/v1/onboarding/certificate.ts'
    expect(functionFiles()).toEqual([
      'api/internal/nfse-worker.ts',
      'api/v1/fiscal/central.ts',
      'api/v1/fiscal/emissao.ts',
      'api/v1/fiscal/guia-link.ts',
      'api/v1/fiscal/guias.ts',
      'api/v1/fiscal/nfe.ts',
      'api/v1/fiscal/nota-pdf.ts',
      'api/v1/fiscal/relatorio.ts',
      'api/v1/nfse.ts',
      'api/v1/onboarding/ativacao.ts',
      ONBOARDING_CERTIFICATE,
      'api/v1/onboarding/clientes.ts',
      'api/v1/onboarding/procuracao.ts',
      'api/whatsapp/webhook.ts',
    ])
    for (const path of functionFiles().filter((p) => p !== ONBOARDING_CERTIFICATE)) {
      expect(path).not.toMatch(CERTIFICATE_WORDS)
    }
    for (const route of NFSE_ROUTES) expect(route.path).not.toMatch(CERTIFICATE_WORDS)

    const vercel = JSON.parse(readFileSync(join(APP_DIR, 'vercel.json'), 'utf8')) as {
      rewrites: { source: string; destination: string }[]
    }
    for (const rewrite of vercel.rewrites.filter((r) => r.destination.startsWith('/api/'))) {
      expect(rewrite.source).not.toMatch(CERTIFICATE_WORDS)
    }

    // Nenhum código publicado chama a função que grava o A1. O segredo do webhook só é gravado pela aba API do painel
    // (sessão da conta Escritório, migração 20261119090000), nunca por rota de chave de API.
    const publicados = walk(API_DIR).filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts') && !posix(path).startsWith('api/_tests/'))
    for (const path of publicados) {
      const source = readFileSync(path, 'utf8')
      expect(source).not.toMatch(/upsert_certificate/)
      if (posix(path) !== 'api/_lib/parceiro/painel-integracao.ts') expect(source, path).not.toMatch(/set_webhook_secret/)
    }

    // A única rota que recebe corpo recusa campos de certificado, em qualquer nível.
    const t = await createTestTenant(db)
    tenants.push(t)
    const attempts = [
      { external_id: 'cert-1', ...validPayload(), certificado: { pfx_base64: 'MIIK', password: 'segredo' } },
      { external_id: 'cert-2', ...validPayload(), pfx: 'MIIK', senha: 'segredo' },
      { external_id: 'cert-3', ...validPayload(), tomador: { ...validPayload().tomador, password: 'segredo' } },
    ]
    for (const body of attempts) {
      const res = await entry.fetch(
        new Request('https://app.notechstack.com.br/api/v1/nfse', {
          method: 'POST',
          headers: { 'x-api-key': t.apiKey, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      )
      expect(res.status).toBe(422)
      expect((await read(res)).error.code).toBe('UNKNOWN_FIELD')
    }
    const { rows } = await db.query('select 1 from nofiscal.fiscal_invoices where tenant_id = $1', [t.id])
    expect(rows).toHaveLength(0)
  })
})
