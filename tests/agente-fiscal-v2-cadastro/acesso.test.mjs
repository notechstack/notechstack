// Provas de C5, C9 e C7s (.checks/agente-fiscal-v2.md, lote A).
// C5 e C9: handler real de fiscal-acesso, limite pela public.fiscal_acesso_preparar no banco local
// (service_role), GoTrue admin e Resend em dublê (o envio passa pelo enviarResend real).
// C7s: verificar pela função, com o GoTrue local de verdade (generateLink pelo admin local e /verify) e a
// contagem em public.fiscal_acesso_usar_codigo.
// Várias máquinas (01/12/2026): cada pedido tem o seu código; dois logins da mesma conta abrem duas sessões
// que continuam válidas, e sair de uma (logout scope=local) não derruba a outra.
import test from "node:test";
import assert from "node:assert/strict";
import { handle, verificarGoTrue } from "../../supabase/functions/fiscal-acesso/core.ts";
import { enviarResend } from "../../supabase/functions/_shared/fiscal/email.ts";
import {
  abrirBancos,
  apagarUsuario,
  AUTH_LOCAL,
  chaveServicoLocal,
  criarUsuario,
  emailAleatorio,
  funcoesDoBanco,
  ipAleatorio,
  sha256,
} from "./banco.mjs";

const SAL = "sal-do-acesso-de-teste";
const bancos = abrirBancos();
const banco = funcoesDoBanco(bancos.servico);
const usuarios = [];
const emails = [];
const ips = [];
test.after(async () => {
  for (const e of emails) {
    const chave = sha256(`${SAL}:email:${e}`);
    await bancos.dono.query("delete from public.fiscal_acesso_tentativas where chave_email = $1", [chave]);
    await bancos.dono.query("delete from public.fiscal_acesso_codigos_pedidos where chave_email = $1", [chave]);
  }
  for (const ip of ips) await bancos.dono.query("delete from public.fiscal_acesso_tentativas where chave_ip = $1", [sha256(`${SAL}:ip:${ip}`)]);
  for (const id of usuarios) await apagarUsuario(bancos.dono, id);
  await bancos.fechar();
});

// Dublê da Resend: guarda o corpo enviado e devolve um id.
function resend() {
  const enviados = [];
  const fetch = async (url, init) => {
    enviados.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: `email_${enviados.length}` }), { status: 200 });
  };
  return { fetch, enviados };
}

function cenario({ env = {}, deps: extra = {} } = {}) {
  const r = resend();
  const criados = [];
  const codigos = [];
  const deps = {
    env: (k) => ({ FISCAL_ACESSO_SALT: SAL, ...env })[k],
    preparar: banco.preparar,
    criarUsuario: async (email, appMetadata) => { criados.push({ email, appMetadata }); return "novo"; },
    sortearCodigo: () => {
      const c = String(100000 + Math.floor(Math.random() * 900000));
      codigos.push(c);
      return c;
    },
    enviar: (para, email) => enviarResend({
      apiUrl: (env.RESEND_API_URL || "https://api.resend.com").replace(/\/+$/, ""),
      apiKey: "re_teste", remetente: "nó.fiscal <notas@notechstack.com.br>", para, email, fetch: r.fetch,
    }),
    novoCodigo: async (chave, hash) => {
      await bancos.servico.query("select public.fiscal_acesso_novo_codigo($1, $2)", [chave, hash]);
    },
    usarCodigo: async (chave, hash, validade) =>
      (await bancos.servico.query("select public.fiscal_acesso_usar_codigo($1, $2, $3) as r", [chave, hash, validade])).rows[0].r,
    devolverCodigo: async (id) => { await bancos.servico.query("select public.fiscal_acesso_devolver_codigo($1)", [id]); },
    gerarCodigo: async () => { throw new Error("não usado"); },
    verificarNoGoTrue: async () => { throw new Error("não usado"); },
    log: () => {},
    ...extra,
  };
  return { deps, enviados: r.enviados, criados, codigos };
}

async function pedir(deps, email, ip, corpo = {}) {
  emails.push(email.trim().toLowerCase());
  ips.push(ip);
  const res = await handle(new Request("https://funcoes.local/fiscal-acesso", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": ip, Origin: "https://www.notechstack.com.br" },
    body: JSON.stringify({ email, ...corpo }),
  }), deps);
  return { status: res.status, body: await res.json() };
}

