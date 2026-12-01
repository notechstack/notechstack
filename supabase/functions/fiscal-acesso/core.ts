// fiscal-acesso: código de 6 dígitos por e-mail para o cadastro e a conta do nó.fiscal (critérios 5, 7 e 9;
// Landing "fiscal-acesso: forma" e "fiscal-acesso {acao:'verificar'}", lote A). Molde: auditor-acesso
// (copiado). Público (verify_jwt = false). Núcleo testável: sem Deno e sem supabase-js.
// Enviar ({email} ou {acao:'enviar', email}):
//   - 202 igual exista ou não a conta (não revela quem é cliente).
//   - Contas do sistema (NO_ADMIN, MARKETING_AGENT): 202 sem envio.
//   - Usuário novo nasce com app_metadata.role = 'FISCAL_CLIENT'; conta existente não é alterada.
//   - O código é sorteado aqui e só o hash fica no banco (public.fiscal_acesso_novo_codigo). Cada pedido tem o
//     seu código e os anteriores continuam valendo: várias pessoas do escritório entram na mesma conta ao mesmo
//     tempo, cada uma com o seu código e a sua sessão (01/12/2026). Antes, o código era o OTP do GoTrue, que
//     guarda um só por usuário: cada pedido novo invalidava o anterior.
//   - Limite: 10 por e-mail, 20 por IP, 300 no total, por hora (public.fiscal_acesso_preparar; só hashes).
// Verificar ({acao:'verificar', email, codigo}):
//   - O código é conferido e reservado no banco (public.fiscal_acesso_usar_codigo): vencido, incorreto (5
//     tentativas por e-mail), esgotado e já usado são decididos do lado servidor; uso único por pedido.
//   - Certo: a sessão nova sai do GoTrue por um OTP de uso imediato (generateLink + POST /auth/v1/verify), que
//     nunca sai daqui. Cada login é uma sessão própria; nenhuma derruba a outra (o GoTrue não revoga as demais).
// Código fixo da demonstração (FISCAL_CODIGO_FIXO_DEMO): só vale com FISCAL_SITE_URL em localhost, para percorrer
//   o cadastro com e-mail de teste. Nunca roda em produção.

import { corsFiscal, json } from "../_shared/fiscal/cors.ts";
import { emailCodigo, type Email } from "../_shared/fiscal/email.ts";
import { chaveIp, ipDaBorda, sha256 } from "../_shared/fiscal/rede.ts";

export type Preparo = { permitido: boolean; user_id: string | null; papel: string | null };
export type Conferencia = {
  status: "correto" | "incorreto" | "esgotou" | "esgotado" | "vencido";
  id?: number;
  restantes?: number;
};
export type Sessao = { access_token: string; refresh_token: string; expires_at: number };
export type VerificacaoGoTrue = { ok: true; sessao: Sessao } | { ok: false };

export type AcessoDeps = {
  env: (k: string) => string | undefined;
  preparar: (email: string, chaveEmail: string, chaveIp: string) => Promise<Preparo>;
  criarUsuario: (email: string, appMetadata: Record<string, unknown>) => Promise<string>;
  enviar: (para: string, email: Email) => Promise<string>;
  /** Código de 6 dígitos para o e-mail; padrão: sorteio com crypto.getRandomValues. */
  sortearCodigo?: () => string;
  /** public.fiscal_acesso_novo_codigo: mais um código em aberto para o e-mail. */
  novoCodigo: (chaveEmail: string, codigoHash: string) => Promise<void>;
  /** public.fiscal_acesso_usar_codigo: confere e, se certo, reserva (uso único). */
  usarCodigo: (chaveEmail: string, codigoHash: string, validadeS: number) => Promise<Conferencia>;
  /** public.fiscal_acesso_devolver_codigo: desfaz a reserva quando o GoTrue falhou de forma passageira. */
  devolverCodigo: (id: number) => Promise<void>;
  /** properties.email_otp de auth.admin.generateLink({type:'magiclink'}): OTP de uso imediato, só para abrir a sessão. */
  gerarCodigo: (email: string) => Promise<string>;
  /** POST /auth/v1/verify {type:'email', email, token}; 4xx → {ok:false}; rede ou 5xx → lança. */
  verificarNoGoTrue: (email: string, codigo: string) => Promise<VerificacaoGoTrue>;
  log?: (evento: string, detalhe?: Record<string, unknown>) => void;
};

