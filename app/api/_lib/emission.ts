// Motor de emissão: leva as notas de `queued` a `issued` ou `rejected`, chamado pelo worker
// (`api/internal/nfse-worker.ts`), nunca pela requisição da Prontia (Unresolved 26).
//
// Estados (seção States da tarefa): queued → signing → sent → issued | rejected.
// Retentativa (critério 10 e Unresolved 13, forma literal no Landing do checklist):
// - `attempts` conta rodadas que tocam a Sefin; nunca passa de 5 (CHECK no banco e aqui);
// - antes de transmitir, a nota vai a `sent` com `next_attempt_at` = agora + espera, que é
//   também a trava contra outro worker; esperas de 1, 5, 15, 60 e 240 min;
// - da 2ª rodada em diante, consulta pela DPS (`id_dps`) antes de reenviar;
// - depois da 5ª falha, a rodada seguinte só consulta: achou → issued; senão → rejected
//   com `last_error_code = 'SEFIN_UNAVAILABLE'`.
// Pausas: tenant inativo (critério 27) e certificado vencido (critério 17) não são
// selecionados; a nota fica `queued` e sai sozinha quando o tenant volta ou o A1 é trocado.
// Procuração (migração 20261111180000): o certificado é o de `fiscal_certificados_de_emissao`, que é o A1
// próprio ou, no modo `procuracao`, o do procurador; sem procuração viva, a nota fica na fila como sem A1.
// Configuração incompleta (série única, `p_tot_trib_sn` fora do MEI) deixa a nota `queued` com o código
// `SERIE_NOT_CONFIGURED` ou `TRIBUTOS_NOT_CONFIGURED` e a revê em 5 min.
// O limite do plano não entra na seleção (critério 29).
import type { Db, Queryable } from './db.js'
import { allocateDpsNumber } from './dps-number.js'
import { pTotTribDaLinha, tributosConfigurados } from './dps-builder.js'
import { logEvent } from './log.js'
import { errorText, MAX_ERROR_LENGTH, redactCertificate } from './redact.js'
import type {
  Ambiente,
  Certificado,
  ConsultaResultado,
  EmitirResultado,
  SefinClient,
  SefinInvoice,
  SefinTenant,
} from './sefin.js'

export const MAX_ATTEMPTS = 5
export const BACKOFF_MINUTES = [1, 5, 15, 60, 240] as const
export const CLAIM_LEASE_MINUTES = 5
export const DEFAULT_BATCH = 25
/** Folga de relógio na conferência de dono: a DPS desta nota só é montada depois de `created_at`. */
export const MARGEM_DONO_MS = 10 * 60_000
/** Quantos números já usados por outro sistema o motor pula numa rodada antes de deixar para a próxima. */
export const MAX_RENUMERACOES = 40
/** Da 2ª renumeração seguida em diante, a série salta para o bloco de mil seguinte em vez de +1. */
export const BLOCO_SALTO = 1000

/**
 * Primeiro número do bloco de mil acima do número usado: 1 → 1001, 2 → 1001, 1001 → 2001.
 * Caso real (01/12/2026, filhas da Dellacont): outro sistema já tinha usado série 1 desde o nº 1; ir de um em um
 * gasta uma transmissão por número ocupado. O salto põe a série longe da faixa do outro sistema de uma vez.
 */
export function numeroDoSalto(numeroUsado: number): number {
  return (Math.floor(numeroUsado / BLOCO_SALTO) + 1) * BLOCO_SALTO + 1
}

/**
 * A NFS-e que a Sefin devolveu para a nossa DPS (E0014 ou consulta por Id) é mesmo desta nota?
 * O Id da DPS é município + CNPJ + série + número: se outro sistema da empresa (o da prefeitura, outro emissor)
 * já usou a mesma série e número, a Sefin devolve a nota DELE. Caso real (LESLEI SPECIE, 23/11/2026): série 1
 * nº 1 e 2 já usados em 20/08/2026; o motor gravou as notas de agosto como se fossem as novas. A DPS desta nota
 * é montada depois de `created_at`, então `dhEmi` anterior a isso (com folga de relógio) é de outra nota.
 * Sem `dhEmi` legível não dá para julgar: mantém o comportamento anterior (aceita).
 */
