// NFS-e de exportação de serviço (Omni, 30/11/2026): tomador do exterior (NIF ou cNaoNIF, endExt), tribISSQN 3 e o
// grupo comExt, nos três leiautes (produção 1.01, NT 009 release 1 e release 2), validados contra os XSD oficiais; as
// recusas do Anexo I/VI; o DANFSe; e a DPS de antes saindo byte a byte igual (dps-golden.json).
//
// dps-golden.json foi gerado com o dps-builder da `main` (da512465), antes do aditivo, pelos casos de
// `_tests/dps-golden-casos.ts`. Se uma mudança futura alterar a DPS de propósito, regrave o arquivo com o builder novo
// e explique no commit.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DOMParser } from '@xmldom/xmldom'
import { describe, expect, it } from 'vitest'
import { AGORA_GOLDEN, casosGolden, tenantGolden } from '../_tests/dps-golden-casos.js'
import { pdfTexts } from '../_tests/pdf-text.js'
import { testNfseXml } from '../_tests/sefin-fake.js'
import { errosXsd, pacoteDaDps, type PacoteXsd } from '../_tests/xsd.js'
import { renderDanfse } from './danfse-renderer.js'
import { buildDps, DpsInvalidError, type LeiauteDps, type OpcoesDps } from './dps-builder.js'
import { lerExportacao, lerTomadorExterior, rotuloPais } from './exportacao-servico.js'
import { parseNfseXml } from './nfse-xml.js'
import { resolverRtc } from './rtc/resolver.js'
import type { SefinTenant } from './sefin.js'

const NS = 'http://www.sped.fazenda.gov.br/nfse'
const PACOTE: Record<LeiauteDps, PacoteXsd> = {
  'v1.01': 'producao-v1.01-20260209',
  nt009: 'producao-restrita-20261020',
  nt009r2: 'producao-restrita-20261124',
}
const LEIAUTES: LeiauteDps[] = ['v1.01', 'nt009', 'nt009r2']
const R2: OpcoesDps = { leiaute: 'nt009r2', ibscbs: false }

const REGIMES: Record<string, Partial<SefinTenant>> = {
  mei: { regime: 'mei', p_tot_trib_sn: null },
  simples: { regime: 'simples', p_tot_trib_sn: '6.00' },
  presumido: { regime: 'presumido', p_tot_trib_sn: null, p_tot_trib: { fed: '13.45', est: '0', mun: '5.00' } },
}

const ENDERECO_EUA = {
  pais: 'US',
  codigo_postal: '10001',
  cidade: 'New York',
  estado: 'NY',
  logradouro: 'Fifth Avenue',
  numero: '350',
  complemento: 'Suite 2100',
  bairro: 'Manhattan',
}

type Extra = { tomador?: Record<string, unknown>; servico?: Record<string, unknown>; exportacao?: Record<string, unknown>; resto?: Record<string, unknown> }
const exportacao = (x: Extra = {}) => ({
  tomador: { nif: '98-7654321', nome: 'Acme Software Inc.', endereco_exterior: ENDERECO_EUA, ...x.tomador },
  servico: {
    codigo_servico_nacional: '010101',
    descricao: 'Desenvolvimento de software sob encomenda',
    nbs: '1.1502.10.00',
    exportacao: { modo_prestacao: '1', moeda: 'USD', valor_moeda: '2000.00', ...x.exportacao },
    ...x.servico,
  },
  valor: '10000.00',
  ...x.resto,
})

const gerar = (payload: unknown, opcoes: OpcoesDps = R2, t: Partial<SefinTenant> = REGIMES.simples) =>
  buildDps({ tenant: tenantGolden(t), serie: '1', numero: 7, payload, now: AGORA_GOLDEN, opcoes })

function recusa(payload: unknown, opcoes: OpcoesDps = R2, t: Partial<SefinTenant> = REGIMES.simples): string {
  try {
    gerar(payload, opcoes, t)
  } catch (error) {
    expect(error).toBeInstanceOf(DpsInvalidError)
    return (error as Error).message
  }
  throw new Error('a DPS deveria ser recusada')
}

