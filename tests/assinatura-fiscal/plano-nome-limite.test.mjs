// Incidente de 30/11/2026 (Omni Serviços Contábeis): escritorio_1000 com NFS-e e NF-e e o cupom de fundador. O Pagar.me
// respondeu 422 ao criar `escritorio_1000_sem_teste_duas_notas` e `escritorio_1000_teste30_duas_notas`: o `name` do plano
// tem no máximo 64 caracteres (docs.pagar.me/reference/criar-plano-1) e os dois tinham 70 e 77. O dublê abaixo recusa
// nome longo como o Pagar.me, para a matriz inteira de combinações passar pela mesma regra.
import test from "node:test";
import assert from "node:assert/strict";
import {
  FAIXAS_ESCRITORIO,
  MAX_NOME_PLANO,
  MSG_FALHA_NOSSA,
  TEXTO_ACEITE_FISCAL,
  codigoPagarmeEscritorio,
  corpoDoPlano,
  nomeQueCabe,
  obterPlano,
  processarCheckout,
} from "../../supabase/functions/assinatura-fiscal/core.ts";

const AGORA = new Date("2026-11-30T19:00:00Z");
const API = "https://pagarme.simulado/core/v5";
const ENV = {
  PAGARME_ASSINATURA_SECRET_KEY: "sk_test_x",
  PAGARME_ASSINATURA_API_URL: API,
  PAGARME_PLANO_FISCAL_INICIAL_ID: "plan_i",
  PAGARME_PLANO_FISCAL_PRO_ID: "plan_p",
  PAGARME_PLANO_FISCAL_INICIAL_SEM_TESTE_ID: "plan_is",
  PAGARME_PLANO_FISCAL_PRO_SEM_TESTE_ID: "plan_ps",
  // As três faixas antigas com id fixo (como em produção): 7 dias, sem teste, 30 dias, anual e anual sem teste.
  ...Object.fromEntries(["5", "20", "50"].flatMap((n) => [
    [`PAGARME_PLANO_FISCAL_ESCRITORIO_${n}_ID`, `plan_e${n}`],
    [`PAGARME_PLANO_FISCAL_ESCRITORIO_${n}_SEM_TESTE_ID`, `plan_e${n}s`],
    [`PAGARME_PLANO_FISCAL_ESCRITORIO_${n}_TESTE30_ID`, `plan_e${n}t30`],
    [`PAGARME_PLANO_FISCAL_ESCRITORIO_${n}_ANUAL_ID`, `plan_e${n}a`],
    [`PAGARME_PLANO_FISCAL_ESCRITORIO_${n}_ANUAL_SEM_TESTE_ID`, `plan_e${n}as`],
  ])),
  FISCAL_VENDA_ABERTA: "sim",
  FISCAL_TRIAL_SALT: "sal",
};
const CONTEXTO = {
  tenant_id: "00000000-0000-4000-8000-000000000030",
  cnpj: "11444777000161",
  razao_social: "Escritório Contábil Teste",
  email: "contato@example.test",
  phone_e164: "+5511987654321",
  trial_ends_at: null,
  assinatura: null,
};
const PEDIDO = {
  card_token: "token_x",
  endereco: { cep: "01001000", rua: "Praça da Sé", numero: "1", bairro: "Sé", cidade: "São Paulo", uf: "SP" },
  termos_aceite: true,
  aceite_texto: TEXTO_ACEITE_FISCAL,
};
// O cupom que o Lucca criou para a Omni depois do fim do fundador (30/11/2026).
const OMNIFUNDADOR = { ok: true, codigo: "OMNIFUNDADOR", descricao: null, tipo: "valor", valor: 10000, cortesia: false, ciclos: 12, dias_de_teste: 30 };

/** Pagar.me de mentira com a regra do `name` (≤ 64) e a resposta 422 no formato da API v5. */
function pagarme({ planos = [], falhaSempre = false } = {}) {
  const c = { fetch: [], logs: [], alertas: [] };
  const fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    c.fetch.push({ url, method: init.method, body, headers: init.headers });
    const u = new URL(url);
    const caminho = u.pathname.replace("/core/v5", "");
    if (caminho === "/plans" && init.method === "GET") {
      const nome = u.searchParams.get("name");
      return { ok: true, status: 200, json: async () => ({ data: planos.filter((p) => p.name.includes(nome)) }) };
    }
    if (caminho === "/plans" && init.method === "POST") {
      if (falhaSempre || body.name.length > 64) {
        return {
          ok: false,
          status: 422,
          json: async () => ({ message: "The request is invalid.", errors: { "plan.name": ["The field name must be a string with a maximum length of 64."] } }),
        };
      }
      const plano = { id: `plan_auto_${planos.length + 1}`, status: "active", ...body };
      planos.push(plano);
      return { ok: true, status: 200, json: async () => plano };
    }
    return { ok: true, status: 200, json: async () => ({ id: "sub_1", status: "future", customer: { id: "cus_1" } }) };
  };
  return { fetch, c, planos };
}