export function nfseDestaNota(xmlNfse: string, criadaEm: Date): boolean {
  const m = /<(?:[A-Za-z0-9_]+:)?dhEmi>([^<]+)<\//.exec(xmlNfse)
  if (!m) return true
  const emitidaEm = Date.parse(m[1])
  if (Number.isNaN(emitidaEm)) return true
  return emitidaEm >= criadaEm.getTime() - MARGEM_DONO_MS
}

/** Estados que disparam o callback ao cliente (Landing, lotes 2a e 2b). */
export type FinalStatus = 'issued' | 'rejected' | 'cancelled' | 'cancel_refused'

export type EmissionDeps = {
  db: Db
  sefin: SefinClient
  now: () => Date
  /** Chamado quando a nota chega a `issued` ou `rejected` (callback ao cliente, critério 3). */
  onFinal?: (invoiceId: string, status: FinalStatus) => Promise<void>
  limit?: number
  /** Restringe a execução a um tenant (testes e reprocessamento manual). */
  tenantId?: string
}

export type EmissionSummary = {
  claimed: number
  issued: number
  rejected: number
  retrying: number
  skipped_serie: number
  skipped_tributos: number
  failed: number
  paused_cert_expired: number
}

type Plan = 'transmit' | 'retry' | 'final_consult' | 'skip' | 'skip_tributos'

type ClaimedRow = {
  id: string
  tenant_id: string
  external_id: string
  status: 'queued' | 'signing' | 'sent'
  payload: unknown
  dps_serie: string | null
  dps_numero: string | null
  id_dps: string | null
  attempts: number
  cnpj: string
  razao_social: string
  inscricao_municipal: string | null
  codigo_municipio_ibge: string
  regime: string
  ambiente: Ambiente
  p_tot_trib_sn: string | null
  p_tot_trib_fed: string | null
  p_tot_trib_est: string | null
  p_tot_trib_mun: string | null
  nbs_padrao: string | null
}

type Claimed = { plan: Plan; tenant: SefinTenant; invoice: SefinInvoice | null; attempts: number }

const minutesFrom = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000)

export async function runEmission(deps: EmissionDeps): Promise<EmissionSummary> {
  const now = deps.now()
  const summary: EmissionSummary = {
    claimed: 0,
    issued: 0,
    rejected: 0,
    retrying: 0,
    skipped_serie: 0,
    skipped_tributos: 0,
    failed: 0,
    paused_cert_expired: await markCertExpired(deps.db, now, deps.tenantId ?? null),
  }
  const tried: string[] = []
  const limit = deps.limit ?? DEFAULT_BATCH

  for (let i = 0; i < limit; i++) {
    let claimed: (Claimed & { id: string }) | null
    try {
      claimed = await deps.db.transaction((tx) => claimNext(tx, deps.sefin, now, deps.tenantId ?? null, tried))
    } catch (error) {
      summary.failed++
      logEvent('nofiscal.claim_failed', { error_name: error instanceof Error ? error.name : 'unknown' })
      const stuck = (error as { invoiceId?: string }).invoiceId
      if (!stuck) break
      tried.push(stuck)
      continue
    }
    if (!claimed) break
    tried.push(claimed.id)
    summary.claimed++
    if (claimed.plan === 'skip') {
      summary.skipped_serie++
      continue
    }
    if (claimed.plan === 'skip_tributos') {
      summary.skipped_tributos++
      continue
    }
    const outcome = await processClaimed(deps, now, claimed)
    summary[outcome]++
    if (outcome === 'issued' || outcome === 'rejected') await notifyFinal(deps, claimed.id, outcome)
  }

  logEvent('nofiscal.emission_run', summary)
  return summary
}

