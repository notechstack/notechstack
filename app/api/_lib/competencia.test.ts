// Competência escolhida (Betha e Fácil Contabilidade, 30/11/2026): notas de novembro emitidas em 01/12 com dCompet em
// novembro. Leitura dos formatos, regra (nunca futura, E0015; até 12 meses para trás), DPS nos três leiautes validada
// nos XSD oficiais, DANFSe, API, painel, planilha e o texto do WhatsApp. Sem banco.
import { DOMParser } from '@xmldom/xmldom'
import { describe, expect, it } from 'vitest'
import { pdfTexts } from '../_tests/pdf-text.js'
import { testNfseXml } from '../_tests/sefin-fake.js'
import { errosXsd, type PacoteXsd } from '../_tests/xsd.js'
import { competenciaNoTexto, textoDoResumo } from './agente/conversa.js'
import {
  interpretarGrade,
  lerCompetenciaDaCelula,
  lerCsvTexto,
  motivoDoProblema,
  textoDasCompetencias,
  textoDoResumoDoLote,
  validarLinhas,
  type ContextoDoLote,
  type Empresa,
} from './agente/lote.js'
import { payloadDaNota } from './agente/notas.js'
import {
  competenciaBr,
  competenciaPorExtenso,
  dCompetDa,
  lerCompetencia,
  mesDoInstante,
  normalizarCompetencia,
} from './competencia.js'
import { renderDanfse } from './danfse-renderer.js'
import { buildDps, DpsInvalidError, type OpcoesDps } from './dps-builder.js'
import { parseNfseXml } from './nfse-xml.js'
import { lerPedido } from './painel-emissao.js'
import type { SefinTenant } from './sefin.js'
import { parseNewInvoice } from './validation.js'

const NS = 'http://www.sped.fazenda.gov.br/nfse'
// 01/12/2026, 09:00 em Brasília: o dia das 69 notas da Fácil.
const DIA_1 = new Date('2026-12-01T12:00:00Z')
const LEIAUTES: [OpcoesDps, PacoteXsd][] = [
  [{ leiaute: 'v1.01', ibscbs: false }, 'producao-v1.01-20260209'],
  [{ leiaute: 'nt009', ibscbs: false }, 'producao-restrita-20261020'],
  [{ leiaute: 'nt009r2', ibscbs: false }, 'producao-restrita-20261124'],
]

const tenant = (overrides: Partial<SefinTenant> = {}): SefinTenant => ({
  id: 't-1',
  cnpj: '56210013000140',
  razao_social: 'CONTABILIDADE MODELO LTDA',
  inscricao_municipal: null,
  codigo_municipio_ibge: '3550308',
  regime: 'simples',
  ambiente: 'producao',
  p_tot_trib_sn: '6.00',
  ...overrides,
})
const payload = (extra: Record<string, unknown> = {}) => ({
  tomador: { cnpj: '11222333000181', nome: 'Cliente Tomador SA' },
  servico: { codigo_servico_nacional: '171901', descricao: 'Honorários contábeis - novembro/2026' },
  valor: '1500.00',
  ...extra,
})
const gerar = (opcoes: OpcoesDps, p: unknown = payload(), now = DIA_1) => buildDps({ tenant: tenant(), serie: '1', numero: 7, payload: p, now, opcoes }).xml
const texto = (xml: string, nome: string) =>
  Array.from(new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagNameNS(NS, nome)).map((n) => n.textContent)

