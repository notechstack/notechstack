// NF-e de exportação e importação pelos canais (30/11/2026): o corpo do POST /v1/nfe (o mesmo formato da nota avulsa do
// painel) e a planilha de NF-e chegam ao mesmo pedido, que passa na validação e vira XML válido no XSD já assinado.
import { describe, expect, it } from 'vitest'
import { makeTestCertificate } from '../../_tests/certs.js'
import { errosXsdNfe } from '../../_tests/xsd.js'
import { lerPedidoNfe } from '../parceiro/nfe-api.js'
import { signXml } from '../xml-signer.js'
import { montarNfe, validarNfe, type NfeInput } from './nfe-builder.js'
import { EMITENTE_SP } from './nfe-fixtures.js'
import { interpretarPlanilhaNfe } from './planilha.js'
import type { PedidoNfe } from './servico.js'

const cert = makeTestCertificate()
const assinar = (xml: string) => signXml({ xml, signedElement: 'infNFe', keyPem: cert.keyPem, certPem: cert.certPem, profile: 'sha1-c14n' })
const nota = (pedido: PedidoNfe): NfeInput => ({
  ...pedido,
  ambiente: 'homologacao',
  emitente: EMITENTE_SP,
  serie: 1,
  numero: 77,
  emissao: new Date('2026-11-30T15:00:00Z'),
  codigoNumerico: '87654321',
})

const DEST_EXTERIOR = {
  nome: 'Acme Trading LLC',
  exterior: { id_estrangeiro: 'EIN98-7654321', pais: 'US' },
  endereco: { logradouro: '350 Fifth Avenue', numero: '350', bairro: 'Manhattan' },
}

describe('API: POST /v1/nfe', () => {
  it('exportação: destinatario.exterior e exportacao', async () => {
    const r = lerPedidoNfe({
      external_id: 'exp-1',
      destinatario: DEST_EXTERIOR,
      itens: [{ codigo: 'CAF01', descricao: 'Cafe torrado', ncm: '09012100', cfop: '7101', unidade: 'KG', quantidade: 100, valor_unitario: 45.5, csosn: '300' }],
      exportacao: { uf_embarque: 'sp', local_embarque: 'Porto de Santos' },
      pagamentos: [{ forma: '18', valor: 4550 }],
    })
    if (!r.ok) throw new Error(r.mensagem)
    expect(r.valor.pedido.destinatario.exterior).toEqual({ idEstrangeiro: 'EIN98-7654321', codigoPais: '2496', nomePais: 'ESTADOS UNIDOS' })
    expect(r.valor.pedido.exportacao).toEqual({ ufEmbarque: 'SP', localEmbarque: 'Porto de Santos', localDespacho: null })
    const input = nota(r.valor.pedido)
    expect(validarNfe(input)).toEqual([])
    expect(await errosXsdNfe(assinar(montarNfe(input).xml))).toEqual([])
  })

  it('importação: importacao (DI) e itens[].importacao; pagamento padrão sem pagamento (90)', async () => {
    const r = lerPedidoNfe({
      external_id: 'imp-1',
      destinatario: { ...DEST_EXTERIOR, nome: 'Acme Machinery', exterior: { pais_codigo: '1600', pais_nome: 'CHINA, REPUBLICA POPULAR' } },
      itens: [
        {
          codigo: 'MAQ01', descricao: 'Maquina de costura', ncm: '84522110', cfop: '3102', unidade: 'UN', quantidade: 2, valor_unitario: 5000,
          csosn: '900', cst_pis_cofins: '98', origem: '1',
          importacao: { ii: { base: 10000, despesas_aduaneiras: 350, valor: 1400, iof: 0 }, ipi: { cst: '49', base: 11400, aliquota: 5 }, icms: { base: 14000, aliquota: 18 } },
        },
      ],
      importacao: {
        numero: '2612345678', data: '2026-11-20', local_desembaraco: 'Porto de Santos', uf_desembaraco: 'SP', data_desembaraco: '2026-11-25',
        via_transporte: '1', afrmm: 125.4, intermedio: '1', codigo_exportador: 'ACME-EXP-001', codigo_fabricante: 'ACME-FAB-01',
      },
    })
    if (!r.ok) throw new Error(r.mensagem)
    expect(r.valor.pedido.pagamentos).toEqual([{ forma: '90', valor: 0 }])
    const input = nota(r.valor.pedido)
    expect(validarNfe(input)).toEqual([])
    const { xml } = montarNfe(input)
    expect(await errosXsdNfe(assinar(xml))).toEqual([])
    expect(xml).toContain('<tpNF>0</tpNF>')
  })

  it('campo desconhecido nos grupos novos é recusado; país fora da tabela curta pede o código', () => {
    expect(lerPedidoNfe({ external_id: 'x', destinatario: { ...DEST_EXTERIOR, exterior: { pais: 'US', cidade: 'NY' } }, itens: [] })).toMatchObject({ ok: false, codigo: 'UNKNOWN_FIELD' })
    expect(lerPedidoNfe({ external_id: 'x', destinatario: { ...DEST_EXTERIOR, exterior: { pais: 'ZW' } }, itens: [{}] })).toMatchObject({ ok: false, mensagem: expect.stringMatching(/pais_codigo/) })
    expect(lerPedidoNfe({ external_id: 'x', destinatario: DEST_EXTERIOR, exportacao: { uf: 'SP' }, itens: [] })).toMatchObject({ ok: false })
  })
})