const doc = (xml: string) => new DOMParser().parseFromString(xml, 'text/xml')
const texto = (xml: string, nome: string) => doc(xml).getElementsByTagNameNS(NS, nome)[0]?.textContent ?? null
const filhos = (xml: string, nome: string) => {
  const no = doc(xml).getElementsByTagNameNS(NS, nome)[0]
  return no ? Array.from(no.childNodes).map((n) => (n as Element).localName) : []
}

describe('DPS sem exportação: byte a byte igual à de antes', () => {
  const golden = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../_tests/dps-golden.json'), 'utf8')) as Record<string, string>
  const casos = casosGolden()

  it('o arquivo cobre todos os casos', () => {
    expect(Object.keys(golden).sort()).toEqual(casos.map((c) => c.nome).sort())
  })

  it.each(casos.map((c) => [c.nome, c] as const))('%s', (_, c) => {
    let xml: string
    try {
      xml = buildDps({ tenant: tenantGolden(c.tenant), serie: '1', numero: 42, payload: c.payload, now: AGORA_GOLDEN, opcoes: c.opcoes }).xml
    } catch (e) {
      xml = `ERRO: ${(e as Error).message}`
    }
    expect(xml).toBe(golden[c.nome])
  })
})

describe('DPS de exportação de serviço', () => {
  it.each(LEIAUTES.flatMap((l) => Object.keys(REGIMES).map((r) => [l, r] as const)))('%s, %s: valida no XSD', async (leiaute, regime) => {
    const { xml } = gerar(exportacao(), { leiaute, ibscbs: false }, REGIMES[regime])
    expect(pacoteDaDps(xml)).toBe(PACOTE[leiaute])
    expect(await errosXsd(xml, PACOTE[leiaute])).toEqual([])
    expect(texto(xml, 'tribISSQN')).toBe('3')
    expect(texto(xml, 'tpRetISSQN')).toBe('1')
    expect(xml).not.toContain('<pAliq>')
    // Prestado no Brasil, incidência no prestador: cenário 58, cPaisResult obrigatório (E0590).
    expect(texto(xml, 'cPaisResult')).toBe('US')
    expect(texto(xml, 'cLocPrestacao')).toBe('3550308')
    expect(texto(xml, 'NIF')).toBe('98-7654321')
    expect(filhos(xml, 'endExt')).toEqual(['cPais', 'cEndPost', 'xCidade', 'xEstProvReg'])
    expect(texto(xml, 'cNBS')).toBe('115021000')
    // IBS/CBS fora da exportação (a confirmar).
    expect(xml).not.toContain('<IBSCBS>')
    expect(texto(xml, 'tpMoeda')).toBe('220')
  })

  it('release 2: comExt com vFatura, nFatura e nContCambio, na ordem do XSD; indDest 0 sem dest', async () => {
    const { xml } = gerar(exportacao({ exportacao: { numero_fatura: '2026001', contrato_cambio: '123456', enviar_mdic: true, vinculo: '1' } }))
    expect(filhos(xml, 'comExt')).toEqual([
      'mdPrestacao', 'vincPrest', 'tpMoeda', 'nFatura', 'vFatura', 'mecAFComexP', 'mecAFComexT', 'movTempBens', 'mdic', 'nContCambio',
    ])
    expect(texto(xml, 'vFatura')).toBe('2000.00')
    expect(texto(xml, 'mdic')).toBe('1')
    expect(texto(xml, 'vincPrest')).toBe('1')
    expect(texto(xml, 'mecAFComexP')).toBe('01')
    expect(texto(xml, 'movTempBens')).toBe('1')
    expect(filhos(xml, 'serv')).toEqual(['locPrest', 'cServ', 'comExt'])
    expect(texto(xml, 'indDest')).toBe('0')
    expect(xml).not.toContain('<dest>')
    expect(await errosXsd(xml, PACOTE.nt009r2)).toEqual([])
  })

  it('v1.01 e release 1: vServMoeda obrigatório; modo 3 (movimento temporário) vira 4; 4 e 5 só no release 2', async () => {
    for (const leiaute of ['v1.01', 'nt009'] as const) {
      const { xml } = gerar(exportacao({ exportacao: { modo_prestacao: '3' } }), { leiaute, ibscbs: false })
      expect(texto(xml, 'mdPrestacao')).toBe('4')
      expect(texto(xml, 'vServMoeda')).toBe('2000.00')
      expect(await errosXsd(xml, PACOTE[leiaute])).toEqual([])
      expect(recusa(exportacao({ exportacao: { modo_prestacao: '4' } }), { leiaute, ibscbs: false })).toMatch(/release 2/)
      expect(recusa(exportacao({ exportacao: { valor_moeda: null } }), { leiaute, ibscbs: false })).toMatch(/valor_moeda/)
    }
    const { xml } = gerar(exportacao({ exportacao: { modo_prestacao: '4', valor_moeda: null } }))
    expect(texto(xml, 'mdPrestacao')).toBe('4')
    expect(xml).not.toContain('<vFatura>')
    expect(await errosXsd(xml, PACOTE.nt009r2)).toEqual([])
  })

  it('tomador sem NIF (cNaoNIF 1 ou 2) valida; 0 é recusado (E0226)', async () => {
    for (const motivo of ['1', 'nao_exigido']) {
      const { xml } = gerar(exportacao({ tomador: { nif: undefined, motivo_sem_nif: motivo } }))
      expect(texto(xml, 'cNaoNIF')).toBe(motivo === '1' ? '1' : '2')
      expect(await errosXsd(xml, PACOTE.nt009r2)).toEqual([])
    }
    expect(recusa(exportacao({ tomador: { nif: undefined, motivo_sem_nif: '0' } }))).toMatch(/motivo_sem_nif/)
    expect(recusa(exportacao({ tomador: { motivo_sem_nif: '1' } }))).toMatch(/exatamente um/)
  })

  it('serviço prestado no exterior: cPaisPrestacao e sem cPaisResult (E0591), mesmo com código de ISS no local', async () => {
    for (const leiaute of LEIAUTES) {
      const { xml } = gerar(
        exportacao({ servico: { codigo_servico_nacional: '030401' }, exportacao: { pais_prestacao: 'pt', modo_prestacao: '1' } }),
        { leiaute, ibscbs: false },
      )
      expect(texto(xml, 'cPaisPrestacao')).toBe('PT')
      expect(xml).not.toContain('<cLocPrestacao>')
      expect(xml).not.toContain('<cPaisResult>')
      expect(await errosXsd(xml, PACOTE[leiaute])).toEqual([])
    }
  })

  it('17.05.01 (incidência no tomador) com tomador no exterior: cenário 62, cPaisResult informado', async () => {
    const { xml } = gerar(exportacao({ servico: { codigo_servico_nacional: '170501' }, exportacao: { pais_resultado: 'CA' } }))
    expect(texto(xml, 'cPaisResult')).toBe('CA')
    expect(await errosXsd(xml, PACOTE.nt009r2)).toEqual([])
  })

  it('declaração vinculada: DUIMP (15) e DU-E (14) no release 2; DI e RE até 12 no leiaute de produção', async () => {
    const r2 = gerar(exportacao({ exportacao: { movimentacao_bens: '3', declaracao: '26BR0000012345' } })).xml
    expect(texto(r2, 'nDUE')).toBe('26BR0000012345')
    expect(await errosXsd(r2, PACOTE.nt009r2)).toEqual([])
    expect(recusa(exportacao({ exportacao: { movimentacao_bens: '2', declaracao: '123' } }))).toMatch(/DUIMP deve ter 15/)
    const v101 = gerar(exportacao({ exportacao: { movimentacao_bens: '2', declaracao: '2612345678' } }), { leiaute: 'v1.01', ibscbs: false }).xml
    expect(texto(v101, 'nDI')).toBe('2612345678')
    expect(await errosXsd(v101, PACOTE['v1.01'])).toEqual([])
    // E0352/E0354/E0356.
    expect(recusa(exportacao({ exportacao: { movimentacao_bens: '3' } }))).toMatch(/exige o número da declaração/)
    expect(recusa(exportacao({ exportacao: { declaracao: '26BR0000012345' } }))).toMatch(/só com movimentacao_bens/)
  })

  it('com IBSCBS ligado, a exportação segue sem o grupo (a confirmar) e valida', async () => {
    const { xml } = gerar(exportacao(), { leiaute: 'nt009r2', ibscbs: true })
    expect(xml).not.toContain('<IBSCBS>')
    expect(await errosXsd(xml, PACOTE.nt009r2)).toEqual([])
  })

  it('NBS da tabela vai na exportação (E0318); sem NBS nenhuma, recusa', () => {
    const candidatos = ['010101', '010201', '010501', '040101', '060101', '080101', '170101', '170201', '171901', '100101']
    const nbsDaTabela = (c: string) => resolverRtc(c, { nbs: null, cIndOp: null, cClassTrib: null }).nbs
    const comTabela = candidatos.find((c) => nbsDaTabela(c))
    const semTabela = candidatos.find((c) => !nbsDaTabela(c))
    expect(comTabela && semTabela).toBeTruthy()
    // Sem a da nota, vai a da tabela mesmo com o IBSCBS desligado.
    const { xml } = gerar(exportacao({ servico: { nbs: undefined, codigo_servico_nacional: comTabela } }))
    expect(texto(xml, 'cNBS')).toBe(nbsDaTabela(comTabela as string)?.codigo)
    expect(recusa(exportacao({ servico: { nbs: undefined, codigo_servico_nacional: semTabela } }))).toMatch(/NBS/)
    // A NBS padrão da empresa vale.
    const daEmpresa = gerar(exportacao({ servico: { nbs: undefined, codigo_servico_nacional: semTabela } }), R2, { ...REGIMES.simples, nbs_padrao: '115021000' })
    expect(texto(daEmpresa.xml, 'cNBS')).toBe('115021000')
  })
})

