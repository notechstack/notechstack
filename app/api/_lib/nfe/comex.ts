// NF-e de exportação e de importação (Omni Contabilidade, 30/11/2026): o aditivo do nfe-builder. Sem destinatário no
// exterior, nada daqui entra e a nota sai byte a byte como antes (nfe-golden.json).
//
// Fontes: XSD do PL 010h v1.03 (`_tests/xsd/nfe-pl010h-v1.03`) e o MOC 7.0, Regras de Validação (versão on-line da
// SEFAZ-PR, atualizada até a NT 2026.008), lidos em 30/11/2026.
//
// Exportação (tpNF 1, idDest 3, CFOP 7.xxx):
// - idDest 3 exige UF "EX" no destinatário (727), e UF EX exige cMun 9999999 (509); cPais diferente de 1058 (510/926);
//   xMun "EXTERIOR" é a convenção do mercado (não há regra do texto).
// - idEstrangeiro obrigatório, podendo vir vazio (720), só com letras, números e `:.+-/()` (372), 5 a 20 caracteres
//   (XSD); sem IE (925) e com indIEDest 9 (790).
// - Grupo `exporta` (UF e local de embarque) obrigatório na exportação (355) e proibido fora dela (356).
// - CFOP 7 exige CSOSN 300 (527, "Facult." por UF: a nó aplica sempre, o caminho conservador).
// - indFinal: a 696 (não contribuinte com indFinal 1) não vale com idDest 3; a nó manda 0 se ninguém disser (a confirmar).
//
// Importação (nota de entrada, tpNF 0, idDest 3, CFOP 3.xxx): emitente é a própria empresa (o importador) e o
// fornecedor estrangeiro vai em `dest`, com as mesmas regras do destinatário no exterior.
// - Grupo `DI` em cada item (525), com as adições; a DUImp vai no mesmo `nDI` (até 15 caracteres, NT 2020.005) e, nela,
//   `nAdicao` não é informado. Via marítima (1) exige o AFRMM (330); importação por conta e ordem ou por encomenda (2 e 3)
//   exige o CNPJ/CPF do adquirente (331) e a UF dele (333). Desembaraço no futuro ou há mais de 5 anos: 376.
// - Grupo `II` (vBC, vDespAdu, vII, vIOF) em cada item (599) e grupo `IPI` (597). As duas são "Facult."; a nó manda sempre.
// - ICMS: CSOSN 900 (a 600 não vale na entrada), com base e alíquota quando informadas. IPI na entrada: CST 00 ou 49
//   (IPITrib, com base e alíquota) ou 01 a 05 (IPINT). PIS/COFINS: CST 98 ou 99, sem valor (a confirmar com o contador).
// - vNF: a regra 610 não vale na importação; a nó soma como o leiaute manda (produtos − desconto + frete + seguro +
//   outros + II + IPI). Despesas aduaneiras que a empresa queira no total vão em "outros" do item (a confirmar).
import { el, leaf } from '../xml.js'
import { UFS, type Uf } from './autorizadores.js'

export type DestinatarioExterior = {
  /** Documento do estrangeiro (passaporte, tax id): 5 a 20 caracteres, ou vazio (a tag vai vazia). */
  idEstrangeiro: string | null
  /** Código do país na tabela do BACEN (ex.: 2496 Estados Unidos), diferente de 1058. */
  codigoPais: string
  nomePais: string
}

export type ExportacaoNfe = {
  /** UF onde a mercadoria sai do país (UFSaidaPais). */
  ufEmbarque: Uf | string
  /** Local de embarque ou de transposição de fronteira (xLocExporta). */
  localEmbarque: string
  /** Recinto alfandegado do despacho (xLocDespacho), opcional. */
  localDespacho?: string | null
}