function seisDigitos(s) {
  return s.match(/\d{6}/g) ?? [];
}

test("código por e-mail: 202 para e-mail novo e existente, um código de 6 dígitos e nenhum link", async () => {
  const c = cenario();
  const novo = emailAleatorio();
  const existente = await criarUsuario(bancos.dono);
  usuarios.push(existente.id);

  const r1 = await pedir(c.deps, novo, ipAleatorio());
  const r2 = await pedir(c.deps, existente.email.toUpperCase(), ipAleatorio());
  assert.deepEqual([r1.status, r1.body], [202, { ok: true }]);
  assert.deepEqual([r2.status, r2.body], [202, { ok: true }]);

  // Só o e-mail novo vira usuário, com o papel do fiscal.
  assert.deepEqual(c.criados, [{ email: novo, appMetadata: { role: "FISCAL_CLIENT" } }]);

  assert.equal(c.enviados.length, 2);
  for (const [i, { url, body }] of c.enviados.entries()) {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(body.subject, "Seu código nó.fiscal");
    assert.deepEqual(body.to, [[novo, existente.email][i]]);
    for (const parte of [body.text, body.html]) {
      assert.deepEqual(seisDigitos(parte), [c.codigos[i]], "exatamente um código de 6 dígitos");
      assert.doesNotMatch(parte, /https?:|www\.|href=|<a[\s>]/i, "nenhum link");
    }
  }
});

test("código por e-mail: conta do sistema recebe 202 sem envio; e-mail inválido 400", async () => {
  const c = cenario();
  const admin = await criarUsuario(bancos.dono, emailAleatorio(), "NO_ADMIN");
  usuarios.push(admin.id);
  const r = await pedir(c.deps, admin.email, ipAleatorio());
  assert.equal(r.status, 202);
  assert.equal(c.enviados.length, 0);
  const ruim = await pedir(c.deps, "sem-arroba", ipAleatorio());
  assert.equal(ruim.status, 400);
  assert.equal(ruim.body.motivo, "email_invalido");
});

test("código por e-mail: RESEND_API_URL troca só a base da Resend", async () => {
  const c = cenario({ env: { RESEND_API_URL: "http://localhost:3003/" } });
  const r = await pedir(c.deps, emailAleatorio(), ipAleatorio());
  assert.equal(r.status, 202);
  assert.equal(c.enviados[0].url, "http://localhost:3003/emails");
});

// Um escritório com várias máquinas pede vários códigos na mesma hora (01/12/2026: era 3, a 4ª máquina ficava de fora).
test("limite do código: o 11º pedido do mesmo e-mail na hora responde 429 sem envio", async () => {
  const c = cenario();
  const email = emailAleatorio();
  for (let i = 0; i < 10; i++) assert.equal((await pedir(c.deps, email, ipAleatorio())).status, 202, `pedido ${i + 1}`);
  const decimoPrimeiro = await pedir(c.deps, email, ipAleatorio());
  assert.equal(decimoPrimeiro.status, 429);
  assert.equal(decimoPrimeiro.body.ok, false);
  assert.equal(decimoPrimeiro.body.motivo, "limite");
  assert.equal(c.enviados.length, 10);
});

test("limite do código: o 21º pedido do mesmo IP na hora responde 429 sem envio", async () => {
  const c = cenario();
  const ip = ipAleatorio();
  for (let i = 0; i < 20; i++) assert.equal((await pedir(c.deps, emailAleatorio(), ip)).status, 202, `pedido ${i + 1}`);
  const r = await pedir(c.deps, emailAleatorio(), ip);
  assert.equal(r.status, 429);
  assert.deepEqual([r.body.ok, r.body.motivo], [false, "limite"]);
  assert.equal(c.enviados.length, 20);
  // Sem sal, falha fechada: nada é contado nem enviado.
  const semSal = cenario({ env: { FISCAL_ACESSO_SALT: "" } });
  assert.equal((await pedir(semSal.deps, emailAleatorio(), ipAleatorio())).status, 503);
  assert.equal(semSal.enviados.length, 0);
});

// ---------------------------------------------------------------- C7s: verificar pela função