/** Contrato com a Prontia (Landing, lote 3): nota pausada pelo critério 17 expõe `CERT_EXPIRED`. */
async function markCertExpired(db: Queryable, now: Date, tenantId: string | null): Promise<number> {
  const { rowCount } = await db.query(
    `update nofiscal.fiscal_invoices i
        set last_error_code = 'CERT_EXPIRED', updated_at = $1
       from nofiscal.fiscal_certificados_de_emissao c
      where c.tenant_id = i.tenant_id
        and c.not_after <= $1
        and i.status = 'queued'
        and i.last_error_code is distinct from 'CERT_EXPIRED'
        and ($2::uuid is null or i.tenant_id = $2)`,
    [now, tenantId],
  )
  return rowCount
}

async function claimNext(
  tx: Queryable,
  sefin: SefinClient,
  now: Date,
  tenantId: string | null,
  tried: string[],
): Promise<(Claimed & { id: string }) | null> {
  const { rows } = await tx.query<ClaimedRow>(
    `select i.id, i.tenant_id, i.external_id, i.status, i.payload, i.dps_serie, i.dps_numero, i.id_dps, i.attempts,
            t.cnpj, t.razao_social, t.inscricao_municipal, t.codigo_municipio_ibge, t.regime, t.ambiente, t.p_tot_trib_sn, t.nbs_padrao,
            t.p_tot_trib_fed::text as p_tot_trib_fed, t.p_tot_trib_est::text as p_tot_trib_est, t.p_tot_trib_mun::text as p_tot_trib_mun
       from nofiscal.fiscal_invoices i
       join nofiscal.fiscal_tenants t on t.id = i.tenant_id
       join nofiscal.fiscal_certificados_de_emissao c on c.tenant_id = t.id
      where t.active
        and c.not_after > $1
        and i.status in ('queued', 'signing', 'sent')
        and (i.next_attempt_at is null or i.next_attempt_at <= $1)
        and ($2::uuid is null or i.tenant_id = $2)
        and not (i.id = any($3::uuid[]))
      order by i.created_at
      limit 1
      for update of i skip locked`,
    [now, tenantId, tried],
  )
  const row = rows[0]
  if (!row) return null

  const tenant: SefinTenant = {
    id: row.tenant_id,
    cnpj: row.cnpj,
    razao_social: row.razao_social,
    inscricao_municipal: row.inscricao_municipal,
    codigo_municipio_ibge: row.codigo_municipio_ibge,
    regime: row.regime,
    ambiente: row.ambiente,
    p_tot_trib_sn: row.p_tot_trib_sn,
    p_tot_trib: pTotTribDaLinha(row),
    nbs_padrao: row.nbs_padrao,
  }
  const lease = minutesFrom(now, CLAIM_LEASE_MINUTES)

  try {
    if (row.status === 'queued') {
      const series = await tx.query<{ serie: string }>(
        'select serie from nofiscal.fiscal_dps_series where tenant_id = $1 order by serie limit 2',
        [row.tenant_id],
      )
      if (series.rows.length !== 1) {
        await tx.query(
          `update nofiscal.fiscal_invoices
              set last_error_code = 'SERIE_NOT_CONFIGURED', next_attempt_at = $2, updated_at = $3
            where id = $1`,
          [row.id, lease, now],
        )
        return { id: row.id, plan: 'skip', tenant, invoice: null, attempts: row.attempts }
      }
      if (!tributosConfigurados(tenant)) {
        await tx.query(
          `update nofiscal.fiscal_invoices
              set last_error_code = 'TRIBUTOS_NOT_CONFIGURED', next_attempt_at = $2, updated_at = $3
            where id = $1`,
          [row.id, lease, now],
        )
        return { id: row.id, plan: 'skip_tributos', tenant, invoice: null, attempts: row.attempts }
      }
      const serie = series.rows[0].serie
      const numero = await allocateDpsNumber(tx, row.tenant_id, serie)
      const idDps = sefin.idDps({ tenant, serie, numero })
      await tx.query(
        `update nofiscal.fiscal_invoices
            set status = 'signing', dps_serie = $2, dps_numero = $3, id_dps = $4,
                last_error_code = null, last_error = null, next_attempt_at = $5, updated_at = $6
          where id = $1`,
        [row.id, serie, numero, idDps, lease, now],
      )
      return {
        id: row.id,
        plan: 'transmit',
        tenant,
        attempts: row.attempts,
        invoice: { id: row.id, external_id: row.external_id, payload: row.payload, dps_serie: serie, dps_numero: numero, id_dps: idDps },
      }
    }

    const invoice: SefinInvoice = {
      id: row.id,
      external_id: row.external_id,
      payload: row.payload,
      dps_serie: row.dps_serie as string,
      dps_numero: Number(row.dps_numero),
      id_dps: row.id_dps as string,
    }

    if (row.status === 'signing') {
      // Lease vencido em `signing`: nada foi transmitido ainda (a nota vai a `sent` antes).
      await tx.query('update nofiscal.fiscal_invoices set next_attempt_at = $2, updated_at = $3 where id = $1', [
        row.id,
        lease,
        now,
      ])
      return { id: row.id, plan: 'transmit', tenant, invoice, attempts: row.attempts }
    }

    if (row.attempts >= MAX_ATTEMPTS) {
      await tx.query('update nofiscal.fiscal_invoices set next_attempt_at = $2, updated_at = $3 where id = $1', [
        row.id,
        lease,
        now,
      ])
      return { id: row.id, plan: 'final_consult', tenant, invoice, attempts: row.attempts }
    }

    const attempts = row.attempts + 1
    await tx.query(
      'update nofiscal.fiscal_invoices set attempts = $2, next_attempt_at = $3, updated_at = $4 where id = $1',
      [row.id, attempts, minutesFrom(now, BACKOFF_MINUTES[attempts - 1]), now],
    )
    return { id: row.id, plan: 'retry', tenant, invoice, attempts }
  } catch (error) {
    // A transação volta inteira (o número alocado também); a nota não é tentada de novo nesta execução.
    Object.assign(error as object, { invoiceId: row.id })
    throw error
  }
}

