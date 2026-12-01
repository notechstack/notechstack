// DANFSe com a mesma cara do PDF que o Portal Nacional (Emissor Nacional / ADN) gera: logo oficial da NFS-e no
// cabeçalho, grade de 4 colunas com rótulo em negrito e valor embaixo, sem linhas entre os campos, título de cada
// bloco na primeira célula com fundo cinza e um traço separando os blocos. Pedido do Lucca em 01/12/2026, depois de
// clientes da Betha estranharem o layout anterior (grade com bordas em todas as células, NT 008 v1.02 lida ao pé da
// letra): "como se fosse uma emissão via portal". Referência: DANFSe do portal da NFS-e 14 de Cariacica (01/12/2026)
// e a biblioteca andrevabo/danfse-nacional (MIT), que reproduz o mesmo leiaute.
// Mantidos da versão anterior: página única A4 retrato, QR Code de 1,52 cm em X 17,48 cm e Y 1,67 cm com link para a
// consulta pública, "NFS-e SEM VALIDADE JURÍDICA" em produção restrita e marca d'água "CANCELADA".
// Fontes: Helvetica (métrica da Arial, que o portal usa e que não pode ser embutida).
import { cmyk, degrees, PDFDocument, PDFFont, PDFImage, PDFName, PDFPage, PDFString, StandardFonts } from 'pdf-lib'
import QRCode from 'qrcode'
import { LOGO_NFSE_PNG_BASE64, LOGO_NFSE_SIZE } from './danfse-logo.js'
import { MODOS_PRESTACAO, MOV_TEMP_BENS, modoDoXml, rotuloMoeda, rotuloPais, VINCULOS } from './exportacao-servico.js'
import { municipio as municipioIbge } from './local-prestacao.js'
import { parseNfseXml, type ComExtDps, type Endereco, type NfseData, type Pessoa } from './nfse-xml.js'

export const CM = 72 / 2.54
export const A4 = { width: 595.28, height: 841.89 } as const
export const QR_BOX = { x: 17.48 * CM, y: 1.67 * CM, size: 1.52 * CM } as const
const MARGIN = 0.2 * CM
const LEFT = MARGIN
const RIGHT = A4.width - MARGIN
const BOTTOM = A4.height - MARGIN
/** A grade começa 2 pt para dentro da borda, como o corpo do PDF do portal. */
const GRID_LEFT = LEFT + 2
const GRID_RIGHT = RIGHT - 2
const COL = (GRID_RIGHT - GRID_LEFT) / 4
const HEADER_BOTTOM = 1.3 * CM
/** Linha de campos: rótulo 6 pt negrito, valor 7 pt logo abaixo. */
const ROW_H = 18.5
/** Linha da grade de identificação (rótulos de 7 pt em maiúsculas). */
const IDENT_ROW_H = 20
const LINE_H = 8.5
const PAD = 3

const BLACK = cmyk(0, 0, 0, 1)
/** #f2f2f2 do portal. */
const SHADE = cmyk(0, 0, 0, 0.05)
const RED = cmyk(0, 1, 1, 0)
const WATERMARK = cmyk(0, 0, 0, 0.35)

export const QR_TEXT =
  'A autenticidade desta NFS-e pode ser verificada pela leitura deste código QR ou pela consulta da chave de acesso no portal nacional da NFS-e'

export const consultaPublicaUrl = (chave: string) => `https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=${chave}`

export type DanfseOptions = {
  /** Nota cancelada: marca d'água "CANCELADA". */
  cancelada?: boolean
}

// ---------- formatação (no padrão do portal) ----------

const dash = (value: string | null | undefined) => (value && value.trim() ? value : '-')

function digits(value: string | null, mask: (d: string) => string, size: number): string {
  if (!value) return '-'
  return /^\d+$/.test(value) && value.length === size ? mask(value) : value
}
const fmtCnpj = (v: string | null) => digits(v, (d) => `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`, 14)
const fmtCpf = (v: string | null) => digits(v, (d) => `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`, 11)
// CEP como o portal imprime: "29.143-340". A Sefin devolve o CEP do emitente sem o zero à esquerda ("9220140" para
// 09220-140, NFS-e 56 da Bragantina, 24/11/2026): CEP de 7 dígitos ganha o zero de volta.
const fmtCep = (v: string | null) =>
  digits(v && /^\d{7}$/.test(v) ? `0${v}` : v, (d) => `${d.slice(0, 2)}.${d.slice(2, 5)}-${d.slice(5)}`, 8)
/** Código IBGE como o portal imprime: "32.01308". */
const fmtIbge = (v: string | null) => digits(v, (d) => `${d.slice(0, 2)}.${d.slice(2)}`, 7)
/** Código de tributação nacional "110402" → "11.04.02". */
const fmtTribNac = (v: string | null) => digits(v, (d) => `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4)}`, 6)
/** NBS "106049000" → "1.0604.90.00". */
const fmtNbs = (v: string | null) => digits(v, (d) => `${d.slice(0, 1)}.${d.slice(1, 5)}.${d.slice(5, 7)}.${d.slice(7)}`, 9)
function fmtFone(v: string | null): string {
  if (!v) return '-'
  const d = v.replace(/\D/g, '')
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return v
}
const NAO_NIF: Record<string, string> = { '0': 'NIF não informado na nota de origem', '1': 'Dispensado do NIF', '2': 'Não exigência do NIF' }
const fmtDoc = (p: Pessoa | null) =>
  p?.CNPJ
    ? fmtCnpj(p.CNPJ)
    : p?.CPF
      ? fmtCpf(p.CPF)
      : p?.NIF
        ? `NIF ${p.NIF}`
        : p?.cNaoNIF
          ? (NAO_NIF[p.cNaoNIF] ?? p.cNaoNIF)
          : '-'

