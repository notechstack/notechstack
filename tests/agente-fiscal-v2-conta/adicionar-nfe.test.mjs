// Adicionar NF-e à mensalidade (fiscal-conta `adicionar_nfe`, migração 20261204090000). Só o núcleo, com dublês do
// banco e do Pagar.me: não precisa do banco local. As funções SQL ficam em supabase/tests/agente_fiscal_adicionar_nfe.
import test from "node:test";
import assert from "node:assert/strict";
import { precoDaNfe, processarConta } from "../../supabase/functions/fiscal-conta/core.ts";

const API = "https://pagarme.simulado/core/v5";
const ENV = { PAGARME_ASSINATURA_SECRET_KEY: "sk_test_x", PAGARME_ASSINATURA_API_URL: `${API}/`, PAGARME_ASSINATURA_AMBIENTE: "sandbox" };
const SUB = "sub_bragantina";

function estado({ plano = "escritorio_5", ciclo = "mensal", agendado = null, sub = SUB } = {}) {
  return {
    tenant_id: "eb74ab2c-41ed-489b-905a-fb5440c00246",
    onboarding_etapa: "pronto",
    plano,
    empresa: {},
    assinatura: {
      id: "s1", status: "pendente", com_teste: true, em_teste: true, trial_ends_at: null,
      cancelamento_agendado_para: agendado, cancelamento_origem: null, pagarme_subscription_id: sub, periodo_fim: null, ciclo,
    },
    certificado: null,
    fiscal: {},
  };
}

function pagarme(preco, { desconto = 200, put = 200 } = {}) {
  const chamadas = [];
  const fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    chamadas.push({ url, method: init.method, body });
    let http = 200, json = {};
    if (init.method === "GET" && url.endsWith("/items")) {
      json = { data: [{ id: "si_velho", status: "deleted" }, { id: "si_1", status: "active", pricing_scheme: { price: preco } }] };
    } else if (init.method === "PUT") http = put;
    else if (init.method === "POST" && url.endsWith("/discounts")) http = desconto;
    return { ok: http < 300, status: http, json: async () => json };
  };
  return { fetch, chamadas };
}

async function conta(body, { e = estado(), gateway = pagarme(29700), cupom = null, nfe = { emite: true, na_mensalidade: false } } = {}) {
  const registros = [];
  const validacoes = [];
  const r = await processarConta("POST", body, {
    env: ENV,
    fetch: gateway.fetch,
    sessao: async () => "user-1",
    estado: async () => e,
    configurar: async () => ({ ok: true }),
    trocarPlano: async () => ({ ok: true }),
    agendarCancelamento: async () => ({ status: "agendado" }),
    apagarConta: async () => ({ ok: true }),
    nfe: async () => nfe,
    validarCupomNfe: async (t, c) => { validacoes.push(c); return cupom; },
    registrarNfe: async (t, c) => { registros.push(c); return { ok: true }; },
    log: () => {},
  });
  return { ...r, chamadas: gateway.chamadas, registros, validacoes };
}

const FUNDADOR = { ok: true, codigo: "FUNDADORNFE", tipo: "valor", valor: 5000, ciclos: 12, cortesia: false };

test("a NF-e soma R$ 197 em toda faixa do Escritório; Inicial e Pro não têm", () => {
  for (const p of ["escritorio_5", "escritorio_1000", "escritorio_20", "escritorio_50", "escritorio_10000"]) {
    assert.equal(precoDaNfe(p), 19700, p);
  }
  assert.equal(precoDaNfe("pro"), null);
});

test("Bragantina: item vai a R$ 494, desconto de R$ 50 por 12 cobranças no item, banco registra o cupom", async () => {
  const r = await conta({ acao: "adicionar_nfe", confirmar: true, cupom: " fundadornfe " }, { cupom: FUNDADOR });
  assert.equal(r.http, 200, JSON.stringify(r.body));
  assert.deepEqual(r.validacoes, ["FUNDADORNFE"]);
  assert.equal(r.chamadas.length, 3);
  assert.equal(r.chamadas[0].url, `${API}/subscriptions/${SUB}/items`);
  assert.equal(r.chamadas[1].method, "PUT");
  assert.equal(r.chamadas[1].url, `${API}/subscriptions/${SUB}/items/si_1`);
  assert.deepEqual(r.chamadas[1].body.pricing_scheme, { scheme_type: "unit", price: 49400 });
  assert.match(r.chamadas[1].body.name, /com NFS-e e NF-e$/);
  assert.equal(r.chamadas[2].url, `${API}/subscriptions/${SUB}/discounts`);
  assert.deepEqual(r.chamadas[2].body, { value: 5000, discount_type: "flat", item_id: "si_1", cycles: 12 });
  assert.deepEqual(r.registros, ["FUNDADORNFE"]);
  assert.equal(r.body.nfe.preco_centavos, 19700);
});