describe('leitura da competência', () => {
  it('aceita os formatos que a pessoa escreve', () => {
    for (const escrito of ['11/2026', '11-2026', '11.2026', '2026-11', '2026/11', 'nov/2026', 'Nov/2026', 'novembro/2026', 'novembro de 2026', 'nov 2026', '11/26', 'nov/26', '15/11/2026', '2026-11-15', ' 11/2026 ', 'competência 11/2026', 'ref. nov/2026']) {
      expect(normalizarCompetencia(escrito, DIA_1), escrito).toBe('2026-11')
    }
    expect(normalizarCompetencia('março/2026', DIA_1)).toBe('2026-03')
    expect(normalizarCompetencia('marco 2026', DIA_1)).toBe('2026-03')
    expect(normalizarCompetencia(new Date('2026-11-01T00:00:00Z'), DIA_1)).toBe('2026-11')
  })

  it('só o mês: o mais recente que não passa do mês de agora', () => {
    expect(normalizarCompetencia('novembro', DIA_1)).toBe('2026-11')
    expect(normalizarCompetencia('outubro', DIA_1)).toBe('2026-10')
    expect(normalizarCompetencia('dezembro', DIA_1)).toBe('2026-12')
    expect(normalizarCompetencia('nov', new Date('2027-01-05T12:00:00Z'))).toBe('2026-11')
    expect(normalizarCompetencia('dezembro', new Date('2026-11-30T12:00:00Z'))).toBe('2025-12')
    expect(normalizarCompetencia('11', DIA_1)).toBe('2026-11')
  })

  it('o que não é mês volta null', () => {
    for (const escrito of ['', 'abc', '13/2026', '00/2026', '2026-13', 'marketing', '1500', 'mes passado', '11/1999']) {
      expect(normalizarCompetencia(escrito, DIA_1), escrito).toBeNull()
    }
  })

  it('regra: vazia ou do mês da emissão = null; futura (E0015) e mais de 12 meses atrás recusadas', () => {
    expect(lerCompetencia(undefined, DIA_1)).toEqual({ ok: true, competencia: null })
    expect(lerCompetencia('  ', DIA_1)).toEqual({ ok: true, competencia: null })
    expect(lerCompetencia('12/2026', DIA_1)).toEqual({ ok: true, competencia: null })
    expect(lerCompetencia('11/2026', DIA_1)).toEqual({ ok: true, competencia: '2026-11' })
    expect(lerCompetencia('12/2025', DIA_1)).toEqual({ ok: true, competencia: '2025-12' })
    expect(lerCompetencia('01/2027', DIA_1)).toMatchObject({ ok: false, erro: expect.stringContaining('E0015') })
    expect(lerCompetencia('11/2025', DIA_1)).toMatchObject({ ok: false, erro: expect.stringContaining('12 meses') })
    expect(lerCompetencia('xx', DIA_1)).toMatchObject({ ok: false, erro: expect.stringContaining('11/2026') })
    // 30/11 às 23:30 em Brasília ainda é novembro (o relógio do servidor está em UTC, já em dezembro).
    expect(mesDoInstante(new Date('2026-12-01T02:30:00Z'))).toBe('2026-11')
  })

  it('dCompet: o dia da emissão no mesmo mês; o último dia do mês anterior; futura lança', () => {
    expect(dCompetDa(null, '2026-12-01')).toBe('2026-12-01')
    expect(dCompetDa('2026-12', '2026-12-01')).toBe('2026-12-01')
    expect(dCompetDa('2026-11', '2026-12-01')).toBe('2026-11-30')
    expect(dCompetDa('2026-02', '2026-12-01')).toBe('2026-02-28')
    expect(dCompetDa('2026-10', '2026-12-01')).toBe('2026-10-31')
    expect(() => dCompetDa('2027-01', '2026-12-01')).toThrow(RangeError)
    expect(competenciaBr('2026-11')).toBe('11/2026')
    expect(competenciaPorExtenso('2026-11')).toBe('novembro/2026')
  })
})