/** Via de transporte internacional (tpViaTransp). */
export const VIAS_TRANSPORTE: Readonly<Record<string, string>> = {
  '1': 'Marítima',
  '2': 'Fluvial',
  '3': 'Lacustre',
  '4': 'Aérea',
  '5': 'Postal',
  '6': 'Ferroviária',
  '7': 'Rodoviária',
  '8': 'Conduto / rede de transmissão',
  '9': 'Meios próprios',
  '10': 'Entrada / saída ficta',
  '11': 'Courier',
  '12': 'Em mãos',
  '13': 'Por reboque',
}

export const INTERMEDIOS: Readonly<Record<string, string>> = {
  '1': 'Importação por conta própria',
  '2': 'Importação por conta e ordem',
  '3': 'Importação por encomenda',
}

/** DI ou DUImp da nota (vale para todos os itens). */
export type DeclaracaoImportacao = {
  /** Número da DI ou da DUImp (nDI, até 15). */
  numero: string
  /** true = DUImp: as adições vão sem `nAdicao`. */
  duimp?: boolean
  /** Data de registro, AAAA-MM-DD. */
  data: string
  localDesembaraco: string
  ufDesembaraco: Uf | string
  dataDesembaraco: string
  viaTransporte: string
  /** AFRMM em reais, obrigatório na via marítima (330). */
  afrmm?: number | null
  intermedio: '1' | '2' | '3'
  /** CNPJ ou CPF do adquirente/encomendante (intermédio 2 ou 3). */
  documentoAdquirente?: string | null
  ufTerceiro?: Uf | string | null
  /** Código do exportador estrangeiro (cExportador). */
  codigoExportador: string
  /** Código do fabricante estrangeiro (cFabricante) padrão dos itens. */
  codigoFabricante?: string | null
}

export type CstIpiEntrada = '00' | '49' | '01' | '02' | '03' | '04' | '05'
export type CstPisCofinsEntrada = '98' | '99'

export type ImportacaoDoItem = {
  /** nAdicao (DI). Na DUImp fica de fora. Padrão: 1. */
  adicao?: number | null
  /** nSeqAdic. Padrão: o número do item na nota. */
  sequencial?: number | null
  /** cFabricante do item; padrão: o `codigoFabricante` da declaração. */
  fabricante?: string | null
  /** Desconto do item na DI (vDescDI). */
  descontoDI?: number | null
  /** Imposto de Importação: base, despesas aduaneiras, valor e IOF, em reais (grupo II, 4 campos obrigatórios). */
  ii: { base: number; despesasAduaneiras: number; valor: number; iof: number }
  /** IPI na entrada: CST 00/49 com base e alíquota (IPITrib) ou 01 a 05 (IPINT). */
  ipi: { cst: CstIpiEntrada; base?: number | null; aliquota?: number | null; enquadramento?: string | null }
  /** ICMS da importação (CSOSN 900): base e alíquota; vazio = CSOSN 900 sem valores. */
  icms?: { base: number; aliquota: number } | null
}

export type ImportacaoNfe = { di: DeclaracaoImportacao }

export type OperacaoNfe = 'nacional' | 'exportacao' | 'importacao'

const vazio = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim() === ''
const so = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')

/** Países mais comuns na tabela do BACEN (a confirmar contra a tabela de apoio do Portal da NF-e). Aceita a sigla ISO. */
export const PAISES_BACEN: Readonly<Record<string, { codigo: string; nome: string }>> = {
  US: { codigo: '2496', nome: 'ESTADOS UNIDOS' },
  AR: { codigo: '639', nome: 'ARGENTINA' },
  CN: { codigo: '1600', nome: 'CHINA, REPUBLICA POPULAR' },
  PT: { codigo: '6076', nome: 'PORTUGAL' },
  PY: { codigo: '5860', nome: 'PARAGUAI' },
  UY: { codigo: '8451', nome: 'URUGUAI' },
  CL: { codigo: '1589', nome: 'CHILE' },
  DE: { codigo: '230', nome: 'ALEMANHA' },
  IT: { codigo: '3867', nome: 'ITALIA' },
  ES: { codigo: '2453', nome: 'ESPANHA' },
  FR: { codigo: '2755', nome: 'FRANCA' },
  JP: { codigo: '3999', nome: 'JAPAO' },
  CA: { codigo: '1490', nome: 'CANADA' },
  MX: { codigo: '4936', nome: 'MEXICO' },
}

