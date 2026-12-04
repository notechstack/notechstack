// Alerta de robô fora do ar (incidente de 03/12/2026). A decisão é testada pura; a tarefa do worker, contra o
// banco local, conectada como `nofiscal_service` e escopada por tenant (o banco é compartilhado com os outros
// testes). O e-mail é um dublê: nada sai da máquina.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  allowTestUserToAssume,
  canaisDouble,
  createSelfServiceTenant,
  dropSelfServiceTenant,
  openRoleDb,
  randomPhone,
  type SelfServiceTenant,
} from '../../_tests/agente-fixtures.js'
import { openTestDb } from '../../_tests/fixtures.js'
import type { EnviaEmail } from './canais.js'
import { enviarAlertasDaCentral, URL_DA_CENTRAL } from './central.js'
import {
  avaliarEntrada,
  avaliarEnvios,
  codigoDaMeta,
  duracao,
  erroCritico,
  erroDoDestinatario,
  horarioComercial,
  vigiarWhatsApp,
  type Saida,
} from './saude-whatsapp.js'
import { tarefasDoAgente } from './tarefas.js'

const BLOQUEIO = 'HTTP 400 · 200 · API access blocked'
const em = (hora: string, dia = '2026-12-03') => new Date(`${dia}T${hora}:00-03:00`) // 03/12/2026 é quinta-feira
const saida = (status: string, hora: string, erro: string | null = null, phone = '+5511999990001'): Saida => ({
  status,
  erro,
  phone_e164: phone,
  created_at: em(hora),
})

describe('leitura do erro da Meta', () => {
  it('tira o código do envio recusado e da marca do webhook', () => {
    expect(codigoDaMeta(BLOQUEIO)).toBe(200)
    expect(codigoDaMeta('HTTP 401 · 190 · Error validating access token')).toBe(190)
    expect(codigoDaMeta('131047 · Re-engagement message')).toBe(131047)
    expect(codigoDaMeta('HTTP 500')).toBeNull()
    expect(codigoDaMeta('TypeError')).toBeNull()
    expect(codigoDaMeta(null)).toBeNull()
  })

  it('bloqueio e token são críticos; janela de 24 h e número sem WhatsApp são do destinatário', () => {
    for (const erro of [BLOQUEIO, 'HTTP 400 · 10 · Permission denied', 'HTTP 400 · 368 · Temporarily blocked', 'HTTP 401 · 190 · x', 'HTTP 403', 'HTTP 400 · 131031 · Account locked']) {
      expect(erroCritico(erro), erro).toBe(true)
    }
    expect(erroCritico('HTTP 500 · 131000 · Something went wrong')).toBe(false)
    expect(erroCritico('131047 · Re-engagement message')).toBe(false)
    expect(erroDoDestinatario('131047 · Re-engagement message')).toBe(true)
    expect(erroDoDestinatario('HTTP 400 · 131026 · Message undeliverable')).toBe(true)
    expect(erroDoDestinatario(BLOQUEIO)).toBe(false)
  })
})

describe('avaliarEnvios', () => {
  it('uma falha de bloqueio basta, na hora', () => {
    const queda = avaliarEnvios([saida('falhou', '12:59', BLOQUEIO), saida('entregue', '12:50')], em('13:00'))
    expect(queda).toEqual({ motivo: 'bloqueio', erro: BLOQUEIO, falhas: 1 })
  })

  it('sem falha desde o último envio que saiu, nada', () => {
    expect(avaliarEnvios([saida('enviada', '13:01'), saida('falhou', '12:59', BLOQUEIO)], em('13:02'))).toBeNull()
    expect(avaliarEnvios([], em('13:02'))).toBeNull()
  })

  it('3 falhas seguidas com o mesmo erro, em 2 números ou mais', () => {
    const erro = 'HTTP 500 · 131000 · Something went wrong'
    const tres = [saida('falhou', '12:40', erro, '+5511900000001'), saida('falhou', '12:30', erro, '+5511900000002'), saida('falhou', '12:20', erro, '+5511900000001')]
    expect(avaliarEnvios(tres, em('14:00'))).toMatchObject({ motivo: 'falhas_seguidas', erro, falhas: 3 })
    // O mesmo número três vezes é problema daquele contato, não do robô.
    const umNumero = tres.map((s) => ({ ...s, phone_e164: '+5511900000001' }))
    expect(avaliarEnvios(umNumero, em('14:00'))).toBeNull()
    // Só duas, nada.
    expect(avaliarEnvios(tres.slice(0, 2), em('14:00'))).toBeNull()
  })

  it('3 falhas em 15 min sem nenhum envio que saiu, com erros diferentes', () => {
    const falhas = [
      saida('falhou', '13:10', 'HTTP 500', '+5511900000001'),
      saida('falhou', '13:05', 'HTTP 502', '+5511900000002'),
      saida('falhou', '13:00', 'TimeoutError', '+5511900000003'),
      saida('entregue', '12:40'),
    ]
    expect(avaliarEnvios(falhas, em('13:12'))).toMatchObject({ motivo: 'falhas_na_janela', falhas: 3 })
    // As mesmas falhas espalhadas por mais de 15 min, nada.
    expect(avaliarEnvios(falhas, em('13:30'))).toBeNull()
  })

  it('falhas do destinatário não contam nem quebram o trecho', () => {
    const recusas = Array.from({ length: 6 }, (_, i) => saida('falhou', `13:0${i}`, '131047 · Re-engagement message', `+551190000000${i}`))
    expect(avaliarEnvios(recusas, em('13:07'))).toBeNull()
    const misturado = [saida('falhou', '13:08', BLOQUEIO), ...recusas, saida('lida', '12:00')]
    expect(avaliarEnvios(misturado, em('13:09'))).toMatchObject({ motivo: 'bloqueio', falhas: 1 })
  })
})

