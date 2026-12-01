// DANFSe (leiaute do Portal Nacional) gerado do XML da NFS-e, sem banco: casos de borda do renderizador.
import { writeFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { pdfTexts } from '../_tests/pdf-text.js'
import { testNfseXml } from '../_tests/sefin-fake.js'
import { renderDanfse } from './danfse-renderer.js'
import { buildDps } from './dps-builder.js'
import type { SefinTenant } from './sefin.js'

const CHAVE = '35503082256210013000140000000000001261100000000010'

const tenant = (overrides: Partial<SefinTenant> = {}): SefinTenant => ({
  id: 't-1',
  cnpj: '56210013000140',
  razao_social: 'PRIMECARE',
  inscricao_municipal: '12345678',
  codigo_municipio_ibge: '3550308',
  regime: 'simples',
  ambiente: 'producao_restrita',
  p_tot_trib_sn: '6.00',
  ...overrides,
})

function nfse(options: { ambiente?: SefinTenant['ambiente']; descricao?: string; nome?: string } = {}) {
  const { xml } = buildDps({
    tenant: tenant({ ambiente: options.ambiente ?? 'producao_restrita' }),
    serie: '1',
    numero: 731,
    payload: {
      tomador: { cpf: '12345678909', nome: options.nome ?? 'Maria da Silva' },
      servico: { codigo_servico_nacional: '040101', descricao: options.descricao ?? 'Consulta médica por telemedicina' },
      valor: '1234.50',
    },
    now: new Date('2026-11-03T13:00:00Z'),
  })
  return testNfseXml({ dpsXml: xml, chave: CHAVE, nNFSe: 1467 })
}

describe('danfse-renderer', () => {
  it('produção: sem a tarja de produção restrita; valores e datas formatados', async () => {
    const texts = pdfTexts(await renderDanfse(nfse({ ambiente: 'producao' })))
    expect(texts).not.toContain('NFS-e SEM VALIDADE JURÍDICA')
    expect(texts).toContain('Tipo de Ambiente: 1')
    expect(texts).toContain('Ambiente Gerador: 2')
    expect(texts).toContain('Município: São Paulo - SP')
    expect(texts).toContain('R$ 1.234,50')
    expect(texts).toContain('1467')
    expect(texts).toContain('03/11/2026')
    expect(texts).toContain('03/11/2026 09:59:00')
    expect(texts).toContain('56.210.013/0001-40')
    expect(texts).toContain('12345678')
    expect(texts.some((t) => t.startsWith('Optante - Microempresa ou Empresa de'))).toBe(true)
    expect(texts).toContain('DESTINATÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')
    expect(texts).toContain('INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')
    expect(texts).toContain('NFS-e Gerada')
    expect(texts).toContain('04.01.01 / -')
    expect(texts.join('\n')).toContain('Totais aproximados dos Tributos cfe. Lei nº 12.741/2012: Federais: -; Estaduais: -; Municipais: -; Simples Nacional: 6,00%;')
  })

  it('descrição longa e caracteres fora da WinAnsi cabem numa página', async () => {
    const pdf = await renderDanfse(
      nfse({ descricao: `${'Consulta de retorno com orientação. '.repeat(50)} 😀 漢字`, nome: 'José 😀 Ñandú' }),
    )
    const doc = await PDFDocument.load(pdf)
    expect(doc.getPageCount()).toBe(1)
    const texts = pdfTexts(pdf)
    expect(texts.some((t) => t.startsWith('José ? Ñandú'))).toBe(true)
  })

  // Nota 6 da JP Jardinagem (Robson, 25/11/2026): INSS retido de R$ 490,00 no Portal Nacional e "-" no nosso DANFSe.
  it('INSS retido aparece em "Contribuição Previdenciária - Retida"', async () => {
    const { xml } = buildDps({
      tenant: tenant({ ambiente: 'producao', codigo_municipio_ibge: '3507605' }),
      serie: '1',
      numero: 1,
      payload: {
        tomador: {
          cnpj: '11222333000181',
          nome: 'Colinas do Park',
          endereco: { cMun: '3520509', cep: '13334050', logradouro: 'AVENIDA ITORORO', numero: '777', bairro: 'CIDADE NOVA' },
        },
        servico: { codigo_servico_nacional: '071102', descricao: 'Manutenção periódica de jardinagem do canteiro' },
        valor: '4454.55',
        retencao: { iss: { aliquota: '3.06' }, inss: { valor: '490.00' } },
      },
      now: new Date('2026-11-24T20:58:00Z'),
    })
    const texts = pdfTexts(await renderDanfse(testNfseXml({ dpsXml: xml, chave: CHAVE, nNFSe: 6 })))
    const i = texts.indexOf('Contribuição Previdenciária - Retida')
    expect(i).toBeGreaterThan(-1)
    // A linha desenha título e valor de cada campo em sequência.
    expect(texts[i + 1]).toBe('R$ 490,00')
    expect(texts).toContain('Retido pelo Tomador')
  })

  it('sem retenção federal: os campos federais ficam "-"', async () => {
    const texts = pdfTexts(await renderDanfse(nfse()))
    expect(texts).toContain('Contribuição Previdenciária - Retida')
    expect(texts.join(' ')).not.toMatch(/R\$ 490/)
  })

  it('recusa XML que não é NFS-e', async () => {
    await expect(renderDanfse('<DPS/>')).rejects.toThrow(/NFS-e/)
    await expect(renderDanfse('não é xml')).rejects.toThrow()
  })

  it.runIf(process.env.NOFISCAL_DANFSE_SAMPLE)('grava um exemplo para inspeção visual', async () => {
    writeFileSync(process.env.NOFISCAL_DANFSE_SAMPLE!, await renderDanfse(nfse(), { cancelada: true }))
  })
})

// White label (Lucca, 17/11/2026): nada no PDF nem no XML que chega ao cliente final menciona a nó.
describe('danfse-renderer sem marca da nó', () => {
  it('nem no texto desenhado, nem nos metadados do PDF, nem na versão do aplicativo da DPS', async () => {
    const xml = nfse()
    const pdf = await renderDanfse(xml)
    const marca = /n[óo]\s*\.?\s*fiscal|notechstack|n[óo] tech/i
    expect(pdfTexts(pdf).join(' ')).not.toMatch(marca)
    const doc = await PDFDocument.load(pdf)
    expect([doc.getProducer(), doc.getCreator(), doc.getAuthor(), doc.getTitle(), doc.getSubject()].join(' ')).not.toMatch(marca)
    expect(Buffer.from(pdf).toString('latin1')).not.toMatch(marca)
    expect(xml).not.toMatch(marca)
  })
})