describe('planilha de NF-e', () => {
  const CAB = [
    'cnpj_emitente', 'nota', 'cpf_cnpj_destinatario', 'nome_destinatario', 'cep', 'logradouro', 'numero', 'bairro', 'municipio_ibge', 'uf',
    'codigo_produto', 'descricao_produto', 'ncm', 'cfop', 'unidade', 'quantidade', 'valor_unitario', 'csosn',
    'id_estrangeiro', 'pais_codigo', 'pais_nome', 'uf_embarque', 'local_embarque',
    'di_numero', 'di_data', 'di_local_desembaraco', 'di_uf_desembaraco', 'di_data_desembaraco', 'di_via_transporte', 'di_afrmm', 'di_codigo_exportador', 'di_codigo_fabricante',
    'cst_pis_cofins', 'ii_base', 'ii_despesas_aduaneiras', 'ii_valor', 'ii_iof', 'ipi_cst', 'ipi_base', 'ipi_aliquota', 'icms_base', 'icms_aliquota', 'origem',
  ]
  const linha = (o: Record<string, string | Date>) => CAB.map((c) => o[c] ?? '')
  const CNPJ = '12345678000195'

  it('uma nota de exportação e uma de importação na mesma planilha', async () => {
    const r = interpretarPlanilhaNfe([
      CAB,
      linha({ cnpj_emitente: CNPJ, nota: 'E1', nome_destinatario: 'Acme Trading', logradouro: '350 Fifth Avenue', numero: '350', bairro: 'Manhattan', codigo_produto: 'CAF01', descricao_produto: 'Cafe', ncm: '09012100', cfop: '7101', unidade: 'KG', quantidade: '100', valor_unitario: '45,50', csosn: '300', id_estrangeiro: 'EIN98-7654321', pais_codigo: 'US', uf_embarque: 'SP', local_embarque: 'Porto de Santos' }),
      linha({ cnpj_emitente: CNPJ, nota: 'I1', nome_destinatario: 'Acme Machinery', logradouro: 'No 8 Road', numero: '8', bairro: 'Pudong', codigo_produto: 'MAQ01', descricao_produto: 'Maquina', ncm: '84522110', cfop: '3102', unidade: 'UN', quantidade: '2', valor_unitario: '5.000,00', csosn: '900', pais_codigo: '1600', pais_nome: 'CHINA, REPUBLICA POPULAR', di_numero: '2612345678', di_data: new Date('2026-11-20T00:00:00Z'), di_local_desembaraco: 'Porto de Santos', di_uf_desembaraco: 'SP', di_data_desembaraco: '25/11/2026', di_via_transporte: '1', di_afrmm: '125,40', di_codigo_exportador: 'ACME-EXP-001', di_codigo_fabricante: 'ACME-FAB-01', cst_pis_cofins: '98', ii_base: '10.000,00', ii_despesas_aduaneiras: '350', ii_valor: '1.400,00', ii_iof: '0', ipi_cst: '49', ipi_base: '11.400,00', ipi_aliquota: '5', icms_base: '14.000,00', icms_aliquota: '18', origem: '1' }),
    ])
    if (!r.ok) throw new Error(r.mensagem)
    expect(r.problemas).toEqual([])
    const [exp, imp] = r.notas
    expect(exp.pedido.destinatario.exterior).toMatchObject({ codigoPais: '2496' })
    expect(exp.pedido.exportacao).toMatchObject({ ufEmbarque: 'SP' })
    expect(imp.pedido.importacao?.di).toMatchObject({ data: '2026-11-20', dataDesembaraco: '2026-11-25', afrmm: 125.4 })
    expect(imp.pedido.pagamentos[0].forma).toBe('90')
    for (const n of r.notas) {
      const input = nota(n.pedido)
      expect(validarNfe(input)).toEqual([])
      expect(await errosXsdNfe(assinar(montarNfe(input).xml))).toEqual([])
    }
  })

  it('destinatário no exterior com CPF/CEP/UF preenchidos é recusado', () => {
    const r = interpretarPlanilhaNfe([
      CAB,
      linha({ cnpj_emitente: CNPJ, nota: 'E2', cpf_cnpj_destinatario: '52998224725', uf: 'SP', nome_destinatario: 'X', logradouro: 'Rua', numero: '1', bairro: 'B', codigo_produto: 'C', descricao_produto: 'D', ncm: '09012100', cfop: '7101', unidade: 'KG', quantidade: '1', valor_unitario: '1', csosn: '300', pais_codigo: 'US', uf_embarque: 'SP', local_embarque: 'Santos' }),
    ])
    expect(r.ok && r.problemas.map((p) => p.mensagem)).toContainEqual(expect.stringMatching(/deixe cpf_cnpj_destinatario/))
  })
})
