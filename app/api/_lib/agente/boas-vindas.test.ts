// Ativação e boas-vindas no WhatsApp. Checks C26 a C34 de .checks/agente-fiscal-v2.md. O código
// sob teste conecta como `nofiscal_service`; WhatsApp, intérprete, catálogo e CNPJ são dublês.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  allowTestUserToAssume,
  assinarTenant,
  canaisDouble,
  createSelfServiceTenant,
  criarModelo,
  dropSelfServiceTenant,
  interpreteDouble,
  LINKS_DE_TESTE,
  mensagemDeArquivo,
  mensagemDeTexto,
  openRoleDb,
  randomPhone,
  type SelfServiceTenant,
  ehPerguntaDeInfo,
} from '../../_tests/agente-fixtures.js'
import { openTestDb } from '../../_tests/fixtures.js'
import { gerarCodigoDeAtivacao, mensagemDeAtivacao } from './ativacao.js'
import type { CatalogoDeServicos } from './catalogo-servicos.js'
import { processarMensagem, semAssinaturaDeAtendente, type ConversaDeps } from './conversa.js'
import type { Parsed } from './interprete.js'
import { tarefasDoAgente } from './tarefas.js'

const admin = openTestDb()
const servico = openRoleDb('nofiscal_service')
const tenants: SelfServiceTenant[] = []

const DESCRICAO = 'Serviço de teste da lista nacional'
const catalogo: CatalogoDeServicos = {
  async descricao(codigo) {
    return codigo === '010701' ? DESCRICAO : null
  },
}
const RAZAO = 'EMPRESA BOAS VINDAS LTDA'
const PERGUNTA_1 = `Sua empresa: ${RAZAO}, serviço 01.07.01 (${DESCRICAO}), 0 clientes importados. Está tudo certo?`

beforeAll(async () => {
  await allowTestUserToAssume(admin.db, 'nofiscal_service')
})

afterAll(async () => {
  for (const s of tenants) await dropSelfServiceTenant(admin.db, s)
  await servico.pool.end()
  await admin.pool.end()
})

async function novoTenant(opcoes: { ativado?: boolean; onboardingEtapa?: string; pagoEm?: Date } = {}) {
  const s = await createSelfServiceTenant(admin.db, {
    ativado: opcoes.ativado ?? false,
    onboardingEtapa: opcoes.onboardingEtapa ?? 'ativacao',
    pagoEm: opcoes.pagoEm ?? new Date(Date.now() - 2 * 3600_000),
    razaoSocial: RAZAO,
  })
  tenants.push(s)
  return s
}

function conversa(respostas: Record<string, Partial<Parsed>> = {}, now: () => Date = () => new Date()) {
  const canais = canaisDouble()
  const ia = interpreteDouble(respostas)
  const deps: ConversaDeps = {
    db: servico.db,
    whatsapp: canais.whatsapp,
    interprete: ia.interprete,
    links: LINKS_DE_TESTE,
    catalogo,
    consultaCnpj: { razaoSocial: async () => 'TOMADOR PJ LTDA' },
    now,
  }
  const enviar = async (de: string, texto: string) => {
    await processarMensagem(deps, mensagemDeTexto(de, texto))
    return canais.whatsapps.filter((m) => m.para === de && !ehPerguntaDeInfo(m.texto)).at(-1)?.texto ?? ''
  }
  return { deps, canais, ia, enviar }
}

async function codigoPara(s: SelfServiceTenant): Promise<string> {
  const r = await gerarCodigoDeAtivacao({ db: servico.db, numeroDoAgente: '5511900000001' }, { userId: s.ownerUserId, tenantId: s.tenant.id })
  if (!r.ok) throw new Error(`código não gerado: ${r.erro}`)
  return r.codigo
}

async function estadoDe(s: SelfServiceTenant) {
  const { rows } = await admin.db.query<{
    conta: Date | null
    telefone: Date | null
    etapa: string
    consumidos: number
    pendentes: number
  }>(
    `select a.phone_verified_at as conta,
            (select p.verified_at from nofiscal.fiscal_phones p where p.tenant_id = t.id and p.role = 'owner') as telefone,
            t.onboarding_etapa as etapa,
            (select count(*)::int from nofiscal.fiscal_verification_codes c
              where c.user_id = a.user_id and c.purpose = 'whatsapp_activation' and c.consumed_at is not null) as consumidos,
            (select count(*)::int from nofiscal.fiscal_verification_codes c
              where c.user_id = a.user_id and c.purpose = 'whatsapp_activation' and c.consumed_at is null) as pendentes
       from nofiscal.fiscal_tenants t join nofiscal.fiscal_accounts a on a.client_id = t.client_id
      where t.id = $1`,
    [s.tenant.id],
  )
  return rows[0]
}

