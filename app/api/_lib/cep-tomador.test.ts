// CEP do tomador antes de enviar (E0240, 02/12/2026): faixa da UF sem rede, conferência nos Correios (dublê), troca do
// CEP da Receita pelo da rua só quando há um CEP só, e a leitura da correção pelo WhatsApp e do retorno da planilha.
import { describe, expect, it } from 'vitest'
import { completarEnderecos, textosDoCep, type ItemDoLote } from './agente/lote.js'
import { contagemDoRetorno, motivoDoItem, textoDoCepNoRetorno, type ItemDoRetorno } from './agente/lote-retorno.js'
import { lerCorrecaoDeEndereco } from './agente/endereco-conversa.js'
import { correiosDouble, DA_RECEITA_JARINU, JARINU, rua } from '../_tests/cep-fixtures.js'
import { cepForaDaUf, conferirCepDoTomador, consultaViaCep, partesDaRua } from './cep-tomador.js'
import { resolverEnderecoDoTomador } from './endereco-tomador.js'
import type { EnderecoNacional } from './retencao.js'

describe('faixa de CEP da UF (sem rede)', () => {
  it('CEP de SP com cidade do ES fora; o da própria UF dentro', () => {
    // Caso real (painel, 30/11/2026): CEP de Presidente Prudente/SP com Vila Velha/ES.
    expect(cepForaDaUf('19101330', '3205200')).toBe(true)
    expect(cepForaDaUf('29101330', '3205200')).toBe(false)
    expect(cepForaDaUf('13240000', JARINU)).toBe(false)
    expect(cepForaDaUf('13240000', '9999999')).toBe(false)
  })

  it('rua comparável: tipo abreviado, acento e caixa não importam', () => {
    expect(partesDaRua('AV SAO LUIZ')).toEqual({ tipo: 'AVENIDA', nome: 'SAO LUIZ' })
    expect(partesDaRua('Avenida São Luiz')).toEqual({ tipo: 'AVENIDA', nome: 'SAO LUIZ' })
    expect(partesDaRua('Praça Raul Leme')).toEqual({ tipo: 'PRACA', nome: 'RAUL LEME' })
  })
})