const postAuth = async (caminho, corpo) => {
  const r = await fetch(`${AUTH_LOCAL}${caminho}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

const postAdmin = async (caminho, corpo) => {
  const chave = chaveServicoLocal();
  const r = await fetch(`${AUTH_LOCAL}${caminho}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: chave, Authorization: `Bearer ${chave}` },
    body: JSON.stringify(corpo),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

// O generateLink do admin local, como o index.ts faz em produção: OTP de uso imediato para abrir a sessão.
async function otpDoAdmin(email) {
  const r = await postAdmin("/admin/generate_link", { type: "magiclink", email });
  assert.equal(r.status, 200, "admin local gerou o link");
  const otp = r.body.email_otp ?? r.body.properties?.email_otp;
  assert.match(otp, /^\d{6}$/);
  return otp;
}

// O handler real com o GoTrue local: confere no banco e abre a sessão no /verify de verdade.
function cenarioGoTrue() {
  return cenario({
    deps: {
      gerarCodigo: otpDoAdmin,
      verificarNoGoTrue: (email, codigo) => verificarGoTrue({ authUrl: AUTH_LOCAL, email, codigo }),
    },
  });
}

const ultimoCodigo = (c) => c.enviados.at(-1).body.text.match(/\d{6}/)[0];

async function usuarioComCodigo(c) {
  const u = await criarUsuario(bancos.dono);
  usuarios.push(u.id);
  assert.equal((await pedir(c.deps, u.email, ipAleatorio())).status, 202);
  return { ...u, codigo: ultimoCodigo(c) };
}

const verificar = (c, email, codigo) => pedir(c.deps, email, ipAleatorio(), { acao: "verificar", codigo });
const outro = (codigo) => String((Number(codigo) + 1) % 1000000).padStart(6, "0");

test("código errado não abre sessão: código errado responde 422 CODIGO_INCORRETO com tentativas_restantes, e o certo abre a sessão do GoTrue", async () => {
  const c = cenarioGoTrue();
  const u = await usuarioComCodigo(c);

  const errado = await verificar(c, u.email, outro(u.codigo));
  assert.equal(errado.status, 422);
  assert.equal(errado.body.error_code, "CODIGO_INCORRETO");
  assert.equal(errado.body.mensagem, "Código incorreto");
  assert.equal(errado.body.tentativas_restantes, 4);
  assert.equal("access_token" in errado.body, false);

  const certo = await verificar(c, u.email, u.codigo);
  assert.equal(certo.status, 200);
  assert.equal(typeof certo.body.access_token, "string");
  assert.equal(typeof certo.body.refresh_token, "string");
  assert.ok(certo.body.expires_at > Date.now() / 1000);

  // Código já usado não abre outra sessão.
  const repetido = await verificar(c, u.email, u.codigo);
  assert.equal(repetido.status, 422);
  assert.equal(repetido.body.error_code, "CODIGO_VENCIDO");
});

test("código errado não abre sessão: código vencido responde 422 CODIGO_VENCIDO", async () => {
  const c = cenarioGoTrue();
  const u = await usuarioComCodigo(c);
  // Enviado há 2 h; a validade padrão é 1 h (a do OTP do GoTrue).
  await bancos.dono.query("update public.fiscal_acesso_codigos_pedidos set enviado_em = now() - interval '2 hours' where chave_email = $1", [
    sha256(`${SAL}:email:${u.email}`),
  ]);
  const r = await verificar(c, u.email, u.codigo);
  assert.equal(r.status, 422);
  assert.equal(r.body.error_code, "CODIGO_VENCIDO");
  assert.equal(r.body.mensagem, "Peça um código novo");
  assert.equal("access_token" in r.body, false);
});

test("código errado não abre sessão: a 5ª tentativa errada responde 422 CODIGO_ESGOTADO", async () => {
  const c = cenarioGoTrue();
  const u = await usuarioComCodigo(c);
  for (let restantes = 4; restantes >= 1; restantes--) {
    const r = await verificar(c, u.email, outro(u.codigo));
    assert.deepEqual([r.status, r.body.error_code, r.body.tentativas_restantes], [422, "CODIGO_INCORRETO", restantes]);
  }
  const quinta = await verificar(c, u.email, outro(u.codigo));
  assert.equal(quinta.status, 422);
  assert.equal(quinta.body.error_code, "CODIGO_ESGOTADO");
  assert.equal(quinta.body.mensagem, "Peça um código novo");
  assert.equal(c.enviados.length, 1, "nenhum e-mail novo enviado sozinho");

  // Depois de esgotado, nem o código certo abre sessão: nem pela função, nem direto no GoTrue (o código do
  // e-mail é só da nó, nunca um OTP do GoTrue).
  const certo = await verificar(c, u.email, u.codigo);
  assert.deepEqual([certo.status, certo.body.error_code], [422, "CODIGO_ESGOTADO"]);
  assert.equal("access_token" in certo.body, false);
  const direto = await postAuth("/verify", { type: "email", email: u.email, token: u.codigo });
  assert.notEqual(direto.status, 200);
  assert.equal("access_token" in direto.body, false);
});

test("código errado não abre sessão: GoTrue fora responde 503 e o código continua valendo", async () => {
  let fora = true;
  const c = cenario({
    deps: {
      gerarCodigo: async () => "654321",
      verificarNoGoTrue: async () => {
        if (fora) throw new Error("gotrue_transitorio");
        return { ok: true, sessao: { access_token: "a", refresh_token: "r", expires_at: 1 } };
      },
    },
  });
  const email = emailAleatorio();
  assert.equal((await pedir(c.deps, email, ipAleatorio())).status, 202);
  const r = await verificar(c, email, c.codigos[0]);
  assert.deepEqual([r.status, r.body.motivo], [503, "indisponivel"]);
  fora = false;
  const de_novo = await verificar(c, email, c.codigos[0]);
  assert.deepEqual([de_novo.status, de_novo.body], [200, { ok: true, access_token: "a", refresh_token: "r", expires_at: 1 }]);
});

// Código fixo da demonstração (pedido de Lucca, 22/10/2026): só com o site em localhost.
test("código fixo da demo: abre sessão em localhost e não vale com o site de produção", async () => {
  const sessao = { access_token: "at", refresh_token: "rt", expires_at: 123 };
  const conferidos = [];
  const gerados = [];
  const extra = {
    gerarCodigo: async () => { const o = String(100000 + gerados.length); gerados.push(o); return o; },
    verificarNoGoTrue: async (email, codigo) => { conferidos.push(codigo); return { ok: true, sessao }; },
  };
  const local = cenario({ env: { FISCAL_CODIGO_FIXO_DEMO: "123456", FISCAL_SITE_URL: "http://localhost:3000" }, deps: extra });
  const email = emailAleatorio();
  const r = await pedir(local.deps, email, ipAleatorio(), { acao: "verificar", codigo: "123456" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, ...sessao });
  assert.deepEqual(conferidos, gerados, "a sessão sai de um código novo do GoTrue, não do fixo");
  assert.equal(gerados.length, 1);

  for (const site of ["https://www.notechstack.com.br", "", "http://localhost.evil.com"]) {
    const prod = cenario({ env: { FISCAL_CODIGO_FIXO_DEMO: "123456", FISCAL_SITE_URL: site }, deps: extra });
    const p = await pedir(prod.deps, emailAleatorio(), ipAleatorio(), { acao: "verificar", codigo: "123456" });
    assert.notEqual(p.status, 200, `site ${site || "(vazio)"}`);
    assert.equal(gerados.length, 1, `site ${site || "(vazio)"}: nenhuma sessão aberta`);
  }
});

// ---------------------------------------------------------------- Várias máquinas na mesma conta (01/12/2026)

// Chamadas que o navegador faz com a sessão: quem é (GET /user), renovar e sair.
async function comSessao(caminho, token, { metodo = "GET", corpo } = {}) {
  const r = await fetch(`${AUTH_LOCAL}${caminho}`, {
    method: metodo,
    headers: { "Content-Type": "application/json", apikey: chaveServicoLocal(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const quemSou = (s) => comSessao("/user", s.access_token);
const renovar = (s) => comSessao("/token?grant_type=refresh_token", null, { metodo: "POST", corpo: { refresh_token: s.refresh_token } });
// Como o painel sai (nofiscal.js sessao.sair): só esta sessão.
const sair = (s) => comSessao("/logout?scope=local", s.access_token, { metodo: "POST" });

async function duasMaquinas() {
  const c = cenarioGoTrue();
  const u = await criarUsuario(bancos.dono);
  usuarios.push(u.id);
  // Máquina A pede o código; antes de digitar, a máquina B pede outro. Os dois chegam na mesma caixa.
  assert.equal((await pedir(c.deps, u.email, ipAleatorio())).status, 202);
  const codigoA = ultimoCodigo(c);
  assert.equal((await pedir(c.deps, u.email, ipAleatorio())).status, 202);
  const codigoB = ultimoCodigo(c);
  assert.notEqual(codigoA, codigoB);
  return { c, u, codigoA, codigoB };
}

test("várias máquinas: dois pedidos seguidos, os dois códigos valem e abrem duas sessões que continuam válidas", async () => {
  const { c, u, codigoA, codigoB } = await duasMaquinas();

  // O código pedido primeiro continua valendo depois do segundo pedido (antes: CODIGO_INCORRETO).
  const a = await verificar(c, u.email, codigoA);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const b = await verificar(c, u.email, codigoB);
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.notEqual(a.body.refresh_token, b.body.refresh_token, "cada máquina com o seu token");

  // Cada código é de uso único.
  assert.equal((await verificar(c, u.email, codigoA)).body.error_code, "CODIGO_VENCIDO");

  // As duas sessões seguem válidas e renovam, uma depois da outra.
  for (const s of [a.body, b.body]) {
    const eu = await quemSou(s);
    assert.equal(eu.status, 200);
    assert.equal(eu.body.id, u.id);
  }
  const a2 = await renovar(a.body);
  assert.equal(a2.status, 200, "A renova");
  const b2 = await renovar(b.body);
  assert.equal(b2.status, 200, "B renova depois de A");
  assert.equal((await quemSou(a2.body)).status, 200);
  assert.equal((await quemSou(b2.body)).status, 200);
});

test("várias máquinas: sair de uma não derruba a outra", async () => {
  const { c, u, codigoA, codigoB } = await duasMaquinas();
  const a = (await verificar(c, u.email, codigoA)).body;
  const b = (await verificar(c, u.email, codigoB)).body;

  assert.equal((await sair(a)).status, 204);
  assert.notEqual((await renovar(a)).status, 200, "A saiu: o refresh de A não vale mais");
  assert.notEqual((await quemSou(a)).status, 200, "A saiu: o token de A não vale mais");

  assert.equal((await quemSou(b)).status, 200, "B continua dentro");
  const b2 = await renovar(b);
  assert.equal(b2.status, 200, "B continua renovando");
  assert.equal((await quemSou(b2.body)).status, 200);
});

test("várias máquinas: dois logins no mesmo instante, cada um com o seu código, abrem as duas sessões", async () => {
  const { c, u, codigoA, codigoB } = await duasMaquinas();
  // Os dois disputam o OTP de uso imediato do GoTrue (um generateLink troca o do outro); quem perde tenta de novo.
  const [a, b] = await Promise.all([verificar(c, u.email, codigoA), verificar(c, u.email, codigoB)]);
  assert.deepEqual([a.status, b.status], [200, 200], JSON.stringify([a.body, b.body]));
  assert.equal((await quemSou(a.body)).status, 200);
  assert.equal((await quemSou(b.body)).status, 200);
});

test("várias máquinas: o mesmo código conferido duas vezes ao mesmo tempo abre uma sessão só", async () => {
  const c = cenarioGoTrue();
  const u = await usuarioComCodigo(c);
  const rs = await Promise.all([verificar(c, u.email, u.codigo), verificar(c, u.email, u.codigo)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 422]);
  assert.equal(rs.find((r) => r.status === 422).body.error_code, "CODIGO_VENCIDO");
});

test("várias máquinas: as 5 tentativas erradas contam por e-mail, sobre todos os códigos em aberto", async () => {
  const { c, u, codigoA, codigoB } = await duasMaquinas();
  const errado = ["000000", "999999"].find((x) => x !== codigoA && x !== codigoB) ?? outro(outro(codigoA));
  for (let restantes = 4; restantes >= 1; restantes--) {
    const r = await verificar(c, u.email, errado);
    assert.deepEqual([r.status, r.body.error_code, r.body.tentativas_restantes], [422, "CODIGO_INCORRETO", restantes]);
  }
  assert.equal((await verificar(c, u.email, errado)).body.error_code, "CODIGO_ESGOTADO");
  for (const certo of [codigoA, codigoB]) {
    const r = await verificar(c, u.email, certo);
    assert.deepEqual([r.status, r.body.error_code], [422, "CODIGO_ESGOTADO"]);
  }
  // Um pedido novo volta a dar acesso.
  assert.equal((await pedir(c.deps, u.email, ipAleatorio())).status, 202);
  assert.equal((await verificar(c, u.email, ultimoCodigo(c))).status, 200);
});
