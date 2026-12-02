import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { log } from "../_shared/logger.ts";
import { LISTA_MUNICIPIOS } from "../_shared/fiscal/municipios.ts";
import { corsFiscal } from "./cors.ts";
import { type EscritorioBanco, type EstadoBanco, type NfeDaConta, processarConta } from "./core.ts";

// Só nomes; os valores ficam com Lucca. Os do Pagar.me são os mesmos do checkout.
const NOMES_ENV = [
  "PAGARME_ASSINATURA_SECRET_KEY",
  "PAGARME_SECRET_KEY",
  "PAGARME_ASSINATURA_API_URL",
  "PAGARME_ASSINATURA_AMBIENTE",
  // Empresa adicionada pelo escritório: a mesma consulta e o mesmo ambiente de fiscal-cadastro.
  "CNPJ_API_URL",
  "CNPJ_API_ESPELHO_URL",
  "FISCAL_AMBIENTE_PADRAO",
];

const SITE_PADRAO = "https://www.notechstack.com.br";
const LISTA_TTL_MS = 6 * 3600 * 1000;
let listaCache: { codigos: Set<string>; em: number } | null = null;

// Lista nacional publicada pelo site (lote P). Fora do ar ou sem itens: null (só o formato vale).
async function codigosServico(): Promise<Set<string> | null> {
  if (listaCache && Date.now() - listaCache.em < LISTA_TTL_MS) return listaCache.codigos;
  const base = (Deno.env.get("FISCAL_SITE_URL") || SITE_PADRAO).replace(/\/+$/, "");
  const res = await fetch(`${base}/agentes/fiscal/dados/codigos-servico.json`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return null;
  const json = await res.json().catch(() => null) as { itens?: Array<{ codigo?: unknown }> } | null;
  const codigos = new Set(
    (Array.isArray(json?.itens) ? json!.itens : [])
      .map((i) => (typeof i?.codigo === "string" ? i.codigo : ""))
      .filter((c) => /^\d{6}$/.test(c)),
  );
  if (codigos.size === 0) return null;
  listaCache = { codigos, em: Date.now() };
  return codigos;
}

Deno.serve(async (request) => {
  const cors = corsFiscal(request.headers.get("origin"), Deno.env.get("FISCAL_SITE_URL"));
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) {
    log("error", "fiscal_conta_config_ausente", { faltando: "supabase" });
    return json(500, { ok: false, error_code: "CONFIG_AUSENTE", mensagem: "A conta está fora do ar agora. Tente mais tarde." });
  }
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const rpc = async (nome: string, args: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(nome, args);
    if (error) throw new Error(`${nome}_falhou`);
    return data;
  };

  try {
    const body = request.method === "POST" ? await request.json().catch(() => null) : null;
    const env: Record<string, string | undefined> = {};
    for (const nome of NOMES_ENV) env[nome] = Deno.env.get(nome);
    const resultado = await processarConta(request.method, body, {
      env,
      fetch: (url, init) => fetch(url, init),
      situacaoMunicipio: async (ibge) => {
        const { data, error } = await admin.rpc("fiscal_municipio_presumido", { p_ibge: ibge });
        if (error) throw error;
        return typeof data === "string" ? data : null;
      },
      regimeConfirmado: async (cnpj) => {
        const r = await rpc("fiscal_regime_confirmado", { p_cnpj: cnpj }).catch(() => null);
        return r === "mei" || r === "simples" ? r : null;
      },
      sessao: async () => {
        const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
        if (!token) return null;
        const { data, error } = await sb.auth.getUser(token);
        return error || !data?.user?.id ? null : data.user.id;
      },
      estado: async (userId) => (await rpc("fiscal_conta_estado", { p_user_id: userId })) as EstadoBanco | null,
      configurar: async (userId, dados) => await rpc("fiscal_configurar", { p_user_id: userId, p_dados: dados }),
      trocarPlano: async (userId, plano) => await rpc("fiscal_trocar_plano", { p_user_id: userId, p_plano: plano }),
      agendarCancelamento: async (userId, fimCiclo) =>
        await rpc("fiscal_agendar_cancelamento", { p_user_id: userId, p_fim_ciclo: fimCiclo }),
      apagarConta: async (userId) => await rpc("fiscal_apagar_conta", { p_user_id: userId }),
      assinaturaGuias: async (tenantId) => {
        const c = (await rpc("fiscal_guias_contexto", { p_tenant_id: tenantId })) as { guias?: { pagarme_subscription_id?: string | null; pagarme_status?: string | null } | null } | null;
        const g = c && c.guias;
        return g && g.pagarme_subscription_id && !["cancelada", "cancelamento_pedido"].includes(g.pagarme_status || "") ? g.pagarme_subscription_id : null;
      },
      escritorio: async (userId) => (await rpc("fiscal_escritorio_estado", { p_user_id: userId })) as EscritorioBanco | null,
      nfe: async (tenantId) => (await rpc("fiscal_conta_nfe", { p_tenant_id: tenantId })) as NfeDaConta | null,
      validarCupomNfe: async (tenantId, codigo) =>
        (await rpc("fiscal_validar_cupom", { p_tenant_id: tenantId, p_codigo: codigo, p_plano: "nfe" })) as Record<string, unknown> | null,
      registrarNfe: async (tenantId, cupom) => await rpc("fiscal_conta_registrar_nfe", { p_tenant_id: tenantId, p_cupom: cupom }),
      empresaAdicionar: async (userId, a) =>
        await rpc("fiscal_empresa_adicionar", {
          p_user_id: userId,
          p_cnpj: a.cnpj,
          p_razao_social: a.razao_social,
          p_codigo_municipio_ibge: a.codigo_municipio_ibge,
          p_cnae: a.cnae,
          p_regime: a.regime,
          p_api_key_hash: a.api_key_hash,
          p_ambiente: a.ambiente,
        }),
      empresaConfigurar: async (userId, tenantId, dados) =>
        await rpc("fiscal_empresa_configurar", { p_user_id: userId, p_tenant_id: tenantId, p_dados: dados }),
      empresaAtivar: async (userId, tenantId, ativa) =>
        await rpc("fiscal_empresa_ativar", { p_user_id: userId, p_tenant_id: tenantId, p_ativa: ativa }),
      empresaAtualizarReceita: async (userId, tenantId, d) =>
        await rpc("fiscal_empresa_atualizar_receita", {
          p_user_id: userId,
          p_tenant_id: tenantId,
          p_cnpj: d.cnpj,
          p_razao_social: d.razao_social,
          p_codigo_municipio_ibge: d.codigo_municipio_ibge,
          p_cnae: d.cnae,
          p_regime: d.regime,
        }),
      relatorio: async (userId, mes, tenantId) =>
        await rpc("fiscal_relatorio", { p_user_id: userId, p_mes: mes, p_tenant_id: tenantId }),
      municipios: async () => LISTA_MUNICIPIOS,
      codigosServico: () => codigosServico().catch(() => null),
      log,
    });
    return json(resultado.http, resultado.body);
  } catch (error) {
    log("error", "fiscal_conta_internal", { error: error instanceof Error ? error.message : "unknown" });
    return json(500, { ok: false, error_code: "INTERNAL", mensagem: "Algo deu errado do nosso lado. Tente de novo em alguns minutos." });
  }
});