describe('DPS: dCompet nos três leiautes, validada nos XSD', () => {
  it.each(LEIAUTES)('%o: competência anterior vai no último dia do mês; dhEmi continua a real', async (opcoes, pacote) => {
    const xml = gerar(opcoes, payload({ competencia: '2026-11' }))
    expect(texto(xml, 'dCompet')).toEqual(['2026-11-30'])
    expect(texto(xml, 'dhEmi')[0]).toMatch(/^2026-12-01T08:59:00-03:00$/)
    expect(await errosXsd(xml, pacote)).toEqual([])
  })

  it.each(LEIAUTES)('%o: sem competência, a DPS é a de antes, byte a byte', async (opcoes, pacote) => {
    const sem = gerar(opcoes)
    expect(texto(sem, 'dCompet')).toEqual(['2026-12-01'])
    expect(gerar(opcoes, payload({ competencia: null }))).toBe(sem)
    expect(gerar(opcoes, payload({ competencia: '2026-12' }))).toBe(sem)
    expect(await errosXsd(sem, pacote)).toEqual([])
  })

  it('recusa competência futura (E0015), antiga demais e fora do formato AAAA-MM', () => {
    const v101 = LEIAUTES[0][0]
    expect(() => gerar(v101, payload({ competencia: '2027-01' }))).toThrow(DpsInvalidError)
    expect(() => gerar(v101, payload({ competencia: '2027-01' }))).toThrow(/E0015/)
    expect(() => gerar(v101, payload({ competencia: '2025-11' }))).toThrow(/12 meses/)
    for (const ruim of ['11/2026', '2026-11-30', 202611, '2026-13']) {
      expect(() => gerar(v101, payload({ competencia: ruim })), String(ruim)).toThrow('competencia deve ser AAAA-MM')
    }
  })

  it('pedido gravado em 30/11 com competência de novembro e emitido em 01/12 sai com 30/11', () => {
    const lida = lerCompetencia('novembro', new Date('2026-11-30T20:00:00Z'))
    expect(lida).toEqual({ ok: true, competencia: null })
    // O payload do agente leva a competência mesmo no mês corrente quando ela foi escrita (competenciaDoPedido decide
    // na confirmação); o motor aceita o mês da emissão ou anterior.
    expect(texto(gerar(LEIAUTES[0][0], payload({ competencia: '2026-11' })), 'dCompet')).toEqual(['2026-11-30'])
  })

  it('tomador do exterior (exportação) também leva a competência', async () => {
    const p = {
      tomador: { nif: '123456789', nome: 'Acme Inc', endereco_exterior: { pais: 'US', codigo_postal: '10001', cidade: 'New York', estado: 'NY', logradouro: '5th Ave', numero: '1', bairro: 'Manhattan' } },
      servico: { codigo_servico_nacional: '010101', descricao: 'Desenvolvimento de software', nbs: '1.1502.10.00', exportacao: { modo_prestacao: '1', moeda: 'USD', valor_moeda: '300.00' } },
      valor: '1500.00',
      competencia: '2026-10',
    }
    const xml = gerar(LEIAUTES[0][0], p)
    expect(texto(xml, 'dCompet')).toEqual(['2026-10-31'])
    expect(await errosXsd(xml, 'producao-v1.01-20260209')).toEqual([])
  })
})

describe('DANFSe: "Competência da NFS-e"', () => {
  it('mostra o mês informado, e não o dia da emissão', async () => {
    const dps = gerar(LEIAUTES[0][0], payload({ competencia: '2026-11' }))
    const xml = testNfseXml({ dpsXml: dps, chave: '35503082256210013000140000000000001261200000000010', nNFSe: 12 })
    expect(parseNfseXml(xml).dps.dCompet).toBe('2026-11-30')
    const textos = pdfTexts(await renderDanfse(xml)).join('\n')
    expect(textos.toUpperCase()).toContain('COMPETÊNCIA DA NFS-E')
    expect(textos).toContain('30/11/2026')
  })
})

describe('API /v1/nfse: campo opcional competencia', () => {
  const corpo = (extra: Record<string, unknown> = {}) => ({
    external_id: 'honorario-1',
    tomador: { cpf: '52998224725', nome: 'Maria' },
    servico: { codigo_servico_nacional: '171901', descricao: 'Honorários' },
    valor: '100',
    ...extra,
  })

  it('aceita AAAA-MM e os formatos escritos; no mês da emissão, o payload fica como antes', () => {
    expect(parseNewInvoice(corpo({ competencia: '2026-11' }), DIA_1)).toMatchObject({ ok: true, value: { competencia: '2026-11' } })
    expect(parseNewInvoice(corpo({ competencia: 'nov/2026' }), DIA_1)).toMatchObject({ ok: true, value: { competencia: '2026-11' } })
    for (const sem of [corpo(), corpo({ competencia: null }), corpo({ competencia: '' }), corpo({ competencia: '2026-12' })]) {
      const r = parseNewInvoice(sem, DIA_1)
      expect(r.ok && r.value).not.toHaveProperty('competencia')
    }
  })

  it('recusa futura, antiga demais, ilegível e o que não é texto', () => {
    expect(parseNewInvoice(corpo({ competencia: '2027-01' }), DIA_1)).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', message: expect.stringContaining('E0015') })
    expect(parseNewInvoice(corpo({ competencia: '2024-01' }), DIA_1)).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' })
    expect(parseNewInvoice(corpo({ competencia: 'ontem' }), DIA_1)).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' })
    expect(parseNewInvoice(corpo({ competencia: 202611 }), DIA_1)).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' })
  })

  it('o payload do motor leva a chave só quando há competência', () => {
    const t = { documento: '52998224725', nome: 'Maria', email: null }
    const s = { codigo: '171901', descricao: 'Honorários' }
    expect(payloadDaNota(t, s, '10.00')).not.toHaveProperty('competencia')
    expect(payloadDaNota(t, s, '10.00', { competencia: null })).not.toHaveProperty('competencia')
    expect(payloadDaNota(t, s, '10.00', { competencia: '2026-11' })).toMatchObject({ competencia: '2026-11' })
  })
})