describe('recusas da exportação', () => {
  it('retenção (E0580)', () => {
    expect(recusa(exportacao({ resto: { retencao: { iss: { aliquota: '2.00' } } } }))).toMatch(/não tem retenção/)
    expect(recusa(exportacao({ resto: { retencao: { inss: { valor: '10.00' } } } }))).toMatch(/não tem retenção/)
  })

  it('código com ISS no local da prestação, prestado no Brasil (E0529)', () => {
    expect(recusa(exportacao({ servico: { codigo_servico_nacional: '030401' } }))).toMatch(/E0529/)
  })

  it('obra, evento e locação ficam de fora', () => {
    expect(recusa(exportacao({ servico: { codigo_servico_nacional: '070201', obra: { cno: '123456789012' } } }))).toMatch(/construção civil/)
    expect(recusa(exportacao({ servico: { codigo_servico_nacional: '120101' }, exportacao: { pais_prestacao: 'US' } }))).toMatch(/evento/)
  })

  it('município e país da prestação juntos', () => {
    expect(recusa(exportacao({ servico: { municipio_prestacao_ibge: '3509502' }, exportacao: { pais_prestacao: 'US' } }))).toMatch(/não os dois/)
  })

  it('tomador do exterior sem exportação, e exportação com tomador brasileiro', () => {
    const p = exportacao()
    expect(recusa({ ...p, servico: { ...p.servico, exportacao: undefined } })).toMatch(/só na nota de exportação/)
    expect(recusa({ ...p, tomador: { cnpj: '11222333000181', nome: 'Cliente SA' } })).toMatch(/exige o tomador do exterior/)
  })

  it('endereço no exterior obrigatório e completo (E0242, E0246)', () => {
    expect(recusa(exportacao({ tomador: { endereco_exterior: undefined } }))).toMatch(/endereco_exterior/)
    expect(recusa(exportacao({ tomador: { endereco_exterior: { ...ENDERECO_EUA, pais: 'BR' } } }))).toMatch(/diferente de BR/)
    expect(recusa(exportacao({ tomador: { endereco_exterior: { ...ENDERECO_EUA, pais: 'XX' } } }))).toMatch(/ISO/)
    expect(recusa(exportacao({ tomador: { endereco_exterior: { ...ENDERECO_EUA, codigo_postal: '', bairro: '' } } }))).toMatch(/codigo_postal.*bairro/)
  })

  it('valores 0 ("desconhecido") recusados (E0333, E0341, E0343, E0345)', () => {
    expect(recusa(exportacao({ exportacao: { modo_prestacao: '0' } }))).toMatch(/modo_prestacao/)
    expect(recusa(exportacao({ exportacao: { mecanismo_prestador: '00' } }))).toMatch(/mecanismo_prestador/)
    expect(recusa(exportacao({ exportacao: { mecanismo_tomador: '0' } }))).toMatch(/mecanismo_tomador/)
    expect(recusa(exportacao({ exportacao: { movimentacao_bens: '0' } }))).toMatch(/movimentacao_bens/)
    expect(recusa(exportacao({ exportacao: { moeda: 'XYZ' } }))).toMatch(/moeda/)
  })
})

