// /api/v1/fiscal/relatorio: tabelas de notas do painel "Minha conta" do site (busca, período, paginação, XML da NFS-e
// e download em lote em partes; o site chega aqui por /agentes/fiscal/api/v1/fiscal/relatorio/, reescrito no vercel.json
// da raiz). Sessão: `SUPABASE_URL` e `SUPABASE_ANON_KEY`; banco: `NOFISCAL_DATABASE_URL` (papel `nofiscal_service`).
// Lógica em _lib/relatorio-notas.ts.
import { dbFromEnv } from '../../_lib/db.js'
import { errorResponse } from '../../_lib/http.js'
import { logEvent } from '../../_lib/log.js'
import { handleRelatorio } from '../../_lib/relatorio-notas.js'
import { sessionVerifierFromEnv } from '../../_lib/session.js'

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      return await handleRelatorio(request, {
        db: dbFromEnv(),
        sessions: sessionVerifierFromEnv(),
      })
    } catch {
      logEvent('nofiscal.relatorio_unavailable')
      return errorResponse('INTERNAL', 'erro interno')
    }
  },
}