describe('conferência do CEP do tomador', () => {
  it('CEP da Receita que não existe mais: troca pelo da rua no mesmo bairro e diz no resumo', async () => {
    const c = await conferirCepDoTomador(DA_RECEITA_JARINU, 'receita', correiosDouble())
    expect(c.endereco).toEqual({ ...DA_RECEITA_JARINU, cep: '13244238' })
    expect(c.ajuste).toEqual({ de: '13240000', para: '13244238' })
    expect(c.aviso).toContain('O CEP da Receita (13240-000) não existe mais nos Correios; usei 13244-238')
  })

  it('a rua com mais de um CEP no mesmo bairro, ou só de outro tipo: não troca, só avisa', async () => {
    const ambigua = await conferirCepDoTomador(DA_RECEITA_JARINU, 'receita', correiosDouble({ ruas: [rua('13244238', 'Estância Comandante Barros'), rua('13244240', 'Estância Comandante Barros')] }))
    expect(ambigua.endereco).toEqual(DA_RECEITA_JARINU)
    expect(ambigua.ajuste).toBeNull()
    expect(ambigua.aviso).toContain('O CEP 13240-000 (é o que está na Receita para este CNPJ) não existe nos Correios: a Sefin deve recusar a nota (E0240)')
    const outroTipo = await conferirCepDoTomador(DA_RECEITA_JARINU, 'receita', correiosDouble({ ruas: [rua('13244238', 'X', { logradouro: 'Travessa São Luiz' })] }))
    expect(outroTipo.ajuste).toBeNull()
    // Agência dos Correios (`unidade`) não é CEP de rua.
    const agencia = await conferirCepDoTomador(DA_RECEITA_JARINU, 'receita', correiosDouble({ ruas: [rua('13240971', 'Centro', { unidade: 'AGC Jarinu' })] }))
    expect(agencia.ajuste).toBeNull()
  })

  it('endereço escrito pela pessoa: nunca troca, só avisa', async () => {
    const c = await conferirCepDoTomador(DA_RECEITA_JARINU, 'informado', correiosDouble())
    expect(c.endereco).toEqual(DA_RECEITA_JARINU)
    expect(c.aviso).toBe('O CEP 13240-000 não existe nos Correios: a Sefin deve recusar a nota (E0240). Corrija o CEP antes de emitir.')
  })

  it('CEP que existe e é da cidade: nada a dizer; Correios fora do ar: nada muda e a nota segue', async () => {
    const bom = { ...DA_RECEITA_JARINU, cep: '13244238' }
    expect(await conferirCepDoTomador(bom, 'receita', correiosDouble())).toEqual({ endereco: bom, ajuste: null, aviso: null })
    expect(await conferirCepDoTomador(DA_RECEITA_JARINU, 'receita', correiosDouble({ fora: true }))).toEqual({ endereco: DA_RECEITA_JARINU, ajuste: null, aviso: null })
    // Sem consulta (CEP_CONSULTA=off): só a faixa da UF.
    expect((await conferirCepDoTomador({ ...bom, cep: '29101330' }, 'cliente', null)).aviso).toContain('não é de Jarinu/SP')
  })

  it('resolver: informado > cliente salvo > Receita; o CEP da Receita sai ajustado', async () => {
    const receita = { endereco: async () => DA_RECEITA_JARINU }
    const r = await resolverEnderecoDoTomador({ documento: '12345678000195', consulta: receita, cep: correiosDouble() })
    expect(r).toMatchObject({ origem: 'receita', endereco: { cep: '13244238' }, ajusteCep: { de: '13240000', para: '13244238' } })
    const salvo = { ...DA_RECEITA_JARINU, cep: '13246014' }
    const doCliente = await resolverEnderecoDoTomador({ documento: '12345678000195', salvo, consulta: receita, cep: correiosDouble() })
    expect(doCliente).toEqual({ endereco: salvo, origem: 'cliente', consultaFalhou: false })
  })

  it('ViaCEP: "erro" = CEP inexistente; a resposta fica guardada; fora do ar lança', async () => {
    const chamadas: string[] = []
    const fetchFalso = (async (url: string) => {
      chamadas.push(url)
      if (url.includes('/13240000/')) return new Response(JSON.stringify({ erro: 'true' }))
      if (url.includes('/13244238/')) return new Response(JSON.stringify({ cep: '13244-238', ibge: JARINU }))
      if (url.includes('/SP/Jarinu/')) return new Response(JSON.stringify([{ cep: '13244-238', ibge: JARINU, logradouro: 'Avenida São Luiz', bairro: 'B', unidade: '' }]))
      return new Response('', { status: 502 })
    }) as typeof fetch
    const v = consultaViaCep(fetchFalso)
    expect(await v.cep('13240000')).toBeNull()
    expect(await v.cep('13244238')).toEqual({ ibge: JARINU })
    expect(await v.cep('13244238')).toEqual({ ibge: JARINU })
    expect(chamadas.filter((u) => u.includes('/13244238/'))).toHaveLength(1)
    expect(chamadas[0]).toBe('https://viacep.com.br/ws/13240000/json/')
    expect(await v.ruas('SP', 'Jarinu', 'SAO LUIZ')).toEqual([{ cep: '13244238', ibge: JARINU, logradouro: 'Avenida São Luiz', bairro: 'B', unidade: '' }])
    await expect(v.cep('99999999')).rejects.toThrow()
  })
})

