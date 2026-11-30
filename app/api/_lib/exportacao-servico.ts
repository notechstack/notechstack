// NFS-e de exportação de serviço (Omni Contabilidade, 30/11/2026): tomador no exterior, `tribISSQN 3` e o grupo
// `serv/comExt`. Aditivo da DPS: sem `servico.exportacao` no payload, nada daqui entra e a DPS sai como antes.
//
// Fontes (lidas em 30/11/2026): XSD dos três pacotes em `_tests/xsd/`; Anexo I v1.01 (produção, 09/02/2026) e
// Anexo VI v1.04.01 (NT 009), abas `RN DPS_NFS-e` e `EXPORTACAO_EMISSÃO_NFS-e` (matriz de 112 cenários).
// - Tomador estrangeiro (`TCInfoPessoa`): `NIF` ou `cNaoNIF` no lugar do CPF/CNPJ. `cNaoNIF 0` é recusado (E0226): só
//   1 (dispensado do NIF) ou 2 (não exigência). Com NIF, `xNome` é obrigatório (E0233); a nó manda sempre. Com NIF ou
//   cNaoNIF, o grupo `end/endExt` é obrigatório (E0242, Anexo VI): país ISO2 diferente de BR (E0246), código postal,
//   cidade e estado/província, além de `xLgr`, `nro` e `xBairro`, que são 1-1 no grupo `end`.
// - `tribISSQN 3` (exportação): sem retenção (`tpRetISSQN 1`, E0580), sem `pAliq` (E0602), sem `exigSusp` (E0585) e sem
//   `BM` (E0533). NBS obrigatória com tomador estrangeiro ou prestação no exterior (E0318).
// - Matriz de cenários, com tomador no exterior e sem intermediário:
//   - prestação no Brasil e incidência no prestador (regra geral) ou no tomador (17.05.01): exportação aceita e
//     `cPaisResult` obrigatório (cenários 58 e 62, E0590);
//   - prestação no Brasil e incidência no local da prestação (os 57 subitens de `CODIGOS_ISS_NO_LOCAL`): a Sefin não
//     aceita exportação (cenário 66, E0529);
//   - prestação no exterior (`cPaisPrestacao`): exportação aceita, `cPaisResult` proibido (E0591).
// - `comExt` obrigatório com tomador estrangeiro ou `tribISSQN 3` (E0330). Valores "desconhecido" (0) recusados:
//   `mdPrestacao` (E0333), `mecAFComexP` (E0341), `mecAFComexT` (E0343), `movTempBens` (E0345). Declaração vinculada:
//   `movTempBens 2` exige a de importação, `3` a de exportação, `1` proíbe as duas (E0352, E0354, E0356).
// - Leiautes: no de produção (v1.01) e no release 1 da NT 009, `vServMoeda` é obrigatório e as declarações são `nDI` e
//   `nRE` (até 12 caracteres); `mdPrestacao` tem outra tabela (3 = presença comercial, 4 = movimento temporário de
//   pessoas). No release 2 (`nt009r2`, homologação desde 24/11/2026), `vServMoeda` sai, entram `nFatura`, `vFatura` e
//   `nContCambio` (opcionais), as declarações viram `nDUIMP` (15) e `nDUE` (14) e `mdPrestacao` ganha 4 (consumo no
//   exterior) e 5 (concomitante). O payload guarda o código do release 2; nos leiautes antigos, 3 vira 4, e 4 e 5 são
//   recusados (não existem lá).
//
// A confirmar (sem fonte oficial clara, caminho conservador):
// - IBS/CBS na exportação: não há `cIndOp` de exportação no Anexo VII, e o `cClassTrib` de exportação (410004) só
//   aparece em fontes não oficiais. Como o grupo é opcional para Simples e MEI em 2026, a DPS de exportação sai sem ele.
// - Tabela de moedas do BACEN: os códigos de `MOEDAS` (220 dólar, 978 euro...) são os usuais do mercado; o release 2 vai
//   validar contra a tabela vigente. Qualquer código de 3 dígitos é aceito.
// - Exportação com tomador no Brasil e prestação no exterior (cenários 16, 20, 24) e intermediário: fora desta versão.
import { el, leaf } from './xml.js'
import { textoLatin1 } from './obra.js'