function fmtDate(value: string | null): string {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null
  return m ? `${m[3]}/${m[2]}/${m[1]}` : dash(value)
}
function fmtDateTime(value: string | null): string {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})/.exec(value) : null
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : dash(value)
}
function fmtMoney(value: string | number | null | undefined): string {
  const s = typeof value === 'number' ? value.toFixed(2) : value
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return dash(s)
  const [int, dec = ''] = Number(s).toFixed(2).split('.')
  return `R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`
}
const fmtPercent = (value: string | null | undefined) =>
  value && /^\d+(\.\d+)?$/.test(value) ? `${Number(value).toFixed(2).replace('.', ',')}%` : dash(value)
const num = (v: string | null | undefined) => (v && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : 0)

// Rótulos dos códigos, com a capitalização do PDF do portal ("Operação Tributável", "Não Retido").
const OP_SIMP_NAC: Record<string, string> = {
  '1': 'Não Optante',
  '2': 'Optante - Microempreendedor Individual (MEI)',
  '3': 'Optante - Microempresa ou Empresa de Pequeno Porte (ME/EPP)',
}
const REG_AP_TRIB_SN: Record<string, string> = {
  '1': 'Regime de apuração dos tributos federais e municipal pelo Simples Nacional',
  '2': 'Regime de apuração dos tributos federais pelo SN e o ISSQN pela NFS-e conforme respectiva legislação municipal do tributo',
  '3': 'Regime de apuração dos tributos federais e municipal pela NFS-e conforme respectivas legislações federal e municipal de cada tributo',
}
const REG_ESP_TRIB: Record<string, string> = {
  '0': 'Nenhum',
  '1': 'Ato Cooperado (Cooperativa)',
  '2': 'Estimativa',
  '3': 'Microempresa Municipal',
  '4': 'Notário ou Registrador',
  '5': 'Profissional Autônomo',
  '6': 'Sociedade de Profissionais',
}
const TRIB_ISSQN: Record<string, string> = {
  '1': 'Operação Tributável',
  '2': 'Imunidade',
  '3': 'Exportação de Serviço',
  '4': 'Não Incidência',
}
const TP_IMUNIDADE: Record<string, string> = {
  '0': 'Imunidade (tipo não informado na nota de origem)',
  '1': 'Patrimônio, renda ou serviços, uns dos outros (CF88, Art 150, VI, a)',
  '2': 'Templos de qualquer culto (CF88, Art 150, VI, b)',
  '3': 'Patrimônio, renda ou serviços dos partidos políticos, entidades sindicais e instituições de educação e assistência social',
  '4': 'Livros, jornais, periódicos e o papel destinado a sua impressão (CF88, Art 150, VI, d)',
  '5': 'Fonogramas e videofonogramas musicais produzidos no Brasil (CF88, Art 150, VI, e)',
}
const TP_RET_ISSQN: Record<string, string> = { '1': 'Não Retido', '2': 'Retido pelo Tomador', '3': 'Retido pelo Intermediário' }
const TP_EMIT: Record<string, string> = { '1': 'Prestador', '2': 'Tomador', '3': 'Intermediário' }
/** `cStat` da NFS-e, como o portal escreve em "Situação da NFS-e". */
const SITUACAO: Record<string, string> = {
  '100': 'NFS-e Gerada',
  '101': 'NFS-e de Substituição Gerada',
  '102': 'NFS-e de Decisão Judicial',
  '103': 'NFS-e Avulsa',
  '107': 'NFS-e MEI',
}
/** `tpRetPisCofins` (TSTipoRetPISCofins, NT 009). */
const TP_RET_PIS_COFINS: Record<string, string> = {
  '0': 'PIS/COFINS/CSLL Não Retidos',
  '1': 'PIS/COFINS Retidos',
  '2': 'PIS/COFINS Não Retidos',
  '3': 'PIS/COFINS/CSLL Retidos',
  '4': 'PIS/COFINS Retidos, CSLL Não Retido',
  '5': 'PIS Retido, COFINS/CSLL Não Retidos',
  '6': 'COFINS Retido, PIS/CSLL Não Retidos',
  '7': 'PIS Não Retido, COFINS/CSLL Retidos',
  '8': 'PIS/COFINS Não Retidos, CSLL Retido',
  '9': 'COFINS Não Retido, PIS/CSLL Retidos',
}
const label = (map: Record<string, string>, code: string | null) => (code ? (map[code] ?? code) : '-')

/** `tpRetPisCofins` (TSTipoRetPISCofins, igual nos XSD v1.01 e NT 009): o que foi retido entre PIS, COFINS e CSLL. */
export function retencaoPisCofinsCsll(tp: string | null): { pis: boolean; cofins: boolean; csll: boolean } {
  const tabela: Record<string, [boolean, boolean, boolean]> = {
    '0': [false, false, false],
    '1': [true, true, false],
    '2': [false, false, false],
    '3': [true, true, true],
    '4': [true, true, false],
    '5': [true, false, false],
    '6': [false, true, false],
    '7': [false, true, true],
    '8': [false, false, true],
    '9': [true, false, true],
  }
  const [pis, cofins, csll] = (tp && tabela[tp]) || [false, false, false]
  return { pis, cofins, csll }
}