const PAPEIS_DO_SISTEMA = new Set(["NO_ADMIN", "MARKETING_AGENT"]);
const RE_EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const VALIDADE_PADRAO_S = 3600;
// Dois logins da mesma conta no mesmo instante trocam o OTP um do outro no GoTrue; quem perdeu tenta de novo.
const TENTATIVAS_SESSAO = 3;

const MSG: Record<string, string> = {
  email_invalido: "Confira o e-mail digitado.",
  codigo_invalido: "O código tem 6 números.",
  limite: "Muitos pedidos de código. Espere um pouco e tente de novo.",
  indisponivel: "Não conseguimos concluir agora. Tente de novo em alguns minutos.",
  codigo_incorreto: "Código incorreto",
  codigo_vencido: "Peça um código novo",
  codigo_esgotado: "Peça um código novo",
};

type H = Record<string, string>;

function falha(status: number, motivo: string, h: H, extra: Record<string, unknown> = {}) {
  return json(status, { ok: false, motivo, error_code: motivo.toUpperCase(), mensagem: MSG[motivo] ?? MSG.indisponivel, ...extra }, h);
}

function validade(env: AcessoDeps["env"]): number {
  const n = Number(env("FISCAL_CODIGO_VALIDADE_S"));
  return Number.isInteger(n) && n > 0 ? n : VALIDADE_PADRAO_S;
}

/** Código fixo da demo, ou null. Exige o site em localhost: em produção a variável sozinha não liga nada. */
export function codigoFixoDaDemo(env: AcessoDeps["env"]): string | null {
  const codigo = (env("FISCAL_CODIGO_FIXO_DEMO") || "").trim();
  const site = (env("FISCAL_SITE_URL") || "").trim();
  if (!/^\d{6}$/.test(codigo)) return null;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(site) ? codigo : null;
}

export async function hashDoCodigo(sal: string, email: string, codigo: string): Promise<string> {
  return await sha256(`${sal}:codigo:${email}:${codigo}`);
}

/** 6 dígitos uniformes (rejeita o resto da divisão para não enviesar). */
export function sortearCodigo(): string {
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= 4294000000);
  return String(n[0] % 1000000).padStart(6, "0");
}

/** Sessão nova do GoTrue para o e-mail: um OTP de uso imediato, conferido na hora. Rede ou 5xx → lança. */
export async function abrirSessao(email: string, deps: AcessoDeps): Promise<VerificacaoGoTrue> {
  for (let i = 0; i < TENTATIVAS_SESSAO; i++) {
    const v = await deps.verificarNoGoTrue(email, await deps.gerarCodigo(email));
    if (v.ok) return v;
  }
  return { ok: false };
}

export async function handle(req: Request, deps: AcessoDeps): Promise<Response> {
  const log = deps.log ?? (() => {});
  const h = corsFiscal(req.headers.get("origin"), deps.env);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return falha(405, "metodo", h);

  const sal = deps.env("FISCAL_ACESSO_SALT");
  if (!sal) {
    log("fiscal_acesso_config_ausente");
    return falha(503, "config_ausente", h);
  }

  const bruto = await req.text();
  if (bruto.length > 4096) return falha(400, "json", h);
  let corpo: { email?: unknown; acao?: unknown; codigo?: unknown };
  try {
    corpo = JSON.parse(bruto);
    if (!corpo || typeof corpo !== "object") throw new Error();
  } catch {
    return falha(400, "json", h);
  }
  const email = typeof corpo.email === "string" ? corpo.email.trim().toLowerCase() : "";
  if (!RE_EMAIL.test(email)) return falha(400, "email_invalido", h);
  const chaveEmail = await sha256(`${sal}:email:${email}`);

  if (corpo.acao === "verificar") return await verificar(email, chaveEmail, corpo.codigo, sal, h, deps, log);
  if (corpo.acao !== undefined && corpo.acao !== "enviar") return falha(400, "acao_invalida", h);

  const chaveIpHash = await sha256(`${sal}:ip:${chaveIp(ipDaBorda(req.headers))}`);
  let prep: Preparo;
  try {
    prep = await deps.preparar(email, chaveEmail, chaveIpHash);
  } catch {
    log("fiscal_acesso_banco_indisponivel");
    return falha(503, "indisponivel", h);
  }
  if (!prep.permitido) {
    log("fiscal_acesso_limite");
    return falha(429, "limite", h);
  }

  try {
    if (prep.papel && PAPEIS_DO_SISTEMA.has(prep.papel)) {
      log("fiscal_acesso_conta_sistema");
      return json(202, { ok: true }, h);
    }
    if (!prep.user_id) await deps.criarUsuario(email, { role: "FISCAL_CLIENT" });
    const codigo = (deps.sortearCodigo ?? sortearCodigo)();
    await deps.novoCodigo(chaveEmail, await hashDoCodigo(sal, email, codigo));
    await deps.enviar(email, emailCodigo(codigo));
  } catch (e) {
    log("fiscal_acesso_falhou", { codigo: e instanceof Error && /^[a-z_]{1,40}$/.test(e.message) ? e.message : "erro" });
    return falha(503, "indisponivel", h);
  }
  return json(202, { ok: true }, h);
}