/** ISO 3166-1 alfa-2 (tabela ISO2 que a Sefin usa em `cPais`, `cPaisPrestacao` e `cPaisResult`). */
const PAISES_ISO = new Set(
  (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC ' +
    'CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD ' +
    'GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH ' +
    'KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW ' +
    'MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC ' +
    'SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY ' +
    'UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
  ).split(' '),
)

/** País do exterior: código ISO2 existente e diferente de BR (E0246, E0304). */
export const paisExteriorValido = (codigo: unknown): codigo is string =>
  typeof codigo === 'string' && PAISES_ISO.has(codigo) && codigo !== 'BR'

let nomes: Intl.DisplayNames | null | undefined
/** "Estados Unidos (US)"; o próprio código quando o Node não tem o nome. */
export function rotuloPais(codigo: string): string {
  if (nomes === undefined) {
    try {
      nomes = new Intl.DisplayNames(['pt-BR'], { type: 'region' })
    } catch {
      nomes = null
    }
  }
  const nome = nomes?.of(codigo)
  return nome && nome !== codigo ? `${nome} (${codigo})` : codigo
}

/** Moedas mais comuns, código da tabela do BACEN (a confirmar contra a tabela vigente). Aceita a sigla ISO 4217. */
export const MOEDAS: Readonly<Record<string, { bacen: string; nome: string }>> = {
  USD: { bacen: '220', nome: 'Dólar dos Estados Unidos' },
  EUR: { bacen: '978', nome: 'Euro' },
  GBP: { bacen: '540', nome: 'Libra esterlina' },
  JPY: { bacen: '470', nome: 'Iene' },
  CHF: { bacen: '425', nome: 'Franco suíço' },
  CAD: { bacen: '165', nome: 'Dólar canadense' },
  AUD: { bacen: '150', nome: 'Dólar australiano' },
}
const MOEDA_POR_BACEN = new Map(Object.entries(MOEDAS).map(([sigla, m]) => [m.bacen, { sigla, nome: m.nome }]))

/** "USD - Dólar dos Estados Unidos (220)"; o código quando não está na tabela curta. */
export function rotuloMoeda(bacen: string): string {
  const m = MOEDA_POR_BACEN.get(bacen)
  return m ? `${m.sigla} - ${m.nome} (${bacen})` : bacen
}

/** Modo de prestação no release 2 da NT 009 (`TSModoPrestacao`, sem o 0, recusado pela E0333). */
export const MODOS_PRESTACAO: Readonly<Record<string, string>> = {
  '1': 'Transfronteiriço',
  '2': 'Consumo no Brasil',
  '3': 'Movimento temporário de pessoas físicas',
  '4': 'Consumo no exterior',
  '5': 'Consumo concomitante no Brasil e no exterior',
}
/** Release 2 → produção (v1.01) e release 1: 3 lá é "presença comercial no exterior", 4 é o movimento de pessoas. */
const MODO_LEIAUTE_ANTIGO: Readonly<Record<string, string>> = { '1': '1', '2': '2', '3': '4' }
const MODO_ANTIGO_PARA_NOVO: Readonly<Record<string, string>> = { '1': '1', '2': '2', '4': '3' }

export const VINCULOS: Readonly<Record<string, string>> = {
  '0': 'Sem vínculo com o tomador',
  '1': 'Controlada',
  '2': 'Controladora',
  '3': 'Coligada',
  '4': 'Matriz',
  '5': 'Filial ou sucursal',
  '6': 'Outro vínculo',
}
export const MOV_TEMP_BENS: Readonly<Record<string, string>> = {
  '1': 'Não',
  '2': 'Vinculada a declaração de importação',
  '3': 'Vinculada a declaração de exportação',
}

export type EnderecoExterior = {
  /** ISO2, diferente de BR. */
  pais: string
  codigo_postal: string
  cidade: string
  estado: string
  logradouro: string
  numero: string
  complemento: string | null
  bairro: string
}

/** Tomador do exterior: `nif` ou `motivo_sem_nif` (1 dispensado, 2 não exigência), nunca os dois. */
export type TomadorExterior = {
  nif: string | null
  motivo_sem_nif: '1' | '2' | null
  nome: string
  endereco: EnderecoExterior
}