/** "Cariacica / ES" pela tabela do IBGE; o código quando não está nela. */
function municipioUf(cMun: string | null, uf: string | null = null): string {
  if (!cMun) return '-'
  const m = municipioIbge(cMun)
  return m ? `${m.nome} / ${uf || m.uf}` : cMun
}

type Local = { endereco: string; municipio: string; ibgeCep: string; exterior: boolean }

function fmtLocal(e: Endereco | null | undefined): Local {
  if (!e) return { endereco: '-', municipio: '-', ibgeCep: '-', exterior: false }
  const linha = [e.xLgr, e.nro, e.xCpl, e.xBairro].filter(Boolean).join(', ')
  // Tomador do exterior (endExt): cidade e estado/província no lugar do município, país e código postal no do IBGE/CEP.
  const x = e.exterior
  if (x) {
    return {
      endereco: dash(linha),
      municipio: dash([x.xCidade, x.xEstProvReg].filter(Boolean).join(' / ')),
      ibgeCep: `${x.cPais ? rotuloPais(x.cPais) : '-'} / ${dash(x.cEndPost)}`,
      exterior: true,
    }
  }
  return { endereco: dash(linha), municipio: municipioUf(e.cMun, e.UF), ibgeCep: `${fmtIbge(e.cMun)} / ${fmtCep(e.CEP)}`, exterior: false }
}

// ---------- desenho ----------

type Fonts = { regular: PDFFont; bold: PDFFont }
type Color = ReturnType<typeof cmyk>

class Painter {
  readonly background: (() => void)[] = []
  readonly foreground: (() => void)[] = []
  private readonly encodable = new Map<string, boolean>()
  constructor(
    readonly page: PDFPage,
    readonly fonts: Fonts,
  ) {}

  /** Só caracteres da codificação WinAnsi das fontes padrão; o resto vira "?". */
  safe(text: string, font: PDFFont): string {
    let out = ''
    for (const ch of text.replace(/[\t\r\n]+/g, ' ').normalize('NFC')) {
      let ok = this.encodable.get(ch)
      if (ok === undefined) {
        try {
          font.encodeText(ch)
          ok = true
        } catch {
          ok = false
        }
        this.encodable.set(ch, ok)
      }
      out += ok ? ch : '?'
    }
    return out
  }

  fit(text: string, font: PDFFont, size: number, width: number): string {
    let out = this.safe(text, font)
    if (font.widthOfTextAtSize(out, size) <= width) return out
    while (out.length > 0 && font.widthOfTextAtSize(`${out}...`, size) > width) out = out.slice(0, -1)
    return `${out}...`
  }

  wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const lines: string[] = []
    for (const paragraph of text.split('\n')) {
      let line = ''
      for (const word of this.safe(paragraph, font).split(' ')) {
        const candidate = line ? `${line} ${word}` : word
        if (font.widthOfTextAtSize(candidate, size) <= width || !line) line = candidate
        else {
          lines.push(line)
          line = word
        }
      }
      lines.push(line)
    }
    return lines
  }

  text(value: string, x: number, top: number, size: number, opts: { bold?: boolean; color?: Color; width?: number; center?: boolean } = {}) {
    const font = opts.bold ? this.fonts.bold : this.fonts.regular
    const content = opts.width ? this.fit(value, font, size, opts.width) : this.safe(value, font)
    const dx = opts.center && opts.width ? (opts.width - font.widthOfTextAtSize(content, size)) / 2 : 0
    this.foreground.push(() => this.page.drawText(content, { x: x + dx, y: A4.height - top, size, font, color: opts.color ?? BLACK }))
  }

  shade(x: number, top: number, width: number, height: number) {
    this.background.push(() => this.page.drawRectangle({ x, y: A4.height - top - height, width, height, color: SHADE }))
  }

  hline(top: number, x1 = LEFT, x2 = RIGHT, thickness = 0.75) {
    this.foreground.push(() =>
      this.page.drawLine({ start: { x: x1, y: A4.height - top }, end: { x: x2, y: A4.height - top }, thickness, color: BLACK }),
    )
  }

  image(img: PDFImage, x: number, top: number, width: number, height: number) {
    this.foreground.push(() => this.page.drawImage(img, { x, y: A4.height - top - height, width, height }))
  }
}

/** Campo da grade: ocupa `cols` das 4 colunas (1 por padrão). */
type Field = { label: string; value: string; cols?: number; shaded?: boolean; strong?: boolean }

/** Uma linha da grade de 4 colunas a partir da coluna `startCol`, sem bordas: rótulo 6 pt negrito e valor 7 pt. */
function gridRow(p: Painter, top: number, fields: Field[], startCol = 0, h = ROW_H): number {
  let col = startCol
  for (const f of fields) {
    const cols = f.cols ?? 1
    const x = GRID_LEFT + col * COL
    const width = cols * COL
    if (f.shaded) p.shade(x, top, width, h)
    p.text(f.label, x + PAD, top + 7, 6, { bold: true, width: width - 2 * PAD })
    p.text(f.value, x + PAD, top + 14.5, 7, { bold: f.strong, width: width - 2 * PAD })
    col += cols
  }
  return top + h
}

/**
 * Bloco no padrão do portal: título na primeira célula (cinza, negrito, maiúsculas), os campos da primeira linha nas
 * outras três colunas, as demais linhas nas quatro, e um traço embaixo separando do bloco seguinte.
 */
