// Exportação de serviço nos canais (30/11/2026): o corpo da API (`POST /v1/nfse`), o formulário do painel e a planilha
// levam ao mesmo payload, que vira uma DPS de exportação válida no XSD do release 2 (o leiaute da homologação). A nota
// de antes, sem os campos novos, sai com o mesmo payload de sempre.
import { describe, expect, it } from 'vitest'
import { AGORA_GOLDEN, tenantGolden } from '../_tests/dps-golden-casos.js'
import { errosXsd } from '../_tests/xsd.js'
import { CAMPOS, interpretarGrade, motivoDoProblema, validarLinhas, type ContextoDoLote, type Empresa } from './agente/lote.js'
import { payloadDaNota } from './agente/notas.js'
import { buildDps } from './dps-builder.js'
import { lerPedido } from './painel-emissao.js'
import { parseNewInvoice } from './validation.js'

const dps = (payload: unknown) =>
  buildDps({ tenant: tenantGolden(), serie: '1', numero: 3, payload, now: AGORA_GOLDEN, opcoes: { leiaute: 'nt009r2', ibscbs: false } }).xml

const ENDERECO = { pais: 'US', codigo_postal: '10001', cidade: 'New York', estado: 'NY', logradouro: 'Fifth Avenue', numero: '350', bairro: 'Manhattan' }

describe('API: corpo do POST /v1/nfse', () => {
  const corpo = (extra: Record<string, unknown> = {}) => ({
    external_id: 'exp-1',
    tomador: { nif: '98-7654321', nome: 'Acme Inc.', email: 'ap@acme.com', endereco_exterior: ENDERECO },
    servico: { codigo_servico_nacional: '010101', descricao: 'Software', nbs: '1.1502.10.00', exportacao: { modo_prestacao: '1', moeda: 'USD', valor_moeda: '2000' } },
    valor: '10000.00',
    ...extra,
  })

  it('aceita o tomador do exterior e a exportação', () => {
    const r = parseNewInvoice(corpo())
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.tomador?.exterior?.endereco.pais).toBe('US')
    expect(r.value.tomador?.email).toBe('ap@acme.com')
    expect(r.value.servico.exportacao?.moeda).toBe('220')
    expect(r.value.servico.exportacao?.valor_moeda).toBe('2000.00')
  })

  it('campo desconhecido dentro de exportacao e endereco_exterior é recusado', () => {
    const c = corpo()
    expect(parseNewInvoice({ ...c, servico: { ...c.servico, exportacao: { ...c.servico.exportacao, cambio: 5 } } })).toMatchObject({ ok: false, code: 'UNKNOWN_FIELD', message: 'campo não aceito: servico.exportacao.cambio' })
    expect(parseNewInvoice({ ...c, tomador: { ...c.tomador, endereco_exterior: { ...ENDERECO, zip: '1' } } })).toMatchObject({ code: 'UNKNOWN_FIELD' })
  })

  it('um sem o outro é recusado', () => {
    const c = corpo()
    expect(parseNewInvoice({ ...c, servico: { ...c.servico, exportacao: undefined } })).toMatchObject({ ok: false, message: expect.stringMatching(/só na nota de exportação/) })
    expect(parseNewInvoice({ ...c, tomador: { cnpj: '11222333000181', nome: 'Cliente' } })).toMatchObject({ ok: false, message: expect.stringMatching(/exige o tomador do exterior/) })
    expect(parseNewInvoice({ ...c, tomador: { ...c.tomador, endereco_exterior: { ...ENDERECO, pais: 'BR' } } })).toMatchObject({ ok: false })
  })

  it('o payload montado pela rota (payloadDaNota) vira DPS válida', async () => {
    const r = parseNewInvoice(corpo())
    if (!r.ok || !r.value.tomador) throw new Error('corpo recusado')
    const base = payloadDaNota(r.value.tomador, { codigo: '010101', descricao: 'Software', exportacao: r.value.servico.exportacao ?? null }, r.value.valor, {})
    const payload = { ...base, servico: { ...base.servico, nbs: r.value.servico.nbs } }
    expect((payload as { tomador?: unknown }).tomador).toEqual({ nif: '98-7654321', nome: 'Acme Inc.', email: 'ap@acme.com', endereco_exterior: ENDERECO })
    expect(await errosXsd(dps(payload), 'producao-restrita-20261124')).toEqual([])
  })

  it('o corpo de antes continua igual', () => {
    const antes = { external_id: 'x', tomador: { cpf: '52998224725', nome: 'Maria' }, servico: { codigo_servico_nacional: '040101', descricao: 'Consulta' }, valor: '100' }
    const r = parseNewInvoice(antes)
    expect(r).toEqual({ ok: true, value: { external_id: 'x', cnpj_prestador: null, tomador: { documento: '52998224725', nome: 'Maria', email: null }, servico: { codigo: '040101', descricao: 'Consulta' }, valor: '100.00' } })
    expect(payloadDaNota({ documento: '52998224725', nome: 'Maria', email: null }, { codigo: '040101', descricao: 'Consulta' }, '100.00')).toEqual({
      tomador: { cpf: '52998224725', nome: 'Maria' },
      servico: { codigo_servico_nacional: '040101', descricao: 'Consulta' },
      valor: '100.00',
    })
  })
})