export type Exportacao = {
  /** Código do release 2 da NT 009 (`MODOS_PRESTACAO`). */
  modo_prestacao: string
  vinculo: string
  /** Código da moeda na tabela do BACEN (3 dígitos). */
  moeda: string
  /** Valor na moeda estrangeira, decimal com 2 casas: `vServMoeda` (v1.01, release 1) ou `vFatura` (release 2). */
  valor_moeda: string | null
  numero_fatura: string | null
  contrato_cambio: string | null
  /** `mecAFComexP` (01 nenhum ... 08). */
  mecanismo_prestador: string
  /** `mecAFComexT` (01 nenhum ... 26). */
  mecanismo_tomador: string
  movimentacao_bens: string
  /** Número da declaração de importação ou exportação vinculada (com `movimentacao_bens` 2 ou 3). */
  declaracao: string | null
  enviar_mdic: boolean
  /** `serv/locPrest/cPaisPrestacao`: serviço prestado no exterior. `null` = no Brasil. */
  pais_prestacao: string | null
  /** `tribMun/cPaisResult` (prestação no Brasil). `null` = o país do tomador. */
  pais_resultado: string | null
}

type Lido<T> = { ok: true; valor: T } | { ok: false; erro: string }
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const vazio = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '')
const textoCurto = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const t = textoLatin1(String(v))
  return t.length >= 1 && t.length <= max ? t : null
}
const codigo = (v: unknown) => (typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '')

/** `pais` ISO2 aceita minúscula ("us"). */
const lerPais = (v: unknown) => (typeof v === 'string' ? v.trim().toUpperCase() : '')

export function lerEnderecoExterior(bruto: unknown): Lido<EnderecoExterior> {
  if (!isObject(bruto)) return { ok: false, erro: 'endereço no exterior deve ser um objeto' }
  const pais = lerPais(bruto.pais)
  if (!paisExteriorValido(pais)) return { ok: false, erro: 'pais deve ser o código ISO de 2 letras do país (ex.: US), diferente de BR' }
  const campos = {
    codigo_postal: textoCurto(bruto.codigo_postal, 11),
    cidade: textoCurto(bruto.cidade, 60),
    estado: textoCurto(bruto.estado, 60),
    logradouro: textoCurto(bruto.logradouro, 255),
    numero: textoCurto(bruto.numero, 60),
    bairro: textoCurto(bruto.bairro, 60),
  }
  const ROTULO: Record<keyof typeof campos, string> = {
    codigo_postal: 'codigo_postal (até 11)',
    cidade: 'cidade (até 60)',
    estado: 'estado/província (até 60)',
    logradouro: 'logradouro (até 255)',
    numero: 'numero (até 60)',
    bairro: 'bairro/distrito (até 60)',
  }
  const faltando = (Object.keys(campos) as (keyof typeof campos)[]).filter((k) => campos[k] === null)
  if (faltando.length) return { ok: false, erro: `endereço no exterior sem ${faltando.map((k) => ROTULO[k]).join(', ')}` }
  let complemento: string | null = null
  if (!vazio(bruto.complemento)) {
    complemento = textoCurto(bruto.complemento, 156)
    if (!complemento) return { ok: false, erro: 'complemento do endereço no exterior passa de 156 caracteres' }
  }
  return { ok: true, valor: { pais, ...(campos as Record<keyof typeof campos, string>), complemento } }
}

/** `motivo_sem_nif`: "1"/"dispensado" ou "2"/"nao_exigido". 0 (não informado na origem) é recusado (E0226). */
function lerMotivoSemNif(v: unknown): '1' | '2' | null {
  const t = codigo(v).toLowerCase()
  if (t === '1' || t === 'dispensado') return '1'
  if (t === '2' || t === 'nao_exigido' || t === 'não_exigido' || t === 'nao exigido') return '2'
  return null
}

/** O tomador do payload é do exterior (`nif`, `motivo_sem_nif` ou `endereco_exterior`)? */
export function ehTomadorExterior(bruto: unknown): boolean {
  return isObject(bruto) && (bruto.nif !== undefined || bruto.motivo_sem_nif !== undefined || bruto.endereco_exterior !== undefined)
}