function deps({ cupom = null, testeLiberado = true, ...op } = {}) {
  const pg = pagarme(op);
  const c = pg.c;
  c.registrar = [];
  c.guias = [];
  return {
    c,
    planos: pg.planos,
    deps: {
      env: ENV,
      fetch: pg.fetch,
      agora: () => AGORA,
      sessao: async () => "user-1",
      contexto: async () => CONTEXTO,
      reivindicarTeste: async () => testeLiberado,
      registrar: async (l) => { c.registrar.push(l); return { id: "assin-1", status: l.status }; },
      validarCupom: async () => cupom,
      usarCupom: async () => ({ ok: true }),
      definirTiposNota: async () => {},
      ligarGuias: async (...a) => { c.guias.push(a); return { ok: true }; },
      alertar: async (assunto, texto) => { c.alertas.push({ assunto, texto }); },
      log: (nivel, evento, dados) => c.logs.push({ nivel, evento, dados }),
    },
  };
}
const posts = (c, fim) => c.fetch.filter((f) => f.method === "POST" && new URL(f.url).pathname.endsWith(fim));

const FAIXAS = Object.keys(FAIXAS_ESCRITORIO);
const TESTES = ["teste", "sem_teste", "teste30", "anual", "anual_sem_teste"];

test("todas as 50 combinações (faixa × teste × ciclo × uma ou duas notas) têm nome ≤ 64 e único", () => {
  const nomes = new Map();
  for (const f of FAIXAS) {
    for (const t of TESTES) {
      for (const duas of [false, true]) {
        const corpo = corpoDoPlano(codigoPagarmeEscritorio(f, t), duas);
        const rotulo = `${f}/${t}/${duas ? "duas" : "uma"}`;
        assert.ok(corpo.name.length <= MAX_NOME_PLANO, `${rotulo}: ${corpo.name} (${corpo.name.length})`);
        assert.ok(corpo.items[0].name.length <= MAX_NOME_PLANO, `${rotulo}: item ${corpo.items[0].name}`);
        assert.equal(nomes.has(corpo.name), false, `${rotulo} repete o nome de ${nomes.get(corpo.name)}`);
        nomes.set(corpo.name, rotulo);
      }
    }
  }
  assert.equal(nomes.size, 50);
});

test("nome que já cabia não muda: é por ele que o plano já criado no Pagar.me é achado", () => {
  assert.equal(corpoDoPlano("escritorio_1000", true).name, "Agente Fiscal Escritório 1.000 documentos com NFS-e e NF-e");
  assert.equal(corpoDoPlano("escritorio_1000_teste30").name, "Agente Fiscal Escritório 1.000 documentos (teste de 30 dias)");
  assert.equal(corpoDoPlano("escritorio_5_teste30", true).name, "Agente Fiscal Escritório 5 com NFS-e e NF-e (teste de 30 dias)");
  assert.equal(corpoDoPlano("escritorio_10000_anual_sem_teste").name, "Agente Fiscal Escritório 10.000 documentos anual (sem teste)");
  // Os dois que deram 422 em 30/11/2026, agora curtos:
  assert.equal(corpoDoPlano("escritorio_1000_sem_teste", true).name, "Agente Fiscal Escritório 1.000 documentos NFS-e+NF-e (sem teste)");
  assert.equal(corpoDoPlano("escritorio_1000_teste30", true).name, "Agente Fiscal Escritório 1.000 docs NFS-e+NF-e (teste 30d)");
  assert.equal(nomeQueCabe("x".repeat(80)).length, 64, "último recurso: corta");
});

test("o preço, o teste e o intervalo não mudam com o nome curto", () => {
  const p = corpoDoPlano("escritorio_1000_teste30", true);
  assert.equal(p.items[0].pricing_scheme.price, 49700 + 19700);
  assert.equal(p.trial_period_days, 30);
  assert.equal(p.interval, "month");
  assert.equal(p.metadata.codigo, "escritorio_1000_teste30_duas_notas");
  const a = corpoDoPlano("escritorio_10000_anual_sem_teste", true);
  assert.equal(a.interval, "year");
  assert.equal("trial_period_days" in a, false);
});

