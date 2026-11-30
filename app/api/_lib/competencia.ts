// Competência da NFS-e escolhida pelo emissor (pedido do escritório Betha, 30/11/2026): escritórios emitem no começo do
// mês as notas do mês anterior (honorários de novembro emitidos em 01/12) e precisam de `dCompet` em novembro.
//
// Regra (decisão anotada em side-session-notes/…/competencia-fontes.md):
// - O usuário informa só o mês (`AAAA-MM` no payload). Sem o campo, `dCompet` é a data da emissão, como sempre foi.
// - `dCompet` é `TSData` (AAAA-MM-DD). Mês da emissão → o dia da emissão; mês anterior → o último dia daquele mês (o
//   serviço do mês inteiro já foi prestado; o fim do mês nunca passa da emissão).
// - E0015 recusa competência posterior à emissão: mês futuro é recusado aqui, antes de chegar na Sefin.
// - Retroatividade: até `MESES_RETROATIVOS` meses antes do mês da emissão. Não há limite nacional (Anexo I v1.01 e NT 009:
//   só pisos por cadastro, como E0016 convênio e E0018 inscrição, que a Sefin confere); o limite é nosso, de produto, para
//   pegar erro de digitação de ano ("11/2025" no lugar de "11/2026").

export const MESES_RETROATIVOS = 12

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const MESES_SEM_ACENTO = MESES.map((m) => m.normalize('NFD').replace(/[̀-ͯ]/g, ''))

const dois = (n: number) => String(n).padStart(2, '0')

/** `AAAA-MM` do instante, no horário de São Paulo (sem horário de verão desde 2019). */
export function mesDoInstante(instante: Date): string {
  return new Date(instante.getTime() - 3 * 3600_000).toISOString().slice(0, 7)
}

const valido = (ano: number, mes: number) => Number.isInteger(ano) && Number.isInteger(mes) && mes >= 1 && mes <= 12 && ano >= 2000 && ano <= 2099

function anoDe(texto: string): number {
  const n = Number(texto)
  return texto.length === 2 ? 2000 + n : n
}

/** Número do mês (1–12) pelo nome ou abreviação de 3 letras ("nov", "novembro", "março", "marco"); senão 0. */
function mesPorNome(texto: string): number {
  const t = texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\.$/, '')
  if (t.length < 3) return 0
  const i = MESES_SEM_ACENTO.findIndex((m) => m === t || (t.length === 3 && m.startsWith(t)))
  return i + 1
}

/** Mês sem ano: o mais recente que não passa do mês de `agora` ("novembro" em 01/12/2026 → 2026-11; "dezembro" → 2025-12). */
function semAno(mes: number, agora: Date): string {
  const [ano, atual] = mesDoInstante(agora).split('-').map(Number)
  return `${mes > atual ? ano - 1 : ano}-${dois(mes)}`
}

/**
 * Lê a competência como o usuário escreve: `11/2026`, `11-2026`, `2026-11`, `2026/11`, `nov/2026`, `novembro/2026`,
 * `novembro de 2026`, `11/26`, uma data (`2026-11-15`, `15/11/2026`: vale o mês), um `Date` (célula de planilha) ou só o
 * mês (`novembro`, `nov`: o mais recente até o mês de `agora`). Devolve `AAAA-MM`, ou `null` se não reconhece.
 */
