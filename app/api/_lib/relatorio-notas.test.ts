// Tabelas de notas do painel (/v1/fiscal/relatorio): filtros e montagem do .zip (puros) e a rota de ponta a ponta no
// banco local com o papel de produção (`nofiscal_service`), sessão falsa ("Bearer token-<user id>") e renderizadores
// de PDF dublês. Prova: a busca acha por nome, descrição, documento (com ou sem pontuação) e número; o período é em
// dias de São Paulo; só aparecem (e só baixam) notas das empresas da conta; o .zip sai em partes, pasta por CNPJ.
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { allowTestUserToAssume, createEscritorio, dropEscritorio, openRoleDb, type Escritorio } from '../_tests/agente-fixtures.js'
import { openTestDb } from '../_tests/fixtures.js'
import type { SessionVerifier } from './session.js'
import {
  handleRelatorio,
  lerFiltros,
  MAX_IDS_POR_PEDIDO,
  montarParte,
  montarWhere,
  nomesNoZip,
  termosDaBusca,
  type NotaDoZip,
} from './relatorio-notas.js'

const AGORA = new Date('2026-12-01T15:00:00Z') // 12h de 01/12 em São Paulo
const pdfFalso = async (xml: string) => new TextEncoder().encode(`%PDF-falso ${xml.length}`)
const render = { renderDanfse: pdfFalso, renderDanfe: pdfFalso }

describe('filtros (puros)', () => {
  it('sem datas: do dia 1 do mês corrente (São Paulo) até hoje', () => {
    expect(lerFiltros({ tipo: 'nfse' }, AGORA)).toEqual({
      ok: true,
      filtros: { tipo: 'nfse', de: '2026-12-01', ate: '2026-12-01', tenantId: null, situacao: null, busca: '' },
    })
    // 01:00 UTC do dia 1 ainda é 30/11 em São Paulo.
    const r = lerFiltros({ tipo: 'nfe' }, new Date('2026-12-01T01:00:00Z'))
    expect(r.ok && [r.filtros.de, r.filtros.ate]).toEqual(['2026-11-01', '2026-11-30'])
  })

  it('recusa data inválida, período invertido, situação e tipo desconhecidos', () => {
    expect(lerFiltros({ de: '2026-02-30', ate: '2026-03-01' }, AGORA)).toEqual({ ok: false, mensagem: 'Confira as datas do período.' })
    expect(lerFiltros({ de: '2026-11-10', ate: '2026-11-01' }, AGORA)).toEqual({ ok: false, mensagem: 'A data inicial é depois da final.' })
    expect(lerFiltros({ tipo: 'nfse', situacao: 'autorizada' }, AGORA).ok).toBe(false)
    expect(lerFiltros({ tipo: 'nfe', situacao: 'autorizada' }, AGORA).ok).toBe(true)
    expect(lerFiltros({ tipo: 'cte' }, AGORA).ok).toBe(false)
    expect(lerFiltros({ tenant_id: 'abc' }, AGORA).ok).toBe(false)
  })

  it('busca: só números e pontuação procura documento e número; com letras, o texto', () => {
    expect(termosDaBusca('')).toEqual({ texto: null, digitos: null })
    expect(termosDaBusca('12.345.678/0001-95')).toEqual({ texto: null, digitos: '12345678000195' })
    expect(termosDaBusca(' 1467 ')).toEqual({ texto: null, digitos: '1467' })
    expect(termosDaBusca('Padaria São João')).toEqual({ texto: 'Padaria São João', digitos: null })
    expect(termosDaBusca('nota 1467')).toEqual({ texto: 'nota 1467', digitos: '1467' })
  })

  it('o WHERE sempre prende às empresas da conta e escapa os curingas da busca', () => {
    const f = lerFiltros({ tipo: 'nfse', de: '2026-11-01', ate: '2026-11-30', busca: '100%_a', situacao: 'emitida' }, AGORA)
    if (!f.ok) throw new Error('filtros')
    const w = montarWhere(f.filtros, ['e1', 'e2'])
    expect(w.where.startsWith('i.tenant_id = any($1::uuid[])')).toBe(true)
    expect(w.params).toEqual([['e1', 'e2'], '2026-11-01', '2026-11-30', ['issued'], '%100\\%\\_a%', '%100%', '100'])
    // Empresa escolhida: só ela (a rota já conferiu que é da conta).
    expect(montarWhere({ ...f.filtros, tenantId: 'e2' }, ['e1', 'e2']).params[0]).toEqual(['e2'])
    // Totais: sem a situação.
    expect(montarWhere(f.filtros, ['e1'], false).params).not.toContainEqual(['issued'])
  })
})

