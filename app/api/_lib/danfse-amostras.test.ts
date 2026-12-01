// Amostras do DANFSe para conferência visual com o PDF do Portal Nacional. Só roda com
// NOFISCAL_DANFSE_AMOSTRAS=<pasta>: grava um PDF por caso (portal MEI, Simples com retenções, exportação, locação,
// IBS/CBS calculado, sem tomador cancelada em produção restrita). Dados fictícios.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'vitest'
import { testNfseXml } from '../_tests/sefin-fake.js'
import { AGORA_GOLDEN, tenantGolden } from '../_tests/dps-golden-casos.js'
import { renderDanfse } from './danfse-renderer.js'
import { buildDps, type OpcoesDps } from './dps-builder.js'
import type { SefinTenant } from './sefin.js'

const V101: OpcoesDps = { leiaute: 'v1.01', ibscbs: false }
const R2: OpcoesDps = { leiaute: 'nt009r2', ibscbs: false }
const CHAVE = '32013082267989476000178000000000001426127572399636'

const gerar = (t: Partial<SefinTenant>, payload: unknown, opcoes: OpcoesDps = V101) =>
  buildDps({ tenant: tenantGolden(t), serie: '1', numero: 1, payload, now: AGORA_GOLDEN, opcoes }).xml

/** NFS-e como a Sefin devolve, com os valores calculados que o simulador não põe. */
function nfse(dps: string, extra: { cStat?: string; xTribNac?: string; valores?: string; ibscbs?: string; emitente?: Parameters<typeof testNfseXml>[0]['emitente'] } = {}) {
  let xml = testNfseXml({ dpsXml: dps, chave: CHAVE, nNFSe: 14, dhProc: '2026-12-01T13:47:00-03:00', emitente: extra.emitente })
  if (extra.cStat) xml = xml.replace('<cStat>100</cStat>', `<cStat>${extra.cStat}</cStat>`)
  if (extra.xTribNac) xml = xml.replace('<xTribNac>Medicina.</xTribNac>', `<xTribNac>${extra.xTribNac}</xTribNac>`)
  if (extra.valores) xml = xml.replace(/<valores><vLiq>[^<]*<\/vLiq><\/valores>/, `<valores>${extra.valores}</valores>`)
  if (extra.ibscbs) xml = xml.replace('<DPS', `${extra.ibscbs}<DPS`)
  return xml
}

const CARIACICA = { nome: '12.345.678 FULANO DE TAL', municipio: 'Cariacica', codigoMunicipio: '3201308', uf: 'ES' }