describe('leitura dos campos', () => {
  it('lerExportacao aplica os padrões e aceita número', () => {
    const lida = lerExportacao({ modo_prestacao: 2, moeda: 978, valor_moeda: 1500.5 })
    expect(lida).toEqual({
      ok: true,
      valor: expect.objectContaining({ modo_prestacao: '2', moeda: '978', valor_moeda: '1500.50', vinculo: '0', mecanismo_prestador: '01', mecanismo_tomador: '01', movimentacao_bens: '1', enviar_mdic: false }),
    })
    expect(lerExportacao(undefined)).toEqual({ ok: true, valor: null })
  })

  it('lerTomadorExterior', () => {
    const t = lerTomadorExterior({ nif: ' 123 ', nome: 'X', endereco_exterior: { ...ENDERECO_EUA, pais: 'de' } })
    expect(t.ok && t.valor.nif).toBe('123')
    expect(t.ok && t.valor.endereco.pais).toBe('DE')
    expect(lerTomadorExterior({ cpf: '12345678909', nif: '1', nome: 'X', endereco_exterior: ENDERECO_EUA }).ok).toBe(false)
  })

  it('rotuloPais tem o nome em português', () => {
    expect(rotuloPais('US')).toMatch(/Estados Unidos \(US\)/)
  })
})