test("sem cupom: só o item muda, sem desconto", async () => {
  const r = await conta({ acao: "adicionar_nfe", confirmar: true });
  assert.equal(r.http, 200, JSON.stringify(r.body));
  assert.equal(r.chamadas.length, 2);
  assert.deepEqual(r.registros, [null]);
});

test("já cobrada: não muda o Pagar.me, só confere a conta", async () => {
  const r = await conta({ acao: "adicionar_nfe", confirmar: true }, { gateway: pagarme(49400) });
  assert.equal(r.http, 200);
  assert.equal(r.chamadas.length, 1);
  assert.deepEqual(r.registros, [null]);
});

test("cupom recusado: nada muda", async () => {
  const r = await conta({ acao: "adicionar_nfe", confirmar: true, cupom: "FUNDADOR5" }, { cupom: { ok: false, motivo: "CUPOM_PLANO" } });
  assert.equal(r.http, 422);
  assert.equal(r.body.error_code, "CUPOM_PLANO");
  assert.equal(r.chamadas.length, 0);
  assert.equal(r.registros.length, 0);
});

test("cupom maior que a NF-e não vale", async () => {
  const r = await conta({ acao: "adicionar_nfe", confirmar: true, cupom: "X100" }, { cupom: { ...FUNDADOR, valor: 19700 } });
  assert.equal(r.http, 422);
  assert.equal(r.chamadas.length, 0);
});

test("desconto recusado pelo Pagar.me: o item volta a R$ 297 e o banco não muda", async () => {
  const r = await conta({ acao: "adicionar_nfe", confirmar: true, cupom: "FUNDADORNFE" }, { cupom: FUNDADOR, gateway: pagarme(29700, { desconto: 500 }) });
  assert.equal(r.http, 502);
  assert.equal(r.chamadas.length, 4);
  assert.equal(r.chamadas[3].method, "PUT");
  assert.equal(r.chamadas[3].body.pricing_scheme.price, 29700);
  assert.equal(r.registros.length, 0);
});

test("barreiras: sem confirmar, preço fora do esperado, semestral, cancelamento agendado, Pro e cortesia", async () => {
  assert.equal((await conta({ acao: "adicionar_nfe" })).body.error_code, "CONFIRMACAO_INVALIDA");
  const estranho = await conta({ acao: "adicionar_nfe", confirmar: true }, { gateway: pagarme(24700) });
  assert.equal(estranho.body.error_code, "NFE_COM_A_NO");
  assert.equal(estranho.chamadas.length, 1);
  const sem = await conta({ acao: "adicionar_nfe", confirmar: true }, { e: estado({ ciclo: "semestral" }) });
  assert.equal(sem.body.error_code, "NFE_COM_A_NO");
  assert.equal(sem.chamadas.length, 0);
  const ag = await conta({ acao: "adicionar_nfe", confirmar: true }, { e: estado({ agendado: "2027-01-01T00:00:00Z" }) });
  assert.equal(ag.body.error_code, "CANCELAMENTO_AGENDADO");
  const pro = await conta({ acao: "adicionar_nfe", confirmar: true }, { e: estado({ plano: "pro" }) });
  assert.equal(pro.body.error_code, "NFE_SO_ESCRITORIO");
  const cort = await conta({ acao: "adicionar_nfe", confirmar: true }, { e: estado({ sub: "cortesia_x" }) });
  assert.equal(cort.body.error_code, "NFE_COM_A_NO");
  assert.equal(cort.chamadas.length, 0);
});

test("estado do Escritório leva a NF-e para a página", async () => {
  const r = await conta({ acao: "estado" });
  assert.deepEqual(r.body.nfe, { emite: true, na_mensalidade: false, preco_centavos: 19700 });
});
