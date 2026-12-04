// Nota de evento pelo WhatsApp (Robson, Bragantina, 03/12/2026: E0390). Nos códigos do item 12 a Sefin exige o nome,
// as datas e o endereço do evento. A IA lê o que a pessoa escreveu (`Parsed.evento`); aqui isso vira o
// `servico.evento` do payload (evento.ts), e o que faltar vira uma pergunta guiada. Como na obra e na locação, cada
// mensagem soma ao rascunho do pedido.
//
// A cidade do evento, quando escrita e diferente da empresa, vira o local da prestação (o ISS do item 12 é devido lá,
// E1317). Sem ela, vale a cidade da empresa, que aparece no resumo para a pessoa conferir.
import { lerEvento, type CampoDoEvento, type Evento } from '../evento.js'
import { resolverMunicipio } from '../local-prestacao.js'

/** O que a IA leu do evento, como escrito. Datas como a pessoa escreveu ("05/12", "05/12/2026"). */
export type EventoEscrito = Partial<
  Record<'nome' | 'data_inicio' | 'data_fim' | 'cep' | 'logradouro' | 'numero' | 'complemento' | 'bairro' | 'cidade' | 'id', string>
>

const LIMITES: Record<keyof EventoEscrito, number> = {
  nome: 255, data_inicio: 12, data_fim: 12, cep: 12, logradouro: 255, numero: 60, complemento: 156, bairro: 60, cidade: 80, id: 30,
}

/** Só os campos conhecidos, cada um texto curto; nada escrito = `null`. */
export function eventoEscrito(bruto: unknown): EventoEscrito | null {
  if (typeof bruto !== 'object' || bruto === null || Array.isArray(bruto)) return null
  const o = bruto as Record<string, unknown>
  const lido: EventoEscrito = {}
  for (const [campo, max] of Object.entries(LIMITES) as [keyof EventoEscrito, number][]) {
    const v = o[campo]
    const texto = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : ''
    if (texto && texto.length <= max) lido[campo] = texto
  }
  return Object.keys(lido).length ? lido : null
}

/** Soma o que a mensagem trouxe ao rascunho (o novo vale sobre o antigo). */
export function juntarEvento(rascunho: EventoEscrito | null | undefined, novo: EventoEscrito | null | undefined): EventoEscrito | null {
  const preenchidos = Object.fromEntries(Object.entries(novo ?? {}).filter(([, v]) => typeof v === 'string' && v !== '')) as EventoEscrito
  const junto: EventoEscrito = { ...(rascunho ?? {}), ...preenchidos }
  return Object.keys(junto).length ? junto : null
}

export type EventoDoRascunho =
  | { ok: true; evento: Evento; municipio: string | null }
  | { ok: false; faltando: string[]; erro: string | null }

const NOMES: Record<CampoDoEvento, string> = {
  nome: 'o nome do evento',
  data_inicio: 'a data',
  cep: 'o CEP',
  logradouro: 'a rua',
  numero: 'o número',
  bairro: 'o bairro',
}

/**
 * O rascunho vira `servico.evento`, e a cidade escrita vira o código IBGE (`municipio`, `null` = não escrita). Cidade
 * homônima sem UF ou desconhecida volta como erro, para a pessoa repetir com a UF.
 */
export function eventoDoRascunho(r: EventoEscrito | null | undefined, hoje: Date): EventoDoRascunho {
  const e = r ?? {}
  let municipio: string | null = null
  if (e.cidade) {
    const m = resolverMunicipio(e.cidade)
    if (!m.ok) {
      const erro =
        m.motivo === 'ambiguo'
          ? `Há mais de uma cidade chamada ${m.nome} (${m.opcoes.map((o) => o.uf).join(', ')}). Me diga a cidade do evento com a UF, por exemplo: ${m.nome}/${m.opcoes[0].uf}.`
          : `Não achei a cidade "${e.cidade}". Me diga a cidade do evento com a UF, por exemplo: Bragança Paulista/SP.`
      return { ok: false, faltando: [], erro }
    }
    municipio = m.municipio.ibge
  }
  const lido = lerEvento(
    {
      nome: e.nome,
      data_inicio: e.data_inicio,
      data_fim: e.data_fim,
      id: e.id,
      cep: e.cep,
      logradouro: e.logradouro,
      numero: e.numero,
      complemento: e.complemento,
      bairro: e.bairro,
    },
    hoje,
  )
  if (!lido.ok) {
    const faltando = lido.faltando.map((c) => NOMES[c] ?? c)
    return { ok: false, faltando, erro: faltando.length ? null : `Não deu para usar os dados do evento: ${lido.erro}.` }
  }
  if (!lido.evento) return { ok: false, faltando: Object.values(NOMES), erro: null }
  return { ok: true, evento: lido.evento, municipio }
}

const lista = (itens: string[]) => (itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : itens[0])

/** Pergunta guiada pelo que falta. O pedido fica em correção: a resposta completa a nota, sem *corrigir*. */
export function textoDoEventoQueFalta(faltando: string[], erro: string | null, cidadeDaEmpresa: string | null): string {
  if (erro) return `${erro} Ou responda *descartar*.`
  // Só a pergunta inteira quando nada do evento veio; senão, o que falta.
  if (faltando.length && faltando.length < Object.keys(NOMES).length) {
    return `Para a nota do evento, faltou ${lista(faltando)}. Me mande o que falta, e eu monto a nota. Ou responda *descartar*.`
  }
  const cidade = cidadeDaEmpresa ? `, e a cidade, se não for ${cidadeDaEmpresa}` : ', e a cidade'
  return [
    'Este serviço é de eventos, e a Sefin exige os dados do evento na nota. Nada foi emitido ainda.',
    `Me mande o nome do evento, a data (ou as datas de início e fim) e o endereço do local (rua, número, bairro, CEP${cidade}). Por exemplo: Casamento Ana e Pedro, 06/12/2026, Rua das Flores, 120, Centro, CEP 12900-000, Bragança Paulista/SP.`,
    'Se a prefeitura deu um código para o evento, pode mandar o código no lugar do endereço. Para desistir, responda *descartar*.',
  ].join('\n')
}