describe('montagem do .zip (pura)', () => {
  const nota = (over: Partial<NotaDoZip>): NotaDoZip => ({ id: randomUUID(), tipo: 'nfse', cnpj: '11222333000181', numero: '10', xml: '<NFSe>a</NFSe>', cancelada: false, ...over })

  it('pasta por CNPJ, XML e PDF de cada nota; NF-e com DANFE e série no nome quando não é a 1', async () => {
    const notas = [
      nota({ numero: '10' }),
      nota({ numero: '11', cnpj: '44555666000199' }),
      nota({ tipo: 'nfe', numero: '502', serie: 1 }),
      nota({ tipo: 'nfe', numero: '502', serie: 3 }),
    ]
    const p = await montarParte(notas, 'ambos', render)
    expect(p).toMatchObject({ consumidas: 4, notas: 4, falhas: 0 })
    const arquivos = unzipSync(p.zip!)
    expect(Object.keys(arquivos).sort()).toEqual([
      '11222333000181/danfe-502.pdf',
      '11222333000181/danfe-s3-502.pdf',
      '11222333000181/nfe-502.xml',
      '11222333000181/nfe-s3-502.xml',
      '11222333000181/nfse-10.pdf',
      '11222333000181/nfse-10.xml',
      '44555666000199/nfse-11.pdf',
      '44555666000199/nfse-11.xml',
    ])
    expect(strFromU8(arquivos['11222333000181/nfse-10.xml'])).toBe('<NFSe>a</NFSe>')
    expect(strFromU8(arquivos['11222333000181/nfse-10.pdf'])).toMatch(/^%PDF-falso/)
  })

  it('conteúdo: só XML ou só PDF; mesmo número duas vezes não sobrescreve', async () => {
    const notas = [nota({ numero: '7' }), nota({ numero: '7' })]
    expect(Object.keys(unzipSync((await montarParte(notas, 'xml', render)).zip!)).sort()).toEqual(['11222333000181/nfse-7-2.xml', '11222333000181/nfse-7.xml'])
    expect(Object.keys(unzipSync((await montarParte(notas, 'pdf', render)).zip!)).sort()).toEqual(['11222333000181/nfse-7-2.pdf', '11222333000181/nfse-7.pdf'])
  })

  it('para no limite de bytes e diz quantas notas tratou; a primeira entra sempre', async () => {
    const grande = 'x'.repeat(1000)
    const notas = [1, 2, 3, 4, 5].map((n) => nota({ numero: String(n), xml: grande }))
    const p = await montarParte(notas, 'xml', { ...render, maxBytes: 2500 })
    expect(p).toMatchObject({ consumidas: 2, notas: 2 })
    expect(Object.keys(unzipSync(p.zip!)).length).toBe(2)
    expect(await montarParte(notas, 'xml', { ...render, maxBytes: 10 })).toMatchObject({ consumidas: 1, notas: 1 })
  })

  it('para no limite de tempo gerando PDF', async () => {
    let t = 0
    const p = await montarParte([nota({ numero: '1' }), nota({ numero: '2' }), nota({ numero: '3' })], 'pdf', { ...render, maxMs: 100, relogio: () => (t += 60) })
    expect(p.consumidas).toBe(2)
  })

  it('PDF que não gera: o XML vai mesmo assim e a falha é contada; só PDF fica sem arquivo', async () => {
    const quebra = { renderDanfse: async () => { throw new Error('xml estranho') }, renderDanfe: pdfFalso }
    const ambos = await montarParte([nota({ numero: '1' })], 'ambos', quebra)
    expect(ambos).toMatchObject({ consumidas: 1, notas: 1, falhas: 1 })
    expect(Object.keys(unzipSync(ambos.zip!))).toEqual(['11222333000181/nfse-1.xml'])
    expect(await montarParte([nota({ numero: '1' })], 'pdf', quebra)).toEqual({ zip: null, consumidas: 1, notas: 0, falhas: 1 })
  })

  it('nome do arquivo só com letras, números e hífen', () => {
    expect(nomesNoZip({ tipo: 'nfse', numero: '../14', id: 'abc' })).toEqual({ xml: 'nfse-14', pdf: 'nfse-14' })
    expect(nomesNoZip({ tipo: 'nfse', numero: '', id: 'abc' }).xml).toBe('nfse-abc')
  })
})