type Outcome = 'issued' | 'rejected' | 'retrying' | 'failed'

async function processClaimed(deps: EmissionDeps, now: Date, claimed: Claimed & { id: string }): Promise<Outcome> {
  const { db, sefin } = deps
  // Muda quando o número da DPS já foi usado por outro sistema (renumerar).
  let invoice = claimed.invoice as SefinInvoice
  try {
    const certificado = await readCertificate(db, claimed.tenant.id)
    if (!certificado) {
      logEvent('nofiscal.certificate_missing', { invoice_id: claimed.id })
      return 'failed'
    }
    const cert = certificado
    const criada = await db.query<{ created_at: Date }>('select created_at from nofiscal.fiscal_invoices where id = $1', [
      claimed.id,
    ])
    const criadaEm = new Date(criada.rows[0]?.created_at ?? now)

    const consultar = async (): Promise<ConsultaResultado> => {
      try {
        return await sefin.consultarPorIdDps({ tenant: claimed.tenant, idDps: invoice.id_dps, certificado: cert })
      } catch (error) {
        return { kind: 'unavailable', reason: errorText(error) }
      }
    }
    const emitir = async (): Promise<EmitirResultado> => {
      try {
        return await sefin.emitir({ tenant: claimed.tenant, invoice, certificado: cert })
      } catch (error) {
        return { kind: 'unavailable', reason: errorText(error) }
      }
    }
    let renumeracoes = 0
    /**
     * Número da DPS já usado por outro sistema: pega o próximo da série e grava na nota (que segue `sent`).
     * Da 2ª renumeração seguida em diante, a série salta antes para o bloco de mil seguinte (`numeroDoSalto`).
     */
    const renumerar = async (motivo: 'outro_sistema' | 'nao_visivel'): Promise<boolean> => {
      const anterior = invoice.dps_numero
      const salto = renumeracoes >= 1 ? numeroDoSalto(anterior) : null
      const novo = await db.transaction(async (tx) => {
        if (salto !== null) {
          // Só avança a série; se outra nota já passou do salto, fica onde está.
          await tx.query(
            `update nofiscal.fiscal_dps_series set next_number = greatest(next_number, $3)
              where tenant_id = $1 and serie = $2`,
            [claimed.tenant.id, invoice.dps_serie, salto],
          )
        }
        const numero = await allocateDpsNumber(tx, claimed.tenant.id, invoice.dps_serie)
        const idDps = sefin.idDps({ tenant: claimed.tenant, serie: invoice.dps_serie, numero })
        const r = await tx.query(
          `update nofiscal.fiscal_invoices set dps_numero = $2, id_dps = $3, updated_at = $4 where id = $1 and status = 'sent'`,
          [claimed.id, numero, idDps, now],
        )
        return r.rowCount === 1 ? { numero, idDps } : null
      })
      if (!novo) return false
      renumeracoes++
      invoice = { ...invoice, dps_numero: novo.numero, id_dps: novo.idDps }
      logEvent('nofiscal.dps_numero_em_uso', {
        invoice_id: claimed.id,
        serie: invoice.dps_serie,
        numero_usado: anterior,
        numero_novo: novo.numero,
        motivo,
        salto: salto !== null,
      })
      return true
    }
    /**
     * Transmite; se o Id da DPS já for de outro sistema, renumera e transmite de novo.
     * - A Sefin devolveu a nota de outro sistema (E0014 + consulta achou, `nfseDestaNota` falso): renumera sempre,
     *   porque a nota achada prova que o Id não é nosso.
     * - E0014 + consulta 404 (`dps_em_uso`): só renumera se `idInedito`, isto é, se nós nunca transmitimos este Id
     *   (nota que acabou de sair de `queued`/`signing`, ou que acabou de ser renumerada). Se este Id já foi
     *   transmitido numa rodada anterior cuja resposta se perdeu, a DPS que existe pode ser a NOSSA, ainda não
     *   visível na consulta; renumerar emitiria a mesma nota duas vezes. Aí segue em retentativa, como antes.
     */
    const transmitir = async (idInedito: boolean): Promise<Outcome> => {
      for (let i = 0; i < MAX_RENUMERACOES; i++) {
        const resultado = await emitir()
        if (resultado.kind === 'dps_em_uso') {
          if (!idInedito) {
            return await markRetrying(
              db,
              now,
              claimed.id,
              `${resultado.reason}; este Id já foi transmitido antes, então não renumera (risco de nota em dobro)`,
              cert,
            )
          }
          if (!(await renumerar('nao_visivel'))) return 'failed'
          continue
        }
        if (resultado.kind !== 'authorized' || nfseDestaNota(resultado.xmlNfse, criadaEm)) {
          return await applyEmitir(db, now, claimed.id, resultado, cert)
        }
        if (!(await renumerar('outro_sistema'))) return 'failed'
        idInedito = true
      }
      return await markRetrying(
        db,
        now,
        claimed.id,
        `DPS_NUMERO_EM_USO: ${MAX_RENUMERACOES} números seguidos já usados por outro sistema; segue na próxima rodada`,
        cert,
      )
    }

    if (claimed.plan === 'transmit') {
      const attempts = claimed.attempts + 1
      await db.query(
        `update nofiscal.fiscal_invoices
            set status = 'sent', attempts = $2, next_attempt_at = $3, updated_at = $4
          where id = $1 and status = 'signing'`,
        [claimed.id, attempts, minutesFrom(now, BACKOFF_MINUTES[attempts - 1]), now],
      )
      // Vinda de `queued` (número recém-alocado) ou de `signing` (a nota vai a `sent` antes de transmitir):
      // este Id nunca foi transmitido.
      return await transmitir(true)
    }

    const consulta = await consultar()
    if (consulta.kind === 'found') {
      if (nfseDestaNota(consulta.xmlNfse, criadaEm)) {
        return await markIssued(db, now, claimed.id, consulta.chaveAcesso, null, consulta.xmlNfse, cert)
      }
      // A DPS achada é de outro sistema: esta nota nunca saiu. Novo número e transmite.
      if (!(await renumerar('outro_sistema'))) return 'failed'
      return await transmitir(true)
    }

    if (claimed.plan === 'final_consult') {
      const reason = consulta.kind === 'unavailable' ? consulta.reason : 'DPS não encontrada após 5 tentativas'
      return await markRejected(db, now, claimed.id, 'SEFIN_UNAVAILABLE', reason, cert)
    }
    if (consulta.kind === 'unavailable') return await markRetrying(db, now, claimed.id, consulta.reason, cert)
    // Retentativa: este Id já foi transmitido numa rodada anterior.
    return await transmitir(false)
  } catch (error) {
    logEvent('nofiscal.process_failed', {
      invoice_id: claimed.id,
      error_name: error instanceof Error ? error.name : 'unknown',
    })
    return 'failed'
  }
}