export function lerTomadorExterior(bruto: unknown): Lido<TomadorExterior> {
  if (!isObject(bruto)) return { ok: false, erro: 'tomador deve ser um objeto' }
  if (bruto.cpf !== undefined || bruto.cnpj !== undefined) {
    return { ok: false, erro: 'tomador do exterior tem nif ou motivo_sem_nif, não CPF/CNPJ' }
  }
  if (bruto.endereco !== undefined && bruto.endereco !== null) {
    return { ok: false, erro: 'tomador do exterior usa endereco_exterior (o endereco é o nacional)' }
  }
  const temNif = !vazio(bruto.nif)
  const temMotivo = !vazio(bruto.motivo_sem_nif)
  if (temNif === temMotivo) return { ok: false, erro: 'tomador do exterior deve ter nif ou motivo_sem_nif, exatamente um dos dois' }
  let nif: string | null = null
  if (temNif) {
    nif = textoCurto(bruto.nif, 40)
    if (!nif) return { ok: false, erro: 'nif do tomador deve ter de 1 a 40 caracteres' }
  }
  const motivo = temMotivo ? lerMotivoSemNif(bruto.motivo_sem_nif) : null
  if (temMotivo && !motivo) return { ok: false, erro: 'motivo_sem_nif deve ser 1 (dispensado do NIF) ou 2 (não exigência do NIF)' }
  const nome = textoCurto(bruto.nome, 150)
  if (!nome) return { ok: false, erro: 'nome do tomador deve ter de 1 a 150 caracteres' }
  // E0242: com NIF ou cNaoNIF, o endereço no exterior é obrigatório.
  if (vazio(bruto.endereco_exterior)) return { ok: false, erro: 'tomador do exterior exige endereco_exterior (país, código postal, cidade, estado, rua, número e bairro)' }
  const end = lerEnderecoExterior(bruto.endereco_exterior)
  if (!end.ok) return end
  return { ok: true, valor: { nif, motivo_sem_nif: motivo, nome, endereco: end.valor } }
}

function lerCodigo(v: unknown, permitidos: readonly string[], padrao: string | null, campo: string): Lido<string> {
  if (vazio(v)) return padrao === null ? { ok: false, erro: `${campo} é obrigatório` } : { ok: true, valor: padrao }
  let t = codigo(v)
  if (permitidos[0].length === 2 && /^\d$/.test(t)) t = `0${t}`
  return permitidos.includes(t) ? { ok: true, valor: t } : { ok: false, erro: `${campo} deve ser ${permitidos.join(', ')}` }
}

const faixa = (de: number, ate: number) => Array.from({ length: ate - de + 1 }, (_, i) => String(de + i).padStart(2, '0'))

/** Valor decimal com até 2 casas ("1500", "1500.5", 1500.5) → "1500.50"; `null` se inválido. */
function decimal2(v: unknown): string | null {
  const t = typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' ? v.trim() : ''
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(t)
  if (!m) return null
  const valor = `${BigInt(m[1])}.${(m[2] ?? '').padEnd(2, '0')}`
  return valor === '0.00' ? null : valor
}

/** `moeda`: código BACEN de 3 dígitos ou a sigla ISO de `MOEDAS` ("USD"). */
export function lerMoeda(v: unknown): string | null {
  const t = codigo(v).toUpperCase()
  if (/^\d{3}$/.test(t)) return t
  return MOEDAS[t]?.bacen ?? null
}

