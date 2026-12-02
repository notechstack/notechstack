// Dublês do CEP do tomador (E0240, 02/12/2026): o endereço da Receita com o CEP antigo de Jarinu e os Correios.
import type { ConsultaCep, RuaDoCep } from '../_lib/cep-tomador.js'
import type { EnderecoNacional } from '../_lib/retencao.js'

export const JARINU = '3525201'
/** Caso real (Omni Projetos, 01/12/2026): a Receita tem o CEP antigo de Jarinu, de quando a cidade tinha um CEP só. */
export const DA_RECEITA_JARINU: EnderecoNacional = {
  cMun: JARINU,
  cep: '13240000',
  logradouro: 'AVENIDA SAO LUIZ',
  numero: '120',
  complemento: null,
  bairro: 'ESTANCIA COMANDANTE BARROS',
}
export const rua = (cep: string, bairro: string, extra: Partial<RuaDoCep> = {}): RuaDoCep => ({ cep, ibge: JARINU, logradouro: 'Avenida São Luiz', bairro, unidade: '', ...extra })

/** Dublê dos Correios: 13240-000 não existe mais; a Av. São Luiz tem dois CEPs, um por bairro. */
export function correiosDouble(opcoes: { ruas?: RuaDoCep[]; fora?: boolean } = {}): ConsultaCep & { pedidos: string[] } {
  const pedidos: string[] = []
  return {
    pedidos,
    async cep(cep) {
      pedidos.push(`cep:${cep}`)
      if (opcoes.fora) throw new Error('timeout')
      if (cep === '13240000' || cep === '12345000') return null
      return { ibge: cep.startsWith('132') ? JARINU : '3550308' }
    },
    async ruas(uf, cidade, nome) {
      pedidos.push(`ruas:${uf}/${cidade}/${nome}`)
      if (opcoes.fora) throw new Error('timeout')
      return opcoes.ruas ?? [rua('13244238', 'Estância Comandante Barros'), rua('13246014', 'Vila Primavera')]
    },
  }
}
