// NF-e de exportação (CFOP 7, idDest 3, grupo exporta) e de importação (entrada, CFOP 3, DI/DUImp, II, IPI), validadas
// contra o XSD do PL 010h v1.03 já assinadas; as recusas das regras de validação do MOC; e a nota nacional de antes
// saindo byte a byte igual (nfe-golden.json, gerado com o nfe-builder da main da512465 pelos casos de
// `_tests/nfe-golden-casos.ts`).
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { makeTestCertificate } from '../../_tests/certs.js'
import { casosNfeGolden } from '../../_tests/nfe-golden-casos.js'
import { pdfTexts } from '../../_tests/pdf-text.js'
import { errosXsdNfe } from '../../_tests/xsd.js'
import { signXml } from '../xml-signer.js'
import type { DeclaracaoImportacao, ImportacaoDoItem } from './comex.js'
import { lerNfeProc, renderDanfe } from './danfe.js'
import { naturezaDaNota } from './natureza.js'
import { calcularTotais, montarNfe, NfeInvalidaError, validarNfe, type Destinatario, type Item, type NfeInput } from './nfe-builder.js'
import { EMITENTE_SP, notaExemplo } from './nfe-fixtures.js'
import { nfeProc } from './sefaz-client.js'

const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1]
const grupo = (xml: string, name: string) => new RegExp(`<${name}>(.*?)</${name}>`).exec(xml)?.[1] ?? null

const cert = makeTestCertificate()
const assinar = (xml: string) => signXml({ xml, signedElement: 'infNFe', keyPem: cert.keyPem, certPem: cert.certPem, profile: 'sha1-c14n' })

describe('NF-e nacional: byte a byte igual à de antes', () => {
  const golden = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../_tests/nfe-golden.json'), 'utf8')) as Record<string, string>
  it.each(casosNfeGolden().map((c) => [c.nome, c.input] as const))('%s', (nome, input) => {
    expect(montarNfe(input).xml).toBe(golden[nome])
  })
})

const ESTRANGEIRO: Destinatario = {
  documento: '',
  nome: 'Acme Trading LLC',
  indicadorIE: '9',
  email: 'imports@acme.example',
  endereco: { logradouro: '350 Fifth Avenue', numero: '350', complemento: 'Suite 2100', bairro: 'Manhattan', codigoMunicipio: '', uf: 'SP', cep: '' },
  exterior: { idEstrangeiro: 'EIN98-7654321', codigoPais: '2496', nomePais: 'ESTADOS UNIDOS' },
}

const ITENS_EXPORTACAO: Item[] = [
  { codigo: 'CAF01', descricao: 'Cafe em grao torrado 1kg', ncm: '0901.21.00', cfop: '7101', unidade: 'KG', quantidade: 100, valorUnitario: 45.5, csosn: '300' },
  { codigo: 'CAF02', descricao: 'Cafe moido 500g', ncm: '0901.21.00', cfop: '7101', unidade: 'KG', quantidade: 50, valorUnitario: 30, csosn: '300', cstPisCofins: '08' },
]

const exportacao = (over: Partial<NfeInput> = {}): NfeInput =>
  notaExemplo({
    destinatario: ESTRANGEIRO,
    itens: ITENS_EXPORTACAO,
    pagamentos: [{ forma: '99', descricao: 'Remessa do exterior', valor: 6050 }],
    exportacao: { ufEmbarque: 'SP', localEmbarque: 'Porto de Santos', localDespacho: 'Recinto Alfandegado Santos' },
    informacoesComplementares: null,
    ...over,
  })

const DI: DeclaracaoImportacao = {
  numero: '26/1234567-8',
  data: '2026-11-20',
  localDesembaraco: 'Porto de Santos',
  ufDesembaraco: 'SP',
  dataDesembaraco: '2026-11-25',
  viaTransporte: '1',
  afrmm: 125.4,
  intermedio: '1',
  codigoExportador: 'ACME-EXP-001',
  codigoFabricante: 'ACME-FAB-01',
}

const impItem = (over: Partial<ImportacaoDoItem> = {}): ImportacaoDoItem => ({
  ii: { base: 10000, despesasAduaneiras: 350, valor: 1400, iof: 0 },
  ipi: { cst: '49', base: 11400, aliquota: 5 },
  icms: { base: 14000, aliquota: 18 },
  ...over,
})

const ITENS_IMPORTACAO: Item[] = [
  { codigo: 'MAQ01', descricao: 'Maquina de costura industrial', ncm: '8452.21.10', cfop: '3102', unidade: 'UN', quantidade: 2, valorUnitario: 5000, csosn: '900', cstPisCofins: '98', origem: '1', importacao: impItem() },
]