/** `servico.exportacao` do payload (API, painel, planilha, agente). Ausente/nulo = nota sem exportação. */
export function lerExportacao(bruto: unknown): Lido<Exportacao | null> {
  if (bruto === undefined || bruto === null) return { ok: true, valor: null }
  if (!isObject(bruto)) return { ok: false, erro: 'exportacao deve ser um objeto' }
  const modo = lerCodigo(bruto.modo_prestacao, Object.keys(MODOS_PRESTACAO), null, 'modo_prestacao')
  if (!modo.ok) return { ok: false, erro: `${modo.erro} (${Object.entries(MODOS_PRESTACAO).map(([k, v]) => `${k} ${v.toLowerCase()}`).join('; ')})` }
  const vinculo = lerCodigo(bruto.vinculo, Object.keys(VINCULOS), '0', 'vinculo')
  if (!vinculo.ok) return vinculo
  const moeda = lerMoeda(bruto.moeda)
  if (!moeda) return { ok: false, erro: 'moeda deve ser o código do BACEN (3 dígitos, ex.: 220 dólar) ou a sigla (USD, EUR, GBP...)' }
  let valorMoeda: string | null = null
  if (!vazio(bruto.valor_moeda)) {
    valorMoeda = decimal2(bruto.valor_moeda)
    if (!valorMoeda) return { ok: false, erro: 'valor_moeda deve ser decimal positivo com até 2 casas (ponto como separador)' }
  }
  const numeroOpcional = (v: unknown, campo: string): Lido<string | null> => {
    if (vazio(v)) return { ok: true, valor: null }
    const t = codigo(v)
    return /^\d{1,20}$/.test(t) ? { ok: true, valor: t } : { ok: false, erro: `${campo} deve ter de 1 a 20 dígitos` }
  }
  const fatura = numeroOpcional(bruto.numero_fatura, 'numero_fatura')
  if (!fatura.ok) return fatura
  const cambio = numeroOpcional(bruto.contrato_cambio, 'contrato_cambio')
  if (!cambio.ok) return cambio
  const mecP = lerCodigo(bruto.mecanismo_prestador, faixa(1, 8), '01', 'mecanismo_prestador')
  if (!mecP.ok) return mecP
  const mecT = lerCodigo(bruto.mecanismo_tomador, faixa(1, 26), '01', 'mecanismo_tomador')
  if (!mecT.ok) return mecT
  const mov = lerCodigo(bruto.movimentacao_bens, Object.keys(MOV_TEMP_BENS), '1', 'movimentacao_bens')
  if (!mov.ok) return mov
  let declaracao: string | null = null
  if (!vazio(bruto.declaracao)) {
    declaracao = codigo(bruto.declaracao).replace(/[\s./-]/g, '').toUpperCase()
    if (!/^[0-9A-Z]{1,15}$/.test(declaracao)) return { ok: false, erro: 'declaracao deve ter até 15 letras ou números' }
  }
  // E0352, E0354, E0356.
  if (mov.valor === '1' && declaracao) return { ok: false, erro: 'declaracao só com movimentacao_bens 2 (importação) ou 3 (exportação)' }
  if (mov.valor !== '1' && !declaracao) return { ok: false, erro: `movimentacao_bens ${mov.valor} exige o número da declaração (declaracao)` }
  if (bruto.enviar_mdic !== undefined && bruto.enviar_mdic !== null && typeof bruto.enviar_mdic !== 'boolean') {
    return { ok: false, erro: 'enviar_mdic deve ser true ou false' }
  }
  let paisPrestacao: string | null = null
  if (!vazio(bruto.pais_prestacao)) {
    paisPrestacao = lerPais(bruto.pais_prestacao)
    if (!paisExteriorValido(paisPrestacao)) return { ok: false, erro: 'pais_prestacao deve ser o código ISO de 2 letras do país, diferente de BR' }
  }
  let paisResultado: string | null = null
  if (!vazio(bruto.pais_resultado)) {
    paisResultado = lerPais(bruto.pais_resultado)
    if (!paisExteriorValido(paisResultado)) return { ok: false, erro: 'pais_resultado deve ser o código ISO de 2 letras do país, diferente de BR' }
  }
  // E0591: com a prestação no exterior, o país do resultado não vai.
  if (paisPrestacao && paisResultado) return { ok: false, erro: 'com pais_prestacao (serviço prestado no exterior), não informe pais_resultado' }
  return {
    ok: true,
    valor: {
      modo_prestacao: modo.valor,
      vinculo: vinculo.valor,
      moeda,
      valor_moeda: valorMoeda,
      numero_fatura: fatura.valor,
      contrato_cambio: cambio.valor,
      mecanismo_prestador: mecP.valor,
      mecanismo_tomador: mecT.valor,
      movimentacao_bens: mov.valor,
      declaracao,
      enviar_mdic: bruto.enviar_mdic === true,
      pais_prestacao: paisPrestacao,
      pais_resultado: paisResultado,
    },
  }
}

/** Campos aceitos em `servico.exportacao` e em `tomador.endereco_exterior` (a API recusa campo desconhecido). */
export const CAMPOS_EXPORTACAO = [
  'modo_prestacao', 'vinculo', 'moeda', 'valor_moeda', 'numero_fatura', 'contrato_cambio', 'mecanismo_prestador',
  'mecanismo_tomador', 'movimentacao_bens', 'declaracao', 'enviar_mdic', 'pais_prestacao', 'pais_resultado',
] as const
export const CAMPOS_ENDERECO_EXTERIOR = ['pais', 'codigo_postal', 'cidade', 'estado', 'logradouro', 'numero', 'complemento', 'bairro'] as const