export function normalizarCompetencia(bruto: unknown, agora: Date = new Date()): string | null {
  if (bruto instanceof Date) return Number.isNaN(bruto.getTime()) ? null : bruto.toISOString().slice(0, 7)
  if (typeof bruto !== 'string') return null
  const t = bruto.trim().toLowerCase().replace(/^(?:compet[eê]ncia|ref(?:erente)?\.?(?:\s+a)?)\s*:?\s*/, '').trim()
  if (!t) return null
  let m: RegExpMatchArray | null
  if ((m = t.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/))) {
    const [ano, mes] = [Number(m[1]), Number(m[2])]
    return valido(ano, mes) ? `${ano}-${dois(mes)}` : null
  }
  if ((m = t.match(/^(?:\d{1,2}[-/.])?(\d{1,2})[-/.](\d{4}|\d{2})$/))) {
    const [ano, mes] = [anoDe(m[2]), Number(m[1])]
    return valido(ano, mes) ? `${ano}-${dois(mes)}` : null
  }
  if ((m = t.match(/^([a-zà-ú.]+)\s*(?:[-/.]|\s+de\s+|\s+)\s*(\d{4}|\d{2})$/))) {
    const mes = mesPorNome(m[1])
    const ano = anoDe(m[2])
    return mes && valido(ano, mes) ? `${ano}-${dois(mes)}` : null
  }
  if ((m = t.match(/^(?:m[eê]s\s+)?(\d{1,2})$/))) {
    const mes = Number(m[1])
    return mes >= 1 && mes <= 12 ? semAno(mes, agora) : null
  }
  const mes = mesPorNome(t)
  return mes ? semAno(mes, agora) : null
}

/** `AAAA-MM` → número de meses desde o ano 0, para comparar. */
const indice = (aaaamm: string) => {
  const [a, m] = aaaamm.split('-').map(Number)
  return a * 12 + (m - 1)
}

export type CompetenciaLida = { ok: true; competencia: string | null } | { ok: false; erro: string }

/**
 * Normaliza e confere contra o mês de `emissao` (o relógio de quem grava a nota): nem futura (E0015), nem mais de
 * `MESES_RETROATIVOS` meses para trás. Ausente ou vazia: `competencia: null` (a
 * data da emissão). A competência igual ao mês da emissão volta como `null`: a DPS sai igual à de antes.
 */
export function lerCompetencia(bruto: unknown, emissao: Date = new Date()): CompetenciaLida {
  if (bruto === undefined || bruto === null || (typeof bruto === 'string' && bruto.trim() === '')) return { ok: true, competencia: null }
  const c = normalizarCompetencia(bruto, emissao)
  if (!c) return { ok: false, erro: 'competência não reconhecida: use o mês e o ano, como 11/2026, 2026-11 ou nov/2026' }
  return conferirCompetencia(c, mesDoInstante(emissao))
}

/** Confere `AAAA-MM` contra o mês da emissão (`AAAA-MM`). */
export function conferirCompetencia(competencia: string, mesEmissao: string): CompetenciaLida {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) return { ok: false, erro: 'competência deve ser AAAA-MM' }
  const diff = indice(mesEmissao) - indice(competencia)
  if (diff < 0) return { ok: false, erro: `competência ${competenciaBr(competencia)} é posterior ao mês da emissão (${competenciaBr(mesEmissao)}); a Sefin recusa (E0015)` }
  if (diff > MESES_RETROATIVOS) {
    return { ok: false, erro: `competência ${competenciaBr(competencia)} muito antiga: aceitamos até ${MESES_RETROATIVOS} meses antes da emissão` }
  }
  return { ok: true, competencia: diff === 0 ? null : competencia }
}

/**
 * `dCompet` da DPS: sem competência ou no mês da emissão, o dia da emissão (`diaEmissao`, AAAA-MM-DD); mês anterior, o
 * último dia dele. Mês posterior lança (quem chama converte no erro dele).
 */
export function dCompetDa(competencia: string | null | undefined, diaEmissao: string): string {
  if (!competencia) return diaEmissao
  const mesEmissao = diaEmissao.slice(0, 7)
  const conferida = conferirCompetencia(competencia, mesEmissao)
  if (!conferida.ok) throw new RangeError(conferida.erro)
  if (!conferida.competencia) return diaEmissao
  const [a, m] = competencia.split('-').map(Number)
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return `${competencia}-${dois(ultimo)}`
}

/** `2026-11` → `11/2026`. */
export function competenciaBr(competencia: string): string {
  const [a, m] = competencia.split('-')
  return `${m}/${a}`
}

/** `2026-11` → `novembro/2026`. */
export function competenciaPorExtenso(competencia: string): string {
  const [a, m] = competencia.split('-')
  return `${MESES[Number(m) - 1]}/${a}`
}
