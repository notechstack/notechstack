// GET e POST /api/whatsapp/webhook: verificação e notificações da Meta (critérios 23 e 24 do
// agente fiscal). Segredos: `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`; envio:
// `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` (também filtra as mensagens: só as deste número);
// banco: `NOFISCAL_DATABASE_URL` (papel `nofiscal_service`; também guarda as mensagens e as marcas de envio
// na central de conversas). Lidos a cada chamada. Números de escritório conectados pelo cadastro incorporado (módulo
// Guias) chegam no mesmo webhook e vão para a central e as respostas de guia do escritório (whatsapp-proprio.ts).
import { conversaFromEnv } from '../_lib/agente/ambiente.js'
import { handleWhatsAppWebhook } from '../_lib/agente/webhook.js'
import { dbFromEnv } from '../_lib/db.js'
import { errorResponse } from '../_lib/http.js'
import { logEvent } from '../_lib/log.js'
import { emailResend } from '../_lib/agente/resend.js'
import { storageFromEnv } from '../_lib/guias/storage.js'

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      return await handleWhatsAppWebhook(request, {
        verifyToken: process.env.WHATSAPP_VERIFY_TOKEN,
        appSecret: process.env.WHATSAPP_APP_SECRET,
        phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || undefined,
        conversa: conversaFromEnv,
        central: () => dbFromEnv(),
        escritorios: () => ({
          db: dbFromEnv(),
          email: process.env.RESEND_API_KEY
            ? emailResend({
                apiKey: process.env.RESEND_API_KEY,
                from: process.env.AGENTE_FISCAL_EMAIL_FROM || undefined,
                baseUrl: process.env.RESEND_API_URL || undefined,
              })
            : null,
          storage: storageFromEnv(),
          graphUrl: process.env.WHATSAPP_GRAPH_URL || undefined,
        }),
      })
    } catch {
      logEvent('agente.webhook_unavailable')
      return errorResponse('INTERNAL', 'erro interno')
    }
  },
}