function block(p: Painter, top: number, title: string, rows: Field[][], opts: { titleShade?: boolean } = {}): number {
  if (opts.titleShade !== false) p.shade(GRID_LEFT, top + 1, COL, ROW_H - 1)
  blockTitle(p, top, title)
  let y = top
  rows.forEach((fields, i) => {
    y = gridRow(p, y, fields, i === 0 ? 1 : 0)
  })
  if (!rows.length) y += ROW_H
  y += 1
  p.hline(y)
  return y
}

/** Título do bloco em negrito, já em maiúsculas como o portal escreve ("VALOR TOTAL DA NFS-e"); encolhe para caber na coluna. */
function blockTitle(p: Painter, top: number, title: string) {
  const width = COL - 2 * PAD
  const size = Math.min(7.5, (7.5 * width * 0.98) / p.fonts.bold.widthOfTextAtSize(p.safe(title, p.fonts.bold), 7.5))
  p.text(title, GRID_LEFT + PAD, top + 8.5, size, { bold: true, width })
}

/** Linha centralizada que substitui um bloco sem dados ("... NÃO IDENTIFICADO NA NFS-e"). */
function noticeLine(p: Painter, top: number, text: string): number {
  p.text(text, GRID_LEFT, top + 8, 7, { width: GRID_RIGHT - GRID_LEFT, center: true })
  p.hline(top + 10.5)
  return top + 10.5
}

/** Texto livre em largura total (descrição do serviço, informações complementares). */
function paragraph(p: Painter, top: number, lines: string[]): number {
  lines.forEach((line, i) => p.text(line, GRID_LEFT + PAD, top + 7 + i * LINE_H, 7))
  return top + lines.length * LINE_H
}

function pessoaRows(pessoa: Pessoa | null, local: Local, opts: { im?: string | null; fone?: string | null; email?: string | null } = {}): Field[][] {
  const rotMun = local.exterior ? 'Cidade / Estado, Província ou Região' : 'Município / Sigla UF'
  const rotIbge = local.exterior ? 'País / Código Postal' : 'Código IBGE / CEP'
  return [
    [
      { label: 'CNPJ / CPF / NIF', value: fmtDoc(pessoa) },
      { label: 'Indicador Municipal (Inscrição)', value: dash(opts.im !== undefined ? opts.im : pessoa?.IM) },
      { label: 'Telefone', value: fmtFone(opts.fone !== undefined ? opts.fone : (pessoa?.fone ?? null)) },
    ],
    [
      { label: 'Nome / Nome Empresarial', value: dash(pessoa?.xNome), cols: 2 },
      { label: rotMun, value: local.municipio },
      { label: rotIbge, value: local.ibgeCep },
    ],
    [
      { label: 'Endereço', value: local.endereco, cols: 2 },
      { label: 'E-mail', value: dash(opts.email !== undefined ? opts.email : pessoa?.email), cols: 2 },
    ],
  ]
}

function drawQr(p: Painter, doc: PDFDocument, chave: string) {
  const url = consultaPublicaUrl(chave)
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' })
  const n = qr.modules.size
  const cell = QR_BOX.size / n
  const top = QR_BOX.y
  p.foreground.push(() => {
    for (let r = 0; r < n; r++) {
      let c = 0
      while (c < n) {
        if (!qr.modules.get(r, c)) {
          c++
          continue
        }
        const start = c
        while (c < n && qr.modules.get(r, c)) c++
        p.page.drawRectangle({
          x: QR_BOX.x + start * cell,
          y: A4.height - top - (r + 1) * cell,
          width: (c - start) * cell,
          height: cell,
          color: BLACK,
        })
      }
    }
  })
  // Link para a consulta pública sobre o próprio QR Code.
  const rect = [QR_BOX.x, A4.height - top - QR_BOX.size, QR_BOX.x + QR_BOX.size, A4.height - top]
  const annot = doc.context.register(
    doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: rect,
      Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
    }),
  )
  p.page.node.addAnnot(annot)
  // Texto de 3 linhas, 6 pt, alinhado à esquerda na quarta coluna, abaixo do QR Code (como no portal).
  const x = GRID_LEFT + 3 * COL + PAD
  const width = GRID_RIGHT - x
  const lines = p.wrap(QR_TEXT, p.fonts.regular, 6, width)
  lines.forEach((line, i) => p.text(line, x, top + QR_BOX.size + 7 + i * 7, 6, { width }))
}

/** Bloco "Comércio exterior": modo, vínculo, moeda e valor, mecanismos, declaração vinculada e MDIC. */
function blocoComExt(p: Painter, top: number, c: ComExtDps): number {
  const modo = modoDoXml(c.mdPrestacao, c.r2)
  const valorMoeda = c.vServMoeda ?? c.vFatura
  const decl = c.declImportacao ?? c.declExportacao
  return block(p, top, 'COMÉRCIO EXTERIOR', [
    [
      { label: 'Modo de Prestação', value: modo ? (MODOS_PRESTACAO[modo] ?? modo) : '-' },
      { label: 'Vínculo entre as Partes', value: c.vincPrest ? (VINCULOS[c.vincPrest] ?? c.vincPrest) : '-' },
      { label: 'Moeda', value: c.tpMoeda ? rotuloMoeda(c.tpMoeda) : '-' },
    ],
    [
      { label: c.vServMoeda ? 'Valor do serviço na moeda' : 'Valor da fatura na moeda', value: valorMoeda ? Number(valorMoeda).toFixed(2).replace('.', ',') : '-' },
      { label: 'Mecanismo de Fomento (Prestador / Tomador)', value: `${dash(c.mecAFComexP)} / ${dash(c.mecAFComexT)}` },
      { label: 'Movimentação Temporária de Bens', value: c.movTempBens ? `${MOV_TEMP_BENS[c.movTempBens] ?? c.movTempBens}${decl ? ` (${decl})` : ''}` : '-' },
      { label: 'Fatura / Contrato de Câmbio', value: c.nFatura || c.nContCambio ? `${dash(c.nFatura)} / ${dash(c.nContCambio)}` : '-' },
    ],
    [{ label: 'Enviar ao MDIC', value: c.mdic === '1' ? 'Sim' : c.mdic === '0' ? 'Não' : '-' }],
  ])
}

