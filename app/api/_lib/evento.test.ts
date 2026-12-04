// Grupo `atvEvento` da DPS (Robson, Contabilidade Bragantina, 03/12/2026: E0390 numa nota de evento). Leitura dos dados
// do evento, `serv/atvEvento` validado nos três XSD (produção e os dois releases da produção restrita), a exigência nos
// códigos do item 12, API `/v1/nfse` e as peças da conversa. Sem banco (a conversa com banco está em
// agente/evento-conversa.test.ts).
import { describe, expect, it } from 'vitest'
import { errosXsd, type PacoteXsd } from '../_tests/xsd.js'
import { textoDoResumo } from './agente/conversa.js'
import { eventoDoRascunho, eventoEscrito, juntarEvento, textoDoEventoQueFalta } from './agente/evento-conversa.js'
import { validarParsed } from './agente/interprete.js'
import { payloadDaNota } from './agente/notas.js'
import { buildDps, DpsInvalidError, type OpcoesDps } from './dps-builder.js'
import { CODIGOS_COM_EVENTO, exigeEvento, grupoEvento, lerData, lerEvento, problemaDoEvento, rotuloDoEvento } from './evento.js'
import { CODIGOS_COM_EVENTO as DO_LOCAL } from './local-prestacao.js'
import type { SefinTenant } from './sefin.js'
import { parseNewInvoice } from './validation.js'

const PROD: PacoteXsd = 'producao-v1.01-20260209'
const PR1: PacoteXsd = 'producao-restrita-20261020'
const PR2: PacoteXsd = 'producao-restrita-20261124'
const V101: OpcoesDps = { leiaute: 'v1.01', ibscbs: false }
const NT009: OpcoesDps = { leiaute: 'nt009', ibscbs: false }
const NT009R2: OpcoesDps = { leiaute: 'nt009r2', ibscbs: false }
const now = new Date('2026-12-03T13:00:00Z')
const BRAGANCA = '3507605'
const ATIBAIA = '3504107'
const ENDERECO = { cep: '12900000', logradouro: 'Rua das Flores', numero: '120', bairro: 'Centro' }
const EVENTO = { nome: 'Casamento Ana e Pedro', data_inicio: '2026-12-06', data_fim: '2026-12-06', ...ENDERECO }

const tenant = (overrides: Partial<SefinTenant> = {}): SefinTenant => ({
  id: 't-1',
  cnpj: '60784752000112',
  razao_social: 'LEONARDO ALVES COSTA',
  inscricao_municipal: null,
  codigo_municipio_ibge: BRAGANCA,
  regime: 'mei',
  ambiente: 'producao',
  p_tot_trib_sn: null,
  ...overrides,
})
const payload = (servico: Record<string, unknown> = {}) => ({
  tomador: { cnpj: '11222333000181', nome: 'Ashland Industria de Ingredientes do Brasil Ltda.' },
  servico: { codigo_servico_nacional: '120801', descricao: 'Organização de evento', ...servico },
  valor: '6000.00',
})
const gerar = (opcoes: OpcoesDps, p: unknown, t: SefinTenant = tenant()) => buildDps({ tenant: t, serie: '1', numero: 9, payload: p, now, opcoes })

