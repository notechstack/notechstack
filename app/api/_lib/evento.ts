// Grupo `atvEvento` da DPS (Robson, Contabilidade Bragantina, 03/12/2026: nota de evento recusada com E0390).
//
// Anexo I v1.01, regra E0390: nos subitens do item 12 (diversões, lazer, entretenimento, eventos) o grupo
// `serv/atvEvento` é obrigatório. A nó não mandava o grupo, e a Sefin recusava a nota. XSD v1.01 (produção e os dois
// releases da produção restrita), `TCAtvEvento`:
//   atvEvento = xNome , dtIni , dtFim , cMun? , ( idAtvEvt | end )
//   end       = TCEnderecoSimples = CEP , xLgr , nro , xCpl? , xBairro      (endExt fica de fora: evento no exterior)
// `cMun` só existe no release 2 da NT 009 e só vale para 12.13 e 17.10 com o evento fora do local da prestação; a nó não
// o envia (a cidade do evento vira o `cLocPrestacao`, local-prestacao.ts, onde o ISS do item 12 é devido, E1317).
// `idAtvEvt` é o código que a prefeitura dá ao evento; sem ele, vai o endereço.
//
// No payload: `servico.evento` = `{ nome, data_inicio, data_fim, cep, logradouro, numero, complemento?, bairro }` ou
// `{ nome, data_inicio, data_fim, id }`. Datas em `AAAA-MM-DD`.
import { lerCep, textoLatin1 } from './obra.js'
import { el, leaf } from './xml.js'

/** E0390: grupo `atvEvento` obrigatório (todo o item 12). */
export const CODIGOS_COM_EVENTO = new Set([
  '120101', '120201', '120301', '120401', '120501', '120601', '120701', '120801', '120901', '120902', '120903',
  '121001', '121101', '121201', '121301', '121401', '121501', '121601', '121701',
])

export const exigeEvento = (codigo: string) => CODIGOS_COM_EVENTO.has(codigo)

export type EnderecoDoEvento = { cep: string; logradouro: string; numero: string; complemento: string | null; bairro: string }
export type Evento = { nome: string; inicio: string; fim: string } & ({ id: string } | { endereco: EnderecoDoEvento })

const LIMITES = { nome: 255, id: 30, logradouro: 255, numero: 60, complemento: 156, bairro: 60 } as const
const ROTULOS = {
  nome: 'nome do evento',
  data_inicio: 'data',
  cep: 'CEP',
  logradouro: 'rua',
  numero: 'número',
  bairro: 'bairro',
} as const
export type CampoDoEvento = keyof typeof ROTULOS

function campo(bruto: unknown, max: number): string | null {
  if (typeof bruto !== 'string' && typeof bruto !== 'number') return null
  const texto = textoLatin1(String(bruto))
  return texto.length >= 1 && texto.length <= max ? texto : null
}

const doisDigitos = (n: number) => String(n).padStart(2, '0')

/** A data existe no calendário (e o ano está no padrão `20xx` do XSD). */
function dataValida(ano: number, mes: number, dia: number): boolean {
  if (ano < 2000 || ano > 2099 || mes < 1 || mes > 12 || dia < 1) return false
  return dia <= new Date(Date.UTC(ano, mes, 0)).getUTCDate()
}

/**
 * `AAAA-MM-DD`, `DD/MM/AAAA`, `DD/MM/AA`, `DD-MM-AAAA` ou `DD/MM` (o ano de `hoje`) → `AAAA-MM-DD`; `null` se não for
 * uma data.
 */
export function lerData(bruto: unknown, hoje: Date = new Date()): string | null {
  if (typeof bruto !== 'string') return null
  const t = bruto.trim()
  let ano: number, mes: number, dia: number
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t)
  const br = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(t)
  if (iso) [ano, mes, dia] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
  else if (br) {
    dia = Number(br[1])
    mes = Number(br[2])
    ano = br[3] === undefined ? hoje.getUTCFullYear() : br[3].length === 2 ? 2000 + Number(br[3]) : Number(br[3])
  } else return null
  return dataValida(ano, mes, dia) ? `${ano}-${doisDigitos(mes)}-${doisDigitos(dia)}` : null
}

export type EventoLido = { ok: true; evento: Evento | null } | { ok: false; erro: string; faltando: CampoDoEvento[] }

/**
 * Lê `servico.evento` (payload, API, IA). Ausente ou vazio = sem evento. Nome e data de início são obrigatórios; sem
 * data de fim, o evento é de um dia só. Com `id` (código do evento na prefeitura), vale o `id`; senão, o endereço precisa
 * de CEP, rua, número e bairro (o complemento é opcional). "s/n" vale como número.
 */