async function contagens(tenantId: string) {
  const { rows } = await admin.db.query<{ notas: number; pedidos: number }>(
    `select (select count(*)::int from nofiscal.fiscal_invoices where tenant_id = $1) as notas,
            (select count(*)::int from nofiscal.fiscal_requests where tenant_id = $1) as pedidos`,
    [tenantId],
  )
  return rows[0]
}

/** Tenant ativado pelo `ATIVAR` e já na etapa pedida, pelo caminho real da conversa. */
async function ateAEtapa(etapa: 'boas_vindas_conferir', c = conversa()) {
  const s = await novoTenant()
  // A mensagem que a página põe pronta no WhatsApp (Lucca, 22/10/2026), com empresa e plano antes do código.
  await c.enviar(s.ownerPhone, mensagemDeAtivacao('EMPRESA TESTE LTDA', 'pro', await codigoPara(s)))
  expect((await estadoDe(s)).etapa).toBe(etapa)
  return s
}

describe('assinatura do atendente (central multiatendente)', () => {
  it('sai só a primeira linha em negrito, com texto depois', () => {
    expect(semAssinaturaDeAtendente('*Ana Vitória | Fiscal*:\nSim')).toBe('Sim')
    expect(semAssinaturaDeAtendente('*Ana Vitória | Fiscal*\n\nnota pra Maria, 10 reais')).toBe('nota pra Maria, 10 reais')
    expect(semAssinaturaDeAtendente('  *João*: \r\nconfirmar ')).toBe('confirmar')
    // Sem assinatura, ou negrito no meio do texto, nada muda.
    expect(semAssinaturaDeAtendente('Sim')).toBe('Sim')
    expect(semAssinaturaDeAtendente('nota pra *Maria*, 10 reais')).toBe('nota pra *Maria*, 10 reais')
    expect(semAssinaturaDeAtendente('*urgente* nota pra Maria')).toBe('*urgente* nota pra Maria')
    // Só a assinatura, sem texto depois: fica como veio.
    expect(semAssinaturaDeAtendente('*Ana Vitória | Fiscal*:')).toBe('*Ana Vitória | Fiscal*:')
  })
})