describe('horário comercial e entrada parada', () => {
  it('seg a sex, 8h às 18h de Brasília', () => {
    expect(horarioComercial(em('08:00'))).toBe(true)
    expect(horarioComercial(em('17:59'))).toBe(true)
    expect(horarioComercial(em('18:00'))).toBe(false)
    expect(horarioComercial(em('07:59'))).toBe(false)
    expect(horarioComercial(em('12:00', '2026-12-05'))).toBe(false) // sábado
    expect(horarioComercial(em('12:00', '2026-12-06'))).toBe(false) // domingo
  })

  it('90 min sem entrada com 3 emissões no painel, num robô em uso', () => {
    expect(avaliarEntrada(em('10:00'), 3, em('11:30'))).toBe(true)
    expect(avaliarEntrada(em('10:00'), 2, em('11:30'))).toBe(false)
    expect(avaliarEntrada(em('10:01'), 5, em('11:30'))).toBe(false)
    expect(avaliarEntrada(null, 5, em('11:30'))).toBe(false)
    expect(avaliarEntrada(em('10:00', '2026-11-20'), 5, em('11:30'))).toBe(false) // robô parado há semanas
    expect(avaliarEntrada(em('16:00'), 5, em('19:00'))).toBe(false) // fora do horário
  })

  it('duração legível', () => {
    expect(duracao(4 * 3600_000 + 52 * 60_000)).toBe('4 h 52 min')
    expect(duracao(2 * 3600_000)).toBe('2 h')
    expect(duracao(7 * 60_000)).toBe('7 min')
  })
})

// ---------------------------------------------------------------------------------------
// Tarefa do worker contra o banco local.

const admin = openTestDb()
const servico = openRoleDb('nofiscal_service')
const tenants: SelfServiceTenant[] = []
const ALERTA = 'alertas@example.test'

beforeAll(async () => {
  await allowTestUserToAssume(admin.db, 'nofiscal_service')
})

afterAll(async () => {
  for (const s of tenants) {
    await admin.db.query('delete from nofiscal.fiscal_messages where tenant_id = $1', [s.tenant.id])
    await admin.db.query('delete from nofiscal.fiscal_agent_once where tenant_id = $1', [s.tenant.id])
    await dropSelfServiceTenant(admin.db, s)
  }
  await servico.pool.end()
  await admin.pool.end()
})

async function conta() {
  const s = await createSelfServiceTenant(admin.db, { razaoSocial: 'Robô Vigiado Ltda' })
  tenants.push(s)
  return s
}

async function mensagem(s: SelfServiceTenant, m: { direcao: 'entrada' | 'saida'; status?: string; erro?: string; hora: string; phone?: string }) {
  await admin.db.query(
    `insert into nofiscal.fiscal_messages (phone_e164, endereco, tenant_id, direcao, autor, tipo, texto, status, erro, created_at, updated_at)
     values ($1, $1, $2, $3, $4, 'text', 'oi', $5, $6, $7, $7)`,
    [m.phone ?? randomPhone(), s.tenant.id, m.direcao, m.direcao === 'entrada' ? 'cliente' : 'robo', m.status ?? null, m.erro ?? null, em(m.hora)],
  )
}