/** A exportação como vai ao payload (sem os `null`, para o payload de quem não usa o campo não mudar). */
export function exportacaoNoPayload(e: Exportacao): Record<string, unknown> {
  return Object.fromEntries(Object.entries(e).filter(([, v]) => v !== null && v !== false))
}

export function tomadorExteriorNoPayload(t: TomadorExterior, email: string | null = null): Record<string, unknown> {
  return {
    ...(t.nif ? { nif: t.nif } : { motivo_sem_nif: t.motivo_sem_nif }),
    nome: t.nome,
    ...(email ? { email } : {}),
    endereco_exterior: Object.fromEntries(Object.entries(t.endereco).filter(([, v]) => v !== null)),
  }
}

// ---------------------------------------------------------------------------------------
// Regras que dependem do código do serviço e do local (matriz EXPORTACAO_EMISSÃO_NFS-e).

/** E0529: prestação no Brasil com incidência no local da prestação não é exportação para a Sefin. */
export const MOTIVO_EXPORTACAO_ISS_NO_LOCAL =
  'este serviço prestado no Brasil tem o ISS devido no local da prestação, e a Sefin não aceita como exportação (E0529). Se o serviço foi prestado no exterior, informe o país da prestação'

export type ProblemaDaExportacao = 'ISS_NO_LOCAL' | 'LOCAL_E_PAIS' | 'OBRA' | 'EVENTO' | 'LOCACAO'

/**
 * Combinação que a Sefin (ou o motor) recusaria. `issNoLocal` = o código está em `CODIGOS_ISS_NO_LOCAL`.
 * Construção civil (grupo `obra` com endereço nacional), eventos (item 12, grupo `atvEvento`) e locação ficam de fora.
 */
export function problemaDaExportacao(d: {
  issNoLocal: boolean
  exigeObra: boolean
  exigeEvento: boolean
  locacao: boolean
  municipioPrestacao: string | null
  paisPrestacao: string | null
}): ProblemaDaExportacao | null {
  if (d.municipioPrestacao && d.paisPrestacao) return 'LOCAL_E_PAIS'
  if (d.locacao) return 'LOCACAO'
  if (d.exigeObra) return 'OBRA'
  if (d.exigeEvento) return 'EVENTO'
  if (!d.paisPrestacao && d.issNoLocal) return 'ISS_NO_LOCAL'
  return null
}

export function motivoDaExportacao(p: ProblemaDaExportacao): string {
  switch (p) {
    case 'ISS_NO_LOCAL':
      return MOTIVO_EXPORTACAO_ISS_NO_LOCAL
    case 'LOCAL_E_PAIS':
      return 'informe o município da prestação (no Brasil) ou o país da prestação (no exterior), não os dois'
    case 'OBRA':
      return 'nota de exportação de construção civil ainda não sai pelo nó.fiscal (o grupo da obra só aceita endereço no Brasil)'
    case 'EVENTO':
      return 'nota de exportação de evento (item 12) ainda não sai pelo nó.fiscal (exige os dados do evento)'
    case 'LOCACAO':
      return 'locação (99.03.01, 99.04.01) não tem exportação de serviço: o ISS não incide'
  }
}

// ---------------------------------------------------------------------------------------
// XML.

export type LeiauteExportacao = 'v1.01' | 'nt009' | 'nt009r2'

/** `infDPS/toma` do tomador estrangeiro (TCInfoPessoa + TCEndereco/endExt). */
export function grupoTomaExterior(t: TomadorExterior): string {
  const e = t.endereco
  return el('toma', [
    t.nif ? leaf('NIF', t.nif) : leaf('cNaoNIF', t.motivo_sem_nif),
    leaf('xNome', t.nome),
    el('end', [
      el('endExt', [leaf('cPais', e.pais), leaf('cEndPost', e.codigo_postal), leaf('xCidade', e.cidade), leaf('xEstProvReg', e.estado)]),
      leaf('xLgr', e.logradouro),
      leaf('nro', e.numero),
      leaf('xCpl', e.complemento),
      leaf('xBairro', e.bairro),
    ]),
  ])
}

/** Erro de montagem (o dps-builder converte em `DpsInvalidError`). */
export class ExportacaoInvalidaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExportacaoInvalidaError'
  }
}