export function lerEvento(bruto: unknown, hoje: Date = new Date()): EventoLido {
  if (bruto === undefined || bruto === null) return { ok: true, evento: null }
  if (typeof bruto !== 'object' || Array.isArray(bruto)) return { ok: false, erro: 'deve ser um objeto', faltando: [] }
  const o = bruto as Record<string, unknown>
  const vazio = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '')
  const chaves = ['nome', 'data_inicio', 'data_fim', 'id', 'cep', 'logradouro', 'numero', 'complemento', 'bairro'] as const
  if (chaves.every((k) => vazio(o[k]))) return { ok: true, evento: null }

  const faltando: CampoDoEvento[] = []
  const nome = campo(o.nome, LIMITES.nome)
  if (!nome) faltando.push('nome')
  const inicio = lerData(o.data_inicio, hoje)
  if (!inicio) faltando.push('data_inicio')
  const fim = vazio(o.data_fim) ? inicio : lerData(o.data_fim, hoje)
  if (!vazio(o.data_fim) && !fim) return { ok: false, erro: 'data_fim deve ser uma data (AAAA-MM-DD ou DD/MM/AAAA)', faltando: [] }

  const id = vazio(o.id) ? null : campo(o.id, LIMITES.id)
  if (!vazio(o.id) && !id) return { ok: false, erro: `id do evento deve ter até ${LIMITES.id} caracteres`, faltando: [] }
  let local: { id: string } | { endereco: EnderecoDoEvento } | null = id ? { id } : null
  if (!local) {
    const lido = {
      cep: lerCep(o.cep),
      logradouro: campo(o.logradouro, LIMITES.logradouro),
      numero: campo(o.numero, LIMITES.numero),
      bairro: campo(o.bairro, LIMITES.bairro),
    }
    for (const k of ['cep', 'logradouro', 'numero', 'bairro'] as const) if (lido[k] === null) faltando.push(k)
    const complemento = vazio(o.complemento) ? null : campo(o.complemento, LIMITES.complemento)
    if (!vazio(o.complemento) && complemento === null) return { ok: false, erro: `complemento passa de ${LIMITES.complemento} caracteres`, faltando: [] }
    if (Object.values(lido).every((v) => v !== null)) local = { endereco: { ...(lido as Omit<EnderecoDoEvento, 'complemento'>), complemento } }
  }
  if (faltando.length) {
    return { ok: false, erro: `evento sem ${faltando.map((k) => ROTULOS[k]).join(', ')} (ou com formato inválido)`, faltando }
  }
  if ((fim as string) < (inicio as string)) return { ok: false, erro: 'a data de fim do evento é anterior à de início', faltando: [] }
  return { ok: true, evento: { nome: nome as string, inicio: inicio as string, fim: fim as string, ...(local as { id: string } | { endereco: EnderecoDoEvento }) } }
}

/** O que vai no payload (sem `complemento` nulo). */
export function eventoNoPayload(e: Evento): Record<string, string> {
  const base = { nome: e.nome, data_inicio: e.inicio, data_fim: e.fim }
  if ('id' in e) return { ...base, id: e.id }
  const { cep, logradouro, numero, complemento, bairro } = e.endereco
  return { ...base, cep, logradouro, numero, ...(complemento ? { complemento } : {}), bairro }
}

const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const mascaraCep = (cep: string) => `${cep.slice(0, 5)}-${cep.slice(5)}`

/** "Casamento Ana e Pedro, 05/12/2026 - Rua das Flores, 120 - Centro, CEP 12900-000". */
export function rotuloDoEvento(e: Evento): string {
  const datas = e.inicio === e.fim ? dataBr(e.inicio) : `${dataBr(e.inicio)} a ${dataBr(e.fim)}`
  const onde =
    'id' in e
      ? `código do evento ${e.id}`
      : `${e.endereco.logradouro}, ${e.endereco.numero}${e.endereco.complemento ? `, ${e.endereco.complemento}` : ''} - ${e.endereco.bairro}, CEP ${mascaraCep(e.endereco.cep)}`
  return `${e.nome}, ${datas} - ${onde}`
}

/** `serv/atvEvento` da DPS. */
export function grupoEvento(e: Evento): string {
  const local =
    'id' in e
      ? leaf('idAtvEvt', e.id)
      : el('end', [
          leaf('CEP', e.endereco.cep),
          leaf('xLgr', e.endereco.logradouro),
          leaf('nro', e.endereco.numero),
          leaf('xCpl', e.endereco.complemento),
          leaf('xBairro', e.endereco.bairro),
        ])
  return el('atvEvento', [leaf('xNome', e.nome), leaf('dtIni', e.inicio), leaf('dtFim', e.fim), local])
}

export const MOTIVO_SEM_EVENTO =
  'este código de serviço é de eventos (item 12), e a Sefin exige os dados do evento na nota: o nome, a data e o endereço (CEP, rua, número e bairro) ou o código do evento na prefeitura'

/** Código de evento sem os dados do evento: a Sefin recusaria (E0390). `null` = pode emitir. */
export function problemaDoEvento(d: { codigo: string; evento: Evento | null | undefined }): 'EVENTO_SEM_DADOS' | null {
  return exigeEvento(d.codigo) && !d.evento ? 'EVENTO_SEM_DADOS' : null
}