test("Omni: escritorio_1000 + NF-e + OMNIFUNDADOR assina no plano de 30 dias, com R$ 100 por 12 ciclos e o Guias", async () => {
  // O plano de 7 dias com as duas notas já existe em produção (criado em 30/11/2026 às 18:56).
  const existente = { ...corpoDoPlano("escritorio_1000", true), id: "plan_0j6xm2YcvjuD3wv9", status: "active" };
  const { deps: d, c } = deps({ cupom: OMNIFUNDADOR, testeLiberado: false, planos: [existente] });
  const r = await processarCheckout({ ...PEDIDO, plano: "escritorio_1000", notas: ["nfse", "nfe"], cupom: "OMNIFUNDADOR", guias: true }, d);
  assert.equal(r.http, 200, JSON.stringify(r.body));
  const criados = posts(c, "/plans");
  assert.deepEqual(criados.map((p) => p.body.name), [
    "Agente Fiscal Escritório 1.000 documentos NFS-e+NF-e (sem teste)",
    "Agente Fiscal Escritório 1.000 docs NFS-e+NF-e (teste 30d)",
  ], "o de 7 dias é achado, não recriado");
  assert.equal(criados[1].headers["Idempotency-Key"], "nofiscal-plano-escritorio_1000_teste30_duas_notas-69400-v2");
  const sub = posts(c, "/subscriptions")[0].body;
  assert.equal(sub.plan_id, "plan_auto_3", "plano de 30 dias");
  assert.deepEqual(sub.discounts, [{ value: 10000, discount_type: "flat", cycles: 12 }]);
  assert.equal(sub.metadata.notas, "nfse,nfe");
  assert.equal(r.body.dias_de_teste, 30);
  assert.equal(c.guias.length, 1, "Guias ligado");
  assert.equal(c.alertas.length, 0);
});

for (const ciclo of ["mensal", "anual"]) {
  for (const duas of [false, true]) {
    test(`checkout cria e usa os planos de toda faixa nova e antiga: ${ciclo}, ${duas ? "NFS-e + NF-e" : "só NFS-e"}, com e sem teste`, async () => {
      for (const plano of FAIXAS) {
        for (const testeLiberado of [true, false]) {
          const { deps: d, c } = deps({ testeLiberado });
          const extra = ciclo === "anual" ? { ciclo, confirmar_sem_teste: true } : {};
          const r = await processarCheckout({ ...PEDIDO, plano, notas: duas ? ["nfse", "nfe"] : ["nfse"], guias: true, ...extra }, d);
          const rotulo = `${plano} ${ciclo} ${duas} teste=${testeLiberado}`;
          assert.equal(r.http, 200, `${rotulo}: ${JSON.stringify(r.body)}`);
          assert.equal(posts(c, "/subscriptions").length, 1, rotulo);
          assert.equal(c.alertas.length, 0, rotulo);
          assert.equal(c.logs.filter((l) => l.nivel === "error").length, 0, `${rotulo}: ${JSON.stringify(c.logs)}`);
        }
      }
    });
  }
}

test("cupom de 30 dias com NF-e em toda faixa: o plano _teste30 nasce e a assinatura usa ele", async () => {
  for (const plano of FAIXAS) {
    const { deps: d, c, planos } = deps({ cupom: { ...OMNIFUNDADOR, codigo: "FUNDADOR" }, testeLiberado: false });
    const r = await processarCheckout({ ...PEDIDO, plano, notas: ["nfse", "nfe"], cupom: "FUNDADOR" }, d);
    assert.equal(r.http, 200, `${plano}: ${JSON.stringify(r.body)}`);
    const id = posts(c, "/subscriptions")[0].body.plan_id;
    assert.equal(planos.find((p) => p.id === id).trial_period_days, 30, plano);
  }
});