describe.runIf(process.env.NOFISCAL_DANFSE_AMOSTRAS)('amostras do DANFSe', () => {
  const pasta = process.env.NOFISCAL_DANFSE_AMOSTRAS!
  const grava = async (nome: string, xml: string, cancelada = false) => {
    mkdirSync(pasta, { recursive: true })
    writeFileSync(join(pasta, `${nome}.pdf`), await renderDanfse(xml, { cancelada }))
    writeFileSync(join(pasta, `${nome}.xml`), xml)
  }

  it('portal: MEI de Cariacica, como a NFS-e 14 da referência', async () => {
    const dps = gerar(
      { regime: 'mei', p_tot_trib_sn: null, codigo_municipio_ibge: '3201308', ambiente: 'producao', cnpj: '12345678000195' },
      {
        tomador: {
          cnpj: '11222333000181',
          nome: 'EMPRESA TOMADORA INDUSTRIAL E COMERCIAL LTDA',
          endereco: { cMun: '3201308', cep: '29146012', logradouro: 'RUA EXEMPLO', numero: '4369', complemento: 'GALPAO 01', bairro: 'CAMPO GRANDE' },
        },
        servico: { codigo_servico_nacional: '110402', nbs: '1.0604.90.00', descricao: 'SERVIÇOS PRESTADOS DE APOIO DE CARGAS E DESCARGAS DE TRANSPORTE 10 DIAS DE R$ 120,00' },
        valor: '1200.00',
      },
    )
    await grava('1-portal-mei', nfse(dps, { cStat: '107', xTribNac: 'Carga, descarga, arrumação de bens de qualquer espécie.', emitente: CARIACICA }))
  })

  it('Presumido com ISS, INSS, IRRF e CSRF retidos e informação complementar', async () => {
    const dps = gerar(
      { regime: 'presumido', p_tot_trib_sn: null, p_tot_trib: { fed: '13.45', est: '0', mun: '5.00' }, ambiente: 'producao', codigo_municipio_ibge: '3507605' },
      {
        tomador: {
          cnpj: '11222333000181',
          nome: 'CONDOMINIO RESIDENCIAL EXEMPLO',
          email: 'financeiro@exemplo.com.br',
          endereco: { cMun: '3520509', cep: '13334050', logradouro: 'AVENIDA ITORORO', numero: '777', bairro: 'CIDADE NOVA' },
        },
        servico: { codigo_servico_nacional: '071102', descricao: 'Manutenção periódica de jardinagem do canteiro central e áreas comuns, referente a novembro/2026.' },
        valor: '4454.55',
        retencao: { iss: { aliquota: '3.06' }, inss: { valor: '490.00' }, irrf: { valor: '66.82' }, csrf: { valor: '207.14' } },
        informacoes_complementares: 'Dados bancários: Banco 001 - Agência 0001 - Conta Corrente 12345-6. Vencimento 10/12/2026.',
      },
    )
    const valores = '<vBC>4454.55</vBC><pAliqAplic>3.06</pAliqAplic><vISSQN>136.31</vISSQN><vTotalRet>900.27</vTotalRet><vLiq>3554.28</vLiq>'
    await grava('2-presumido-retencoes', nfse(dps, { valores, xTribNac: 'Jardinagem, inclusive corte e poda de árvores.' }))
  })

  it('exportação de serviço com tomador do exterior', async () => {
    const dps = gerar(
      { regime: 'simples', ambiente: 'producao' },
      {
        tomador: {
          nif: '98-7654321',
          nome: 'Acme Software Inc.',
          endereco_exterior: { pais: 'US', codigo_postal: '10001', cidade: 'New York', estado: 'NY', logradouro: 'Fifth Avenue', numero: '350', complemento: 'Suite 2100', bairro: 'Manhattan' },
        },
        servico: {
          codigo_servico_nacional: '010101',
          descricao: 'Desenvolvimento de software sob encomenda',
          nbs: '1.1502.10.00',
          exportacao: { modo_prestacao: '1', moeda: 'USD', valor_moeda: '2000.00' },
        },
        valor: '10000.00',
      },
      R2,
    )
    await grava('3-exportacao', nfse(dps, { xTribNac: 'Análise e desenvolvimento de sistemas.' }))
  })

  it('locação de imóvel (NT 009)', async () => {
    const dps = gerar(
      { regime: 'simples', ambiente: 'producao_restrita' },
      {
        tomador: { cpf: '12345678909', nome: 'Fulano de Tal' },
        servico: {
          codigo_servico_nacional: '990301',
          descricao: 'Aluguel de dezembro/2026',
          locacao: {
            imovel: {
              municipio_ibge: '3509502',
              cep: '13015-100',
              logradouro: 'Rua das Flores',
              numero: '120',
              complemento: 'apto 32',
              bairro: 'Centro',
              inscricao_imobiliaria: '3423.12.345.0001',
              residencial: true,
              vencimento: '2026-12-10',
            },
          },
        },
        valor: '2500.00',
      },
      { ...R2, locacao: true },
    )
    await grava('4-locacao', nfse(dps))
  })

  it('IBS/CBS calculado pela Sefin', async () => {
    const dps = gerar(
      { regime: 'presumido', p_tot_trib_sn: null, p_tot_trib: { fed: '13.45', est: '0', mun: '5.00' }, ambiente: 'producao' },
      { tomador: { cnpj: '11222333000181', nome: 'Cliente Tomador SA' }, servico: { codigo_servico_nacional: '171901', descricao: 'Honorários contábeis de novembro/2026' }, valor: '1500.00' },
      { leiaute: 'nt009r2', ibscbs: true },
    )
    const ibscbs =
      '<IBSCBS><cLocalidadeIncid>3550308</cLocalidadeIncid><xLocalidadeIncid>São Paulo</xLocalidadeIncid><valores><vBC>1350.00</vBC>' +
      '<uf><pIBSUF>0.10</pIBSUF><pAliqEfetUF>0.10</pAliqEfetUF></uf><mun><pIBSMun>0.05</pIBSMun><pAliqEfetMun>0.05</pAliqEfetMun></mun>' +
      '<fed><pCBS>0.90</pCBS><pAliqEfetCBS>0.90</pAliqEfetCBS></fed></valores><totCIBS><vTotNF>1515.53</vTotNF><gIBS><vIBSTot>2.03</vIBSTot>' +
      '<gIBSUFTot><vIBSUF>1.35</vIBSUF></gIBSUFTot><gIBSMunTot><vIBSMun>0.68</vIBSMun></gIBSMunTot></gIBS><gCBS><vCBS>12.15</vCBS></gCBS></totCIBS></IBSCBS>'
    const valores = '<vBC>1500.00</vBC><pAliqAplic>5.00</pAliqAplic><vISSQN>75.00</vISSQN><vLiq>1500.00</vLiq>'
    await grava('5-ibscbs', nfse(dps, { ibscbs, valores, xTribNac: 'Contabilidade, inclusive serviços técnicos e auxiliares.' }))
  })

  it('sem tomador, produção restrita, cancelada', async () => {
    const dps = gerar({ regime: 'simples', ambiente: 'producao_restrita' }, { tomador_nao_informado: true, servico: { codigo_servico_nacional: '040101', descricao: 'Consulta avulsa' }, valor: '150.00' })
    await grava('6-sem-tomador-cancelada', nfse(dps), true)
  })
})