const importacao = (over: Partial<NfeInput> = {}): NfeInput =>
  notaExemplo({
    destinatario: { ...ESTRANGEIRO, nome: 'Acme Machinery Co.', exterior: { idEstrangeiro: null, codigoPais: '1600', nomePais: 'CHINA, REPUBLICA POPULAR' } },
    itens: ITENS_IMPORTACAO,
    pagamentos: [{ forma: '90', valor: 0 }],
    importacao: { di: DI },
    informacoesComplementares: null,
    emissao: new Date('2026-11-30T15:00:00Z'),
    ...over,
  })

describe('NF-e de exportação', () => {
  it('Simples e MEI: valida no XSD, idDest 3, tpNF 1, destinatário EXTERIOR/EX, exporta depois de infAdic', async () => {
    for (const crt of ['1', '4'] as const) {
      const { xml } = montarNfe(exportacao({ emitente: { ...EMITENTE_SP, crt }, informacoesComplementares: 'Exportacao direta' }))
      expect(await errosXsdNfe(assinar(xml))).toEqual([])
      expect(tag(xml, 'idDest')).toBe('3')
      expect(tag(xml, 'tpNF')).toBe('1')
      expect(tag(xml, 'indFinal')).toBe('0')
      expect(tag(xml, 'natOp')).toBe('Exportação de mercadoria')
      expect(tag(xml, 'idEstrangeiro')).toBe('EIN98-7654321')
      expect(grupo(xml, 'enderDest')).toBe(
        '<xLgr>350 Fifth Avenue</xLgr><nro>350</nro><xCpl>Suite 2100</xCpl><xBairro>Manhattan</xBairro><cMun>9999999</cMun><xMun>EXTERIOR</xMun><UF>EX</UF><cPais>2496</cPais><xPais>ESTADOS UNIDOS</xPais>',
      )
      expect(tag(xml, 'indIEDest')).toBe('9')
      expect(xml).not.toMatch(/<dest><CNPJ>|<dest><CPF>|<IE>[^<]*<\/IE><email>/)
      expect(xml).toContain('<ICMSSN102><orig>0</orig><CSOSN>300</CSOSN></ICMSSN102>')
      expect(xml).toMatch(/<\/infAdic><exporta><UFSaidaPais>SP<\/UFSaidaPais><xLocExporta>Porto de Santos<\/xLocExporta><xLocDespacho>Recinto Alfandegado Santos<\/xLocDespacho><\/exporta><infRespTec>/)
      expect(tag(xml, 'vNF')).toBe('6050.00')
    }
  })

  it('idEstrangeiro vazio vale (720) e valida no XSD', async () => {
    const { xml } = montarNfe(exportacao({ destinatario: { ...ESTRANGEIRO, exterior: { ...ESTRANGEIRO.exterior!, idEstrangeiro: null } } }))
    expect(xml).toContain('<dest><idEstrangeiro></idEstrangeiro>')
    expect(await errosXsdNfe(assinar(xml))).toEqual([])
  })

  it('recusas: sem exporta (355), CSOSN diferente de 300 (527), CPF no estrangeiro, país Brasil, idEstrangeiro inválido, CFOP misto', () => {
    expect(validarNfe(exportacao({ exportacao: null }))).toContainEqual(expect.stringMatching(/355/))
    expect(validarNfe(exportacao({ itens: [{ ...ITENS_EXPORTACAO[0], csosn: '102' }] }))).toContainEqual(expect.stringMatching(/527/))
    expect(validarNfe(exportacao({ destinatario: { ...ESTRANGEIRO, documento: '52998224725' } }))).toContainEqual(expect.stringMatching(/não informe CPF/))
    expect(validarNfe(exportacao({ destinatario: { ...ESTRANGEIRO, exterior: { ...ESTRANGEIRO.exterior!, codigoPais: '1058' } } }))).toContainEqual(expect.stringMatching(/Brasil/))
    expect(validarNfe(exportacao({ destinatario: { ...ESTRANGEIRO, exterior: { ...ESTRANGEIRO.exterior!, idEstrangeiro: 'AB#1' } } }))).toContainEqual(expect.stringMatching(/5 a 20/))
    expect(validarNfe(exportacao({ itens: [ITENS_EXPORTACAO[0], { ...ITENS_EXPORTACAO[1], cfop: '3102' }] }))).toContainEqual(expect.stringMatching(/todos os itens/))
    expect(validarNfe(exportacao({ exportacao: { ufEmbarque: 'EX', localEmbarque: '' } }))).toEqual(
      expect.arrayContaining([expect.stringMatching(/UF de embarque/), expect.stringMatching(/local de embarque/)]),
    )
    expect(() => montarNfe(exportacao({ exportacao: null }))).toThrow(NfeInvalidaError)
  })

  it('nota nacional: CFOP 7 sem destinatário no exterior e exporta numa nota nacional são recusados (356)', () => {
    expect(validarNfe(notaExemplo({ itens: [{ ...ITENS_EXPORTACAO[0] }] }))).toContainEqual(expect.stringMatching(/destinatário no exterior/))
    expect(validarNfe(notaExemplo({ exportacao: { ufEmbarque: 'SP', localEmbarque: 'Santos' } }))).toContainEqual(expect.stringMatching(/356/))
  })
})