describe('leitura dos dados do evento', () => {
  it('datas em AAAA-MM-DD, DD/MM/AAAA, DD/MM/AA e DD/MM (ano de hoje); data impossível é null', () => {
    expect(lerData('2026-12-06', now)).toBe('2026-12-06')
    expect(lerData('6/12/2026', now)).toBe('2026-12-06')
    expect(lerData('06/12/26', now)).toBe('2026-12-06')
    expect(lerData('06.12', now)).toBe('2026-12-06')
    expect(lerData('31/11/2026', now)).toBeNull()
    expect(lerData('29/02/2027', now)).toBeNull()
    expect(lerData('29/02/2028', now)).toBe('2028-02-29')
    expect(lerData('amanhã', now)).toBeNull()
  })

  it('endereço (CEP mascarado, complemento) ou código do evento; sem data de fim, um dia só; vazio = sem evento', () => {
    expect(lerEvento({ nome: 'Formatura', data_inicio: '05/12', ...ENDERECO, cep: '12900-000', complemento: 'Salão 2' }, now)).toEqual({
      ok: true,
      evento: { nome: 'Formatura', inicio: '2026-12-05', fim: '2026-12-05', endereco: { ...ENDERECO, complemento: 'Salão 2' } },
    })
    expect(lerEvento({ nome: 'Feira', data_inicio: '05/12/2026', data_fim: '07/12/2026', id: 'EVT-2026-77' }, now)).toEqual({
      ok: true,
      evento: { nome: 'Feira', inicio: '2026-12-05', fim: '2026-12-07', id: 'EVT-2026-77' },
    })
    expect(lerEvento(undefined)).toEqual({ ok: true, evento: null })
    expect(lerEvento({ nome: ' ', cep: '' })).toEqual({ ok: true, evento: null })
  })

  it('o que falta vem nomeado; fim antes do início e data de fim inválida são erro', () => {
    expect(lerEvento({ nome: 'Show', ...ENDERECO }, now)).toMatchObject({ ok: false, faltando: ['data_inicio'] })
    expect(lerEvento({ data_inicio: '05/12', logradouro: 'Rua X' }, now)).toMatchObject({ ok: false, faltando: ['nome', 'cep', 'numero', 'bairro'] })
    expect(lerEvento({ ...EVENTO, data_inicio: '07/12/2026', data_fim: '05/12/2026' }, now)).toMatchObject({ ok: false, faltando: [], erro: expect.stringMatching(/anterior/) })
    expect(lerEvento({ ...EVENTO, data_fim: '32/12' }, now)).toMatchObject({ ok: false, faltando: [] })
  })

  it('rótulo para o resumo', () => {
    const lido = lerEvento({ ...EVENTO, data_fim: '2026-12-07' }, now)
    expect(lido.ok && lido.evento && rotuloDoEvento(lido.evento)).toBe('Casamento Ana e Pedro, 06/12/2026 a 07/12/2026 - Rua das Flores, 120 - Centro, CEP 12900-000')
  })

  it('todo o item 12 exige o evento (a lista é a mesma do local-prestacao); os outros, não', () => {
    expect(DO_LOCAL).toBe(CODIGOS_COM_EVENTO)
    expect(CODIGOS_COM_EVENTO.size).toBe(19)
    for (const c of CODIGOS_COM_EVENTO) expect(c.startsWith('12')).toBe(true)
    expect(exigeEvento('120801')).toBe(true)
    expect(exigeEvento('171901')).toBe(false)
    expect(problemaDoEvento({ codigo: '120801', evento: null })).toBe('EVENTO_SEM_DADOS')
    expect(problemaDoEvento({ codigo: '171901', evento: null })).toBeNull()
  })
})

describe('DPS (serv/atvEvento)', () => {
  it('endereço, com complemento e outro local, e código do evento: válidos nos três XSD, MEI e Simples', async () => {
    const casos = [
      payload({ evento: EVENTO }),
      payload({ evento: { ...EVENTO, complemento: 'Salão de festas', data_fim: '2026-12-07' }, municipio_prestacao_ibge: ATIBAIA }),
      payload({ evento: { nome: 'Feira', data_inicio: '2026-12-05', data_fim: '2026-12-07', id: 'EVT-77' } }),
    ]
    for (const [opcoes, pacote] of [
      [V101, PROD],
      [NT009, PR1],
      [NT009R2, PR2],
    ] as const) {
      for (const p of casos) {
        for (const t of [tenant(), tenant({ regime: 'simples', p_tot_trib_sn: '6.00' })]) {
          const { xml } = gerar(opcoes, p, t)
          expect(xml).toMatch(/<\/cServ><atvEvento>.*<\/atvEvento>/)
          expect(await errosXsd(xml, pacote)).toEqual([])
        }
      }
    }
    expect(gerar(V101, payload({ evento: EVENTO })).xml).toContain(
      '<atvEvento><xNome>Casamento Ana e Pedro</xNome><dtIni>2026-12-06</dtIni><dtFim>2026-12-06</dtFim><end><CEP>12900000</CEP><xLgr>Rua das Flores</xLgr><nro>120</nro><xBairro>Centro</xBairro></end></atvEvento>',
    )
  })

  it('código de evento sem o evento não é montado (a Sefin recusaria com E0390)', () => {
    expect(() => gerar(V101, payload())).toThrow(DpsInvalidError)
    expect(() => gerar(V101, payload())).toThrow(/eventos \(item 12\)/)
    expect(() => gerar(V101, payload({ evento: { nome: 'Show' } }))).toThrow(/eventos \(item 12\)/)
  })

  it('fora do item 12, a DPS sai igual à de antes, byte a byte, mesmo com evento no payload', () => {
    const antes = gerar(V101, payload({ codigo_servico_nacional: '171901' })).xml
    expect(antes).not.toContain('<atvEvento>')
    expect(gerar(V101, payload({ codigo_servico_nacional: '171901', evento: EVENTO })).xml).toBe(antes)
  })

  it('o grupo vai entre a obra e o infoCompl (ordem do TCServ)', () => {
    const { xml } = gerar(V101, { ...payload({ evento: EVENTO }), informacoes_complementares: 'Pedido 12' })
    expect(xml).toMatch(/<\/cServ><atvEvento>.*<\/atvEvento><infoCompl>/)
  })

  it('payload do agente leva o evento só quando há', () => {
    const tomador = { documento: '11222333000181', nome: 'Ashland', email: null }
    const lido = lerEvento(EVENTO)
    const evento = lido.ok ? lido.evento : null
    expect(payloadDaNota(tomador, { codigo: '120801', descricao: 'A', evento }, '1.00').servico).toEqual({
      codigo_servico_nacional: '120801',
      descricao: 'A',
      evento: EVENTO,
    })
    expect(payloadDaNota(tomador, { codigo: '171901', descricao: 'A' }, '1.00').servico).not.toHaveProperty('evento')
    expect(evento && grupoEvento(evento)).toContain('<xNome>Casamento Ana e Pedro</xNome>')
  })
})

