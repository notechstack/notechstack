// CEP do tomador antes de enviar (E0240, Contabilidade Bragantina, 02/12/2026). A Sefin recusa a nota quando o CEP do
// endereço do tomador "não existe ou não pertence ao município". Causa principal: empresa antiga com o CEP de cidade de
// CEP único na Receita (Jarinu 13240-000, Mairinque 18120-000, Extrema 37640-000), cidade que hoje tem CEP por rua.
// Em produção, 13 recusas em 10 dias (3 escritórios): 7 com CEP "-000" de cidade já dividida, 1 com CEP de SP e cidade
// do ES (endereço digitado), o resto com CEP que não existe nos Correios.
//
// Decisão (anotada na PR):
//   1. Sem rede: o CEP tem de estar na faixa da UF do município (tabela fixa dos Correios). Fora dela, a Sefin recusa.
//   2. Com rede (ViaCEP, a base dos Correios): o CEP existe e é do mesmo município (código IBGE)? Resposta guardada em
//      memória por 24 h. Fora do ar ou lenta (2,5 s), nada muda: a nota segue como hoje. A emissão nunca depende dela.
//   3. Endereço da Receita com CEP que não serve: procura a rua na cidade (ViaCEP por logradouro). Um único CEP para
//      aquela rua (ou para aquela rua naquele bairro) = troca o CEP e diz no resumo. Mais de um, ou nenhum: só avisa.
//   4. Endereço que a pessoa escreveu (ou o salvo no cliente): nunca é trocado; só avisa.
import { municipio, rotuloMunicipio } from './local-prestacao.js'
import type { EnderecoNacional } from './retencao.js'

/** Faixas de CEP por UF (5 primeiros dígitos), dos Correios. */
const FAIXAS_DA_UF: Record<string, [number, number][]> = {
  SP: [[1000, 19999]],
  RJ: [[20000, 28999]],
  ES: [[29000, 29999]],
  MG: [[30000, 39999]],
  BA: [[40000, 48999]],
  SE: [[49000, 49999]],
  PE: [[50000, 56999]],
  AL: [[57000, 57999]],
  PB: [[58000, 58999]],
  RN: [[59000, 59999]],
  CE: [[60000, 63999]],
  PI: [[64000, 64999]],
  MA: [[65000, 65999]],
  PA: [[66000, 68899]],
  AP: [[68900, 68999]],
  AM: [[69000, 69299], [69400, 69899]],
  RR: [[69300, 69399]],
  AC: [[69900, 69999]],
  DF: [[70000, 72799], [73000, 73699]],
  GO: [[72800, 72999], [73700, 76799]],
  RO: [[76800, 76999]],
  TO: [[77000, 77999]],
  MT: [[78000, 78899]],
  MS: [[79000, 79999]],
  PR: [[80000, 87999]],
  SC: [[88000, 89999]],
  RS: [[90000, 99999]],
}

/** O CEP está fora da faixa da UF do município? `false` quando não dá para saber (município fora da tabela). */
export function cepForaDaUf(cep: string, cMun: string): boolean {
  const uf = municipio(cMun)?.uf
  const faixas = uf ? FAIXAS_DA_UF[uf] : undefined
  if (!faixas || !/^\d{8}$/.test(cep)) return false
  const prefixo = Number(cep.slice(0, 5))
  return !faixas.some(([de, ate]) => prefixo >= de && prefixo <= ate)
}

export type RuaDoCep = { cep: string; ibge: string; logradouro: string; bairro: string; unidade: string }

/** Consulta de CEP (ViaCEP em produção, dublê nos testes). Lança quando a consulta falha (rede, tempo, resposta). */
export interface ConsultaCep {
  /** O município (IBGE) do CEP; `null` = o CEP não existe. */
  cep(cep: string): Promise<{ ibge: string } | null>
  /** Os CEPs de uma rua na cidade. */
  ruas(uf: string, cidade: string, nome: string): Promise<RuaDoCep[]>
}

const VALIDADE_MS = 24 * 3600_000
const MAX_GUARDADOS = 2000