async function verificar(
  email: string,
  chaveEmail: string,
  bruto: unknown,
  sal: string,
  h: H,
  deps: AcessoDeps,
  log: NonNullable<AcessoDeps["log"]>,
): Promise<Response> {
  const codigo = typeof bruto === "string" ? bruto.trim() : "";
  if (!/^\d{6}$/.test(codigo)) return falha(400, "codigo_invalido", h);

  if (codigo === codigoFixoDaDemo(deps.env)) {
    let v: VerificacaoGoTrue;
    try {
      v = await abrirSessao(email, deps);
    } catch {
      log("fiscal_acesso_gotrue_indisponivel");
      return falha(503, "indisponivel", h);
    }
    if (!v.ok) return falha(422, "codigo_vencido", h);
    log("fiscal_acesso_codigo_fixo_demo");
    const { access_token, refresh_token, expires_at } = v.sessao;
    return json(200, { ok: true, access_token, refresh_token, expires_at }, h);
  }

  let c: Conferencia;
  try {
    c = await deps.usarCodigo(chaveEmail, await hashDoCodigo(sal, email, codigo), validade(deps.env));
  } catch {
    log("fiscal_acesso_banco_indisponivel");
    return falha(503, "indisponivel", h);
  }

  switch (c.status) {
    case "vencido":
      return falha(422, "codigo_vencido", h);
    case "esgotado":
      return falha(422, "codigo_esgotado", h);
    case "incorreto":
      return falha(422, "codigo_incorreto", h, { tentativas_restantes: c.restantes ?? 0 });
    case "esgotou":
      log("fiscal_acesso_codigo_esgotado");
      return falha(422, "codigo_esgotado", h);
  }

  let v: VerificacaoGoTrue;
  try {
    v = await abrirSessao(email, deps);
  } catch {
    v = { ok: false };
  }
  if (!v.ok) {
    // O código não foi gasto: a pessoa tenta de novo com ele.
    log("fiscal_acesso_gotrue_indisponivel");
    if (typeof c.id === "number") {
      try {
        await deps.devolverCodigo(c.id);
      } catch {
        log("fiscal_acesso_devolucao_falhou");
      }
    }
    return falha(503, "indisponivel", h);
  }
  const { access_token, refresh_token, expires_at } = v.sessao;
  return json(200, { ok: true, access_token, refresh_token, expires_at }, h);
}

/** Cliente REST do POST /auth/v1/verify (pesquisa P4d), com fetch injetável. */
export async function verificarGoTrue(
  o: { authUrl: string; apikey?: string; email: string; codigo: string; fetch?: typeof fetch },
): Promise<VerificacaoGoTrue> {
  const f = o.fetch ?? fetch;
  const r = await f(`${o.authUrl.replace(/\/+$/, "")}/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(o.apikey ? { apikey: o.apikey } : {}) },
    body: JSON.stringify({ type: "email", email: o.email, token: o.codigo }),
  });
  // Limite do GoTrue ou falha dele: transitório, o código não é consumido.
  if (r.status >= 500 || r.status === 429) throw new Error("gotrue_transitorio");
  if (!r.ok) return { ok: false };
  const b = await r.json().catch(() => null) as Record<string, unknown> | null;
  if (!b || typeof b.access_token !== "string" || typeof b.refresh_token !== "string") throw new Error("gotrue_resposta");
  return {
    ok: true,
    sessao: { access_token: b.access_token, refresh_token: b.refresh_token, expires_at: Number(b.expires_at) },
  };
}
