// Casos da DPS de antes da exportação de serviço (30/11/2026). `dps-golden.json` guarda o XML que o dps-builder da
// `main` (da503465, antes do aditivo de exportação) montou para cada caso; o teste de regressão monta de novo e compara
// byte a byte. Para regravar depois de uma mudança intencional, ver o comentário em exportacao-servico.test.ts.
import type { OpcoesDps } from '../_lib/dps-builder.js'
import type { SefinTenant } from '../_lib/sefin.js'

export const AGORA_GOLDEN = new Date('2026-12-08T13:00:00Z')

export const tenantGolden = (o: Partial<SefinTenant> = {}): SefinTenant => ({
  id: 't-1',
  cnpj: '56210013000140',
  razao_social: 'EMPRESA MODELO LTDA',
  inscricao_municipal: null,
  codigo_municipio_ibge: '3550308',
  regime: 'simples',
  ambiente: 'producao_restrita',
  p_tot_trib_sn: '6.00',
  ...o,
})

const REGIMES: Record<string, Partial<SefinTenant>> = {
  mei: { regime: 'mei', p_tot_trib_sn: null },
  simples: { regime: 'simples', p_tot_trib_sn: '6.00', inscricao_municipal: '12345' },
  presumido: { regime: 'presumido', p_tot_trib_sn: null, p_tot_trib: { fed: '13.45', est: '0', mun: '5.00' }, ambiente: 'producao' },
}

const END = { cMun: '3509502', cep: '13015100', logradouro: 'Rua das Flores', numero: '120', complemento: 'sala 2', bairro: 'Centro' }

const PAYLOADS: Record<string, { regime: keyof typeof REGIMES; payload: unknown; locacao?: boolean }> = {
  cpf_simples: { regime: 'simples', payload: { tomador: { cpf: '12345678909', nome: 'Maria da Silva' }, servico: { codigo_servico_nacional: '040101', descricao: 'Consulta' }, valor: '150.00' } },
  cnpj_endereco_iss: {
    regime: 'simples',
    payload: {
      tomador: { cnpj: '11222333000181', nome: 'Cliente SA', endereco: END },
      servico: { codigo_servico_nacional: '010101', descricao: 'Desenvolvimento de sistema', nbs: '1.1502.10.00' },
      valor: '1000.00',
      retencao: { iss: { aliquota: '2.00' }, inss: { valor: '110.00' } },
      informacoes_complementares: 'PIX: 11222333000181',
    },
  },
  mei_cpf: { regime: 'mei', payload: { tomador: { cpf: '12345678909', nome: 'José' }, servico: { codigo_servico_nacional: '060101', descricao: 'Corte de cabelo' }, valor: '50.00' } },
  presumido_federais: {
    regime: 'presumido',
    payload: {
      tomador: { cnpj: '11222333000181', nome: 'Cliente SA' },
      servico: { codigo_servico_nacional: '170101', descricao: 'Consultoria', c_ind_op: '100301', c_class_trib: '000001' },
      valor: '5000.00',
      retencao: { irrf: { valor: '75.00' }, csrf: { valor: '232.50' } },
    },
  },
  sem_tomador: { regime: 'simples', payload: { tomador_nao_informado: true, servico: { codigo_servico_nacional: '040101', descricao: 'Consulta avulsa' }, valor: '80.00' } },
  local_prestacao: {
    regime: 'simples',
    payload: { tomador: { cpf: '12345678909', nome: 'Ana' }, servico: { codigo_servico_nacional: '070201', descricao: 'Reforma', municipio_prestacao_ibge: '3509502', obra: { cno: '123456789012' } }, valor: '900.00' },
  },
  locacao_movel: {
    regime: 'simples',
    locacao: true,
    payload: {
      tomador: { cnpj: '11222333000181', nome: 'Cliente Tomador SA' },
      servico: { codigo_servico_nacional: '990401', descricao: 'Aluguel de 2 carros', locacao: { bens: [{ ncm: '8703.23.10', descricao: 'Automovel', quantidade: 2 }] } },
      valor: '3000.00',
    },
  },
}

const LEIAUTES: OpcoesDps['leiaute'][] = ['v1.01', 'nt009', 'nt009r2']

export type CasoGolden = { nome: string; tenant: Partial<SefinTenant>; payload: unknown; opcoes: OpcoesDps }

export function casosGolden(): CasoGolden[] {
  const casos: CasoGolden[] = []
  for (const [nome, c] of Object.entries(PAYLOADS)) {
    for (const leiaute of LEIAUTES) {
      for (const ibscbs of [false, true]) {
        if (c.locacao && leiaute === 'v1.01') continue
        casos.push({ nome: `${nome}/${leiaute}/${ibscbs ? 'ibscbs' : 'sem-ibscbs'}`, tenant: REGIMES[c.regime], payload: c.payload, opcoes: { leiaute, ibscbs, locacao: c.locacao } })
      }
    }
  }
  return casos
}