describe('painel: nota avulsa com cliente no exterior', () => {
  const empresa = { codigo_servico_nacional: '010101', codigo_municipio_ibge: '3550308', cnpj: '56210013000140' }
  const form = (extra: Record<string, unknown> = {}) => ({
    tenant_id: '11111111-1111-4111-8111-111111111111',
    tomador_exterior: true,
    nome: 'Acme Inc.',
    email: '',
    valor: '10.000,00',
    codigo: '',
    descricao: 'Desenvolvimento de software',
    ext_nif: '98-7654321',
    ext_pais: 'us',
    ext_codigo_postal: '10001',
    ext_cidade: 'New York',
    ext_estado: 'NY',
    ext_logradouro: 'Fifth Avenue',
    ext_numero: '350',
    ext_bairro: 'Manhattan',
    exp_modo_prestacao: '1',
    exp_moeda: '220',
    exp_valor_moeda: '2.000,00',
    exp_vinculo: '0',
    nbs: '1.1502.10.00',
    ...extra,
  })

  it('lê o tomador, a exportação e a NBS', () => {
    const r = lerPedido(form(), empresa)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pedido.exterior?.endereco.pais).toBe('US')
    expect(r.pedido.exportacao).toMatchObject({ modo_prestacao: '1', moeda: '220', valor_moeda: '2000.00' })
    expect(r.pedido.nbs).toBe('115021000')
    expect(r.pedido.documento).toBe('')
    expect(r.pedido.retencao).toBeUndefined()
  })

  it('recusas: sem NIF nem motivo, retenção, endereço no Brasil junto, código com ISS no local', () => {
    expect(lerPedido(form({ ext_nif: '' }), empresa)).toMatchObject({ ok: false, campo: 'exterior' })
    expect(lerPedido(form({ ext_nif: '', ext_motivo_sem_nif: '1' }), empresa).ok).toBe(true)
    expect(lerPedido(form({ retem_iss: true }), empresa)).toMatchObject({ ok: false, campo: 'retencao' })
    expect(lerPedido(form({ tomador_cep: '13015100', tomador_logradouro: 'Rua X', tomador_bairro: 'Centro', tomador_municipio: 'Campinas/SP' }), empresa)).toMatchObject({ ok: false, campo: 'endereco' })
    expect(lerPedido(form({ codigo: '030401' }), empresa)).toMatchObject({ ok: false, campo: 'codigo' })
    expect(lerPedido(form({ tomador_nao_informado: true }), empresa)).toMatchObject({ ok: false, campo: 'exterior' })
    expect(lerPedido(form({ tomador_exterior: false, documento: '52998224725' }), empresa)).toMatchObject({ ok: false, campo: 'exterior' })
  })

  it('o formulário de antes não muda', () => {
    const r = lerPedido({ tenant_id: '11111111-1111-4111-8111-111111111111', documento: '529.982.247-25', nome: 'Maria', valor: '100', codigo: '' }, empresa)
    expect(r.ok && r.pedido.exterior).toBeFalsy()
    expect(r.ok && 'exportacao' in r.pedido).toBe(false)
  })
})