/** `serv/comExt` no leiaute pedido. */
export function grupoComExt(e: Exportacao, leiaute: LeiauteExportacao): string {
  const r2 = leiaute === 'nt009r2'
  let modo = e.modo_prestacao
  if (!r2) {
    const antigo = MODO_LEIAUTE_ANTIGO[modo]
    if (!antigo) {
      throw new ExportacaoInvalidaError(
        `modo de prestação ${modo} (${MODOS_PRESTACAO[modo]?.toLowerCase() ?? '?'}) só existe no leiaute da NT 009 release 2 (produção a partir de 07/12/2026)`,
      )
    }
    modo = antigo
    // vServMoeda é 1-1 em v1.01 e no release 1.
    if (!e.valor_moeda) throw new ExportacaoInvalidaError('informe o valor do serviço na moeda estrangeira (valor_moeda)')
  }
  const decl = e.declaracao
  if (decl) {
    if (r2) {
      const tamanho = e.movimentacao_bens === '2' ? 15 : 14
      if (decl.length !== tamanho) {
        throw new ExportacaoInvalidaError(`o número da ${e.movimentacao_bens === '2' ? 'DUIMP' : 'DU-E'} deve ter ${tamanho} caracteres`)
      }
    } else if (decl.length > 12) {
      throw new ExportacaoInvalidaError('no leiaute atual de produção o número da declaração (DI ou RE) tem até 12 caracteres')
    }
  }
  const importacao = e.movimentacao_bens === '2' ? decl : null
  const exportacao = e.movimentacao_bens === '3' ? decl : null
  return el(
    'comExt',
    r2
      ? [
          leaf('mdPrestacao', modo),
          leaf('vincPrest', e.vinculo),
          leaf('tpMoeda', e.moeda),
          leaf('nFatura', e.numero_fatura),
          leaf('vFatura', e.valor_moeda),
          leaf('mecAFComexP', e.mecanismo_prestador),
          leaf('mecAFComexT', e.mecanismo_tomador),
          leaf('movTempBens', e.movimentacao_bens),
          leaf('nDUIMP', importacao),
          leaf('nDUE', exportacao),
          leaf('mdic', e.enviar_mdic ? '1' : '0'),
          leaf('nContCambio', e.contrato_cambio),
        ]
      : [
          leaf('mdPrestacao', modo),
          leaf('vincPrest', e.vinculo),
          leaf('tpMoeda', e.moeda),
          leaf('vServMoeda', e.valor_moeda),
          leaf('mecAFComexP', e.mecanismo_prestador),
          leaf('mecAFComexT', e.mecanismo_tomador),
          leaf('movTempBens', e.movimentacao_bens),
          leaf('nDI', importacao),
          leaf('nRE', exportacao),
          leaf('mdic', e.enviar_mdic ? '1' : '0'),
        ],
  )
}

/** O modo de prestação lido do XML (para o DANFSe): o código do leiaute antigo volta para o do release 2. */
export function modoDoXml(mdPrestacao: string | null, r2: boolean): string | null {
  if (!mdPrestacao) return null
  return r2 ? mdPrestacao : (MODO_ANTIGO_PARA_NOVO[mdPrestacao] ?? mdPrestacao)
}

/** Linhas do resumo (painel, WhatsApp): país, moeda, modo. */
export function linhasDaExportacao(e: Exportacao, t: TomadorExterior | null): string[] {
  const linhas = ['Exportação de serviço (ISS não incide)']
  if (t) linhas.push(`Tomador no exterior: ${rotuloPais(t.endereco.pais)}${t.nif ? `, NIF ${t.nif}` : `, sem NIF (${t.motivo_sem_nif === '1' ? 'dispensado' : 'não exigido'})`}`)
  linhas.push(`Modo de prestação: ${MODOS_PRESTACAO[e.modo_prestacao] ?? e.modo_prestacao}`)
  linhas.push(`Moeda: ${rotuloMoeda(e.moeda)}${e.valor_moeda ? `, valor ${e.valor_moeda.replace('.', ',')}` : ''}`)
  linhas.push(e.pais_prestacao ? `Prestado no exterior: ${rotuloPais(e.pais_prestacao)}` : `Resultado no exterior: ${rotuloPais(e.pais_resultado ?? t?.endereco.pais ?? '')}`)
  return linhas
}