async function readCertificate(db: Queryable, tenantId: string): Promise<Certificado | null> {
  const { rows } = await db.query<{ pfx_base64: string; password: string }>(
    'select pfx_base64, password from nofiscal.read_emission_certificate($1)',
    [tenantId],
  )
  const row = rows[0]
  return row ? { pfxBase64: row.pfx_base64, password: row.password } : null
}

/** Recusas da Sefin que dizem que o município emissor não aceita este contribuinte no Emissor Nacional (Anexo I). */
export const CODIGOS_SEM_CONVENIO = new Set(['E0037', 'E0038', 'E0039'])

/** Presumido/Real: grava o que a Sefin disse da cidade da empresa (tabela fiscal_municipios_presumido). */
async function aprenderMunicipio(db: Queryable, invoiceId: string, situacao: 'aceita' | 'recusada', origem: string, detalhe: string) {
  try {
    const { rows } = await db.query<{ ibge: string; situacao: string }>(
      `select t.codigo_municipio_ibge as ibge,
              nofiscal.registrar_municipio_presumido(t.codigo_municipio_ibge, $2, $3, $4) as situacao
         from nofiscal.fiscal_invoices i
         join nofiscal.fiscal_tenants t on t.id = i.tenant_id
        where i.id = $1 and t.regime in ('presumido', 'real')`,
      [invoiceId, situacao, origem, detalhe],
    )
    if (rows[0]) logEvent('nofiscal.municipio_presumido', { codigo_ibge: rows[0].ibge, situacao: rows[0].situacao, origem })
  } catch (error) {
    // Aprender a cidade não pode derrubar a nota: só registra.
    logEvent('nofiscal.municipio_presumido_falhou', { error_name: error instanceof Error ? error.name : 'unknown' })
  }
}