describe('NF-e de importação', () => {
  it('valida no XSD: tpNF 0, idDest 3, DI com adição, ICMS 900, IPI, II e totais', async () => {
    const nota = importacao()
    const { xml } = montarNfe(nota)
    expect(await errosXsdNfe(assinar(xml))).toEqual([])
    expect(tag(xml, 'tpNF')).toBe('0')
    expect(tag(xml, 'idDest')).toBe('3')
    expect(tag(xml, 'indPres')).toBe('0')
    expect(xml).not.toContain('<indIntermed>')
    expect(tag(xml, 'natOp')).toBe('Importação para comercialização')
    expect(grupo(xml, 'DI')).toBe(
      '<nDI>2612345678</nDI><dDI>2026-11-20</dDI><xLocDesemb>Porto de Santos</xLocDesemb><UFDesemb>SP</UFDesemb><dDesemb>2026-11-25</dDesemb><tpViaTransp>1</tpViaTransp><vAFRMM>125.40</vAFRMM><tpIntermedio>1</tpIntermedio><cExportador>ACME-EXP-001</cExportador><adi><nAdicao>1</nAdicao><nSeqAdic>1</nSeqAdic><cFabricante>ACME-FAB-01</cFabricante></adi>',
    )
    expect(xml).toContain('<ICMSSN900><orig>1</orig><CSOSN>900</CSOSN><modBC>3</modBC><vBC>14000.00</vBC><pICMS>18.00</pICMS><vICMS>2520.00</vICMS></ICMSSN900>')
    expect(xml).toContain('<IPI><cEnq>999</cEnq><IPITrib><CST>49</CST><vBC>11400.00</vBC><pIPI>5.00</pIPI><vIPI>570.00</vIPI></IPITrib></IPI>')
    expect(xml).toContain('<II><vBC>10000.00</vBC><vDespAdu>350.00</vDespAdu><vII>1400.00</vII><vIOF>0.00</vIOF></II><PIS><PISOutr><CST>98</CST>')
    // Totais: vBC/vICMS da importação, vII e vIPI; vNF = 10.000 + II 1.400 + IPI 570.
    expect(tag(xml, 'vBC')).toBe('14000.00')
    expect(tag(xml, 'vICMS')).toBe('2520.00')
    expect(tag(xml, 'vII')).toBe('1400.00')
    expect(tag(xml, 'vIPI')).toBe('570.00')
    expect(tag(xml, 'vNF')).toBe('11970.00')
    expect(calcularTotais(nota.itens).nota).toBe(1197000)
    expect(xml).toContain('<detPag><tPag>90</tPag><vPag>0.00</vPag></detPag>')
    expect(xml).not.toContain('<exporta>')
  })

  it('DUImp (sem nAdicao), conta e ordem com o adquirente, IPI não tributado e ICMS sem valores: valida no XSD', async () => {
    const nota = importacao({
      importacao: { di: { ...DI, numero: '26BR00000012345', duimp: true, viaTransporte: '4', afrmm: null, intermedio: '2', documentoAdquirente: '11.222.333/0001-81', ufTerceiro: 'MG' } },
      itens: [
        { ...ITENS_IMPORTACAO[0], importacao: impItem({ ipi: { cst: '04' }, icms: null, fabricante: 'OUTRO-FAB', sequencial: 7, descontoDI: 10 }) },
        { ...ITENS_IMPORTACAO[0], codigo: 'MAQ02', cstPisCofins: '99', importacao: impItem() },
      ],
    })
    const { xml } = montarNfe(nota)
    expect(await errosXsdNfe(assinar(xml))).toEqual([])
    expect(xml).toContain('<tpIntermedio>2</tpIntermedio><CNPJ>11222333000181</CNPJ><UFTerceiro>MG</UFTerceiro>')
    expect(xml).toContain('<adi><nSeqAdic>7</nSeqAdic><cFabricante>OUTRO-FAB</cFabricante><vDescDI>10.00</vDescDI></adi>')
    expect(xml).toContain('<IPI><cEnq>999</cEnq><IPINT><CST>04</CST></IPINT></IPI>')
    expect(xml).toContain('<ICMSSN900><orig>1</orig><CSOSN>900</CSOSN></ICMSSN900>')
    expect(xml).not.toContain('<vAFRMM>')
  })

  it('recusas: sem DI (525), via marítima sem AFRMM (330), conta e ordem sem adquirente (331/333), desembaraço no futuro (376)', () => {
    expect(validarNfe(importacao({ importacao: null }))).toContainEqual(expect.stringMatching(/525/))
    expect(validarNfe(importacao({ importacao: { di: { ...DI, afrmm: null } } }))).toContainEqual(expect.stringMatching(/330/))
    expect(validarNfe(importacao({ importacao: { di: { ...DI, intermedio: '3' } } }))).toEqual(
      expect.arrayContaining([expect.stringMatching(/331/), expect.stringMatching(/333/)]),
    )
    expect(validarNfe(importacao({ importacao: { di: { ...DI, dataDesembaraco: '2026-12-25' } } }))).toContainEqual(expect.stringMatching(/futuro/))
    expect(validarNfe(importacao({ importacao: { di: { ...DI, data: '2026-02-30' } } }))).toContainEqual(expect.stringMatching(/AAAA-MM-DD/))
  })

  it('recusas por item: CSOSN 900, II e IPI obrigatórios, fabricante, PIS/COFINS de entrada', () => {
    const p = validarNfe(
      importacao({
        importacao: { di: { ...DI, codigoFabricante: null } },
        itens: [
          { ...ITENS_IMPORTACAO[0], csosn: '102', cstPisCofins: '49', importacao: null },
          { ...ITENS_IMPORTACAO[0], importacao: impItem({ ipi: { cst: '00' } }) },
        ],
      }),
    )
    expect(p).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/item 1: na importação .* CSOSN é 900/),
        expect.stringMatching(/item 1: PIS\/COFINS na importação com CST 98 ou 99/),
        expect.stringMatching(/item 1: informe o Imposto de Importação/),
        expect.stringMatching(/item 2: IPI CST 00 pede base e alíquota/),
        expect.stringMatching(/item 2: código do fabricante/),
      ]),
    )
  })

  it('CSOSN 900, CST 98 e dados de importação ficam fora da nota nacional', () => {
    const base = notaExemplo()
    const p = validarNfe(notaExemplo({ itens: [{ ...base.itens[0], csosn: '900', cstPisCofins: '98', importacao: impItem() }], importacao: { di: DI } }))
    expect(p).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/CSOSN não suportado \(900\)/),
        expect.stringMatching(/CST 98/),
        expect.stringMatching(/dados de importação só na nota de importação/),
        expect.stringMatching(/dados de importação \(DI\) só/),
      ]),
    )
  })
})