describe('painel: juntar as partes num .zip só (agentes/fiscal/conta/notas-lista.js)', () => {
  // O arquivo do site é um script de navegador: roda aqui com um `window` de mentira e entrega `contaNotas`.
  const janela: { contaNotas?: { juntarZips: (partes: Uint8Array[]) => Uint8Array[] } } = {}
  new Function('window', readFileSync(new URL('../../../agentes/fiscal/conta/notas-lista.js', import.meta.url), 'utf8'))(janela)
  const juntar = (partes: Uint8Array[]) => {
    const pedacos = janela.contaNotas!.juntarZips(partes)
    const tudo = new Uint8Array(pedacos.reduce((t, p) => t + p.length, 0))
    let pos = 0
    for (const p of pedacos) {
      tudo.set(p, pos)
      pos += p.length
    }
    return tudo
  }
  const nota = (numero: string, cnpj: string, xml: string): NotaDoZip => ({ id: randomUUID(), tipo: 'nfse', cnpj, numero, xml, cancelada: false })

  it('as partes que o servidor monta viram um arquivo com todas as notas, byte a byte', async () => {
    const acentuado = '<NFSe><xNome>Clínica São João & Cia</xNome>' + 'ç'.repeat(3000) + '</NFSe>'
    const p1 = await montarParte([nota('1', '11222333000181', acentuado), nota('2', '11222333000181', '<NFSe>2</NFSe>')], 'ambos', render)
    const p2 = await montarParte([nota('3', '44555666000199', '<NFSe>3</NFSe>')], 'ambos', render)
    const p3 = await montarParte([nota('4', '11222333000181', '<NFSe>4</NFSe>')], 'xml', render)
    const arquivos = unzipSync(juntar([p1.zip!, p2.zip!, p3.zip!]))
    expect(Object.keys(arquivos).sort()).toEqual([
      '11222333000181/nfse-1.pdf',
      '11222333000181/nfse-1.xml',
      '11222333000181/nfse-2.pdf',
      '11222333000181/nfse-2.xml',
      '11222333000181/nfse-4.xml',
      '44555666000199/nfse-3.pdf',
      '44555666000199/nfse-3.xml',
    ])
    // Comprimido (XML) e sem compressão (PDF) saem iguais ao original; o CRC é conferido pelo unzip.
    expect(strFromU8(arquivos['11222333000181/nfse-1.xml'])).toBe(acentuado)
    expect(strFromU8(arquivos['44555666000199/nfse-3.pdf'])).toBe('%PDF-falso 14')
  })

  it('mesmo nome em duas partes: o segundo ganha -2 e nada é sobrescrito', async () => {
    const a = await montarParte([nota('7', '11222333000181', '<NFSe>primeira</NFSe>')], 'xml', render)
    const b = await montarParte([nota('7', '11222333000181', '<NFSe>segunda</NFSe>')], 'xml', render)
    const arquivos = unzipSync(juntar([a.zip!, b.zip!, b.zip!]))
    expect(Object.keys(arquivos).sort()).toEqual(['11222333000181/nfse-7-2.xml', '11222333000181/nfse-7-3.xml', '11222333000181/nfse-7.xml'])
    expect(strFromU8(arquivos['11222333000181/nfse-7.xml'])).toBe('<NFSe>primeira</NFSe>')
    expect(strFromU8(arquivos['11222333000181/nfse-7-2.xml'])).toBe('<NFSe>segunda</NFSe>')
  })

  it('uma parte só e parte que não é .zip', async () => {
    const a = await montarParte([nota('9', '11222333000181', '<NFSe>9</NFSe>')], 'xml', render)
    expect(Object.keys(unzipSync(juntar([a.zip!])))).toEqual(['11222333000181/nfse-9.xml'])
    expect(() => juntar([new Uint8Array(40)])).toThrow('zip sem diretório')
  })
})

// ---------------------------------------------------------------------------------------