/** ViaCEP com tempo curto e memória de 24 h (por instância). */
export function consultaViaCep(fetchImpl: typeof fetch = fetch, opcoes: { tempoMs?: number; base?: string } = {}): ConsultaCep {
  const tempoMs = opcoes.tempoMs ?? 2500
  const base = (opcoes.base ?? 'https://viacep.com.br').replace(/\/+$/, '')
  const guardados = new Map<string, { valor: unknown; ate: number }>()
  async function pedir<T>(caminho: string, ler: (corpo: unknown) => T): Promise<T> {
    const agora = Date.now()
    const g = guardados.get(caminho)
    if (g && g.ate > agora) return g.valor as T
    const resposta = await fetchImpl(`${base}${caminho}`, { signal: AbortSignal.timeout(tempoMs), headers: { accept: 'application/json' } })
    if (!resposta.ok) throw new Error(`viacep ${resposta.status}`)
    const valor = ler(await resposta.json())
    if (guardados.size >= MAX_GUARDADOS) guardados.delete(guardados.keys().next().value as string)
    guardados.set(caminho, { valor, ate: agora + VALIDADE_MS })
    return valor
  }
  const texto = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    cep: (cep) =>
      pedir(`/ws/${cep}/json/`, (corpo) => {
        const c = (corpo ?? {}) as Record<string, unknown>
        if (c.erro === true || c.erro === 'true') return null
        if (!/^\d{7}$/.test(texto(c.ibge))) throw new Error('viacep sem ibge')
        return { ibge: texto(c.ibge) }
      }),
    ruas: (uf, cidade, nome) =>
      pedir(`/ws/${encodeURIComponent(uf)}/${encodeURIComponent(cidade)}/${encodeURIComponent(nome)}/json/`, (corpo) => {
        if (!Array.isArray(corpo)) return []
        return corpo.map((r: Record<string, unknown>) => ({
          cep: texto(r.cep).replace(/\D/g, ''),
          ibge: texto(r.ibge),
          logradouro: texto(r.logradouro),
          bairro: texto(r.bairro),
          unidade: texto(r.unidade),
        }))
      }),
  }
}

/** Ligada por padrão; `CEP_CONSULTA=off` desliga a consulta pela rede (a faixa da UF continua). */
export function consultaCepFromEnv(env: Record<string, string | undefined> = process.env): ConsultaCep | null {
  return (env.CEP_CONSULTA ?? '').trim().toLowerCase() === 'off' ? null : consultaViaCep()
}

// ---------------------------------------------------------------------------------------
// Nome da rua comparável ("AV SAO LUIZ" = "Avenida São Luiz").

const TIPOS: Record<string, string> = {
  R: 'RUA', RUA: 'RUA',
  AV: 'AVENIDA', AVN: 'AVENIDA', AVENIDA: 'AVENIDA',
  PC: 'PRACA', PCA: 'PRACA', PRC: 'PRACA', PRACA: 'PRACA',
  AL: 'ALAMEDA', ALAMEDA: 'ALAMEDA',
  TV: 'TRAVESSA', TRAV: 'TRAVESSA', TRAVESSA: 'TRAVESSA',
  EST: 'ESTRADA', ESTR: 'ESTRADA', ESTRADA: 'ESTRADA',
  ROD: 'RODOVIA', RODOVIA: 'RODOVIA',
  LG: 'LARGO', LGO: 'LARGO', LARGO: 'LARGO',
  VL: 'VIELA', VLA: 'VIELA', VIELA: 'VIELA',
  BC: 'BECO', BECO: 'BECO',
  LAD: 'LADEIRA', LADEIRA: 'LADEIRA',
  PQ: 'PARQUE', PARQUE: 'PARQUE',
  SERV: 'SERVIDAO', SERVIDAO: 'SERVIDAO',
  VIA: 'VIA',
}

const comparavel = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Tipo ("RUA", "AVENIDA"…, ou `null`) e nome sem o tipo. */
export function partesDaRua(logradouro: string): { tipo: string | null; nome: string } {
  const c = comparavel(logradouro)
  const [primeira, ...resto] = c.split(' ')
  const tipo = TIPOS[primeira]
  return tipo && resto.length ? { tipo, nome: resto.join(' ') } : { tipo: null, nome: c }
}

