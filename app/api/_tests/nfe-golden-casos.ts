// Casos da NF-e de antes da exportação e importação (30/11/2026). `nfe-golden.json` guarda o XML que o nfe-builder da
// `main` (da512465) montou para cada caso; o teste de regressão (nfe/comex.test.ts) monta de novo e compara byte a byte.
import type { NfeInput } from '../_lib/nfe/nfe-builder.js'
import { notaExemplo } from '../_lib/nfe/nfe-fixtures.js'

const INTERESTADUAL: Partial<NfeInput> = {
  destinatario: {
    documento: '529.982.247-25',
    nome: 'Joao da Silva',
    indicadorIE: '9',
    endereco: { logradouro: 'Rua A', numero: 'S/N', bairro: 'Centro', codigoMunicipio: '3304557', uf: 'RJ', cep: '20010-000' },
  },
}

export function casosNfeGolden(): { nome: string; input: NfeInput }[] {
  const base = notaExemplo()
  const interestadual = notaExemplo({ ...INTERESTADUAL, itens: base.itens.map((i) => ({ ...i, cfop: '6102' })) })
  return [
    { nome: 'exemplo', input: base },
    { nome: 'producao', input: notaExemplo({ ambiente: 'producao' }) },
    { nome: 'interestadual-cpf', input: interestadual },
    {
      nome: 'remessa-transporte',
      input: notaExemplo({
        itens: base.itens.map((i) => ({ ...i, cfop: '5949', csosn: '400' as const, aliquotaCreditoSN: null, cstPisCofins: '99' as const, frete: 5 })),
        pagamentos: [{ forma: '90', valor: 0 }],
        modalidadeFrete: '1',
        transportador: { documento: '11222333000181', nome: 'Transportes Ltda', inscricaoEstadual: 'ISENTO', endereco: 'Rua B, 1', municipio: 'Campinas', uf: 'SP' },
        volumes: [{ quantidade: 2, especie: 'CAIXA', pesoLiquido: 10.5, pesoBruto: 11 }],
        consumidorFinal: '0',
        presenca: '1',
      }),
    },
    {
      nome: 'contribuinte-ie',
      input: notaExemplo({
        destinatario: { ...base.destinatario, indicadorIE: '1', inscricaoEstadual: '110.042.490.114' },
        itens: base.itens.map((i) => ({ ...i, cstPisCofins: '07' as const, gtin: '7891000315507', seguro: 1, outros: 2 })),
      }),
    },
  ]
}