/** Locação (99.03.01 e 99.04.01): o portal ainda não mostra o bloco; os dados do XML no mesmo estilo dos demais. */
function blocoLocacao(p: Painter, top: number, ib: NonNullable<NfseData['dps']['ibscbs']>): number {
  if (ib.imovel) {
    const im = ib.imovel
    const unidades: Field[][] = im.unidades.slice(0, 3).map((u) => {
      const e = u.endereco
      const endereco = e
        ? [e.xLgr, e.nro, e.xCpl].filter(Boolean).join(', ') +
          (e.xBairro ? ` - ${e.xBairro}` : '') +
          (e.CEP ? ` - CEP ${digits(e.CEP, (c) => `${c.slice(0, 5)}-${c.slice(5)}`, 8)}` : '')
        : '-'
      return [
        { label: u.cCIB ? 'CIB do Imóvel' : 'Endereço do Imóvel', value: u.cCIB ?? endereco, cols: 3 },
        { label: 'Inscrição Imobiliária', value: dash(u.inscImobFisc) },
      ]
    })
    return block(p, top, 'LOCAÇÃO DE BEM IMÓVEL', [
      [
        { label: 'Município do Imóvel', value: municipioUf(im.cMun) },
        { label: 'Percentual de Copropriedade', value: fmtPercent(im.pCopropriedade) },
        { label: 'Valor Total da Operação', value: fmtMoney(im.vTotOper) },
      ],
      [{ label: 'Vencimento Original', value: fmtDate(im.dVencOrig) }],
      ...unidades,
    ])
  }
  const bens: Field[][] = ib.bensMoveis.slice(0, 5).map((b) => [
    { label: 'NCM', value: dash(b.cNCMBemMovel) },
    { label: 'Descrição do Bem', value: dash(b.xNCMBemMovel), cols: 2 },
    { label: 'Quantidade', value: dash(b.qtdNCMBemMovel) },
  ])
  if (ib.bensMoveis.length > 5) bens.push([{ label: 'Outros Bens', value: `E mais ${ib.bensMoveis.length - 5} bem(ns) no XML da NFS-e`, cols: 4 }])
  return block(p, top, 'LOCAÇÃO DE BEM MÓVEL', [[{ label: 'Bens Locados', value: `${ib.bensMoveis.length} item(ns)`, cols: 3 }], ...bens])
}

/** "Totais aproximados dos Tributos cfe. Lei nº 12.741/2012: Federais: -; Estaduais: -; Municipais: -;" como no portal. */
function linhaTotaisTributos(d: NfseData['dps']): string {
  const prefixo = 'Totais aproximados dos Tributos cfe. Lei nº 12.741/2012: '
  if (d.vTotTrib) return `${prefixo}Federais: ${fmtMoney(d.vTotTrib.fed)}; Estaduais: ${fmtMoney(d.vTotTrib.est)}; Municipais: ${fmtMoney(d.vTotTrib.mun)};`
  if (d.pTotTrib) return `${prefixo}Federais: ${fmtPercent(d.pTotTrib.fed)}; Estaduais: ${fmtPercent(d.pTotTrib.est)}; Municipais: ${fmtPercent(d.pTotTrib.mun)};`
  // Simples Nacional: o percentual único (pTotTribSN) depois dos três campos, que ficam "-".
  if (d.pTotTribSN) return `${prefixo}Federais: -; Estaduais: -; Municipais: -; Simples Nacional: ${fmtPercent(d.pTotTribSN)};`
  return `${prefixo}Federais: -; Estaduais: -; Municipais: -;`
}

let logoBytes: Uint8Array | null = null