// ---------------------------------------------------------------------------------------
// Conferência.

export type OrigemDoEndereco = 'informado' | 'cliente' | 'receita'

export type CepConferido = {
  /** O endereço que vai na nota (com o CEP trocado, se houve ajuste). */
  endereco: EnderecoNacional
  /** CEP da Receita trocado pelo da rua nos Correios. */
  ajuste: { de: string; para: string } | null
  /** Texto para o resumo: o ajuste feito, ou o aviso de que a Sefin deve recusar. `null` = nada a dizer. */
  aviso: string | null
}

export const mascaraCep = (cep: string) => `${cep.slice(0, 5)}-${cep.slice(5)}`

const DE_ONDE: Record<OrigemDoEndereco, string> = {
  receita: ' (é o que está na Receita para este CNPJ)',
  cliente: ' (é o salvo no cliente)',
  informado: '',
}

type Problema = 'inexistente' | 'outra_cidade' | null

async function problemaDoCep(e: EnderecoNacional, consulta: ConsultaCep | null): Promise<Problema> {
  if (cepForaDaUf(e.cep, e.cMun)) return 'outra_cidade'
  if (!consulta) return null
  try {
    const achado = await consulta.cep(e.cep)
    if (!achado) return 'inexistente'
    return achado.ibge === e.cMun ? null : 'outra_cidade'
  } catch {
    return null
  }
}

/** O CEP da rua na cidade, quando os Correios têm um só (ou um só no bairro). `null` = não dá para escolher. */
async function cepDaRua(e: EnderecoNacional, consulta: ConsultaCep): Promise<string | null> {
  const m = municipio(e.cMun)
  const nossa = partesDaRua(e.logradouro)
  if (!m || nossa.nome.length < 3) return null
  let ruas: RuaDoCep[]
  try {
    ruas = await consulta.ruas(m.uf, m.nome, nossa.nome)
  } catch {
    return null
  }
  const mesmas = ruas.filter((r) => {
    if (r.ibge !== e.cMun || r.unidade || !/^\d{8}$/.test(r.cep)) return false
    const deles = partesDaRua(r.logradouro)
    return deles.nome === nossa.nome && (!nossa.tipo || !deles.tipo || nossa.tipo === deles.tipo)
  })
  const unicos = (lista: RuaDoCep[]) => [...new Set(lista.map((r) => r.cep))]
  if (unicos(mesmas).length === 1) return mesmas[0].cep
  const bairro = comparavel(e.bairro)
  const noBairro = unicos(mesmas.filter((r) => comparavel(r.bairro) === bairro))
  return noBairro.length === 1 ? noBairro[0] : null
}

/**
 * Confere o CEP do endereço do tomador (ver o topo). Nunca lança e nunca trava: na dúvida, devolve o endereço como veio.
 */
export async function conferirCepDoTomador(
  endereco: EnderecoNacional,
  origem: OrigemDoEndereco,
  consulta: ConsultaCep | null | undefined,
): Promise<CepConferido> {
  const problema = await problemaDoCep(endereco, consulta ?? null)
  if (!problema) return { endereco, ajuste: null, aviso: null }
  const cidade = rotuloMunicipio(endereco.cMun)
  if (origem === 'receita' && consulta) {
    const novo = await cepDaRua(endereco, consulta)
    if (novo && novo !== endereco.cep) {
      return {
        endereco: { ...endereco, cep: novo },
        ajuste: { de: endereco.cep, para: novo },
        aviso: `O CEP da Receita (${mascaraCep(endereco.cep)}) ${problema === 'inexistente' ? 'não existe mais nos Correios' : `não é de ${cidade}`}; usei ${mascaraCep(novo)}, o CEP de ${endereco.logradouro} em ${cidade} nos Correios. Se não for esse, corrija o CEP.`,
      }
    }
  }
  const motivo = problema === 'inexistente' ? 'não existe nos Correios' : `não é de ${cidade}`
  return {
    endereco,
    ajuste: null,
    aviso: `O CEP ${mascaraCep(endereco.cep)}${DE_ONDE[origem]} ${motivo}: a Sefin deve recusar a nota (E0240). Corrija o CEP antes de emitir.`,
  }
}