async function emissaoNoPainel(s: SelfServiceTenant, hora: string) {
  await admin.db.query(
    `insert into nofiscal.fiscal_invoices (tenant_id, external_id, payload, status, created_at, updated_at)
     values ($1, $2, '{}'::jsonb, 'skipped', $3, $3)`,
    [s.tenant.id, `painel:${hora}:${Math.random().toString(36).slice(2)}`, em(hora)],
  )
}

function rodada(s: SelfServiceTenant, hora: string, email: EnviaEmail) {
  return vigiarWhatsApp({ db: servico.db, email, alertaEmail: ALERTA, now: () => em(hora) }, { tenantIds: [s.tenant.id] })
}

describe('vigiarWhatsApp', () => {
  it('03/12: avisa uma vez quando o envio é bloqueado e outra quando volta', async () => {
    const s = await conta()
    const canais = canaisDouble()
    await mensagem(s, { direcao: 'saida', status: 'entregue', hora: '12:50' })
    await mensagem(s, { direcao: 'saida', status: 'falhou', erro: BLOQUEIO, hora: '12:59' })

    expect(await rodada(s, '13:00', canais.email)).toBe(1)
    const [queda] = canais.emails
    expect(queda.para).toBe(ALERTA)
    expect(queda.assunto).toBe('URGENTE · nó.fiscal: o WhatsApp do robô parou de enviar (desde 03/12, 12:59)')
    expect(queda.texto).toContain(`Erro da Meta: ${BLOQUEIO} (código 200: bloqueio ou token)`)
    expect(queda.texto).toContain('Envios que falharam desde então: 1')
    expect(queda.texto).toContain(URL_DA_CENTRAL)
    expect(queda.texto).not.toContain(s.ownerPhone)
    expect(queda.idempotencia).toMatch(/^saude:/)

    // O bloqueio continua: nenhum e-mail novo, e as falhas não viram alerta da central a cada minuto.
    for (const hora of ['13:30', '15:00', '17:00']) {
      await mensagem(s, { direcao: 'saida', status: 'falhou', erro: BLOQUEIO, hora })
      expect(await rodada(s, hora.replace(':00', ':01').replace(':30', ':31'), canais.email)).toBe(0)
    }
    expect(await enviarAlertasDaCentral({ db: servico.db, email: canais.email, alertaEmail: ALERTA, now: () => em('17:10') }, { tenantIds: [s.tenant.id] })).toBe(0)
    expect(canais.emails).toHaveLength(1)

    // Sem atividade, o incidente não fecha sozinho.
    expect(await rodada(s, '17:40', canais.email)).toBe(0)

    await mensagem(s, { direcao: 'saida', status: 'enviada', hora: '17:51' })
    expect(await rodada(s, '17:52', canais.email)).toBe(1)
    const volta = canais.emails[1]
    expect(volta.assunto).toBe('nó.fiscal: o WhatsApp do robô voltou a enviar (ficou 4 h 52 min fora)')
    expect(volta.texto).toContain('Parou: 03/12, 12:59 · voltou: 03/12, 17:51')
    expect(volta.texto).toContain('Envios que falharam no período: 4')

    expect(await rodada(s, '17:53', canais.email)).toBe(0)
    expect(canais.emails).toHaveLength(2)

    // Um bloqueio novo depois é outro incidente.
    await mensagem(s, { direcao: 'saida', status: 'falhou', erro: 'HTTP 401 · 190 · Error validating access token', hora: '17:55' })
    expect(await rodada(s, '17:56', canais.email)).toBe(1)
    expect(canais.emails[2].assunto).toContain('desde 03/12, 17:55')
  })

  it('falhas do destinatário não alertam', async () => {
    const s = await conta()
    const canais = canaisDouble()
    await mensagem(s, { direcao: 'saida', status: 'entregue', hora: '09:00' })
    for (const hora of ['09:01', '09:02', '09:03', '09:04']) {
      await mensagem(s, { direcao: 'saida', status: 'falhou', erro: '131047 · Re-engagement message', hora })
    }
    expect(await rodada(s, '09:05', canais.email)).toBe(0)
    expect(canais.emails).toHaveLength(0)
  })

  it('3 falhas seguidas com o mesmo erro; o início é a primeira falha depois do último envio que saiu', async () => {
    const s = await conta()
    const canais = canaisDouble()
    const erro = 'HTTP 500 · 131000 · Something went wrong'
    await mensagem(s, { direcao: 'saida', status: 'lida', hora: '10:00' })
    await mensagem(s, { direcao: 'saida', status: 'falhou', erro: '131047 · Re-engagement message', hora: '10:05' })
    await mensagem(s, { direcao: 'saida', status: 'falhou', erro, hora: '10:10' })
    expect(await rodada(s, '10:11', canais.email)).toBe(0)
    await mensagem(s, { direcao: 'saida', status: 'falhou', erro, hora: '10:20' })
    await mensagem(s, { direcao: 'saida', status: 'falhou', erro, hora: '10:40' })
    expect(await rodada(s, '10:41', canais.email)).toBe(1)
    expect(canais.emails[0].assunto).toContain('desde 03/12, 10:10')
    expect(canais.emails[0].texto).toContain('3 falhas seguidas com o mesmo erro')
    expect(canais.emails[0].texto).toContain('Envios que falharam desde então: 3')
  })

  it('e-mail que não sai é tentado de novo na rodada seguinte', async () => {
    const s = await conta()
    const canais = canaisDouble()
    let falhar = true
    const instavel: EnviaEmail = {
      async enviar(mensagem) {
        if (falhar) throw new Error('Resend fora')
        await canais.email.enviar(mensagem)
      },
    }
    await mensagem(s, { direcao: 'saida', status: 'falhou', erro: BLOQUEIO, hora: '11:00' })
    expect(await rodada(s, '11:01', instavel)).toBe(0)
    falhar = false
    expect(await rodada(s, '11:02', instavel)).toBe(1)
    expect(canais.emails).toHaveLength(1)
  }, 30_000)

  it('entrada parada em horário comercial com o painel emitindo; volta quando chega mensagem', async () => {
    const s = await conta()
    const canais = canaisDouble()
    await mensagem(s, { direcao: 'entrada', hora: '10:00' })
    await mensagem(s, { direcao: 'saida', status: 'entregue', hora: '10:01' })
    for (const hora of ['10:50', '11:10', '11:20']) await emissaoNoPainel(s, hora)
    expect(await rodada(s, '11:00', canais.email)).toBe(0) // 1 h de silêncio ainda é pouco
    expect(await rodada(s, '11:31', canais.email)).toBe(1)
    expect(canais.emails[0].assunto).toBe('nó.fiscal: nenhuma mensagem chega ao WhatsApp do robô desde 03/12, 10:00')
    expect(canais.emails[0].texto).toContain('Notas emitidas pelo painel nos últimos 90 min: 3')
    expect(await rodada(s, '12:00', canais.email)).toBe(0)

    await mensagem(s, { direcao: 'entrada', hora: '12:10' })
    expect(await rodada(s, '12:11', canais.email)).toBe(1)
    expect(canais.emails[1].assunto).toBe('nó.fiscal: mensagens voltaram a chegar ao WhatsApp do robô')
    expect(canais.emails[1].texto).toContain('primeira depois: 03/12, 12:10')
  })

  it('silêncio sem emissões no painel, ou fora do horário, não alerta', async () => {
    const s = await conta()
    const canais = canaisDouble()
    await mensagem(s, { direcao: 'entrada', hora: '14:00' })
    expect(await rodada(s, '16:00', canais.email)).toBe(0)
    for (const hora of ['17:40', '17:50', '18:10']) await emissaoNoPainel(s, hora)
    expect(await rodada(s, '18:15', canais.email)).toBe(0)
    expect(canais.emails).toHaveLength(0)
  })

  it('sem FISCAL_ALERTA_EMAIL, nada; e roda dentro das tarefas do agente', async () => {
    const s = await conta()
    const canais = canaisDouble()
    await mensagem(s, { direcao: 'saida', status: 'falhou', erro: BLOQUEIO, hora: '15:00' })
    expect(await vigiarWhatsApp({ db: servico.db, email: canais.email, now: () => em('15:01') }, { tenantIds: [s.tenant.id] })).toBe(0)
    const resultado = await tarefasDoAgente(
      servico.db,
      { whatsapp: canais.whatsapp, email: canais.email, alertaEmail: ALERTA, now: () => em('15:01') },
      { tenantId: s.tenant.id },
    )
    expect(resultado.saude_do_whatsapp).toBe(1)
    expect(canais.emails.filter((e) => e.assunto.startsWith('URGENTE'))).toHaveLength(1)
  })
})
