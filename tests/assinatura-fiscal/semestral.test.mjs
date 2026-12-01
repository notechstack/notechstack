// Ciclo semestral (Lucca, 01/12/2026): 6 mensalidades cobradas de uma vez, com desconto de 10% no Inicial, 15% no Pro e
// 20% em todas as faixas do Escritório. Os planos não têm id fixo nos secrets: o checkout acha ou cria no Pagar.me
// (obterPlano, interval month com interval_count 6). Sem banco: dublês.
import test from "node:test";
import assert from "node:assert/strict";
import {
  DESCONTO_SEMESTRAL,
  TEXTO_ACEITE_FISCAL,
  centavosDoCiclo,
  centavosSemestrais,
  configuracaoPublica,
  corpoDoPlano,
  lerCiclo,
  planosAutomaticos,
  processarCheckout,
  processarValidarCupom,
} from "../../supabase/functions/assinatura-fiscal/core.ts";
import { cicloDaAssinatura } from "../../supabase/functions/fiscal-conta/core.ts";

const ENV = {
  PAGARME_ASSINATURA_SECRET_KEY: "sk_test_x",
  PAGARME_ASSINATURA_API_URL: "https://pagarme.simulado/core/v5",
  PAGARME_PLANO_FISCAL_INICIAL_ID: "plan_i",
  PAGARME_PLANO_FISCAL_PRO_ID: "plan_p",
  PAGARME_PLANO_FISCAL_INICIAL_SEM_TESTE_ID: "plan_is",
  PAGARME_PLANO_FISCAL_PRO_SEM_TESTE_ID: "plan_ps",
  FISCAL_VENDA_ABERTA: "sim",
  FISCAL_TRIAL_SALT: "sal",
};
const CONTEXTO = {
  tenant_id: "00000000-0000-4000-8000-000000000001",
  cnpj: "11444777000161",
  razao_social: "Empresa Teste",
  email: "dono@example.test",
  phone_e164: "+5511987654321",
  trial_ends_at: null,
  assinatura: null,
};
const PEDIDO = {
  plano: "pro",
  ciclo: "semestral",
  card_token: "token_x",
  endereco: { cep: "01001000", rua: "Praça da Sé", numero: "1", bairro: "Sé", cidade: "São Paulo", uf: "SP" },
  termos_aceite: true,
  aceite_texto: TEXTO_ACEITE_FISCAL,
};

/** Pagar.me de mentira: GET /plans lista o que já foi criado; POST /plans cria; POST /subscriptions assina. */
function dubles({ comTeste = true } = {}) {
  const c = { fetch: [], registrar: [], planos: [] };
  const deps = {
    env: { ...ENV },
    sessao: async () => "user-1",
    contexto: async () => CONTEXTO,
    reivindicarTeste: async () => comTeste,
    registrar: async (l) => { c.registrar.push(l); return { id: "a1", status: l.status }; },
    definirTiposNota: async () => {},
    fetch: async (url, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : null;
      c.fetch.push({ url, method: init.method, body });
      const caminho = new URL(url).pathname;
      if (caminho.endsWith("/plans") && init.method === "GET") {
        const nome = new URL(url).searchParams.get("name");
        return { ok: true, status: 200, json: async () => ({ data: c.planos.filter((p) => p.name === nome) }) };
      }
      if (caminho.endsWith("/plans") && init.method === "POST") {
        const plano = { ...body, id: `plan_s${c.planos.length + 1}`, status: "active" };
        c.planos.push(plano);
        return { ok: true, status: 200, json: async () => plano };
      }
      return { ok: true, status: 200, json: async () => ({ id: "sub_1", status: "future", customer: { id: "cus_1" } }) };
    },
    log: () => {},
  };
  return { deps, c };
}
const assinaturas = (c) => c.fetch.filter((f) => new URL(f.url).pathname.endsWith("/subscriptions"));

test("desconto do semestral: Inicial 10%, Pro 15%, todas as faixas do Escritório 20%", () => {
  assert.equal(DESCONTO_SEMESTRAL.inicial, 10);
  assert.equal(DESCONTO_SEMESTRAL.pro, 15);
  const esperado = {
    inicial: 26460, pro: 65790,
    escritorio_5: 142560, escritorio_1000: 238560, escritorio_20: 382560, escritorio_50: 718560, escritorio_10000: 1198560,
  };
  for (const [plano, centavos] of Object.entries(esperado)) {
    assert.equal(centavosSemestrais(plano), centavos, plano);
    assert.equal(centavosDoCiclo(plano, "semestral"), centavos, plano);
  }
  // Com NFS-e e NF-e: o segundo tipo de nota entra no semestre, com o mesmo desconto.
  assert.equal(centavosDoCiclo("escritorio_10000", "semestral", true), Math.round((249700 + 19700) * 6 * 0.8));
  // Nenhum desconto passa de 20%.
  for (const d of Object.values(DESCONTO_SEMESTRAL)) assert.ok(d <= 20);
});

