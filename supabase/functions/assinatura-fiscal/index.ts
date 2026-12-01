import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsFiscal } from "../_shared/fiscal/cors.ts";
import { log } from "../_shared/logger.ts";
import {
  type Contexto,
  type CupomBanco,
  type Deps,
  processarCheckout,
  processarPrepararPlanos,
  processarValidarCupom,
  responderConfiguracao,
} from "./core.ts";
import { enviarParaMeta } from "./medicao.ts";
import { enviarResend, urlResend } from "../_shared/fiscal/email.ts";
import { processarGuias, type ContextoGuias } from "../assinatura-fiscal-guias/core.ts";

// Só nomes (variaveis-ambiente.txt); os valores ficam com Lucca.
const NOMES_ENV = [
  "PAGARME_ASSINATURA_SECRET_KEY",
  "PAGARME_ASSINATURA_PUBLIC_KEY",
  "PAGARME_SECRET_KEY",
  "PAGARME_ASSINATURA_API_URL",
  "PAGARME_ASSINATURA_AMBIENTE",
  "PAGARME_PLANO_FISCAL_INICIAL_ID",
  "PAGARME_PLANO_FISCAL_PRO_ID",
  "PAGARME_PLANO_FISCAL_INICIAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_PRO_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_INICIAL_ANUAL_ID",
  "PAGARME_PLANO_FISCAL_PRO_ANUAL_ID",
  "PAGARME_PLANO_FISCAL_INICIAL_ANUAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_PRO_ANUAL_SEM_TESTE_ID",
  // Escritório (05/11/2026): 7 dias, sem teste e 30 dias (cupom de fundador), por faixa.
  "PAGARME_PLANO_FISCAL_ESCRITORIO_5_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_5_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_5_TESTE30_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_20_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_20_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_20_TESTE30_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_50_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_50_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_50_TESTE30_ID",
  // Escritório anual (13/11/2026): com e sem o teste de 7 dias, por faixa.
  "PAGARME_PLANO_FISCAL_ESCRITORIO_5_ANUAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_5_ANUAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_20_ANUAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_20_ANUAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_50_ANUAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_50_ANUAL_SEM_TESTE_ID",
  // Faixas de 1.000 e 10.000 documentos (23/11/2026): opcionais. Sem o id, a funcao acha ou cria o plano (obterPlano).
  "PAGARME_PLANO_FISCAL_ESCRITORIO_1000_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_1000_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_1000_TESTE30_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_1000_ANUAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_1000_ANUAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_10000_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_10000_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_10000_TESTE30_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_10000_ANUAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_10000_ANUAL_SEM_TESTE_ID",
  // Semestral (01/12/2026): opcionais e hoje vazios. Sem o id, a funcao acha ou cria o plano (obterPlano).
  "PAGARME_PLANO_FISCAL_INICIAL_SEMESTRAL_ID",
  "PAGARME_PLANO_FISCAL_INICIAL_SEMESTRAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_PRO_SEMESTRAL_ID",
  "PAGARME_PLANO_FISCAL_PRO_SEMESTRAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_5_SEMESTRAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_5_SEMESTRAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_20_SEMESTRAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_20_SEMESTRAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_50_SEMESTRAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_50_SEMESTRAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_1000_SEMESTRAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_1000_SEMESTRAL_SEM_TESTE_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_10000_SEMESTRAL_ID",
  "PAGARME_PLANO_FISCAL_ESCRITORIO_10000_SEMESTRAL_SEM_TESTE_ID",
  "FISCAL_VENDA_ABERTA",
  "FISCAL_TRIAL_SALT",
  // Só em teste: manda a compra para a aba "Testar eventos" do Events Manager.
  "META_TEST_EVENT_CODE",
];

// Alerta à equipe quando o checkout falha do nosso lado (30/11/2026). Destino: FISCAL_ALERTA_EMAIL (o mesmo do agente
// no app); sem ele, a caixa da nó que já recebe os leads. Sem RESEND_API_KEY, só fica o log.
const ALERTA_PADRAO = "notechstack@gmail.com";
async function alertarEquipe(assunto: string, texto: string): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY") || "";
  if (!apiKey) throw new Error("sem_resend");
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  await enviarResend({
    apiUrl: urlResend((k) => Deno.env.get(k)),
    apiKey,
    remetente: "nó.fiscal <notas@notechstack.com.br>",
    para: Deno.env.get("FISCAL_ALERTA_EMAIL") || ALERTA_PADRAO,
    email: { assunto, texto, html: `<pre style="font-family:Arial,sans-serif;white-space:pre-wrap">${esc(texto)}</pre>` },
  });
}

function lerEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const nome of NOMES_ENV) env[nome] = Deno.env.get(nome);
  return env;
}

Deno.serve(async (request) => {
  const cors = corsFiscal(request.headers.get("origin"), (k) => Deno.env.get(k));
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  const headers: Record<string, string> = { ...cors, "Content-Type": "application/json" };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  // Configuração pública da etapa de pagamento (sem sessão).
  if (request.method === "GET") {
    const r = responderConfiguracao(lerEnv());
    return json(r.http, r.body);
  }
  if (request.method !== "POST") {
    return json(405, { ok: false, error_code: "METHOD_NOT_ALLOWED", mensagem: "Método não permitido." });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  // Checado antes de chamar o Pagar.me: sem banco não se cria assinatura que depois teria de ser desfeita.
  if (!supabaseUrl || !serviceKey) {
    log("error", "assinatura_fiscal_config_ausente", { faltando: "supabase" });
    return json(500, {
      ok: false,
      error_code: "CONFIG_AUSENTE",
      mensagem: "O pagamento está fora do ar agora. Nada foi cobrado; tente mais tarde.",
    });
  }
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const rpc = async (nome: string, args: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(nome, args);
    if (error) throw new Error(`${nome}_falhou`);
    return data;
  };

  try {
    const body = await request.json().catch(() => null);
    const metaToken = Deno.env.get("META_ACCESS_TOKEN") || "";
    const deps: Deps = {
      env: lerEnv(),
      fetch: (url, init) => fetch(url, init),
      sessao: async () => {
        const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
        if (!token) return null;
        const { data, error } = await sb.auth.getUser(token);
        return error || !data?.user?.id ? null : data.user.id;
      },
      contexto: async (userId) => (await rpc("fiscal_assinatura_contexto", { p_user_id: userId })) as Contexto | null,
      reivindicarTeste: async (tenantId, hashes) =>
        Boolean(await rpc("fiscal_reivindicar_teste", { p_tenant_id: tenantId, p_hashes: hashes })),
      registrar: async (l) => {
        const data = await rpc("fiscal_registrar_assinatura", {
          p_tenant_id: l.tenant_id,
          p_plano: l.plano,
          p_com_teste: l.com_teste,
          p_trial_ends_at: l.trial_ends_at,
          p_customer_id: l.customer_id,
          p_subscription_id: l.subscription_id,
          p_status: l.status,
          p_aceite_texto: l.aceite_texto,
          // Só no anual e no semestral: o mensal segue chamando a assinatura antiga da função (p_ciclo tem padrão 'mensal').
          ...(l.ciclo !== "mensal" ? { p_ciclo: l.ciclo } : {}),
        }) as { id?: string; status?: string; reconciliada?: boolean } | null;
        if (!data?.id) throw new Error("fiscal_registrar_assinatura_sem_id");
        log("info", "assinatura_fiscal_registrada", {
          plano: l.plano,
          com_teste: l.com_teste,
          subscription_id: l.subscription_id,
          status: data.status,
          reconciliada: Boolean(data.reconciliada),
        });
        return { id: String(data.id), status: String(data.status) };
      },
      marcarPago: async (tenantId) => {
        await rpc("fiscal_marcar_pago", { p_tenant_id: tenantId });
      },
      validarCupom: async (tenantId, codigo, plano) =>
        (await rpc("fiscal_validar_cupom", { p_tenant_id: tenantId, p_codigo: codigo, p_plano: plano })) as CupomBanco,
      registrarCortesia: async (tenantId, plano, codigo, aceite) =>
        (await rpc("fiscal_registrar_cortesia", {
          p_tenant_id: tenantId,
          p_plano: plano,
          p_codigo: codigo,
          p_aceite_texto: aceite,
        })) as CupomBanco,
      usarCupom: async (tenantId, codigo, plano, subscriptionId) =>
        (await rpc("fiscal_usar_cupom", {
          p_tenant_id: tenantId,
          p_codigo: codigo,
          p_plano: plano,
          p_subscription_id: subscriptionId,
        })) as CupomBanco,
      log,
      alertar: alertarEquipe,
      // Meta CAPI da compra: o mesmo segredo de meta-capi e pagarme-webhook-no. Sem ele, nada sai.
      enviarMeta: metaToken ? (corpo) => enviarParaMeta((url, init) => fetch(url, init), metaToken, corpo) : undefined,
      definirTiposNota: async (tenantId, notas) => {
        const r = await rpc("fiscal_definir_tipos_nota", { p_tenant_id: tenantId, p_tipos: notas }) as { ok?: boolean; erro?: string } | null;
        if (!r?.ok) throw new Error(`fiscal_definir_tipos_nota_${r?.erro ?? "falhou"}`);
      },
      // Módulo Guias no checkout: a mesma regra de assinatura-fiscal-guias (segunda assinatura, no cartão da principal),
      // chamada por dentro, sem outra requisição.
      ligarGuias: async (tenantId, limiteMes, cupom, inicioEm) => {
        const r = await processarGuias(
          { metodo: "POST", autorizado: true, body: { acao: "ligar", tenant_id: tenantId, limite_mes: limiteMes, inicio_em: inicioEm, ...(cupom ? { cupom } : {}) } },
          {
            env: { ...lerEnv(), PAGARME_PLANO_FISCAL_GUIAS_ID: Deno.env.get("PAGARME_PLANO_FISCAL_GUIAS_ID") },
            fetch: (url, init) => fetch(url, init),
            contexto: async (t) => (await rpc("fiscal_guias_contexto", { p_tenant_id: t })) as ContextoGuias,
            reservar: async (t, l) => await rpc("fiscal_guias_reservar", { p_tenant_id: t, p_limite_mes: l }),
            soltar: async (t) => { await rpc("fiscal_guias_soltar", { p_tenant_id: t }); },
            registrar: async (a) =>
              await rpc("fiscal_guias_registrar", {
                p_tenant_id: a.tenantId, p_subscription_id: a.subscriptionId, p_limite_mes: a.limite, p_cupom: a.cupom, p_inicio: a.inicio,
              }),
            ligarModulo: async (t, l) => await rpc("fiscal_definir_modulo_guias", { p_tenant_id: t, p_ligado: true, p_limite_mes: l }),
            desligar: async (t) => await rpc("fiscal_guias_desligar", { p_tenant_id: t }),
            cancelamentoPedido: async (t, s) => { await rpc("fiscal_guias_cancelamento_pedido", { p_tenant_id: t, p_subscription_id: s }); },
            validarCupom: async (t, c) => (await rpc("fiscal_validar_cupom", { p_tenant_id: t, p_codigo: c, p_plano: "guias" })) as CupomBanco,
            log,
          },
        );
        return { ok: r.http >= 200 && r.http < 300, erro: typeof r.body.error_code === "string" ? r.body.error_code : undefined };
      },
      registrarMedicao: async (assinaturaId, m) => {
        await rpc("fiscal_registrar_medicao", {
          p_subscription_id: assinaturaId,
          p_consent: m.consent,
          p_fbp: m.fbp,
          p_fbc: m.fbc,
        });
      },
      cliente: {
        ip: (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null,
        ua: request.headers.get("user-agent"),
      },
    };
    // A prévia do cupom (etapa de pagamento) usa a mesma rota, com acao.
    const acao = body && typeof body === "object" ? (body as Record<string, unknown>).acao : undefined;
    // Preparo dos planos automáticos (30/11/2026): só com o x-cron-secret do Vault; nunca cria assinatura.
    if (acao === "preparar_planos") {
      const r = await processarPrepararPlanos(body, request.headers.get("x-cron-secret"), {
        env: lerEnv(),
        fetch: (url, init) => fetch(url, init),
        log,
        segredoOk: async (segredo) => Boolean(await rpc("fiscal_ciclo_segredo_ok", { p_segredo: segredo })),
      });
      return json(r.http, r.body);
    }
    const resultado = acao === "validar_cupom" ? await processarValidarCupom(body, deps) : await processarCheckout(body, deps);
    return json(resultado.http, resultado.body);
  } catch (error) {
    const detalhe = error instanceof Error ? error.message : "unknown";
    log("error", "assinatura_fiscal_internal", { error: detalhe });
    await alertarEquipe(
      "Checkout do nó.fiscal deu erro interno",
      `A função assinatura-fiscal respondeu 500 (INTERNAL): ${detalhe}.
Veja o log da função perto de ${new Date().toISOString()}.`,
    ).catch(() => log("error", "assinatura_fiscal_alerta_falhou", { origem: "internal" }));
    return json(500, {
      ok: false,
      error_code: "INTERNAL",
      mensagem: "Algo deu errado do nosso lado e a equipe da nó já foi avisada. Antes de tentar de novo, confira em alguns minutos se a assinatura já aparece na sua conta.",
    });
  }
});