export async function renderDanfse(xmlNfse: string, options: DanfseOptions = {}): Promise<Uint8Array> {
  const nfse: NfseData = parseNfseXml(xmlNfse)
  const doc = await PDFDocument.create()
  doc.setTitle(`DANFSe ${nfse.chaveAcesso}`)
  doc.setSubject('Documento Auxiliar da NFS-e')
  // Sem marca de quem emitiu (white label, 17/11/2026): o PDF vai ao cliente final do parceiro.
  doc.setProducer('DANFSe')
  doc.setCreator('DANFSe')
  const page = doc.addPage([A4.width, A4.height])
  const fonts = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) }
  logoBytes ??= Uint8Array.from(Buffer.from(LOGO_NFSE_PNG_BASE64, 'base64'))
  const logo = await doc.embedPng(logoBytes)
  const p = new Painter(page, fonts)
  const d = nfse.dps
  const restrita = d.tpAmb === '2'
  const ib = d.ibscbs
  const calc = nfse.ibscbsNfse

  // Cabeçalho: logo oficial à esquerda, título ao centro, município e ambientes (códigos crus) à direita, fundo cinza.
  p.shade(LEFT, MARGIN, RIGHT - LEFT, HEADER_BOTTOM - MARGIN)
  const logoW = 128
  const logoH = (logoW * LOGO_NFSE_SIZE.height) / LOGO_NFSE_SIZE.width
  p.image(logo, GRID_LEFT + PAD, MARGIN + (HEADER_BOTTOM - MARGIN - logoH) / 2, logoW, logoH)
  const centerX = GRID_LEFT + COL * 1.1
  const centerW = COL * 1.8
  const titleTop = restrita ? MARGIN + 9.5 : MARGIN + 13
  p.text('DANFSe v2.0', centerX, titleTop, 9, { bold: true, width: centerW, center: true })
  p.text('Documento Auxiliar da NFS-e', centerX, titleTop + 9.5, 9, { bold: true, width: centerW, center: true })
  if (restrita) p.text('NFS-e SEM VALIDADE JURÍDICA', centerX, titleTop + 19, 9, { bold: true, color: RED, width: centerW, center: true })
  const rightX = GRID_LEFT + 3 * COL + PAD
  const rightW = GRID_RIGHT - rightX
  const ufEmissor = nfse.emitente.endereco?.UF ?? (nfse.emitente.endereco?.cMun ? (municipioIbge(nfse.emitente.endereco.cMun)?.uf ?? null) : null)
  p.text(`Município: ${dash(nfse.xLocEmi)}${ufEmissor ? ` - ${ufEmissor}` : ''}`, rightX, MARGIN + 13, 8, { width: rightW })
  p.text(`Ambiente Gerador: ${dash(nfse.ambGer)}`, rightX, MARGIN + 20.5, 6, { width: rightW })
  p.text(`Tipo de Ambiente: ${dash(d.tpAmb)}`, rightX, MARGIN + 27, 6, { width: rightW })
  p.hline(HEADER_BOTTOM)

  // Identificação: rótulos de 7 pt em maiúsculas nas três primeiras colunas; QR Code na quarta.
  const identField = (top: number, fields: Field[]) => {
    fields.forEach((f, i) => {
      const x = GRID_LEFT + i * COL
      const width = (f.cols ?? 1) * COL
      if (f.shaded) p.shade(x, top + 1, width, IDENT_ROW_H - 1)
      p.text(f.label, x + PAD, top + 8, 7, { bold: true, width: width - 2 * PAD })
      p.text(f.value, x + PAD, top + 15.5, 7, { width: width - 2 * PAD })
    })
    return top + IDENT_ROW_H
  }
  let y = HEADER_BOTTOM + 1
  y = identField(y, [{ label: 'CHAVE DE ACESSO DA NFS-e', value: nfse.chaveAcesso, cols: 3 }])
  y = identField(y, [
    { label: 'NÚMERO DA NFS-e', value: dash(nfse.nNFSe) },
    { label: 'COMPETÊNCIA DA NFS-e', value: fmtDate(d.dCompet) },
    { label: 'DATA E HORA DA EMISSÃO DA NFS-e', value: fmtDateTime(nfse.dhProc) },
  ])
  y = identField(y, [
    { label: 'NÚMERO DA DPS', value: dash(d.nDPS) },
    { label: 'SÉRIE DA DPS', value: dash(d.serie) },
    { label: 'DATA E HORA DA EMISSÃO DA DPS', value: fmtDateTime(d.dhEmi) },
  ])
  y = identField(y, [
    { label: 'EMITENTE DA NFS-e', value: label(TP_EMIT, d.tpEmit), shaded: true },
    { label: 'SITUAÇÃO DA NFS-e', value: options.cancelada ? 'NFS-e Cancelada' : label(SITUACAO, nfse.cStat) },
    // Finalidade só vem no grupo IBS/CBS (finNFSe); sem ele o portal imprime "-".
    { label: 'FINALIDADE', value: d.finNFSe === '0' ? 'NFS-e regular' : dash(d.finNFSe) },
  ])
  drawQr(p, doc, nfse.chaveAcesso)
  y = Math.max(y, QR_BOX.y + QR_BOX.size + 7 * 3 + 2)
  p.hline(y)

  // Prestador: nome e endereço do emitente (grupo emit da NFS-e); inscrição, telefone e e-mail do prest da DPS,
  // como o portal (que imprime "-" quando a DPS não os traz).
  const prestador: Pessoa = { ...nfse.emitente, CNPJ: d.prestador.CNPJ ?? nfse.emitente.CNPJ, CPF: d.prestador.CPF ?? nfse.emitente.CPF }
  y = block(p, y, 'PRESTADOR / FORNECEDOR', [
    ...pessoaRows(prestador, fmtLocal(nfse.emitente.endereco ?? d.prestador.endereco), {
      im: d.prestador.IM ?? nfse.emitente.IM,
      fone: d.prestador.fone,
      email: d.prestador.email,
    }),
    [
      { label: 'Simples Nacional na Data de Competência', value: label(OP_SIMP_NAC, d.prestador.opSimpNac) },
      { label: 'Regime de Apuração Tributária pelo SN', value: label(REG_AP_TRIB_SN, d.prestador.regApTribSN), cols: 3 },
    ],
  ])

  y = d.tomador
    ? block(p, y, 'TOMADOR / ADQUIRENTE', pessoaRows(d.tomador, fmtLocal(d.tomador.endereco)))
    : noticeLine(p, y, 'TOMADOR / ADQUIRENTE DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')
  y = noticeLine(p, y, 'DESTINATÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')
  y = noticeLine(p, y, 'INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')

  // Serviço prestado: códigos, a descrição do código e a descrição livre.
  const localPrestacao = d.cLocPrestacao ? municipioUf(d.cLocPrestacao) : '-'
  p.shade(GRID_LEFT, y + 1, COL, ROW_H - 1)
  blockTitle(p, y, 'SERVIÇO PRESTADO')
  y = gridRow(
    p,
    y,
    [
      { label: 'Código de Tributação Nacional/Municipal', value: `${fmtTribNac(d.cTribNac)} / ${dash(d.cTribMun)}` },
      { label: 'Código da NBS', value: fmtNbs(d.cNBS) },
      { label: 'Local da Prestação / Sigla UF / País', value: `${localPrestacao} / ${dash(d.cPaisPrestacao)}` },
    ],
    1,
  )
  const descCodigo = nfse.xTribMun ?? nfse.xTribNac
  if (descCodigo) y = paragraph(p, y + 1, p.wrap(descCodigo, fonts.regular, 7, GRID_RIGHT - GRID_LEFT - 2 * PAD).slice(0, 2)) + 3
  p.text('Descrição do Serviço', GRID_LEFT + PAD, y + 6, 6, { bold: true })
  const descricao = p.wrap(d.xDescServ ?? '-', fonts.regular, 7, GRID_RIGHT - GRID_LEFT - 2 * PAD).slice(0, 14)
  y = paragraph(p, y + 6.5, descricao) + 3
  p.hline(y)

  // Locação e comércio exterior: blocos do XML que o portal ainda não desenha (NT 009), no mesmo estilo.
  if (ib && (ib.imovel || ib.bensMoveis.length)) y = blocoLocacao(p, y, ib)
  if (d.comExt) y = blocoComExt(p, y, d.comExt)

  // Tributação municipal (ISSQN).
  const issqnRows: Field[][] = [
    [
      { label: 'Tipo de Tributação do ISSQN', value: label(TRIB_ISSQN, d.tribISSQN) },
      {
        label: 'Município / Sigla UF / País de Incidência do ISSQN',
        value: `${nfse.cLocIncid ? municipioUf(nfse.cLocIncid) : dash(nfse.xLocIncid)} / ${dash(d.cPaisResult)}`,
        cols: 2,
      },
    ],
  ]
  const regEsp = d.prestador.regEspTrib
  if ((regEsp && regEsp !== '0') || d.tpImunidade) {
    issqnRows.push([
      { label: 'Regime Especial de Tributação do ISSQN', value: label(REG_ESP_TRIB, regEsp) },
      { label: 'Tipo de Imunidade do ISSQN', value: d.tpImunidade ? label(TP_IMUNIDADE, d.tpImunidade) : '-' },
      { label: 'Suspensão da Exigibilidade do ISSQN', value: 'Não' },
      { label: 'Número Processo Suspensão', value: '-' },
    ])
  }
  if (d.vDescIncond) {
    issqnRows.push([
      { label: 'Benefício Municipal', value: '-' },
      { label: 'Cálculo do BM', value: '-' },
      { label: 'Total de Deduções/Reduções', value: '-' },
      { label: 'Desconto Incondicionado', value: fmtMoney(d.vDescIncond) },
    ])
  }
  issqnRows.push([
    { label: 'BC ISSQN', value: nfse.valoresNfse.vBC ? fmtMoney(nfse.valoresNfse.vBC) : '-' },
    { label: 'Alíquota Aplicada', value: nfse.valoresNfse.pAliqAplic ? fmtPercent(nfse.valoresNfse.pAliqAplic) : '-' },
    { label: 'Retenção do ISSQN', value: label(TP_RET_ISSQN, d.tpRetISSQN) },
    { label: 'ISSQN Apurado', value: nfse.valoresNfse.vISSQN ? fmtMoney(nfse.valoresNfse.vISSQN) : '-' },
  ])
  y = block(p, y, 'TRIBUTAÇÃO MUNICIPAL (ISSQN)', issqnRows)

  // Tributação federal: IRRF, CP (o INSS retido, vRetCP; Robson, 25/11/2026) e CSLL/PIS/COFINS retidos (vRetCSLL, a
  // soma), e PIS/COFINS de apuração própria quando não retidos (Presumido e Real).
  const fed = d.tribFed
  const pc = fed?.piscofins ?? null
  const ret = retencaoPisCofinsCsll(pc?.tpRetPisCofins ?? null)
  y = block(p, y, 'TRIBUTAÇÃO FEDERAL (EXCETO CBS)', [
    [
      { label: 'IRRF', value: fed?.vRetIRRF ? fmtMoney(fed.vRetIRRF) : '-' },
      { label: 'Contribuição Previdenciária - Retida', value: fed?.vRetCP ? fmtMoney(fed.vRetCP) : '-' },
      { label: 'Contribuições Sociais - Retidas', value: fed?.vRetCSLL ? fmtMoney(fed.vRetCSLL) : '-' },
    ],
    [
      { label: 'PIS - Débito Apuração Própria', value: pc?.vPis && !ret.pis ? fmtMoney(pc.vPis) : '-' },
      { label: 'COFINS - Débito Apuração Própria', value: pc?.vCofins && !ret.cofins ? fmtMoney(pc.vCofins) : '-' },
      { label: 'Descrição Contrib. Sociais - Retidas', value: pc?.tpRetPisCofins ? label(TP_RET_PIS_COFINS, pc.tpRetPisCofins) : '-', cols: 2 },
    ],
  ])

  // Tributação IBS/CBS: o portal sempre desenha o bloco, com "-" e R$ 0,00 quando a nota não tem o grupo.
  const pctList = (...vs: (string | null | undefined)[]) => vs.map((v) => (v ? fmtPercent(v) : '-')).join(' / ')
  const vMoney = (v: string | null | undefined) => (v ? fmtMoney(v) : '-')
  const cLocInc = calc?.cLocalidadeIncid ?? null
  const exclusoes = calc?.vBC ? Math.max(0, num(d.vServ) - num(calc.vBC)) : 0
  y = block(p, y, 'TRIBUTAÇÃO IBS/CBS', [
    [
      { label: 'CST / cClassTrib', value: `${dash(ib?.CST)} / ${dash(ib?.cClassTrib)}` },
      {
        label: 'Indicador de Operação / Código IBGE Incidência / Município Incidência / Sigla UF',
        value: `${dash(ib?.cIndOp)} / ${dash(cLocInc)} / ${cLocInc ? municipioUf(cLocInc) : dash(calc?.xLocalidadeIncid ?? null) + ' / -'}`,
        cols: 2,
      },
    ],
    [
      { label: 'Exclusões e Reduções da Base de Cálculo', value: fmtMoney(exclusoes) },
      { label: 'Base de Cálculo Após Exclusões e Reduções', value: vMoney(calc?.vBC) },
      { label: 'Red. Alíquota IBS / Red. Alíquota CBS', value: pctList(calc?.pRedAliqUF, calc?.pRedAliqMun, calc?.pRedAliqCBS) },
      { label: 'Alíquota - IBS UF / IBS Mun', value: pctList(calc?.pIBSUF, calc?.pIBSMun) },
    ],
    [
      { label: 'Alíq. Efetiva Municipal - IBS', value: calc?.pAliqEfetMun ? fmtPercent(calc.pAliqEfetMun) : '-' },
      { label: 'Valor Apurado Municipal - IBS', value: vMoney(calc?.vIBSMun) },
      { label: 'Alíq. Efetiva Estadual - IBS', value: calc?.pAliqEfetUF ? fmtPercent(calc.pAliqEfetUF) : '-' },
      { label: 'Valor Apurado Estadual - IBS', value: vMoney(calc?.vIBSUF) },
    ],
    [
      { label: 'Valor Total Apurado - IBS', value: vMoney(calc?.vIBSTot) },
      { label: 'Alíquota - CBS', value: calc?.pCBS ? fmtPercent(calc.pCBS) : '-' },
      { label: 'Alíquota Efetiva - CBS', value: calc?.pAliqEfetCBS ? fmtPercent(calc.pAliqEfetCBS) : '-' },
      { label: 'Valor Total Apurado - CBS', value: vMoney(calc?.vCBS) },
    ],
  ])

  // Valor total. Sem IBS/CBS o portal imprime R$ 0,00 no total do IBS/CBS e no líquido + IBS/CBS (vTotNF ausente).
  y = block(p, y, 'VALOR TOTAL DA NFS-e', [
    [
      { label: 'VALOR DA OPERAÇÃO / SERVIÇO', value: fmtMoney(d.vServ) },
      { label: 'Desconto Incondicionado', value: vMoney(d.vDescIncond) },
      { label: 'Desconto Condicionado', value: vMoney(d.vDescCond) },
    ],
    [
      { label: 'Total das Retenções (ISSQN / Federais)', value: vMoney(nfse.valoresNfse.vTotalRet) },
      { label: 'VALOR LÍQUIDO DA NFS-e', value: fmtMoney(nfse.valoresNfse.vLiq) },
      { label: 'Total do IBS/CBS', value: fmtMoney(num(calc?.vIBSTot) + num(calc?.vCBS)) },
      { label: 'VALOR LÍQUIDO DA NFS-e + IBS/CBS', value: fmtMoney(num(calc?.vTotNF)), shaded: true },
    ],
  ])

  // Informações complementares: título sem fundo; o texto livre (xInfComp) na linha que o portal deixa em branco,
  // e a linha dos totais aproximados da Lei 12.741/2012 por último.
  p.text('INFORMAÇÕES COMPLEMENTARES', GRID_LEFT + PAD, y + 8.5, 7.5, { bold: true })
  y += 11
  const largura = GRID_RIGHT - GRID_LEFT - 2 * PAD
  const totais = p.wrap(linhaTotaisTributos(d), fonts.regular, 7, largura)
  const cabem = Math.floor((BOTTOM - 4 - y) / LINE_H) - totais.length - 1
  const info = d.xInfComp ? p.wrap(d.xInfComp, fonts.regular, 7, largura).slice(0, Math.max(0, cabem)) : ['']
  paragraph(p, y + 2, [...info, ...totais])

  // Borda da página: 1 pt.
  p.foreground.push(() =>
    page.drawRectangle({ x: LEFT, y: MARGIN, width: RIGHT - LEFT, height: A4.height - 2 * MARGIN, borderColor: BLACK, borderWidth: 1 }),
  )

  for (const draw of p.background) draw()
  if (options.cancelada) {
    // Marca d'água na diagonal, Helvetica negrito 60 pt, cinza K35, atrás do conteúdo.
    const size = 60
    const textWidth = fonts.bold.widthOfTextAtSize('CANCELADA', size)
    const angle = 45
    const rad = (angle * Math.PI) / 180
    page.drawText('CANCELADA', {
      x: A4.width / 2 - (Math.cos(rad) * textWidth) / 2 + (Math.sin(rad) * size) / 3,
      y: A4.height / 2 - (Math.sin(rad) * textWidth) / 2 - (Math.cos(rad) * size) / 3,
      size,
      font: fonts.bold,
      color: WATERMARK,
      rotate: degrees(angle),
    })
  }
  for (const draw of p.foreground) draw()

  page.node.set(PDFName.of('Tabs'), PDFName.of('S'))
  return doc.save({ useObjectStreams: false })
}