describe('painel: seletor de mês da nota avulsa', () => {
  const empresa = { codigo_servico_nacional: '171901' }
  const corpo = (extra: Record<string, unknown> = {}) => ({
    tenant_id: '6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b',
    documento: '529.982.247-25',
    nome: 'Maria',
    valor: '1.500,00',
    descricao: 'Honorários',
    ...extra,
  })

  it('lê o mês do <input type="month"> e devolve o erro no campo certo', () => {
    expect(lerPedido(corpo({ competencia: '2026-11' }), empresa, DIA_1)).toMatchObject({ ok: true, pedido: { competencia: '2026-11' } })
    expect(lerPedido(corpo({ competencia: '' }), empresa, DIA_1)).toMatchObject({ ok: true, pedido: { competencia: null } })
    expect(lerPedido(corpo(), empresa, DIA_1)).toMatchObject({ ok: true, pedido: { competencia: null } })
    expect(lerPedido(corpo({ competencia: '2027-01' }), empresa, DIA_1)).toMatchObject({ ok: false, campo: 'competencia', mensagem: expect.stringContaining('E0015') })
  })
})

describe('planilha: coluna competencia', () => {
  const ESCRITORIO: Empresa = { id: 'e1', cnpj: '12345678000195', razao_social: 'Fácil Contabilidade', active: true, codigo_servico_nacional: '171901' }
  const contexto = (parcial: Partial<ContextoDoLote> = {}): ContextoDoLote => ({
    empresas: [ESCRITORIO],
    bloqueios: new Map([['e1', null]]),
    modelos: new Map(),
    jaEmitidas: new Set(),
    agora: DIA_1,
    ...parcial,
  })
  const ler = (csv: string) => {
    const planilha = interpretarGrade(lerCsvTexto(csv), { prestadorObrigatorio: false })
    if (!planilha.ok) throw new Error('colunas')
    return validarLinhas(planilha.linhas, contexto())
  }

  it('aceita 11/2026, 2026-11 e nov/2026 por linha; vazia e o mês corrente ficam sem a chave', () => {
    const itens = ler(
      [
        'cpf_cnpj_tomador;nome_tomador;valor;competencia',
        '529.982.247-25;Maria;100,00;11/2026',
        '11.444.777/0001-61;Padaria;200,00;2026-11',
        '111.444.777-35;João;300,00;nov/2026',
        '52998224725;Maria;100,00;',
        '11444777000161;Padaria;200,00;12/2026',
        '11144477735;João;300,00;10/2026',
      ].join('\n'),
    )
    expect(itens.map((i) => i.problema)).toEqual([null, null, null, null, null, null])
    expect(itens.map((i) => (i.payload as { competencia?: string }).competencia ?? null)).toEqual(['2026-11', '2026-11', '2026-11', null, null, '2026-10'])
  })

  it('a mesma nota em competências diferentes não é repetida', () => {
    const itens = ler(['cpf_cnpj_tomador;nome_tomador;valor;competencia', '52998224725;Maria;100,00;10/2026', '52998224725;Maria;100,00;11/2026', '52998224725;Maria;100,00;11/2026'].join('\n'))
    expect(itens.map((i) => i.problema)).toEqual([null, null, 'LINHA_REPETIDA'])
  })

  it('linha com competência ilegível, futura ou antiga fica de fora com o motivo', () => {
    const itens = ler(['cpf_cnpj_tomador;nome_tomador;valor;competencia', '52998224725;Maria;100,00;novembro passado', '52998224725;Maria;101,00;01/2027', '52998224725;Maria;102,00;10/2025'].join('\n'))
    expect(itens.map((i) => i.problema)).toEqual(['COMPETENCIA_INVALIDA', 'COMPETENCIA_FUTURA', 'COMPETENCIA_ANTIGA'])
    expect(motivoDoProblema('COMPETENCIA_INVALIDA')).toContain('11/2026')
    expect(motivoDoProblema('COMPETENCIA_FUTURA')).toContain('E0015')
    expect(motivoDoProblema('COMPETENCIA_ANTIGA')).toContain('12 meses')
  })

  it('célula de data do Excel (Date ou número serial) vale pelo mês', () => {
    expect(lerCompetenciaDaCelula(new Date('2026-11-01T00:00:00Z'), DIA_1)).toBe('2026-11')
    expect(lerCompetenciaDaCelula(46327, DIA_1)).toBe('2026-11')
    expect(lerCompetenciaDaCelula(null, DIA_1)).toBeNull()
  })

  it('o resumo do lote diz quantas notas saem em cada competência', () => {
    const itens = ler(['cpf_cnpj_tomador;nome_tomador;valor;competencia', '52998224725;Maria;100,00;11/2026', '11444777000161;Padaria;200,00;11/2026', '11144477735;João;300,00;'].join('\n'))
    expect(textoDasCompetencias(itens)).toBe('Competência: 11/2026 (2 notas), o mês da emissão (1 nota).')
    expect(textoDoResumoDoLote({ arquivo: 'honorarios.xlsx', itens, empresas: [ESCRITORIO], franquia: null })).toContain('*Competência:* 11/2026 (2 notas)')
    // Todas no mês da emissão: nada a dizer.
    expect(textoDasCompetencias(ler(['cpf_cnpj_tomador;nome_tomador;valor', '52998224725;Maria;100,00'].join('\n')))).toBeNull()
  })
})