describe('ativação pelo WhatsApp', () => {
  it('ativar pelo número do dono', async () => {
    const s = await novoTenant()
    const codigo = await codigoPara(s)
    expect(await estadoDe(s)).toMatchObject({ conta: null, telefone: null, consumidos: 0, pendentes: 1 })

    const c = conversa()
    const resposta = await c.enviar(s.ownerPhone, `ativar ${codigo}`)

    const depois = await estadoDe(s)
    expect(depois.conta).not.toBeNull()
    expect(depois.telefone).not.toBeNull()
    expect(depois).toMatchObject({ consumidos: 1, pendentes: 0, etapa: 'boas_vindas_conferir' })
    expect(resposta).toBe(PERGUNTA_1)

    // O código consumido não ativa de novo.
    expect(await c.enviar(s.ownerPhone, `ATIVAR ${codigo}`)).toContain('Código de ativação inválido')
  })

  it('ativar de outro número ou código errado', async () => {
    const s = await novoTenant()
    const codigo = await codigoPara(s)
    const c = conversa()

    const estranho = randomPhone()
    const deOutro = await c.enviar(estranho, `ATIVAR ${codigo}`)
    expect(deOutro).toBe(`A ativação precisa sair do WhatsApp cadastrado: +55 11 *****-${s.ownerPhone.slice(-4)}`)
    expect(deOutro).not.toContain(s.ownerPhone.slice(3, 9))
    expect(await estadoDe(s)).toMatchObject({ conta: null, telefone: null, consumidos: 0, pendentes: 1 })

    const errado = codigo === '000000' ? '000001' : '000000'
    expect(await c.enviar(s.ownerPhone, `ATIVAR ${errado}`)).toBe(`Código de ativação inválido. Gere outro em ${LINKS_DE_TESTE.conta}`)
    expect(await estadoDe(s)).toMatchObject({ conta: null, consumidos: 0 })

    // Vencido (25 h depois): o código certo também é recusado.
    const tarde = conversa({}, () => new Date(Date.now() + 25 * 3600_000))
    expect(await tarde.enviar(s.ownerPhone, `ATIVAR ${codigo}`)).toBe(`Código de ativação inválido. Gere outro em ${LINKS_DE_TESTE.conta}`)
    expect(await estadoDe(s)).toMatchObject({ conta: null, telefone: null, consumidos: 0 })

    // O certo, no prazo, ainda vale.
    expect(await c.enviar(s.ownerPhone, `ATIVAR ${codigo}`)).toBe(PERGUNTA_1)
  })

  it('reserva de boas-vindas', async () => {
    const pagoEm = new Date(Date.now() - 10 * 60_000)
    const s = await novoTenant({ pagoEm })
    const canais = canaisDouble()
    const rodar = (depoisDoPagamento: number, modelos: { boasVindas?: string } = { boasVindas: 'boas_vindas_nofiscal' }) =>
      tarefasDoAgente(
        servico.db,
        { whatsapp: canais.whatsapp, email: canais.email, links: LINKS_DE_TESTE, modelos, now: () => new Date(pagoEm.getTime() + depoisDoPagamento) },
        { tenantId: s.tenant.id },
      )

    // Antes de 1 hora: nada.
    await rodar(59 * 60_000)
    expect(canais.whatsapps).toHaveLength(0)
    // Sem o nome do modelo no ambiente: nada, e a vez não é gasta.
    await rodar(61 * 60_000, {})
    expect(canais.whatsapps).toHaveLength(0)

    await rodar(61 * 60_000)
    expect(canais.whatsapps).toEqual([
      { para: s.ownerPhone, texto: expect.any(String), modelo: { nome: 'boas_vindas_nofiscal', parametros: [RAZAO] } },
    ])
    // Uma vez só.
    await rodar(2 * 3600_000)
    await rodar(30 * 3600_000)
    expect(canais.whatsapps).toHaveLength(1)

    // Um número qualquer respondendo não ativa.
    const c = conversa()
    await c.enviar(randomPhone(), 'Quero ativar')
    expect((await estadoDe(s)).conta).toBeNull()

    // A resposta ao modelo (um botão, sem texto), vinda do número cadastrado, ativa.
    await processarMensagem(c.deps, { ...mensagemDeArquivo(s.ownerPhone, 'x', 'x'), tipo: 'button', arquivo: null })
    const depois = await estadoDe(s)
    expect(depois.conta).not.toBeNull()
    expect(depois.telefone).not.toBeNull()
    expect(depois.etapa).toBe('boas_vindas_conferir')
    expect(c.canais.whatsapps.at(-1)).toEqual({ para: s.ownerPhone, texto: PERGUNTA_1 })

    // Quem já ativou não recebe a reserva.
    const ativo = await novoTenant({ ativado: true, onboardingEtapa: 'boas_vindas_conferir', pagoEm })
    await tarefasDoAgente(
      servico.db,
      { whatsapp: canais.whatsapp, email: canais.email, modelos: { boasVindas: 'boas_vindas_nofiscal' }, now: () => new Date(pagoEm.getTime() + 2 * 3600_000) },
      { tenantId: ativo.tenant.id },
    )
    expect(canais.whatsapps).toHaveLength(1)
  })
})

