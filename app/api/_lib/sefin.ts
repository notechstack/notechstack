// Interface do cliente da Sefin Nacional (forma no Landing do checklist, lote 2a, e o método
// `consultarCancelamento` do lote 2b). A implementação real (leiaute da DPS, assinatura
// XMLDSig, mTLS, URL por ambiente) está em `sefin-client.ts`; o motor só conhece esta interface.

export type Ambiente = 'producao_restrita' | 'producao'

/** PFX e senha do A1, lidos de `nofiscal.read_certificate` só durante a chamada (critério 22). */
export type Certificado = { pfxBase64: string; password: string }

export type SefinTenant = {
  id: string
  cnpj: string
  razao_social: string
  inscricao_municipal: string | null
  codigo_municipio_ibge: string
  /** `simples` (ME/EPP, opSimpNac 3), `mei` (opSimpNac 2), `presumido` ou `real` (não optante, opSimpNac 1). */
  regime: string
  ambiente: Ambiente
  /** `totTrib/pTotTribSN` da DPS (Landing, lote 2b); `numeric` chega do `pg` como texto. */
  p_tot_trib_sn: string | null
  /**
   * Presumido e Real: `totTrib/pTotTrib` (Lei 12.741/2012), federal, estadual e municipal. Não optante não pode usar
   * `indTotTrib` nem `pTotTribSN` (E0713). `numeric` chega do `pg` como texto.
   */
  p_tot_trib?: { fed: string | null; est: string | null; mun: string | null } | null
  /** NBS padrão da empresa (`fiscal_tenants.nbs_padrao`): vale quando a nota não informa `servico.nbs`. */
  nbs_padrao?: string | null
}

export type SefinInvoice = {
  id: string
  external_id: string
  payload: unknown
  dps_serie: string
  dps_numero: number
  id_dps: string
}

export type EmitirResultado =
  | { kind: 'authorized'; chaveAcesso: string; xmlDps: string; xmlNfse: string }
  | { kind: 'rejected'; code: string; message: string }
  | { kind: 'unavailable'; reason: string }
  /**
   * E0014 (já existe DPS com este Id) e a consulta por Id respondeu 404: a DPS existe na Sefin, mas não é
   * visível para nós (outro sistema da empresa usou a série e o número; com procuração, o certificado do
   * escritório não enxerga a nota de outro emissor). O motor decide se renumera: só quando sabe que nunca
   * transmitiu este Id antes (ver `processClaimed`).
   */
  | { kind: 'dps_em_uso'; reason: string }

export type ConsultaResultado =
  | { kind: 'found'; chaveAcesso: string; xmlNfse: string }
  | { kind: 'not_found' }
  | { kind: 'unavailable'; reason: string }

export type CancelarResultado =
  | { kind: 'accepted'; xml: string }
  | { kind: 'refused'; code: string; message: string }
  | { kind: 'unavailable'; reason: string }

export type ConsultaCancelamentoResultado =
  | { kind: 'found'; xml: string }
  | { kind: 'not_found' }
  | { kind: 'unavailable'; reason: string }

export interface SefinClient {
  /** Id da DPS no formato do layout nacional; calculado antes de transmitir, para a consulta (critério 10). */
  idDps(input: { tenant: SefinTenant; serie: string; numero: number }): string
  emitir(input: { tenant: SefinTenant; invoice: SefinInvoice; certificado: Certificado }): Promise<EmitirResultado>
  consultarPorIdDps(input: { tenant: SefinTenant; idDps: string; certificado: Certificado }): Promise<ConsultaResultado>
  cancelar(input: {
    tenant: SefinTenant
    chaveAcesso: string
    certificado: Certificado
  }): Promise<CancelarResultado>
  /** Evento e101101 já registrado? Consultado antes de retransmitir o cancelamento. */
  consultarCancelamento(input: {
    tenant: SefinTenant
    chaveAcesso: string
    certificado: Certificado
  }): Promise<ConsultaCancelamentoResultado>
}