describe('WhatsApp: competência no texto e no resumo', () => {
  it('entende "competência novembro", "referente a outubro", "competência 10/2026"', () => {
    expect(competenciaNoTexto('nota pra Padaria 1500 competência novembro', DIA_1)).toBe('2026-11')
    expect(competenciaNoTexto('nota pra Padaria 1500, competência: 10/2026', DIA_1)).toBe('2026-10')
    expect(competenciaNoTexto('nota pra Maria 300 referente a outubro', DIA_1)).toBe('2026-10')
    expect(competenciaNoTexto('nota pra Maria 300 referente ao mês de outubro', DIA_1)).toBe('2026-10')
    expect(competenciaNoTexto('honorários de 1.500 da Padaria, competência de novembro de 2026', DIA_1)).toBe('2026-11')
    expect(competenciaNoTexto('Competência nov/2026, nota pra Maria 300', DIA_1)).toBe('2026-11')
    expect(competenciaNoTexto('nota pra Maria 300 ref. 11/2026', DIA_1)).toBe('2026-11')
  })

  it('sem a palavra-gatilho, a competência não muda', () => {
    expect(competenciaNoTexto('nota pra Padaria 1500 honorários de novembro', DIA_1)).toBeNull()
    expect(competenciaNoTexto('nota pra Maria 300 referente a consultoria', DIA_1)).toBeNull()
    expect(competenciaNoTexto('nota pra Maria 300 referente a marketing digital', DIA_1)).toBeNull()
  })

  it('o resumo mostra a competência quando difere do mês da emissão', () => {
    const t = { documento: '52998224725', nome: 'Maria', email: null }
    const s = { codigo: '171901', descricao: 'Honorários' }
    const com = textoDoResumo(t, s, '300.00', null, null, null, null, null, null, false, [], '2026-11')
    expect(com).toContain('*Competência:* novembro/2026 (11/2026)')
    expect(textoDoResumo(t, s, '300.00')).not.toContain('Competência')
  })
})