test("Pagar.me recusa o plano: o corpo do erro vai ao log, a equipe é avisada e a página recebe a mensagem útil", async () => {
  const { deps: d, c } = deps({ falhaSempre: true });
  const r = await processarCheckout({ ...PEDIDO, plano: "escritorio_1000", notas: ["nfse", "nfe"], card_token: "token_segredo" }, d);
  assert.equal(r.http, 409);
  assert.equal(r.body.error_code, "PLANO_INDISPONIVEL");
  assert.equal(r.body.mensagem, MSG_FALHA_NOSSA);
  assert.match(r.body.mensagem, /equipe da nó já foi avisada/);
  assert.equal(posts(c, "/subscriptions").length, 0, "nada cobrado");
  assert.equal(c.registrar.length, 0);
  const recusa = c.logs.find((l) => l.evento === "assinatura_fiscal_plano_recusado");
  assert.equal(recusa.dados.http, 422);
  assert.match(recusa.dados.pagarme, /maximum length of 64/);
  assert.doesNotMatch(JSON.stringify(c.logs), /token_segredo/, "nada do cartão no log");
  assert.equal(c.alertas.length, 1);
  assert.match(c.alertas[0].assunto, /Escritório Contábil Teste/);
  assert.match(c.alertas[0].texto, /escritorio_1000_duas_notas/);
  assert.match(c.alertas[0].texto, /Nada foi cobrado/);
  assert.doesNotMatch(c.alertas[0].texto, /token_segredo/);
});

test("alerta que falha não derruba a resposta", async () => {
  const { deps: d, c } = deps({ falhaSempre: true });
  d.alertar = async () => { throw new Error("resend fora"); };
  const r = await processarCheckout({ ...PEDIDO, plano: "escritorio_10000" }, d);
  assert.equal(r.http, 409);
  assert.ok(c.logs.some((l) => l.evento === "assinatura_fiscal_alerta_falhou"));
});

test("obterPlano: 422 não vira exceção, devolve null e loga o corpo", async () => {
  const { fetch, c } = pagarme({ falhaSempre: true });
  const logs = [];
  const id = await obterPlano({ fetch }, API, {}, "escritorio_1000_teste30", true, (n, e, dd) => logs.push({ n, e, dd }));
  assert.equal(id, null);
  assert.deepEqual(logs.map((l) => l.e), ["assinatura_fiscal_plano_recusado", "assinatura_fiscal_plano_falhou"]);
  assert.equal(c.fetch.length, 2);
});

test("preparar_planos: sem o segredo do Vault, 401 e nenhuma chamada ao Pagar.me", async () => {
  const { processarPrepararPlanos } = await import("../../supabase/functions/assinatura-fiscal/core.ts");
  const { fetch, c } = pagarme();
  for (const segredo of [null, "", "errado"]) {
    const r = await processarPrepararPlanos({ acao: "preparar_planos" }, segredo, { env: ENV, fetch, segredoOk: async (s) => s === "certo" });
    assert.equal(r.http, 401);
  }
  assert.equal(c.fetch.length, 0);
});

test("preparar_planos: os 59 planos automáticos (35 + 24 semestrais) nascem no Pagar.me com nome ≤ 64, sem nenhuma assinatura", async () => {
  const { processarPrepararPlanos, planosAutomaticos } = await import("../../supabase/functions/assinatura-fiscal/core.ts");
  assert.equal(planosAutomaticos().length, 59);
  const { fetch, c, planos } = pagarme();
  const r = await processarPrepararPlanos({ acao: "preparar_planos" }, "certo", { env: ENV, fetch, segredoOk: async (s) => s === "certo" });
  assert.equal(r.http, 200, JSON.stringify(r.body));
  assert.equal(Object.keys(r.body.planos).length, 59);
  assert.deepEqual(r.body.falharam, []);
  assert.equal(planos.length, 59);
  assert.equal(c.fetch.filter((f) => new URL(f.url).pathname.endsWith("/subscriptions")).length, 0);
  // Segunda rodada: tudo achado, nada criado de novo.
  const antes = planos.length;
  const r2 = await processarPrepararPlanos({ acao: "preparar_planos" }, "certo", { env: ENV, fetch, segredoOk: async () => true });
  assert.equal(r2.http, 200);
  assert.equal(planos.length, antes);
});

test("preparar_planos com um código: só o plano da Omni (30 dias, duas notas)", async () => {
  const { processarPrepararPlanos } = await import("../../supabase/functions/assinatura-fiscal/core.ts");
  const { fetch, planos } = pagarme();
  const r = await processarPrepararPlanos(
    { acao: "preparar_planos", codigos: ["escritorio_1000_teste30_duas_notas"] }, "certo", { env: ENV, fetch, segredoOk: async () => true },
  );
  assert.equal(r.http, 200, JSON.stringify(r.body));
  assert.equal(planos.length, 1);
  assert.equal(planos[0].trial_period_days, 30);
  assert.equal(planos[0].items[0].pricing_scheme.price, 69400);
  const ruim = await processarPrepararPlanos({ codigos: ["escritorio_5"] }, "certo", { env: ENV, fetch, segredoOk: async () => true });
  assert.equal(ruim.http, 400, "faixa antiga com um tipo de nota tem id fixo: não é automático");
});
