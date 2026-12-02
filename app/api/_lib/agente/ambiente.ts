// Configuração do agente a partir do ambiente da Vercel (nomes no Landing, lote B da v1 e lote C
// da v2). Sem os segredos, o webhook recusa e o worker deixa o agente de fora. As URLs base têm
// a URL oficial como padrão (critério 56): `WHATSAPP_GRAPH_URL`, `RESEND_API_URL`, `CNPJ_API_URL`.
import { dbFromEnv, type Db, type Queryable } from '../db.js'
import { logEvent } from '../log.js'
import type { EnviaWhatsApp } from './canais.js'
import { catalogoDoSite } from './catalogo-servicos.js'
import { whatsappGravado } from './central.js'
import { consultaCepFromEnv } from '../cep-tomador.js'
import { enderecoComCache } from '../endereco-tomador.js'
import { consultaCnpjFromEnv } from './consulta-cnpj.js'
import { NUMERO_OFICIAL_DA_NO, type ConsultaCnpj, type ConversaDeps } from './conversa.js'
import { iaFromEnv } from '../ia/claude.js'
import { interpreteNaoConfigurado, type Interprete } from './interprete.js'
import { interpreteClaude } from './interprete-claude.js'
import type { ModelosDoAgente } from './janela.js'
import { linksFromEnv } from './links.js'
import { emailResend } from './resend.js'
import { storageFromEnv } from '../guias/storage.js'
import type { AgenteDeps } from './tarefas.js'
import { whatsappCloud, type BaixaMidia } from './whatsapp-cloud.js'

const variavel = (nome: string) => process.env[nome] || undefined

/** O cliente cru da Cloud API; quem envia em nome do robô ou da equipe o embrulha em `whatsappGravado`. */
export function whatsappFromEnv(): EnviaWhatsApp | null {
  const token = process.env.WHATSAPP_ACCESS_TOKEN
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID
  return token && phoneNumberId ? whatsappCloud({ token, phoneNumberId, graphUrl: variavel('WHATSAPP_GRAPH_URL') }) : null
}

/** Download das mídias recebidas (planilha do lote da conta Escritório), com o mesmo token do envio. */
export function midiaFromEnv(): BaixaMidia | null {
  const token = process.env.WHATSAPP_ACCESS_TOKEN
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID
  return token && phoneNumberId ? whatsappCloud({ token, phoneNumberId, graphUrl: variavel('WHATSAPP_GRAPH_URL') }) : null
}

/** O agente tem número próprio quando `WHATSAPP_NUMERO_AGENTE` não é o número oficial da Nó (o do atendimento). */
export function numeroProprioFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const agente = (env.WHATSAPP_NUMERO_AGENTE ?? '').replace(/\D/g, '')
  return agente !== '' && agente !== NUMERO_OFICIAL_DA_NO
}

export function modelosFromEnv(): ModelosDoAgente {
  return { boasVindas: variavel('WHATSAPP_MODELO_BOAS_VINDAS'), resumo: variavel('WHATSAPP_MODELO_RESUMO') }
}

/** Consulta de CNPJ do agente: razão social direta e endereço do tomador com cache (endereco-tomador.ts). */
function consultaComCache(db: Db): ConsultaCnpj {
  const consulta = consultaCnpjFromEnv()
  const endereco = consulta.endereco
  if (!endereco) return consulta
  const comCache = enderecoComCache({ endereco: (cnpj) => endereco(cnpj) }, db)
  return { razaoSocial: (cnpj) => consulta.razaoSocial(cnpj), endereco: (cnpj) => comCache.endereco(cnpj) }
}

/** Conversa do webhook. Sem `ANTHROPIC_API_KEY`, o intérprete fica desligado (v1). Todo envio fica na central. */
export function conversaFromEnv(): ConversaDeps {
  const whatsapp = whatsappFromEnv()
  if (!whatsapp) throw new Error('WHATSAPP_ACCESS_TOKEN ou WHATSAPP_PHONE_NUMBER_ID não configurada')
  const links = linksFromEnv()
  const db = dbFromEnv()
  return {
    db,
    whatsapp: whatsappGravado(whatsapp, db),
    interprete: interpreteFromEnv(),
    links,
    consultaCnpj: consultaComCache(db),
    // CEP do tomador conferido nos Correios antes do resumo (E0240); CEP_CONSULTA=off desliga a consulta.
    consultaCep: consultaCepFromEnv(),
    catalogo: catalogoDoSite({ site: links.site }),
    numeroProprio: numeroProprioFromEnv(),
    midia: midiaFromEnv() ?? undefined,
    // Módulo Guias: respostas dos contatos de guia (alerta ao escritório por e-mail e 2ª via do PDF).
    guias: {
      email: process.env.RESEND_API_KEY
        ? emailResend({ apiKey: process.env.RESEND_API_KEY, from: variavel('AGENTE_FISCAL_EMAIL_FROM'), baseUrl: variavel('RESEND_API_URL') })
        : null,
      storage: storageFromEnv(),
    },
  }
}

/** Intérprete por Claude com a chave da IA; sem ela, `interpreteNaoConfigurado()` (critério 49). */
export function interpreteFromEnv(env: NodeJS.ProcessEnv = process.env): Interprete {
  const ia = iaFromEnv(env)
  return ia ? interpreteClaude(ia) : interpreteNaoConfigurado()
}

/** Canais do agente no worker; `null` (e o log) quando falta configuração. Com `db`, todo envio fica na central. */
export function agenteFromEnv(db?: Queryable): AgenteDeps | null {
  const whatsapp = whatsappFromEnv()
  const apiKey = process.env.RESEND_API_KEY
  if (!whatsapp || !apiKey) {
    logEvent('agente.nao_configurado', { whatsapp: Boolean(whatsapp), email: Boolean(apiKey) })
    return null
  }
  return {
    whatsapp: db ? whatsappGravado(whatsapp, db) : whatsapp,
    email: emailResend({ apiKey, from: variavel('AGENTE_FISCAL_EMAIL_FROM'), baseUrl: variavel('RESEND_API_URL') }),
    links: linksFromEnv(),
    modelos: modelosFromEnv(),
    alertaEmail: variavel('FISCAL_ALERTA_EMAIL'),
  }
}