const sessions: SessionVerifier = {
  async userIdFrom(request) {
    return /^Bearer token-([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? null
  },
}
const digitos = (n: number) => Array.from(randomBytes(n), (b) => String(b % 10)).join('')

describe('rota /v1/fiscal/relatorio', () => {
  const admin = openTestDb()
  let servico: ReturnType<typeof openRoleDb>
  let esc: Escritorio
  let outro: Escritorio
  const nfse: Record<string, string> = {}
  const nfe: Record<string, string> = {}

  /** NFS-e direto no banco. `em`: instante da emissão. O número da NFS-e fica no XML e na chave (posições 24 a 36). */
  async function criarNfse(nome: string, tenantId: string, d: { em: string; status?: string; tomador: string; documento: string; descricao: string; valor: string; numero: number }) {
    const status = d.status ?? 'issued'
    const comXml = status === 'issued' || status === 'cancelled'
    const chave = comXml ? `3550308` + '2' + '2' + digitos(14) + String(d.numero).padStart(13, '0') + '2611' + digitos(9) + '0' : null
    const { rows } = await admin.db.query<{ id: string }>(
      `insert into nofiscal.fiscal_invoices (tenant_id, external_id, status, payload, dps_serie, dps_numero, chave_acesso, xml_nfse, issued_at, created_at, last_error)
       values ($1, $2, $3, $4, '900', $5, $6, $7, $8, $9, $10) returning id`,
      [
        tenantId,
        `rel-${randomUUID()}`,
        status,
        JSON.stringify({
          tomador: { [d.documento.length === 14 ? 'cnpj' : 'cpf']: d.documento, nome: d.tomador },
          servico: { codigo_servico_nacional: '170201', descricao: d.descricao },
          valor: d.valor,
        }),
        Number(digitos(8)) + 1,
        chave,
        comXml ? `<NFSe><infNFSe Id="NFS${chave}"><nNFSe>${d.numero}</nNFSe><x>${nome}</x></infNFSe></NFSe>` : null,
        comXml ? d.em : null,
        d.em,
        status === 'rejected' ? 'E0001: recusada no teste' : null,
      ],
    )
    nfse[nome] = rows[0].id
  }
  async function criarNfe(nome: string, tenantId: string, d: { em: string; status?: string; destinatario: string; documento: string; produto: string; valor: string; numero: number; serie?: number }) {
    const status = d.status ?? 'authorized'
    const comXml = status !== 'queued' && status !== 'rejected'
    const { rows } = await admin.db.query<{ id: string }>(
      `insert into nofiscal.fiscal_nfe (tenant_id, external_id, origem, status, ambiente, payload, serie, numero, valor_total,
                                        destinatario_documento, destinatario_nome, chave, xml_assinado, xml_proc, authorized_at, created_at)
       values ($1, $2, 'painel', $3, 'homologacao', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
      [
        tenantId,
        `rel-${randomUUID()}`,
        status,
        JSON.stringify({ naturezaOperacao: 'Venda de mercadoria', itens: [{ descricao: d.produto, quantidade: 1 }] }),
        d.serie ?? 1,
        d.numero,
        d.valor,
        d.documento,
        d.destinatario,
        comXml ? digitos(44) : null,
        comXml ? '<NFe/>' : null,
        comXml ? `<nfeProc><x>${nome}</x></nfeProc>` : null,
        comXml ? d.em : null,
        d.em,
      ],
    )
    nfe[nome] = rows[0].id
  }

  beforeAll(async () => {
    await allowTestUserToAssume(admin.db, 'nofiscal_service')
    servico = openRoleDb('nofiscal_service')
    esc = await createEscritorio(admin.db, { empresas: [{ razaoSocial: 'Padaria Pão Quente Ltda' }, { razaoSocial: 'Oficina Dois Irmãos ME' }] })
    outro = await createEscritorio(admin.db, { empresas: [{ razaoSocial: 'Empresa de Outro Escritório' }] })
    const [padaria, oficina] = esc.empresas
    await criarNfse('honorarios', padaria.id, { em: '2026-11-10T15:00:00Z', tomador: 'Clínica São João Ltda', documento: '11222333000181', descricao: 'Honorários contábeis de outubro', valor: '850.00', numero: 1467 })
    await criarNfse('consultoria', padaria.id, { em: '2026-11-12T15:00:00Z', tomador: 'Maria da Silva', documento: '52998224725', descricao: 'Consultoria financeira', valor: '1200.50', numero: 1468 })
    // 23:30 de 20/11 em São Paulo = 02:30 UTC de 21/11.
    await criarNfse('noite', oficina.id, { em: '2026-11-21T02:30:00Z', tomador: 'Transportes Aurora S.A.', documento: '44555666000199', descricao: 'Revisão de frota', valor: '300.00', numero: 22 })
    await criarNfse('recusada', oficina.id, { em: '2026-11-22T15:00:00Z', status: 'rejected', tomador: 'Transportes Aurora S.A.', documento: '44555666000199', descricao: 'Troca de óleo', valor: '90.00', numero: 23 })
    await criarNfse('cancelada', oficina.id, { em: '2026-11-25T15:00:00Z', status: 'cancelled', tomador: 'João Pereira', documento: '39053344705', descricao: 'Alinhamento', valor: '150.00', numero: 24 })
    await criarNfse('alheia', outro.empresas[0].id, { em: '2026-11-10T15:00:00Z', tomador: 'Clínica São João Ltda', documento: '11222333000181', descricao: 'Honorários contábeis de outubro', valor: '999.00', numero: 1467 })
    await criarNfe('venda', padaria.id, { em: '2026-11-15T15:00:00Z', destinatario: 'Mercado Bom Preço Ltda', documento: '11444777000161', produto: 'Pão francês congelado', valor: '1163.75', numero: 501 })
    await criarNfe('serie3', padaria.id, { em: '2026-11-16T15:00:00Z', destinatario: 'Restaurante Sabor & Arte', documento: '52998224725', produto: 'Bolo de fubá', valor: '80.00', numero: 501, serie: 3 })
    await criarNfe('rejeitada', padaria.id, { em: '2026-11-17T15:00:00Z', status: 'rejected', destinatario: 'Mercado Bom Preço Ltda', documento: '11444777000161', produto: 'Pão de queijo', valor: '50.00', numero: 502 })
    await criarNfe('alheia', outro.empresas[0].id, { em: '2026-11-15T15:00:00Z', destinatario: 'Mercado Bom Preço Ltda', documento: '11444777000161', produto: 'Pão francês congelado', valor: '10.00', numero: 501 })
  })

  afterAll(async () => {
    for (const e of [esc, outro]) {
      for (const t of [e.mae.tenant, ...e.empresas]) await admin.db.query('delete from nofiscal.fiscal_nfe where tenant_id = $1', [t.id])
      await dropEscritorio(admin.db, e)
    }
    await servico.pool.end()
    await admin.pool.end()
  })

  const NOVEMBRO = { de: '2026-11-01', ate: '2026-11-30' }
  async function chamar(userId: string | null, corpo: Record<string, unknown> | null, query = '', limites: { maxBytesDaParte?: number } = {}) {
    const headers: Record<string, string> = {}
    if (userId) headers.authorization = `Bearer token-${userId}`
    if (corpo) headers['content-type'] = 'application/json'
    return handleRelatorio(
      new Request(`https://app.notechstack.com.br/api/v1/fiscal/relatorio/${query}`, { method: corpo ? 'POST' : 'GET', headers, body: corpo ? JSON.stringify(corpo) : undefined }),
      { db: servico.db, sessions, now: () => AGORA, ...render, ...limites },
    )
  }
  type Lista = { total: number; com_arquivo: number; totais: Record<string, unknown>; notas: { invoice_id?: string; nfe_id?: string; numero: string | number; tem_xml?: boolean; tem_arquivo?: boolean; empresa: { cnpj: string } }[] }
  async function listar(filtros: Record<string, unknown>, quem = esc.mae.ownerUserId): Promise<Lista> {
    const r = await chamar(quem, { acao: 'listar', tipo: 'nfse', ...NOVEMBRO, ...filtros })
    expect(r.status).toBe(200)
    return (await r.json()) as Lista
  }
  const nomes = (l: Lista, mapa: Record<string, string>) => l.notas.map((n) => Object.keys(mapa).find((k) => mapa[k] === (n.invoice_id ?? n.nfe_id))).sort()

  it('sem login 401; só POST e GET', async () => {
    expect((await chamar(null, { acao: 'listar' })).status).toBe(401)
    expect((await chamar(esc.mae.ownerUserId, { acao: 'apagar' })).status).toBe(422)
  })

  it('lista o período com as notas das empresas da conta, mais nova primeiro, e os totais', async () => {
    const l = await listar({})
    expect(l.notas.map((n) => n.invoice_id)).toEqual([nfse.cancelada, nfse.recusada, nfse.noite, nfse.consultoria, nfse.honorarios])
    expect(l.total).toBe(5)
    expect(l.totais).toEqual({ emitidas: 3, valor_emitido: '2350.50', recusadas: 1, na_fila: 0, canceladas: 1 })
    expect(l.com_arquivo).toBe(4)
    // O número é o da NFS-e (do XML); a recusada, sem XML, mostra o da DPS e não tem arquivo.
    expect(l.notas[4]).toMatchObject({ numero: '1467', tem_pdf: true, tem_xml: true, tomador: { nome: 'Clínica São João Ltda', documento: '11222333000181' } })
    expect(l.notas[1]).toMatchObject({ tem_pdf: false, tem_xml: false, motivo: 'E0001: recusada no teste' })
  })

  it('busca: nome sem acento e sem maiúscula, descrição, CNPJ/CPF com e sem pontuação, número da nota, empresa', async () => {
    expect(nomes(await listar({ busca: 'clinica sao joao' }), nfse)).toEqual(['honorarios'])
    expect(nomes(await listar({ busca: 'HONORÁRIOS' }), nfse)).toEqual(['honorarios'])
    expect(nomes(await listar({ busca: 'revisao de frota' }), nfse)).toEqual(['noite'])
    expect(nomes(await listar({ busca: '11.222.333/0001-81' }), nfse)).toEqual(['honorarios'])
    expect(nomes(await listar({ busca: '11222333000181' }), nfse)).toEqual(['honorarios'])
    expect(nomes(await listar({ busca: '529.982.247-25' }), nfse)).toEqual(['consultoria'])
    expect(nomes(await listar({ busca: '445556' }), nfse)).toEqual(['noite', 'recusada'])
    expect(nomes(await listar({ busca: '1467' }), nfse)).toEqual(['honorarios'])
    expect(nomes(await listar({ busca: 'oficina dois' }), nfse)).toEqual(['cancelada', 'noite', 'recusada'])
    expect(nomes(await listar({ busca: esc.empresas[0].cnpj }), nfse)).toEqual(['consultoria', 'honorarios'])
    expect((await listar({ busca: 'nada que exista' })).total).toBe(0)
    // Curinga digitado não vira curinga.
    expect((await listar({ busca: '%' })).total).toBe(0)
  })

  it('período em dias de São Paulo, empresa, situação e paginação', async () => {
    // A nota das 23:30 do dia 20 (02:30 UTC do dia 21) é do dia 20.
    expect(nomes(await listar({ de: '2026-11-20', ate: '2026-11-20' }), nfse)).toEqual(['noite'])
    expect(nomes(await listar({ de: '2026-11-21', ate: '2026-11-21' }), nfse)).toEqual([])
    expect(nomes(await listar({ de: '2026-11-10', ate: '2026-11-12' }), nfse)).toEqual(['consultoria', 'honorarios'])
    expect(nomes(await listar({ tenant_id: esc.empresas[1].id }), nfse)).toEqual(['cancelada', 'noite', 'recusada'])
    expect(nomes(await listar({ situacao: 'recusada' }), nfse)).toEqual(['recusada'])
    expect(nomes(await listar({ situacao: 'cancelada' }), nfse)).toEqual(['cancelada'])
    // Os totais não mudam com a situação escolhida; o que dá para baixar segue o filtro inteiro.
    expect(await listar({ situacao: 'recusada' })).toMatchObject({ totais: { emitidas: 3, recusadas: 1 }, total: 1, com_arquivo: 0 })
    const p2 = await listar({ por_pagina: 2, pagina: 2 })
    expect(p2.total).toBe(5)
    expect(p2.notas.map((n) => n.invoice_id)).toEqual([nfse.noite, nfse.consultoria])
    expect((await chamar(esc.mae.ownerUserId, { acao: 'listar', de: '2026-11-30', ate: '2026-11-01' })).status).toBe(422)
  })

  it('outra conta não vê nem baixa: lista sem a nota, empresa alheia 404, XML 404, lote 404', async () => {
    // A nota alheia tem o mesmo tomador, a mesma descrição e o mesmo número: nunca aparece na conta.
    expect((await listar({ busca: '1467' })).notas.map((n) => n.invoice_id)).toEqual([nfse.honorarios])
    expect(nomes(await listar({}, outro.mae.ownerUserId), nfse)).toEqual(['alheia'])
    expect((await chamar(esc.mae.ownerUserId, { acao: 'listar', ...NOVEMBRO, tenant_id: outro.empresas[0].id })).status).toBe(404)
    expect((await chamar(esc.mae.ownerUserId, { acao: 'ids', ...NOVEMBRO, tenant_id: outro.empresas[0].id })).status).toBe(404)
    expect((await chamar(outro.mae.ownerUserId, null, `?baixar=xml&invoice_id=${nfse.honorarios}`)).status).toBe(404)
    expect((await chamar(esc.mae.ownerUserId, null, `?baixar=xml&invoice_id=${nfse.alheia}`)).status).toBe(404)
    expect((await chamar(outro.mae.ownerUserId, { acao: 'lote', tipo: 'nfse', conteudo: 'xml', ids: [nfse.honorarios, nfse.noite] })).status).toBe(404)
    expect((await chamar(outro.mae.ownerUserId, { acao: 'lote', tipo: 'nfe', conteudo: 'ambos', ids: [nfe.venda] })).status).toBe(404)
    // Lista misturada: só as da conta entram no .zip, e a alheia é pulada sem aviso.
    const misto = await chamar(esc.mae.ownerUserId, { acao: 'lote', tipo: 'nfse', conteudo: 'xml', ids: [nfse.alheia, nfse.honorarios] })
    expect(misto.status).toBe(200)
    expect(misto.headers.get('x-lote-consumidos')).toBe('2')
    const arquivos = unzipSync(new Uint8Array(await misto.arrayBuffer()))
    expect(Object.keys(arquivos)).toEqual([`${esc.empresas[0].cnpj}/nfse-1467.xml`])
    expect(strFromU8(arquivos[`${esc.empresas[0].cnpj}/nfse-1467.xml`])).toContain('<x>honorarios</x>')
  })

  it('XML da NFS-e de uma nota; nota sem NFS-e é 404', async () => {
    const r = await chamar(esc.mae.ownerUserId, null, `?baixar=xml&invoice_id=${nfse.honorarios}`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/xml; charset=utf-8')
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="nfse-1467.xml"')
    expect(await r.text()).toContain('<nNFSe>1467</nNFSe>')
    expect((await chamar(esc.mae.ownerUserId, null, `?baixar=xml&invoice_id=${nfse.recusada}`)).status).toBe(404)
    expect((await chamar(esc.mae.ownerUserId, null, '?baixar=xml&invoice_id=abc')).status).toBe(404)
  })

  it('ids do filtro: só notas com arquivo; o lote sai em partes até acabar, pasta por CNPJ', async () => {
    const r = await chamar(esc.mae.ownerUserId, { acao: 'ids', tipo: 'nfse', ...NOVEMBRO })
    const { ids, acima_do_limite } = (await r.json()) as { ids: string[]; acima_do_limite: boolean }
    expect(acima_do_limite).toBe(false)
    expect(ids).toEqual([nfse.cancelada, nfse.noite, nfse.consultoria, nfse.honorarios])
    expect(((await (await chamar(esc.mae.ownerUserId, { acao: 'ids', tipo: 'nfse', ...NOVEMBRO, busca: 'aurora' })).json()) as { ids: string[] }).ids).toEqual([nfse.noite])

    // Limite pequeno: cada parte leva duas notas (XML + PDF falso).
    let resto = ids
    const nomesNoZip: string[] = []
    let partes = 0
    while (resto.length) {
      const parte = await chamar(esc.mae.ownerUserId, { acao: 'lote', tipo: 'nfse', conteudo: 'ambos', ids: resto }, '', { maxBytesDaParte: 250 })
      expect(parte.status).toBe(200)
      expect(parte.headers.get('content-type')).toBe('application/zip')
      const consumidos = Number(parte.headers.get('x-lote-consumidos'))
      expect(consumidos).toBeGreaterThan(0)
      nomesNoZip.push(...Object.keys(unzipSync(new Uint8Array(await parte.arrayBuffer()))))
      resto = resto.slice(consumidos)
      partes++
    }
    expect(partes).toBeGreaterThan(1)
    const [padaria, oficina] = esc.empresas.map((e) => e.cnpj)
    expect(nomesNoZip.sort()).toEqual(
      [`${oficina}/nfse-24`, `${oficina}/nfse-22`, `${padaria}/nfse-1468`, `${padaria}/nfse-1467`].flatMap((n) => [`${n}.pdf`, `${n}.xml`]).sort(),
    )
  })

  it('lote recusa pedido malformado', async () => {
    const lote = (extra: Record<string, unknown>) => chamar(esc.mae.ownerUserId, { acao: 'lote', tipo: 'nfse', conteudo: 'xml', ids: [nfse.honorarios], ...extra })
    expect((await lote({ conteudo: 'tudo' })).status).toBe(422)
    expect((await lote({ ids: [] })).status).toBe(422)
    expect((await lote({ ids: ['abc'] })).status).toBe(422)
    expect((await lote({ ids: Array.from({ length: MAX_IDS_POR_PEDIDO + 1 }, () => randomUUID()) })).status).toBe(422)
    expect((await lote({ tipo: 'cte' })).status).toBe(422)
    // Nota sem arquivo (recusada) sozinha: nada para baixar.
    expect((await lote({ ids: [nfse.recusada] })).status).toBe(404)
  })

  it('NF-e: lista com a empresa, busca por destinatário, produto, documento e número, e lote com DANFE e XML', async () => {
    const nfes = async (filtros: Record<string, unknown>) => {
      const r = await chamar(esc.mae.ownerUserId, { acao: 'listar', tipo: 'nfe', ...NOVEMBRO, ...filtros })
      expect(r.status).toBe(200)
      return (await r.json()) as Lista
    }
    const tudo = await nfes({})
    expect(tudo.notas.map((n) => n.nfe_id)).toEqual([nfe.rejeitada, nfe.serie3, nfe.venda])
    expect(tudo.totais).toEqual({ autorizadas: 2, valor_autorizado: '1243.75', rejeitadas: 1, na_fila: 0, canceladas: 0 })
    expect(tudo.com_arquivo).toBe(2)
    expect(tudo.notas[2]).toMatchObject({ numero: 501, serie: 1, status: 'authorized', tem_arquivo: true, destinatario: 'Mercado Bom Preço Ltda', empresa: { cnpj: esc.empresas[0].cnpj, razao_social: 'Padaria Pão Quente Ltda' } })
    expect(tudo.notas[0]).toMatchObject({ status: 'rejected', tem_arquivo: false })
    expect(nomes(await nfes({ busca: 'bom preco' }), nfe)).toEqual(['rejeitada', 'venda'])
    expect(nomes(await nfes({ busca: 'bolo de fuba' }), nfe)).toEqual(['serie3'])
    expect(nomes(await nfes({ busca: '11.444.777/0001-61' }), nfe)).toEqual(['rejeitada', 'venda'])
    expect(nomes(await nfes({ busca: '501' }), nfe)).toEqual(['serie3', 'venda'])
    expect(nomes(await nfes({ situacao: 'rejeitada' }), nfe)).toEqual(['rejeitada'])
    expect(nomes(await nfes({ de: '2026-11-16', ate: '2026-11-16' }), nfe)).toEqual(['serie3'])

    const { ids } = (await (await chamar(esc.mae.ownerUserId, { acao: 'ids', tipo: 'nfe', ...NOVEMBRO })).json()) as { ids: string[] }
    expect(ids).toEqual([nfe.serie3, nfe.venda])
    const zip = await chamar(esc.mae.ownerUserId, { acao: 'lote', tipo: 'nfe', conteudo: 'ambos', ids })
    expect(zip.headers.get('x-lote-consumidos')).toBe('2')
    const padaria = esc.empresas[0].cnpj
    const arquivos = unzipSync(new Uint8Array(await zip.arrayBuffer()))
    expect(Object.keys(arquivos).sort()).toEqual([`${padaria}/danfe-501.pdf`, `${padaria}/danfe-s3-501.pdf`, `${padaria}/nfe-501.xml`, `${padaria}/nfe-s3-501.xml`])
    expect(strFromU8(arquivos[`${padaria}/nfe-501.xml`])).toBe('<nfeProc><x>venda</x></nfeProc>')
  })
})