/** CFOP de importação (3), de exportação (7) ou nacional, pelo primeiro dígito do CFOP de cada item. */
export function operacaoDosItens(cfops: string[], exterior: boolean): OperacaoNfe | 'mista' {
  const primeiros = new Set(cfops.map((c) => so(c)[0]))
  if (!exterior) return 'nacional'
  if (primeiros.size === 1 && primeiros.has('7')) return 'exportacao'
  if (primeiros.size === 1 && primeiros.has('3')) return 'importacao'
  return 'mista'
}

const DATA = /^(\d{4})-(\d{2})-(\d{2})$/
function dataValida(s: string | null | undefined): boolean {
  const m = DATA.exec(s ?? '')
  if (!m) return false
  const d = new Date(`${s}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Problemas do destinatário no exterior (vale para exportação e importação). */
export function validarDestinatarioExterior(d: { documento: string; indicadorIE: string; inscricaoEstadual?: string | null; exterior: DestinatarioExterior }, p: string[]) {
  const ext = d.exterior
  if (so(d.documento)) p.push('destinatário no exterior: não informe CPF/CNPJ (use o documento do estrangeiro)')
  if (d.indicadorIE !== '9' || !vazio(d.inscricaoEstadual)) p.push('destinatário no exterior: sem inscrição estadual (não contribuinte, indicador 9)')
  const id = (ext.idEstrangeiro ?? '').trim()
  if (id && !/^[A-Za-z0-9:.+\-/()]{5,20}$/.test(id)) {
    p.push('destinatário no exterior: documento do estrangeiro com 5 a 20 caracteres, só letras, números e :.+-/() (ou vazio)')
  }
  const pais = so(ext.codigoPais).replace(/^0+/, '')
  if (!/^\d{1,4}$/.test(pais)) p.push('destinatário no exterior: código do país (tabela do BACEN, até 4 dígitos) obrigatório')
  else if (pais === '1058') p.push('destinatário no exterior: o país não pode ser o Brasil (1058)')
  const nome = (ext.nomePais ?? '').trim()
  if (nome.length < 2 || nome.length > 60) p.push('destinatário no exterior: nome do país de 2 a 60 caracteres')
}

export function validarExportacao(exp: ExportacaoNfe | null | undefined, p: string[]) {
  if (!exp) {
    p.push('exportação: informe a UF e o local de embarque da mercadoria (grupo exporta, rejeição 355)')
    return
  }
  const uf = String(exp.ufEmbarque ?? '').toUpperCase()
  if (!UFS.includes(uf as Uf)) p.push('exportação: UF de embarque inválida (sigla de um estado brasileiro)')
  const local = (exp.localEmbarque ?? '').trim()
  if (local.length < 1 || local.length > 60) p.push('exportação: local de embarque de 1 a 60 caracteres')
  if ((exp.localDespacho ?? '').trim().length > 60) p.push('exportação: local de despacho até 60 caracteres')
}

export function validarImportacao(imp: ImportacaoNfe | null | undefined, emissao: Date, p: string[]) {
  const di = imp?.di
  if (!di) {
    p.push('importação: informe a DI ou DUImp (número, datas, local e UF do desembaraço, via de transporte, intermédio e exportador; rejeição 525)')
    return
  }
  const numero = (di.numero ?? '').replace(/[\s./-]/g, '')
  if (!/^[0-9A-Za-z]{1,15}$/.test(numero)) p.push('importação: número da DI ou DUImp de 1 a 15 letras ou números')
  if (!dataValida(di.data)) p.push('importação: data de registro da DI no formato AAAA-MM-DD')
  if (!dataValida(di.dataDesembaraco)) p.push('importação: data do desembaraço no formato AAAA-MM-DD')
  else {
    // 376: desembaraço no futuro ou há mais de 5 anos.
    const dia = di.dataDesembaraco
    const hoje = new Date(emissao.getTime() - 3 * 3600_000).toISOString().slice(0, 10)
    const limite = new Date(emissao.getTime() - 3 * 3600_000)
    limite.setUTCFullYear(limite.getUTCFullYear() - 5)
    if (dia > hoje) p.push('importação: data do desembaraço no futuro')
    else if (dia < limite.toISOString().slice(0, 10)) p.push('importação: data do desembaraço há mais de 5 anos')
  }
  const local = (di.localDesembaraco ?? '').trim()
  if (local.length < 1 || local.length > 60) p.push('importação: local do desembaraço de 1 a 60 caracteres')
  if (!UFS.includes(String(di.ufDesembaraco ?? '').toUpperCase() as Uf)) p.push('importação: UF do desembaraço inválida')
  if (!VIAS_TRANSPORTE[String(di.viaTransporte)]) p.push('importação: via de transporte de 1 a 13 (1 marítima, 4 aérea, 7 rodoviária...)')
  if (String(di.viaTransporte) === '1' && !(Number(di.afrmm) >= 0 && di.afrmm !== null && di.afrmm !== undefined)) {
    p.push('importação: via marítima exige o valor do AFRMM (rejeição 330)')
  }
  if (!INTERMEDIOS[di.intermedio]) p.push('importação: intermédio 1 (conta própria), 2 (conta e ordem) ou 3 (encomenda)')
  if (di.intermedio === '2' || di.intermedio === '3') {
    const doc = so(di.documentoAdquirente)
    if (doc.length !== 11 && doc.length !== 14) p.push('importação por conta e ordem ou encomenda: CNPJ ou CPF do adquirente (rejeição 331)')
    if (!UFS.includes(String(di.ufTerceiro ?? '').toUpperCase() as Uf)) p.push('importação por conta e ordem ou encomenda: UF do adquirente (rejeição 333)')
  }
  const exportador = (di.codigoExportador ?? '').trim()
  if (exportador.length < 1 || exportador.length > 60) p.push('importação: código do exportador de 1 a 60 caracteres')
}

const CST_IPI_TRIB = new Set(['00', '49'])
const CST_IPI_NT = new Set(['01', '02', '03', '04', '05'])

/** Problemas da parte de importação de um item. */
export function validarItemImportacao(item: { importacao?: ImportacaoDoItem | null; csosn: string; cstPisCofins?: string }, di: DeclaracaoImportacao | undefined, n: string, p: string[]) {
  const imp = item.importacao
  if (item.csosn !== '900') p.push(`${n}: na importação (entrada), o CSOSN é 900`)
  if (item.cstPisCofins && !['98', '99'].includes(item.cstPisCofins)) p.push(`${n}: PIS/COFINS na importação com CST 98 ou 99`)
  if (!imp) {
    p.push(`${n}: informe o Imposto de Importação (base, despesas aduaneiras, valor e IOF) e o IPI do item`)
    return
  }
  const valorOk = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0
  const { ii } = imp
  if (!ii || ![ii.base, ii.despesasAduaneiras, ii.valor, ii.iof].every(valorOk)) {
    p.push(`${n}: Imposto de Importação com base, despesas aduaneiras, valor e IOF (zero ou mais)`)
  }
  const ipi = imp.ipi
  if (!ipi || !(CST_IPI_TRIB.has(ipi.cst) || CST_IPI_NT.has(ipi.cst))) p.push(`${n}: IPI na entrada com CST 00, 49 (tributado) ou 01 a 05`)
  else if (CST_IPI_TRIB.has(ipi.cst) && !(valorOk(ipi.base) && valorOk(ipi.aliquota) && Number(ipi.aliquota) <= 100)) {
    p.push(`${n}: IPI CST ${ipi.cst} pede base e alíquota`)
  }
  if (ipi?.enquadramento && !/^\d{1,3}$/.test(ipi.enquadramento)) p.push(`${n}: código de enquadramento do IPI de 1 a 3 dígitos`)
  if (imp.icms && !(valorOk(imp.icms.base) && valorOk(imp.icms.aliquota) && imp.icms.aliquota <= 100)) p.push(`${n}: ICMS da importação com base e alíquota`)
  if (imp.adicao !== null && imp.adicao !== undefined && !(Number.isInteger(imp.adicao) && imp.adicao >= 1 && imp.adicao <= 999)) p.push(`${n}: número da adição de 1 a 999`)
  if (imp.sequencial !== null && imp.sequencial !== undefined && !(Number.isInteger(imp.sequencial) && imp.sequencial >= 1 && imp.sequencial <= 99999)) {
    p.push(`${n}: sequencial do item na adição de 1 a 99999`)
  }
  const fab = (imp.fabricante ?? di?.codigoFabricante ?? '').trim()
  if (fab.length < 1 || fab.length > 60) p.push(`${n}: código do fabricante estrangeiro (no item ou na declaração), de 1 a 60 caracteres`)
  if (imp.descontoDI !== null && imp.descontoDI !== undefined && !valorOk(imp.descontoDI)) p.push(`${n}: desconto da DI zero ou mais`)
}

// --- valores -------------------------------------------------------------------------------------------------

const cent = (reais: number) => Math.round(reais * 100 + (reais >= 0 ? 1e-7 : -1e-7))
export const dec2c = (c: number) => (c / 100).toFixed(2)

/** vIPI do item (centavos): base × alíquota, só no IPITrib. */
export function ipiDoItem(imp: ImportacaoDoItem | null | undefined): number {
  if (!imp || !CST_IPI_TRIB.has(imp.ipi.cst)) return 0
  return cent((Number(imp.ipi.base) * Number(imp.ipi.aliquota)) / 100)
}
export function icmsDoItem(imp: ImportacaoDoItem | null | undefined): { base: number; valor: number } {
  if (!imp?.icms) return { base: 0, valor: 0 }
  return { base: cent(imp.icms.base), valor: cent((imp.icms.base * imp.icms.aliquota) / 100) }
}
export const iiDoItem = (imp: ImportacaoDoItem | null | undefined) => (imp ? cent(imp.ii.valor) : 0)

/** Somas da importação (centavos) para o ICMSTot e o vNF. Zero fora da importação. */
export function totaisImportacao(itens: { importacao?: ImportacaoDoItem | null }[]) {
  return itens.reduce(
    (t, i) => {
      const icms = icmsDoItem(i.importacao)
      return { ii: t.ii + iiDoItem(i.importacao), ipi: t.ipi + ipiDoItem(i.importacao), bcIcms: t.bcIcms + icms.base, icms: t.icms + icms.valor }
    },
    { ii: 0, ipi: 0, bcIcms: 0, icms: 0 },
  )
}

// --- XML -----------------------------------------------------------------------------------------------------

const pct = (x: number) => {
  let s = x.toFixed(4)
  while (s.split('.')[1].length > 2 && s.endsWith('0')) s = s.slice(0, -1)
  return s
}

/** `prod/DI` do item. */
export function grupoDI(di: DeclaracaoImportacao, imp: ImportacaoDoItem, nItem: number, txt: (s: string, max: number) => string): string {
  const doc = so(di.documentoAdquirente)
  const terceiro = di.intermedio === '2' || di.intermedio === '3'
  return el('DI', [
    leaf('nDI', di.numero.replace(/[\s./-]/g, '')),
    leaf('dDI', di.data),
    leaf('xLocDesemb', txt(di.localDesembaraco, 60)),
    leaf('UFDesemb', String(di.ufDesembaraco).toUpperCase()),
    leaf('dDesemb', di.dataDesembaraco),
    leaf('tpViaTransp', String(di.viaTransporte)),
    di.afrmm !== null && di.afrmm !== undefined ? leaf('vAFRMM', dec2c(cent(di.afrmm))) : null,
    leaf('tpIntermedio', di.intermedio),
    terceiro ? (doc.length === 14 ? leaf('CNPJ', doc) : leaf('CPF', doc)) : null,
    terceiro ? leaf('UFTerceiro', String(di.ufTerceiro).toUpperCase()) : null,
    leaf('cExportador', txt(di.codigoExportador, 60)),
    el('adi', [
      di.duimp ? null : leaf('nAdicao', String(imp.adicao ?? 1)),
      leaf('nSeqAdic', String(imp.sequencial ?? nItem)),
      leaf('cFabricante', txt((imp.fabricante ?? di.codigoFabricante ?? '') as string, 60)),
      imp.descontoDI ? leaf('vDescDI', dec2c(cent(imp.descontoDI))) : null,
    ]),
  ])
}

/** ICMS, IPI e II do item importado (na ordem do XSD; PIS e COFINS vêm depois, no builder). */
export function impostosImportacao(imp: ImportacaoDoItem, orig: string): string[] {
  const icms = icmsDoItem(imp)
  const icmsXml = el('ICMS', el('ICMSSN900', [
    leaf('orig', orig),
    leaf('CSOSN', '900'),
    ...(imp.icms
      ? [leaf('modBC', '3'), leaf('vBC', dec2c(icms.base)), leaf('pICMS', pct(imp.icms.aliquota)), leaf('vICMS', dec2c(icms.valor))]
      : []),
  ]))
  const ipi = imp.ipi
  const ipiXml = el('IPI', [
    // 999: tributação normal (tabela de enquadramento legal do IPI; a confirmar por produto).
    leaf('cEnq', ipi.enquadramento ?? '999'),
    CST_IPI_TRIB.has(ipi.cst)
      ? el('IPITrib', [leaf('CST', ipi.cst), leaf('vBC', dec2c(cent(Number(ipi.base)))), leaf('pIPI', pct(Number(ipi.aliquota))), leaf('vIPI', dec2c(ipiDoItem(imp)))])
      : el('IPINT', leaf('CST', ipi.cst)),
  ])
  const iiXml = el('II', [
    leaf('vBC', dec2c(cent(imp.ii.base))),
    leaf('vDespAdu', dec2c(cent(imp.ii.despesasAduaneiras))),
    leaf('vII', dec2c(cent(imp.ii.valor))),
    leaf('vIOF', dec2c(cent(imp.ii.iof))),
  ])
  return [icmsXml, ipiXml, iiXml]
}

export function grupoExporta(exp: ExportacaoNfe, txt: (s: string, max: number) => string): string {
  return el('exporta', [
    leaf('UFSaidaPais', String(exp.ufEmbarque).toUpperCase()),
    leaf('xLocExporta', txt(exp.localEmbarque, 60)),
    exp.localDespacho && txt(exp.localDespacho, 60) ? leaf('xLocDespacho', txt(exp.localDespacho, 60)) : null,
  ])
}

/** enderDest do destinatário no exterior: cMun 9999999, xMun EXTERIOR, UF EX, sem CEP, cPais/xPais do país. */
export function enderecoExterior(
  end: { logradouro: string; numero: string; complemento?: string | null; bairro: string; fone?: string | null },
  ext: DestinatarioExterior,
  txt: (s: string, max: number) => string,
): string {
  const cpl = end.complemento && txt(end.complemento, 60) ? txt(end.complemento, 60) : null
  return el('enderDest', [
    leaf('xLgr', txt(end.logradouro, 60)),
    leaf('nro', txt(end.numero, 60)),
    leaf('xCpl', cpl),
    leaf('xBairro', txt(end.bairro, 60)),
    leaf('cMun', '9999999'),
    leaf('xMun', 'EXTERIOR'),
    leaf('UF', 'EX'),
    leaf('cPais', so(ext.codigoPais).replace(/^0+/, '')),
    leaf('xPais', txt(ext.nomePais, 60)),
    so(end.fone).length >= 6 ? leaf('fone', so(end.fone).slice(0, 14)) : null,
  ])
}