function applyEmitir(db: Queryable, now: Date, id: string, result: EmitirResultado, cert: Certificado): Promise<Outcome> {
  if (result.kind === 'authorized') return markIssued(db, now, id, result.chaveAcesso, result.xmlDps, result.xmlNfse, cert)
  // Rejeição de dado: sem nova tentativa (critério 14). O destino do número segue em Unresolved 1.
  if (result.kind === 'rejected') return markRejected(db, now, id, result.code, result.message, cert)
  return markRetrying(db, now, id, result.reason, cert)
}

async function markIssued(
  db: Queryable,
  now: Date,
  id: string,
  chaveAcesso: string,
  xmlDps: string | null,
  xmlNfse: string,
  cert: Certificado,
): Promise<Outcome> {
  await db.query(
    `update nofiscal.fiscal_invoices
        set status = 'issued', chave_acesso = $2, xml_dps = coalesce($3, xml_dps), xml_nfse = $4,
            issued_at = $5, last_error_code = null, last_error = null, next_attempt_at = null, updated_at = $5
      where id = $1 and status = 'sent'`,
    [
      id,
      redactCertificate(chaveAcesso, cert),
      xmlDps === null ? null : redactCertificate(xmlDps, cert),
      redactCertificate(xmlNfse, cert),
      now,
    ],
  )
  // Procuração: a primeira nota autorizada prova que a Sefin aceita o procurador (FAQ NFS-e v1.3, item 17.7).
  await db.query(
    `update nofiscal.fiscal_procuracoes p
        set status = 'confirmada', conferida_em = $2, fonte_conferencia = 'emissao', ultimo_erro = null, updated_at = $2
       from nofiscal.fiscal_invoices i, nofiscal.fiscal_tenants t
      where i.id = $1 and t.id = i.tenant_id and p.tenant_id = i.tenant_id
        and t.modo_autenticacao = 'procuracao' and p.status = 'declarada'`,
    [id, now],
  )
  // Presumido/Real: a nota autorizada prova que a cidade aceita não optante no Emissor Nacional (cidades "a conferir").
  await aprenderMunicipio(db, id, 'aceita', 'nota_autorizada', 'nota autorizada')
  logEvent('nofiscal.invoice_issued', { invoice_id: id })
  return 'issued'
}