describe('boas-vindas', () => {
  it('conferir o cadastro', async () => {
    const c = conversa()
    const s = await novoTenant()
    // Dois clientes importados entram na conta.
    for (const [nome, origem] of [['Importado A', 'importacao_adn'], ['Importado B', 'importacao_pdf']]) {
      await admin.db.query(
        `insert into nofiscal.fiscal_models (tenant_id, nome, tomador_documento, tomador_nome, codigo_servico_nacional, descricao, origem)
         values ($1, $2, '52998224725', $2, '010701', 'x', $3)`,
        [s.tenant.id, nome, origem],
      )
    }
    await criarModelo(admin.db, s.tenant.id, { nome: 'Da nota', documento: '52998224725', nomeTomador: 'Da nota' })
    const pergunta = await c.enviar(s.ownerPhone, `ATIVAR ${await codigoPara(s)}`)
    expect(pergunta).toBe(`Sua empresa: ${RAZAO}, serviço 01.07.01 (${DESCRICAO}), 2 clientes importados. Está tudo certo?`)

    // "não" manda o link da conta e fica na mesma pergunta; "pronto" repete a pergunta.
    const nao = await c.enviar(s.ownerPhone, 'não')
    expect(nao).toContain(LINKS_DE_TESTE.conta)
    expect((await estadoDe(s)).etapa).toBe('boas_vindas_conferir')
    expect(await c.enviar(s.ownerPhone, 'pronto')).toBe(pergunta)

    // "sim" conclui, com um cliente da conta no exemplo.
    const pronto = await c.enviar(s.ownerPhone, 'Sim')
    expect(pronto).toMatch(/^Pronto! Agora, para emitir uma nota, é só mandar uma mensagem aqui com o cliente e o valor, por exemplo: nota pra (Importado A|Importado B|Da nota), 150 reais$/)
    expect((await estadoDe(s)).etapa).toBe('concluido')
  })

  it('sem clientes, o exemplo é genérico', async () => {
    const c = conversa()
    const s = await ateAEtapa('boas_vindas_conferir', c)
    expect(await c.enviar(s.ownerPhone, 'sim')).toBe(
      'Pronto! Agora, para emitir uma nota, é só mandar uma mensagem aqui com o cliente e o valor, por exemplo: nota pra seu cliente, 150 reais',
    )
    expect((await estadoDe(s)).etapa).toBe('concluido')
    expect(await contagens(s.tenant.id)).toEqual({ notas: 0, pedidos: 0 })
  })

  it('depois do sim, o pedido já é de verdade', async () => {
    const c = conversa({ 'nota pra Prontia, 150 reais': { intencao: 'emitir', tomador: 'Prontia', valor: '150' } })
    const s = await ateAEtapa('boas_vindas_conferir', c)
    await assinarTenant(admin.db, s.tenant.id, { status: 'paga' })
    await criarModelo(admin.db, s.tenant.id, { nome: 'Prontia', documento: '52998224725', nomeTomador: 'Prontia Saúde' })
    await c.enviar(s.ownerPhone, 'sim')
    const antes = await contagens(s.tenant.id)

    const resumo = await c.enviar(s.ownerPhone, 'nota pra Prontia, 150 reais')
    expect(resumo).not.toContain('EXEMPLO')
    expect(resumo).toContain('*Tomador:* Prontia Saúde')
    expect(resumo).toContain('*Valor:* R$ 150,00')
    expect(await contagens(s.tenant.id)).toEqual({ ...antes, pedidos: antes.pedidos + 1 })
  })

  for (const etapa of ['boas_vindas_cliente', 'boas_vindas_ensaio']) {
    it(`quem parou em ${etapa} é concluído e o pedido segue`, async () => {
      const c = conversa({ 'nota pra Prontia, 150 reais': { intencao: 'emitir', tomador: 'Prontia', valor: '150' } })
      const s = await novoTenant({ ativado: true, onboardingEtapa: etapa })
      await admin.db.query(
        `update nofiscal.fiscal_tenants set agente_conversa = jsonb_set(coalesce(agente_conversa, '{}'), '{boas_vindas}', '{"passo":"nome"}') where id = $1`,
        [s.tenant.id],
      )
      await assinarTenant(admin.db, s.tenant.id, { status: 'paga' })
      await criarModelo(admin.db, s.tenant.id, { nome: 'Prontia', documento: '52998224725', nomeTomador: 'Prontia Saúde' })
      const antes = await contagens(s.tenant.id)

      const resumo = await c.enviar(s.ownerPhone, 'nota pra Prontia, 150 reais')
      expect(resumo).not.toContain('Antes de emitir')
      expect(resumo).toContain('*Tomador:* Prontia Saúde')
      expect((await estadoDe(s)).etapa).toBe('concluido')
      expect(c.ia.chamadas).toEqual(['nota pra Prontia, 150 reais'])
      expect(await contagens(s.tenant.id)).toEqual({ ...antes, pedidos: antes.pedidos + 1 })
      const { rows } = await admin.db.query<{ bv: boolean }>(
        `select agente_conversa ? 'boas_vindas' as bv from nofiscal.fiscal_tenants where id = $1`,
        [s.tenant.id],
      )
      expect(rows[0].bv).toBe(false)
    })
  }

  // Dellacont, 01/12/2026: a central multiatendente põe "*Ana Vitória | Fiscal*:" na primeira linha. "Sim", "Não"
  // e o pedido caíam todos na mesma pergunta, para sempre, e o pedido se perdia.
  it('central com assinatura do atendente: não, pedido no meio e sim saem do loop', async () => {
    const assinado = (texto: string) => `*Ana Vitória | Fiscal*:\n${texto}`
    const c = conversa({ 'nota pra Prontia, 150 reais': { intencao: 'emitir', tomador: 'Prontia', valor: '150' } })
    const s = await ateAEtapa('boas_vindas_conferir', c)
    await assinarTenant(admin.db, s.tenant.id, { status: 'paga' })
    await criarModelo(admin.db, s.tenant.id, { nome: 'Prontia', documento: '52998224725', nomeTomador: 'Prontia Saúde' })
    const antes = await contagens(s.tenant.id)

    // "Não" com a assinatura (e "Não, …" com complemento) leva à correção, não à mesma pergunta.
    const nao = await c.enviar(s.ownerPhone, assinado('Não'))
    expect(nao).toContain(LINKS_DE_TESTE.conta)
    expect(nao).not.toContain('Antes de emitir')
    const naoComMotivo = await c.enviar(s.ownerPhone, assinado('Não é pela empresa da conta, é por outra'))
    expect(naoComMotivo).toContain(LINKS_DE_TESTE.conta)
    expect((await estadoDe(s)).etapa).toBe('boas_vindas_conferir')

    // O pedido no meio da conferência fica guardado, sem IA e sem pedido ainda.
    const guardado = await c.enviar(s.ownerPhone, assinado('nota pra Prontia, 150 reais'))
    expect(guardado.startsWith('Antes de emitir, vamos terminar a configuração')).toBe(true)
    expect(guardado).toContain('Guardei o seu pedido')
    expect(c.ia.chamadas).toEqual([])
    expect(await contagens(s.tenant.id)).toEqual(antes)

    // "Sim" com a assinatura conclui e segue com o pedido guardado (a IA lê o pedido, não o "sim").
    const resumo = await c.enviar(s.ownerPhone, assinado('Sim'))
    expect((await estadoDe(s)).etapa).toBe('concluido')
    expect(c.ia.chamadas).toEqual(['nota pra Prontia, 150 reais'])
    expect(resumo).toContain('*Tomador:* Prontia Saúde')
    expect(resumo).toContain('*Valor:* R$ 150,00')
    expect(await contagens(s.tenant.id)).toEqual({ ...antes, pedidos: antes.pedidos + 1 })
    expect(c.canais.whatsapps.some((m) => m.para === s.ownerPhone && m.texto.startsWith('Configuração confirmada'))).toBe(true)
  })

  it('pedido guardado há mais de um dia não volta com o sim', async () => {
    let agora = new Date()
    const c = conversa({}, () => agora)
    const s = await ateAEtapa('boas_vindas_conferir', c)
    await c.enviar(s.ownerPhone, 'nota pra Prontia, 150 reais')
    agora = new Date(agora.getTime() + 25 * 3600_000)
    expect(await c.enviar(s.ownerPhone, 'sim')).toMatch(/^Pronto! Agora/)
    expect(c.ia.chamadas).toEqual([])
    expect((await estadoDe(s)).etapa).toBe('concluido')
  })

  it('pedido antes de concluir', async () => {
    const c = conversa()
    const s = await ateAEtapa('boas_vindas_conferir', c)

    const naConferencia = await c.enviar(s.ownerPhone, 'nota pra Prontia, 10 reais')
    expect(naConferencia.startsWith('Antes de emitir, vamos terminar a configuração')).toBe(true)
    expect(naConferencia).toContain('Está tudo certo?')
    expect((await estadoDe(s)).etapa).toBe('boas_vindas_conferir')

    // Site incompleto: o mesmo aviso, com o link da conta.
    const noSite = await novoTenant({ ativado: true, onboardingEtapa: 'certificado' })
    const resposta = await c.enviar(noSite.ownerPhone, 'nota pra Prontia, 10 reais')
    expect(resposta.startsWith('Antes de emitir, vamos terminar a configuração')).toBe(true)
    expect(resposta).toContain(LINKS_DE_TESTE.conta)

    // A IA nem foi chamada, e nenhum pedido nasceu.
    expect(c.ia.chamadas).toEqual([])
    expect(await contagens(s.tenant.id)).toEqual({ notas: 0, pedidos: 0 })
    expect(await contagens(noSite.tenant.id)).toEqual({ notas: 0, pedidos: 0 })
  })
})