describe('DANFSe da exportação', () => {
  it('mostra NIF, endereço no exterior, país do resultado e o bloco de comércio exterior', async () => {
    const { xml } = gerar(exportacao({ exportacao: { numero_fatura: '2026001' } }))
    const nfse = testNfseXml({ dpsXml: xml, chave: '35503082256210013000140000000000007261100000000010', nNFSe: 7 })
    const dados = parseNfseXml(nfse)
    expect(dados.dps.tomador?.NIF).toBe('98-7654321')
    expect(dados.dps.tomador?.endereco?.exterior?.cPais).toBe('US')
    expect(dados.dps.comExt?.r2).toBe(true)
    expect(dados.dps.cPaisResult).toBe('US')
    const textos = pdfTexts(await renderDanfse(nfse)).join('\n')
    expect(textos).toContain('NIF 98-7654321')
    expect(textos).toContain('Exportação de serviço')
    expect(textos).toContain('COMÉRCIO EXTERIOR (EXPORTAÇÃO DE SERVIÇO)')
    expect(textos).toContain('Transfronteiriço')
    expect(textos).toMatch(/USD - D.lar dos Estados Unidos \(220\)/)
    expect(textos).toContain('2000,00')
    expect(textos).toMatch(/Estados Unidos \(US\)/)
    expect(textos).toContain('Cidade / País / Código postal')
  })

  it('leiaute de produção: modo 4 do XML (movimento temporário) aparece com o nome certo', async () => {
    const { xml } = gerar(exportacao({ exportacao: { modo_prestacao: '3' }, tomador: { nif: undefined, motivo_sem_nif: '2' } }), { leiaute: 'v1.01', ibscbs: false })
    const nfse = testNfseXml({ dpsXml: xml, chave: '35503082256210013000140000000000007261100000000010', nNFSe: 7 })
    const textos = pdfTexts(await renderDanfse(nfse)).join('\n')
    expect(textos).toContain('Movimento temporário de pessoas físicas')
    expect(textos).toContain('Não exigência do NIF')
    expect(textos).toContain('Valor do serviço na moeda')
  })
})