async function markRejected(
  db: Queryable,
  now: Date,
  id: string,
  code: string,
  message: string,
  cert: Certificado,
): Promise<Outcome> {
  await db.query(
    `update nofiscal.fiscal_invoices
        set status = 'rejected', last_error_code = $2, last_error = $3, next_attempt_at = null, updated_at = $4
      where id = $1 and status = 'sent'`,
    [id, redactCertificate(code, cert, 100), redactCertificate(message, cert, MAX_ERROR_LENGTH), now],
  )
  // Convênio do município inexistente, inativo ou sem emissor nacional para este contribuinte (E0037/E0038/E0039):
  // para Presumido/Real, a cidade não aceita o regime, e o emission_block passa a barrar as empresas dela.
  if (CODIGOS_SEM_CONVENIO.has(code)) await aprenderMunicipio(db, id, 'recusada', 'recusa_sefin', `${code}: ${message}`.slice(0, 500))
  // E0718 ("A assinatura deve ser feita com o certificado digital do emitente"): com procuração, a Sefin não achou
  // a procuração do prestador para o procurador. Fica registrado na procuração para a página e o agente.
  if (code === 'E0718') {
    await db.query(
      `update nofiscal.fiscal_procuracoes p
          set ultimo_erro = 'E0718', updated_at = $2
         from nofiscal.fiscal_invoices i, nofiscal.fiscal_tenants t
        where i.id = $1 and t.id = i.tenant_id and p.tenant_id = i.tenant_id and t.modo_autenticacao = 'procuracao'`,
      [id, now],
    )
  }
  logEvent('nofiscal.invoice_rejected', { invoice_id: id })
  return 'rejected'
}

async function markRetrying(db: Queryable, now: Date, id: string, reason: string, cert: Certificado): Promise<Outcome> {
  await db.query(
    `update nofiscal.fiscal_invoices
        set last_error_code = 'SEFIN_UNAVAILABLE', last_error = $2, updated_at = $3
      where id = $1 and status = 'sent'`,
    [id, redactCertificate(reason, cert, MAX_ERROR_LENGTH), now],
  )
  logEvent('nofiscal.invoice_retrying', { invoice_id: id })
  return 'retrying'
}

async function notifyFinal(deps: EmissionDeps, id: string, status: FinalStatus): Promise<void> {
  if (!deps.onFinal) return
  try {
    await deps.onFinal(id, status)
  } catch (error) {
    logEvent('nofiscal.callback_failed', { invoice_id: id, error_name: error instanceof Error ? error.name : 'unknown' })
  }
}