describe('correção do endereço pelo WhatsApp (lida por código)', () => {
  it('só o CEP troca o CEP do endereço do resumo', () => {
    for (const texto of ['corrigir CEP 13244-238', 'CEP do tomador 13244238', 'cep do cliente: 13.244-238', 'Corrigir o CEP do tomador para 13244-238']) {
      expect(lerCorrecaoDeEndereco(texto, DA_RECEITA_JARINU)).toEqual({ ok: true, endereco: { ...DA_RECEITA_JARINU, cep: '13244238' } })
    }
  })

  it('o endereço completo troca tudo; sem a cidade, fica a de antes', () => {
    expect(lerCorrecaoDeEndereco('endereço do tomador: Rua das Flores, 45, sala 2, Centro, Bragança Paulista/SP, CEP 12900-140', DA_RECEITA_JARINU)).toEqual({
      ok: true,
      endereco: { cMun: '3507605', cep: '12900140', logradouro: 'Rua das Flores', numero: '45', complemento: 'sala 2', bairro: 'Centro' },
    })
    expect(lerCorrecaoDeEndereco('endereço do cliente: Av. São Luiz, 120, Vila Primavera, 13246-014', DA_RECEITA_JARINU)).toEqual({
      ok: true,
      endereco: { cMun: JARINU, cep: '13246014', logradouro: 'Av. São Luiz', numero: '120', complemento: null, bairro: 'Vila Primavera' },
    })
  })

  it('não é sobre o endereço: segue o fluxo de sempre; na pergunta da obra, "corrigir CEP" é da obra', () => {
    expect(lerCorrecaoDeEndereco('valor 1500', DA_RECEITA_JARINU)).toBeNull()
    expect(lerCorrecaoDeEndereco('13244-238', DA_RECEITA_JARINU)).toBeNull()
    expect(lerCorrecaoDeEndereco('corrigir CEP 13244-238', DA_RECEITA_JARINU, { obraAberta: true })).toBeNull()
    expect(lerCorrecaoDeEndereco('corrigir CEP do tomador 13244-238', DA_RECEITA_JARINU, { obraAberta: true })).toMatchObject({ ok: true })
  })

  it('depois da recusa E0240 (pedido esperando o CEP), o CEP sozinho vale', () => {
    expect(lerCorrecaoDeEndereco('13244-238', DA_RECEITA_JARINU, { aberto: true })).toEqual({ ok: true, endereco: { ...DA_RECEITA_JARINU, cep: '13244238' } })
    expect(lerCorrecaoDeEndereco('ok obrigado', DA_RECEITA_JARINU, { aberto: true })).toBeNull()
  })

  it('só o CEP sem endereço conhecido, ou sem CEP: pede o endereço completo', () => {
    expect(lerCorrecaoDeEndereco('CEP do tomador 13244-238', null)).toMatchObject({ ok: false, texto: expect.stringContaining('endereço do tomador: rua, número, bairro, cidade/UF, CEP') })
    expect(lerCorrecaoDeEndereco('corrigir endereço do tomador', DA_RECEITA_JARINU)).toMatchObject({ ok: false, texto: expect.stringContaining('Não achei o CEP') })
  })
})

describe('planilha', () => {
  it('CEP da Receita ajustado pela rua; o escrito na planilha só ganha aviso; o resumo diz as linhas', async () => {
    const itens: ItemDoLote[] = [
      { linha: 2, tenantId: 't', problema: null, valor: '10.00', payload: { tomador: { cnpj: '12345678000195', nome: 'Omni' } } },
      { linha: 3, tenantId: 't', problema: null, valor: '10.00', payload: { tomador: { cnpj: '11444777000161', nome: 'Outra', endereco: { ...DA_RECEITA_JARINU, cep: '12345000', cMun: '3550308' } } } },
    ]
    await completarEnderecos(itens, { endereco: async () => DA_RECEITA_JARINU }, { cep: correiosDouble() })
    expect((itens[0].payload.tomador as { endereco: EnderecoNacional }).endereco.cep).toBe('13244238')
    expect(itens[0].cep).toBe('ajustado')
    expect((itens[1].payload.tomador as { endereco: EnderecoNacional }).endereco.cep).toBe('12345000')
    expect(itens[1].cep).toBe('suspeito')
    expect(textosDoCep(itens)).toEqual([
      'CEP ajustado: 1 nota sai com o CEP da rua nos Correios no lugar do CEP antigo da Receita (linha 2).',
      'CEP a conferir: em 1 nota o CEP do cliente não existe nos Correios ou não é da cidade dele (linha 3), e a Sefin deve recusar (E0240). Preencha as colunas tomador_* com o endereço certo.',
    ])
  })

  it('retorno: a recusa E0240 diz que as colunas tomador_* valem no lugar da Receita', () => {
    const recusada = { linha: 2, status: 'rejected', last_error_code: 'E0240', last_error: 'O CEP informado...', payload: {} } as unknown as ItemDoRetorno
    expect(motivoDoItem([recusada], recusada)).toContain('preencha as colunas tomador_cep, tomador_logradouro, tomador_numero, tomador_bairro e tomador_municipio')
    const c = contagemDoRetorno([recusada])
    expect(c.cepDoTomador).toBe(1)
    expect(textoDoCepNoRetorno(c)).toContain('1 nota foi recusada pelo CEP do cliente (E0240)')
    expect(textoDoCepNoRetorno({ cepDoTomador: 0 })).toBeNull()
  })
})