describe('planilha: linhas de exportação', () => {
  const EMPRESA: Empresa = {
    id: 'e1',
    cnpj: '56210013000140',
    razao_social: 'Software House',
    active: true,
    codigo_servico_nacional: '010101',
    codigo_municipio_ibge: '3550308',
    regime: 'simples',
    // ISS retido no padrão da empresa: não vale na exportação.
    retencao: { retem_iss: true, aliquota_iss: '2.00', retem_inss: false, inss_percentual: null },
  }
  const contexto = (): ContextoDoLote => ({ empresas: [EMPRESA], bloqueios: new Map([['e1', null]]), modelos: new Map(), jaEmitidas: new Set() })
  const CAB = [
    'cpf_cnpj_tomador', 'nome_tomador', 'valor', 'nif_tomador', 'motivo_sem_nif', 'pais_tomador', 'tomador_codigo_postal', 'tomador_cidade', 'tomador_estado',
    'tomador_logradouro', 'tomador_numero', 'tomador_bairro', 'exportacao_modo', 'exportacao_moeda', 'exportacao_valor_moeda', 'nbs', 'iss_retido',
  ]
  const linha = (o: Partial<Record<(typeof CAB)[number], string>> = {}) => {
    const base: Record<string, string> = {
      cpf_cnpj_tomador: '', nome_tomador: 'Acme Inc.', valor: '10.000,00', nif_tomador: '98-7654321', motivo_sem_nif: '', pais_tomador: 'US',
      tomador_codigo_postal: '10001', tomador_cidade: 'New York', tomador_estado: 'NY', tomador_logradouro: 'Fifth Avenue', tomador_numero: '350',
      tomador_bairro: 'Manhattan', exportacao_modo: '1', exportacao_moeda: 'USD', exportacao_valor_moeda: '2.000,00', nbs: '1.1502.10.00', iss_retido: '',
      ...o,
    }
    return CAB.map((c) => base[c])
  }
  const itens = (linhas: string[][]) => {
    const p = interpretarGrade([CAB, ...linhas], { prestadorObrigatorio: false })
    if (!p.ok) throw new Error(JSON.stringify(p))
    return validarLinhas(p.linhas, contexto())
  }

  it('as colunas novas são conhecidas', () => {
    for (const c of CAB) expect(CAMPOS).toContain(c)
  })

  it('linha de exportação vira payload de exportação, sem a retenção padrão da empresa, e DPS válida', async () => {
    const [i] = itens([linha()])
    expect(i.problema).toBeNull()
    const p = i.payload as { tomador: Record<string, unknown>; servico: Record<string, unknown>; retencao?: unknown }
    expect(p.tomador).toMatchObject({ nif: '98-7654321', nome: 'Acme Inc.', endereco_exterior: { pais: 'US', cidade: 'New York' } })
    expect(p.servico).toMatchObject({ nbs: '115021000', exportacao: { modo_prestacao: '1', moeda: '220', valor_moeda: '2000.00' } })
    expect(p.retencao).toBeUndefined()
    expect(await errosXsd(dps(p), 'producao-restrita-20261124')).toEqual([])
  })

  it('recusas por linha', () => {
    const [comCpf, semEndereco, comRetencao, semModo, nbsInvalida, primeira, repetida] = itens([
      linha({ cpf_cnpj_tomador: '52998224725' }),
      linha({ tomador_codigo_postal: '' }),
      linha({ iss_retido: 'sim' }),
      linha({ exportacao_modo: '' }),
      linha({ nbs: '123' }),
      linha(),
      linha(),
    ])
    expect(comCpf.problema).toBe('EXTERIOR_COM_DOCUMENTO')
    expect(semEndereco.problema).toBe('EXTERIOR_INVALIDO')
    expect(comRetencao.problema).toBe('EXPORTACAO_COM_RETENCAO')
    expect(semModo.problema).toBe('EXPORTACAO_INVALIDA')
    expect(nbsInvalida.problema).toBe('EXPORTACAO_SEM_NBS')
    expect(primeira.problema).toBeNull()
    // Mesmo NIF, valor e código: repetida.
    expect(repetida.problema).toBe('LINHA_REPETIDA')
    for (const codigo of ['EXTERIOR_COM_DOCUMENTO', 'EXTERIOR_INVALIDO', 'EXPORTACAO_COM_RETENCAO', 'EXPORTACAO_INVALIDA', 'EXPORTACAO_SEM_NBS', 'EXPORTACAO_ISS_NO_LOCAL']) {
      expect(motivoDoProblema(codigo)).not.toMatch(/emissão bloqueada/)
    }
  })

  it('linha nacional na mesma planilha segue como antes (com a retenção padrão)', () => {
    const [i] = itens([linha({ cpf_cnpj_tomador: '11222333000181', nome_tomador: 'Cliente SA', nif_tomador: '', pais_tomador: '', exportacao_modo: '', exportacao_moeda: '', exportacao_valor_moeda: '', nbs: '', tomador_codigo_postal: '', tomador_cidade: '', tomador_estado: '', tomador_logradouro: '', tomador_numero: '', tomador_bairro: '' })])
    expect(i.problema).toBeNull()
    expect(i.payload).toMatchObject({ tomador: { cnpj: '11222333000181' }, retencao: { iss: { aliquota: '2.00' } } })
    expect((i.payload as { servico: Record<string, unknown> }).servico).not.toHaveProperty('exportacao')
  })
})