describe('natureza da operação com o exterior', () => {
  it('7101 é exportação (venda); 3102 é importação, sem venda', () => {
    expect(naturezaDaNota([{ cfop: '7101' }])).toMatchObject({ natureza: 'Exportação de mercadoria', origem: 'cfop', semVenda: false })
    expect(naturezaDaNota([{ cfop: '3102' }])).toMatchObject({ natureza: 'Importação para comercialização', semVenda: true })
    expect(naturezaDaNota([{ cfop: '3949' }])).toMatchObject({ natureza: 'Importação de mercadoria', semVenda: true })
  })
})

describe('DANFE da exportação e da importação', () => {
  const proc = (input: NfeInput) => {
    const { xml, chave } = montarNfe(input)
    const prot =
      `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SP</verAplic><chNFe>${chave}</chNFe>` +
      `<dhRecbto>2026-11-30T12:30:05-03:00</dhRecbto><nProt>135260000012345</nProt><digVal>x</digVal><cStat>100</cStat><xMotivo>Autorizado</xMotivo></infProt></protNFe>`
    return nfeProc(assinar(xml), prot)
  }

  it('exportação: o documento do estrangeiro, EXTERIOR e UF EX', async () => {
    const textos = pdfTexts(await renderDanfe(proc(exportacao()))).join('\n')
    expect(textos).toContain('EIN98-7654321')
    expect(textos).toContain('EXTERIOR')
    expect(textos).toContain('Exportação de mercadoria')
  })

  it('importação: entrada, com o valor do Imposto de Importação no cálculo do imposto', async () => {
    const d = lerNfeProc(proc(importacao()))
    expect(d.tipo).toBe('0')
    const textos = pdfTexts(await renderDanfe(proc(importacao()))).join('\n')
    expect(textos.toUpperCase()).toContain('V. IMP. IMPORTAÇÃO')
    expect(textos).toContain('1.400,00')
    // Nota nacional: o quadro do imposto continua sem a coluna do II.
    expect(pdfTexts(await renderDanfe(proc(notaExemplo()))).join('\n').toUpperCase()).not.toContain('IMPORTAÇÃO')
  })
})
