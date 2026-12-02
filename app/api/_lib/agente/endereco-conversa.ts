// Correção do endereço do tomador pelo WhatsApp (E0240, Contabilidade Bragantina, 02/12/2026). Lida por código, sem a
// IA: "corrigir CEP 13244-238", "CEP do tomador 13244238", "endereço do tomador: Av. São Luiz, 120, Centro,
// Jarinu/SP, CEP 13244-238". Só o CEP troca o CEP do endereço que está no resumo; o endereço completo troca tudo.
// Depois de uma recusa E0240 (pedido reaberto à espera do CEP), o CEP ou o endereço sozinhos já valem.
import { lerEnderecoEscrito } from '../endereco-tomador.js'
import { resolverMunicipio } from '../local-prestacao.js'
import type { EnderecoNacional } from '../retencao.js'

/** "CEP do tomador", "endereço do cliente", "corrigir o CEP", "corrigir endereço do tomador". */
const PEDIDO_EXPLICITO = /\b(cep|endere[cç]o)\s+(d[oa]\s+)?(tomador|cliente)\b|^\s*corrig\w*\s+(o\s+)?(cep|endere[cç]o)\b/i
/** "corrigir CEP …" sem dizer de quem: durante a pergunta da obra ou da locação, o CEP é o da obra/imóvel. */
const SO_CEP_SEM_DONO = /^\s*corrig\w*\s+(o\s+)?(cep|endere[cç]o)\b(?!\s+(d[oa]\s+)?(tomador|cliente))/i

const CEP = /\b(\d{2})\.?(\d{3})-?(\d{3})\b/

export const JEITO_DE_CORRIGIR_ENDERECO =
  'Para trocar o endereço do cliente, responda *CEP do tomador 00000-000* ou *endereço do tomador: rua, número, bairro, cidade/UF, CEP*.'

/** A linha do resumo, logo abaixo do endereço. */
export const DICA_DO_ENDERECO_NO_RESUMO = 'Endereço errado? Responda *CEP do tomador* com o CEP certo, ou *endereço do tomador:* rua, número, bairro, cidade/UF, CEP.'

export const TEXTO_ENDERECO_INCOMPLETO =
  'Não tenho o resto do endereço deste cliente. Me mande completo, assim: *endereço do tomador: rua, número, bairro, cidade/UF, CEP*.'

export type CorrecaoDeEndereco = { ok: true; endereco: EnderecoNacional } | { ok: false; texto: string }

/**
 * A mensagem corrige o endereço do tomador? `null` = não é sobre isso (segue o fluxo de sempre).
 * `aberto`: o pedido espera o CEP (depois da recusa E0240). `obraAberta`: a pergunta aberta é a da obra ou da locação,
 * e "corrigir CEP" sem "do tomador" é dela.
 */
export function lerCorrecaoDeEndereco(
  texto: string,
  atual: EnderecoNacional | null | undefined,
  opcoes: { aberto?: boolean; obraAberta?: boolean } = {},
): CorrecaoDeEndereco | null {
  const explicito = PEDIDO_EXPLICITO.test(texto) && !(opcoes.obraAberta && SO_CEP_SEM_DONO.test(texto))
  const cep = CEP.exec(texto)
  if (!explicito && !(opcoes.aberto && (cep || /^\s*endere[cç]o\b/i.test(texto)))) return null

  // Sem o pedido ("CEP do tomador:", "corrigir o endereço do cliente -"), o que sobra é o endereço.
  const corpo = texto
    .replace(/^\s*corrig\w*\s+(o\s+)?/i, '')
    .replace(/^\s*(o\s+)?(cep|endere[cç]o)\s+((d[oa]\s+)?(tomador|cliente)\s*)?(é|e|para|pra)?\s*[:\-–]?\s*/i, '')
    .trim()
  const semCep = corpo.replace(/\bcep\b\s*:?/gi, ' ').replace(CEP, ' ')
  const partes = semCep
    .replace(/\s+[-–]\s+/g, ', ')
    .split(/[,;\n]/)
    .map((p) => p.trim())
    .filter(Boolean)

  if (partes.length < 3) {
    if (!cep) return { ok: false, texto: `Não achei o CEP na mensagem. ${JEITO_DE_CORRIGIR_ENDERECO}` }
    if (!atual) return { ok: false, texto: TEXTO_ENDERECO_INCOMPLETO }
    return { ok: true, endereco: { ...atual, cep: `${cep[1]}${cep[2]}${cep[3]}` } }
  }

  // Endereço completo: rua, número, [complemento], bairro, cidade/UF (a cidade pode faltar: fica a de antes).
  let cidade: string | null = null
  const ultima = partes[partes.length - 1]
  if (/^[A-Za-z]{2}$/.test(ultima) && partes.length >= 4) {
    const r = resolverMunicipio(`${partes[partes.length - 2]}/${ultima.toUpperCase()}`)
    if (r.ok) {
      cidade = r.municipio.ibge
      partes.splice(-2, 2)
    }
  } else {
    const r = resolverMunicipio(ultima)
    if (r.ok && (partes.length >= 4 || /\//.test(ultima))) {
      cidade = r.municipio.ibge
      partes.pop()
    } else if (!r.ok && r.motivo === 'ambiguo' && partes.length >= 4) {
      return { ok: false, texto: `Há ${r.opcoes.length} cidades chamadas ${r.nome}: escreva com a UF, por exemplo ${r.nome}/${r.opcoes[0].uf}.` }
    }
  }
  cidade = cidade ?? atual?.cMun ?? null
  const [logradouro, ...resto] = partes
  let numero = ''
  if (resto.length && /^(n[ºo°.]?\s*)?(\d+[a-z]?|s\/?n)\b/i.test(resto[0])) numero = (resto.shift() as string).replace(/^n[ºo°.]?\s*/i, '')
  const bairro = resto.length ? (resto.pop() as string) : ''
  const complemento = resto.join(', ')
  const lido = lerEnderecoEscrito({ cep: cep ? `${cep[1]}${cep[2]}${cep[3]}` : '', logradouro, numero, complemento, bairro, municipio: cidade ?? '' })
  if (!lido.ok || !lido.endereco) {
    const erro = lido.ok ? 'endereço vazio' : lido.erro
    return { ok: false, texto: `Não consegui ler o endereço: ${erro}. ${JEITO_DE_CORRIGIR_ENDERECO}` }
  }
  return { ok: true, endereco: lido.endereco }
}