describe('API /v1/nfse (servico.evento)', () => {
  const corpo = (servico: Record<string, unknown>) => ({
    external_id: 'x-1',
    tomador: { cnpj: '11222333000181', nome: 'Cliente' },
    servico: { codigo_servico_nacional: '120801', descricao: 'Evento', ...servico },
    valor: '100.00',
  })
  it('aceita endereço ou id; recusa incompleto e campo desconhecido', () => {
    const ok = parseNewInvoice(corpo({ evento: { ...EVENTO, cep: '12900-000', data_inicio: '06/12/2026', data_fim: '' } }), now)
    expect(ok.ok && ok.value.servico.evento).toEqual({ nome: 'Casamento Ana e Pedro', inicio: '2026-12-06', fim: '2026-12-06', endereco: { ...ENDERECO, complemento: null } })
    expect(parseNewInvoice(corpo({ evento: { nome: 'Show' } }), now)).toMatchObject({ ok: false, message: expect.stringMatching(/servico\.evento: evento sem data/) })
    expect(parseNewInvoice(corpo({ evento: { ...EVENTO, cidade: 'Atibaia' } }), now)).toMatchObject({ ok: false, code: 'UNKNOWN_FIELD' })
    const sem = parseNewInvoice(corpo({}), now)
    expect(sem.ok && 'evento' in sem.value.servico).toBe(false)
  })
})

describe('conversa: peças sem banco', () => {
  it('a IA lê o evento; só campos conhecidos, e nada escrito vira null', () => {
    expect(validarParsed({ intencao: 'emitir', evento: { nome: 'Show', data_inicio: '05/12', cep: '', extra: 'x' } }).evento).toEqual({ nome: 'Show', data_inicio: '05/12' })
    expect(validarParsed({ intencao: 'emitir', evento: { nome: '', cep: '' } }).evento).toBeNull()
    expect(eventoEscrito('texto')).toBeNull()
  })

  it('juntarEvento soma ao rascunho; o novo vale sobre o antigo', () => {
    expect(juntarEvento({ nome: 'Show', cep: '1' }, { cep: '12900-000', numero: '' })).toEqual({ nome: 'Show', cep: '12900-000' })
    expect(juntarEvento(null, null)).toBeNull()
  })

  it('rascunho: completo vira o evento com a cidade em IBGE; incompleto diz o que falta; cidade homônima pede a UF', () => {
    const completo = eventoDoRascunho({ nome: 'Show', data_inicio: '06/12', ...ENDERECO, cidade: 'Atibaia/SP' }, now)
    expect(completo).toMatchObject({ ok: true, municipio: ATIBAIA, evento: { nome: 'Show', inicio: '2026-12-06' } })
    expect(eventoDoRascunho({ nome: 'Show', ...ENDERECO }, now)).toEqual({ ok: false, faltando: ['a data'], erro: null })
    expect(eventoDoRascunho(null, now)).toMatchObject({ ok: false, erro: null })
    const homonima = eventoDoRascunho({ nome: 'Show', data_inicio: '06/12', ...ENDERECO, cidade: 'Bom Jesus' }, now)
    expect(homonima).toMatchObject({ ok: false, faltando: [] })
    expect(!homonima.ok && homonima.erro).toMatch(/com a UF/)
  })

  it('texto da pergunta e do que falta; resumo com a linha do evento', () => {
    const pergunta = textoDoEventoQueFalta(['o nome do evento', 'a data', 'o CEP', 'a rua', 'o número', 'o bairro'], null, 'Bragança Paulista/SP')
    expect(pergunta).toMatch(/^Este serviço é de eventos, e a Sefin exige os dados do evento na nota\. Nada foi emitido ainda\./)
    expect(pergunta).toContain('e a cidade, se não for Bragança Paulista/SP')
    expect(textoDoEventoQueFalta(['a data'], null, null)).toBe('Para a nota do evento, faltou a data. Me mande o que falta, e eu monto a nota. Ou responda *descartar*.')
    const lido = lerEvento(EVENTO)
    const resumo = textoDoResumo(
      { documento: '11222333000181', nome: 'Ashland', email: null },
      { codigo: '120801', descricao: 'Organização de evento', evento: lido.ok ? lido.evento : null },
      '6000.00',
    )
    expect(resumo).toContain('*Evento:* Casamento Ana e Pedro, 06/12/2026 - Rua das Flores, 120 - Centro, CEP 12900-000\n')
  })
})