test("plano semestral no Pagar.me: mensal de 6 em 6 meses, preço do semestre e nome com 'semestral'", () => {
  const com = corpoDoPlano("pro_semestral");
  assert.equal(com.interval, "month");
  assert.equal(com.interval_count, 6);
  assert.equal(com.trial_period_days, 7);
  assert.equal(com.name, "Agente Fiscal Pro semestral");
  assert.equal(com.items[0].pricing_scheme.price, 65790);
  const sem = corpoDoPlano("escritorio_1000_semestral_sem_teste", true);
  assert.equal(sem.interval_count, 6);
  assert.equal("trial_period_days" in sem, false);
  assert.ok(sem.name.length <= 64, sem.name);
  assert.match(sem.name, /semestral/);
  assert.equal(sem.items[0].pricing_scheme.price, Math.round((49700 + 19700) * 6 * 0.8));
  // O mensal e o anual não mudam.
  assert.equal(corpoDoPlano("pro").interval_count, 1);
  assert.equal(corpoDoPlano("pro_anual").interval, "year");
});

test("ciclo do pedido: semestral passa; outro valor não", () => {
  assert.equal(lerCiclo("semestral"), "semestral");
  assert.equal(lerCiclo("trimestral"), null);
  assert.equal(cicloDaAssinatura({ ciclo: "semestral" }), "semestral");
});

test("configuração pública: preço do semestre em todos os planos e semestral_disponivel com a chave do Pagar.me", () => {
  const c = configuracaoPublica(ENV);
  assert.equal(c.semestral_disponivel, true);
  assert.equal(c.planos.inicial.semestral_centavos, 26460);
  assert.equal(c.planos.pro.semestral_centavos, 65790);
  assert.equal(c.planos.escritorio_50.semestral_centavos, 718560);
  assert.equal(configuracaoPublica({ ...ENV, PAGARME_ASSINATURA_SECRET_KEY: "" }).semestral_disponivel, false);
});

test("checkout semestral do Pro: acha ou cria o plano, assina, registra o ciclo e mede o valor do semestre", async () => {
  const { deps, c } = dubles();
  const r = await processarCheckout(PEDIDO, deps);
  assert.equal(r.http, 200, JSON.stringify(r.body));
  const [sub] = assinaturas(c);
  const plano = c.planos.find((p) => p.id === sub.body.plan_id);
  assert.equal(plano.name, "Agente Fiscal Pro semestral");
  assert.equal(plano.interval_count, 6);
  assert.equal(sub.body.metadata.ciclo, "semestral");
  assert.equal(c.registrar[0].ciclo, "semestral");
  assert.equal(r.body.medicao.valor, 657.9);
  // Segunda compra: os planos já existem, nada é criado de novo.
  const criados = c.planos.length;
  const d2 = dubles();
  d2.c.planos.push(...c.planos);
  await processarCheckout(PEDIDO, d2.deps);
  assert.equal(d2.c.planos.length, criados);
});

test("checkout semestral do Escritório com NFS-e e NF-e: plano do semestre com o segundo tipo de nota", async () => {
  const { deps, c } = dubles();
  const r = await processarCheckout({ ...PEDIDO, plano: "escritorio_20", notas: ["nfse", "nfe"] }, deps);
  assert.equal(r.http, 200, JSON.stringify(r.body));
  const [sub] = assinaturas(c);
  const plano = c.planos.find((p) => p.id === sub.body.plan_id);
  assert.equal(plano.items[0].pricing_scheme.price, Math.round((79700 + 19700) * 6 * 0.8));
  assert.equal(plano.trial_period_days, 7);
});

test("semestral sem teste: pede confirmação antes de cobrar os 6 meses; semestral não aceita cupom", async () => {
  const { deps, c } = dubles({ comTeste: false });
  const r = await processarCheckout(PEDIDO, deps);
  assert.equal(r.http, 409);
  assert.equal(r.body.error_code, "CONFIRMAR_SEM_TESTE");
  assert.match(r.body.mensagem, /semestral, os 6 meses são cobrados agora/);
  assert.equal(r.body.valor_centavos, 65790);
  assert.equal(assinaturas(c).length, 0);
  const ok = dubles({ comTeste: false });
  const r2 = await processarCheckout({ ...PEDIDO, confirmar_sem_teste: true }, ok.deps);
  assert.equal(r2.http, 200, JSON.stringify(r2.body));
  assert.equal(ok.c.planos.find((p) => p.id === assinaturas(ok.c)[0].body.plan_id).name, "Agente Fiscal Pro semestral (sem teste)");

  const cupom = dubles();
  const rc = await processarCheckout({ ...PEDIDO, cupom: "DEZ" }, cupom.deps);
  assert.equal(rc.body.error_code, "CUPOM_ANUAL");
  const rv = await processarValidarCupom({ codigo: "DEZ", plano: "pro", ciclo: "semestral" }, cupom.deps);
  assert.equal(rv.body.error_code, "CUPOM_ANUAL");
});

test("preparar_planos inclui os 24 semestrais: Inicial e Pro, e cada faixa com um e dois tipos de nota", () => {
  const sem = planosAutomaticos().filter((p) => /semestral/.test(p.codigo));
  assert.equal(sem.length, 24);
  for (const p of sem) assert.ok(String(corpoDoPlano(p.codigo, p.duasNotas).name).length <= 64, p.codigo);
});
