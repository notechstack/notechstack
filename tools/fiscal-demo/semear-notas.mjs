// Dados de exemplo para avaliar as tabelas de notas do painel (Relatórios e NF-e) na demonstração local:
//   cd tools/fiscal-demo && node --import tsx semear-notas.mjs      (com o `npm run fiscal:demo` no ar)
// Cria (ou reaproveita) a conta Escritório `escritorio@demo.local` no banco LOCAL, com 6 empresas, ~330 NFS-e e ~80
// NF-e espalhadas pelos últimos 75 dias: emitidas, canceladas, recusadas e na fila, com XML de verdade (DPS do motor +
// NFS-e do simulador do sandbox; NF-e montada pelo builder), para o PDF, o XML e o .zip em lote funcionarem.
// O login é o da demo: e-mail `escritorio@demo.local` e o código fixo 123456. Rodar de novo troca só as notas.
// Nada daqui toca produção: a conexão é fixa no banco local (127.0.0.1:54322).
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDps } from '../../app/api/_lib/dps-builder.ts';
import { chaveSimulada, nfseSimulada } from '../../app/api/_lib/sandbox/sefin-simulada.ts';
import { renderDanfse } from '../../app/api/_lib/danfse-renderer.ts';
import { montarNfe } from '../../app/api/_lib/nfe/nfe-builder.ts';
import { renderDanfe } from '../../app/api/_lib/nfe/danfe.ts';
import { nfeProc } from '../../app/api/_lib/nfe/sefaz-client.ts';
import { createTestTenant } from '../../app/api/_tests/fixtures.ts';
import { createDb } from '../../app/api/_lib/db.ts';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pg = createRequire(resolve(raiz, 'app', 'package.json'))('pg');
const BANCO = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const SITE = 'http://localhost:3000';
const EMAIL = 'escritorio@demo.local';
const DIA = 24 * 3600 * 1000;

// Sorteio com semente: a mesma massa de dados a cada rodada (só as datas andam com o dia de hoje).
let semente = 20261201;
const sorteio = () => { semente = (semente * 1103515245 + 12345) & 0x7fffffff; return semente / 0x7fffffff; };
const um = (lista) => lista[Math.floor(sorteio() * lista.length)];
const entre = (a, b) => a + Math.floor(sorteio() * (b - a + 1));

function dv(base, pesos) {
  const r = [...base].reduce((t, c, i) => t + Number(c) * pesos[i], 0) % 11;
  return r < 2 ? '0' : String(11 - r);
}
function cnpjValido(raizOito) {
  const b = raizOito + '0001';
  const d1 = dv(b, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return b + d1 + dv(b + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
}
function cpfValido(nove) {
  const d = (s) => { const r = ([...s].reduce((t, c, i) => t + Number(c) * (s.length + 1 - i), 0) * 10) % 11; return r === 10 ? '0' : String(r); };
  const d1 = d(nove);
  return nove + d1 + d(nove + d1);
}

const EMPRESAS = [
  { razao: 'Contábil Horizonte Ltda', raiz: '77710001', servicos: [['170201', 'Honorários contábeis', [650, 2400]], ['170201', 'Abertura de empresa', [900, 1800]], ['170101', 'Assessoria fiscal mensal', [400, 1500]]] },
  { razao: 'Clínica Vida Plena Ltda', raiz: '77710002', servicos: [['040101', 'Consulta médica', [180, 450]], ['040101', 'Procedimento ambulatorial', [600, 2800]], ['040301', 'Exames laboratoriais', [90, 700]]] },
  { razao: 'Oficina Dois Irmãos ME', raiz: '77710003', servicos: [['140101', 'Revisão de frota', [300, 4200]], ['140101', 'Troca de óleo e filtros', [120, 480]], ['140101', 'Alinhamento e balanceamento', [150, 380]]] },
  { razao: 'Studio Aurora Design Ltda', raiz: '77710004', servicos: [['230101', 'Criação de identidade visual', [1500, 9000]], ['010701', 'Manutenção de site', [350, 1200]], ['170601', 'Campanha de mídia paga', [800, 5200]]] },
  { razao: 'Padaria Pão Quente Ltda', raiz: '77710005', nfe: true, servicos: [['170901', 'Buffet para evento', [900, 6500]]] },
  { razao: 'Mercado Bom Preço Ltda', raiz: '77710006', nfe: true, servicos: [['160201', 'Entrega de compras', [25, 180]]] },
];
const TOMADORES = [
  ['Transportes Aurora S.A.', cnpjValido('44555666')], ['Construtora Pedra Azul Ltda', cnpjValido('11222333')], ['Colégio São João', cnpjValido('22333444')],
  ['Restaurante Sabor & Arte', cnpjValido('33444555')], ['Farmácia Central de Atibaia', cnpjValido('55666777')], ['Hotel Serra Verde Ltda', cnpjValido('66777888')],
  ['Imobiliária Novo Lar', cnpjValido('88999000')], ['Agropecuária Três Rios', cnpjValido('99000111')], ['Maria da Silva', cpfValido('529982247')],
  ['João Pereira dos Santos', cpfValido('390533447')], ['Ana Beatriz Carvalho', cpfValido('123456789')], ['Carlos Eduardo Nogueira', cpfValido('987654321')],
  ['Condomínio Edifício Itamaracá', cnpjValido('12121212')], ['Associação dos Moradores do Jardim Europa', cnpjValido('34343434')],
];
const PRODUTOS = [
  ['Pão francês congelado cx 5kg', '1905.90.90', 'CX', [48, 92]], ['Bolo de fubá 1kg', '1905.90.20', 'UN', [18, 32]], ['Farinha de trigo 25kg', '1101.00.10', 'SC', [95, 140]],
  ['Café torrado e moído 500g', '0901.21.00', 'PCT', [16, 29]], ['Arroz tipo 1 5kg', '1006.30.21', 'PCT', [24, 36]], ['Óleo de soja 900ml', '1507.90.11', 'UN', [7, 11]],
  ['Detergente neutro 500ml cx 24', '3402.20.00', 'CX', [52, 78]], ['Queijo minas padrão kg', '0406.90.20', 'KG', [39, 58]],
];
const DESTINATARIOS = TOMADORES.filter((t) => t[1].length === 14).slice(0, 7);

/** Usuário do GoTrue pelo caminho de verdade: pedir o código cria o usuário com o e-mail confirmado. */
async function garantirUsuario(c) {
  const achar = async () => (await c.query('select id from auth.users where lower(email) = $1', [EMAIL])).rows[0]?.id ?? null;
  let id = await achar();
  if (id) return id;
  const config = await (await fetch(`${SITE}/agentes/fiscal/config.js`)).text();
  const anon = /"anonKey":\s*"([^"]+)"/.exec(config)?.[1];
  if (!anon) throw new Error('não li a chave anon da demo; o `npm run fiscal:demo` está no ar?');
  const r = await fetch(`${SITE}/functions/v1/fiscal-acesso`, {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: anon, authorization: `Bearer ${anon}` }, body: JSON.stringify({ email: EMAIL }),
  });
  if (!r.ok) throw new Error(`fiscal-acesso respondeu ${r.status}; as edge functions da demo estão no ar?`);
  id = await achar();
  if (!id) throw new Error('o usuário não foi criado pelo fiscal-acesso');
  return id;
}

/** A conta Escritório e as empresas (só na primeira vez). Devolve [{id, cnpj, razao, nfe, servicos}], a mãe primeiro. */
async function garantirConta(c, db, userId) {
  const { rows } = await c.query(
    `select t.id from nofiscal.fiscal_accounts a join nofiscal.fiscal_tenants t on t.client_id = a.client_id where a.user_id = $1`, [userId]);
  let maeId = rows[0]?.id ?? null;
  if (!maeId) {
    const clientId = randomUUID();
    const telefone = `+55119${Array.from(randomBytes(8), (b) => String(b % 10)).join('')}`;
    await c.query('insert into public.clients (id, name, slug) values ($1, $2, $3)', [clientId, EMPRESAS[0].razao, `fiscal-demo-${clientId}`]);
    await c.query(`insert into public.memberships (user_id, client_id, role) values ($1, $2, 'CLIENT')`, [userId, clientId]);
    await c.query(
      `insert into nofiscal.fiscal_accounts (user_id, email, phone_e164, email_verified_at, phone_verified_at, client_id) values ($1, $2, $3, now(), now(), $4)`,
      [userId, EMAIL, telefone, clientId]);
    for (const [i, e] of EMPRESAS.entries()) {
      const t = await createTestTenant(db, {});
      await c.query(
        `update nofiscal.fiscal_tenants
            set cnpj = $2, razao_social = $3, plan = 'escritorio_1000', monthly_note_limit = nofiscal.limite_do_plano('escritorio_1000'),
                codigo_servico_nacional = $4, onboarding_etapa = 'concluido', client_id = $5, escritorio_tenant_id = $6,
                tipos_nota = case when $5::uuid is not null then array['nfse', 'nfe'] else tipos_nota end
          where id = $1`,
        [t.id, cnpjValido(e.raiz), e.razao, e.servicos[0][0], i === 0 ? clientId : null, i === 0 ? null : maeId]);
      if (i === 0) {
        maeId = t.id;
        await c.query(`insert into nofiscal.fiscal_phones (tenant_id, phone_e164, role, verified_at) values ($1, $2, 'owner', now())`, [t.id, telefone]);
        await c.query(
          `insert into nofiscal.fiscal_subscriptions (tenant_id, plano, com_teste, pagarme_subscription_id, status, aceite_em, aceite_texto)
           values ($1, 'pro', false, $2, 'paga', now(), 'Li e aceito os Termos (demonstração)')`, [t.id, `sub_demo_${randomBytes(6).toString('hex')}`]);
      }
    }
  }
  const { rows: empresas } = await c.query(
    `select id, cnpj, razao_social from nofiscal.fiscal_tenants where id = $1 or escritorio_tenant_id = $1 order by id = $1 desc, cnpj`, [maeId]);
  return empresas.map((t) => ({ ...t, ...EMPRESAS.find((e) => cnpjValido(e.raiz) === t.cnpj) })).filter((t) => t.servicos);
}

/** Um instante no dia `hoje - diasAtras`, em horário comercial de São Paulo. */
function instante(diasAtras) {
  const d = new Date(Date.now() - diasAtras * DIA);
  d.setUTCHours(entre(11, 21), entre(0, 59), entre(0, 59), 0);
  return d > new Date() ? new Date(Date.now() - 5 * 60 * 1000) : d;
}

async function semearNfse(c, empresas) {
  let n = 0;
  for (const e of empresas) {
    const quantas = e.nfe ? 18 : entre(60, 95);
    let numero = entre(1200, 4800);
    const dias = Array.from({ length: quantas }, () => Math.floor(sorteio() * sorteio() * 76)).sort((a, b) => b - a);
    for (const [i, diasAtras] of dias.entries()) {
      const [codigo, descricao, faixa] = um(e.servicos);
      const [nome, documento] = um(TOMADORES.filter((t) => t[1] !== e.cnpj));
      const valor = (entre(faixa[0] * 100, faixa[1] * 100) / 100).toFixed(2);
      const em = instante(diasAtras);
      const sorte = sorteio();
      const status = diasAtras === 0 && i === dias.length - 1 ? 'queued' : sorte < 0.04 ? 'rejected' : sorte < 0.08 ? 'cancelled' : 'issued';
      const mes = em.toLocaleDateString('pt-BR', { month: 'long', timeZone: 'America/Sao_Paulo' });
      const payload = {
        tomador: { [documento.length === 14 ? 'cnpj' : 'cpf']: documento, nome, ...(sorteio() < 0.6 ? { email: `financeiro@${nome.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '').slice(0, 14)}.com.br` } : {}) },
        servico: { codigo_servico_nacional: codigo, descricao: `${descricao} de ${mes}` },
        valor,
      };
      const comXml = status === 'issued' || status === 'cancelled';
      let chave = null, xml = null, xmlDps = null;
      numero += 1;
      if (comXml) {
        const dps = buildDps({
          tenant: { id: e.id, cnpj: e.cnpj, razao_social: e.razao_social, inscricao_municipal: null, codigo_municipio_ibge: '3550308', regime: 'simples', ambiente: 'producao_restrita', p_tot_trib_sn: '6.00' },
          serie: '1', numero, payload, now: em,
        });
        xmlDps = dps.xml;
        chave = chaveSimulada(dps.xml, numero);
        xml = nfseSimulada({ dpsXml: dps.xml, chave, nNFSe: numero, dhProc: em.toISOString().replace(/\.\d+Z$/, '-00:00'), emitente: { nome: e.razao_social.toUpperCase(), municipio: 'São Paulo', codigoMunicipio: '3550308', uf: 'SP' } });
      }
      const { rows } = await c.query(
        `insert into nofiscal.fiscal_invoices (tenant_id, external_id, status, payload, dps_serie, dps_numero, chave_acesso, xml_dps, xml_nfse, issued_at, cancelled_at, created_at, last_error_code, last_error)
         values ($1, $2, $3, $4, case when $5::bigint is null then null else '1' end, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
        [e.id, `demo-${randomUUID()}`, status, JSON.stringify(payload), status === 'queued' ? null : numero, chave, xmlDps, xml,
          comXml ? em : null, status === 'cancelled' ? new Date(em.getTime() + 3600_000) : null, new Date(em.getTime() - 40_000),
          status === 'rejected' ? 'E0312' : null, status === 'rejected' ? 'E0312: código de tributação não permitido para o município' : null]);
      if (status === 'issued' && payload.tomador.email && sorteio() < 0.7) {
        await c.query(`insert into nofiscal.fiscal_invoice_entregas (invoice_id, canal, papel, destino, status, created_at) values ($1, 'email', 'tomador', $2, $3, $4)`,
          [rows[0].id, payload.tomador.email, sorteio() < 0.93 ? 'enviado' : 'falhou', new Date(em.getTime() + 60_000)]);
      }
      n++;
    }
  }
  return n;
}

async function semearNfe(c, empresas) {
  let n = 0;
  for (const e of empresas.filter((x) => x.nfe)) {
    let numero = entre(300, 900);
    const dias = Array.from({ length: entre(36, 46) }, () => Math.floor(sorteio() * 70)).sort((a, b) => b - a);
    for (const [i, diasAtras] of dias.entries()) {
      const [nome, documento] = um(DESTINATARIOS.filter((t) => t[1] !== e.cnpj));
      const itens = Array.from({ length: entre(1, 4) }, (_, k) => {
        const [descricao, ncm, unidade, faixa] = um(PRODUTOS);
        return { codigo: `P${String(k + 1).padStart(3, '0')}`, descricao, ncm, cfop: '5102', unidade, quantidade: entre(1, 40), valorUnitario: entre(faixa[0] * 100, faixa[1] * 100) / 100, csosn: '102' };
      });
      const total = Math.round(itens.reduce((t, it) => t + it.quantidade * it.valorUnitario, 0) * 100) / 100;
      const em = instante(diasAtras);
      const sorte = sorteio();
      const status = diasAtras === 0 && i === dias.length - 1 ? 'queued' : sorte < 0.05 ? 'rejected' : sorte < 0.1 ? 'cancelled' : 'authorized';
      numero += 1;
      const pedido = {
        destinatario: { documento, nome, indicadorIE: '9', endereco: { logradouro: 'Av. Paulista', numero: String(entre(100, 2400)), bairro: 'Bela Vista', codigoMunicipio: '3550308', uf: 'SP', cep: '01310-100' } },
        itens, pagamentos: [{ forma: '15', valor: total }], naturezaOperacao: 'Venda de mercadoria',
        informacoesComplementares: 'Documento emitido por ME ou EPP optante pelo Simples Nacional.',
      };
      let chave = null, xmlNfe = null, proc = null;
      if (status !== 'queued') {
        const montada = montarNfe({
          ...pedido, ambiente: 'homologacao', serie: 1, numero, emissao: em, codigoNumerico: String(entre(10000000, 99999999)),
          emitente: { cnpj: e.cnpj, razaoSocial: e.razao_social, inscricaoEstadual: '222333444555', crt: '1',
            endereco: { logradouro: 'Rua Coronel Teofilo Leme', numero: '100', bairro: 'Centro', codigoMunicipio: '3507605', uf: 'SP', cep: '12900-000' } },
        });
        chave = montada.chave; xmlNfe = montada.xml;
        if (status !== 'rejected') {
          proc = nfeProc(xmlNfe, `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SP_DEMO</verAplic><chNFe>${chave}</chNFe><dhRecbto>${em.toISOString().replace(/\.\d+Z$/, '-00:00')}</dhRecbto><nProt>1352600${String(numero).padStart(8, '0')}</nProt><digVal>demo</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>`);
        }
      }
      await c.query(
        `insert into nofiscal.fiscal_nfe (tenant_id, external_id, origem, status, ambiente, payload, serie, numero, valor_total, destinatario_documento, destinatario_nome,
                                          chave, xml_assinado, xml_proc, protocolo, last_error_code, last_error, authorized_at, cancelled_at, created_at)
         values ($1, $2, 'painel', $3, 'homologacao', $4, 1, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [e.id, `demo-${randomUUID()}`, status, JSON.stringify(pedido), numero, total.toFixed(2), documento, nome, chave, xmlNfe, proc,
          proc ? `1352600${String(numero).padStart(8, '0')}` : null, status === 'rejected' ? '539' : null,
          status === 'rejected' ? 'Rejeição: duplicidade de NF-e com diferença na chave de acesso' : null,
          proc ? em : null, status === 'cancelled' ? new Date(em.getTime() + 2 * 3600_000) : null, new Date(em.getTime() - 30_000)]);
      n++;
    }
  }
  return n;
}

const c = new pg.Client({ connectionString: BANCO });
await c.connect();
const pool = new pg.Pool({ connectionString: BANCO, max: 2 });
try {
  const userId = await garantirUsuario(c);
  const empresas = await garantirConta(c, createDb(pool), userId);
  const ids = empresas.map((e) => e.id);
  // Só as notas desta semeadura saem (external_id `demo-…`); o que a pessoa emitiu na demo fica.
  await c.query(`delete from nofiscal.fiscal_invoice_entregas where invoice_id in (select id from nofiscal.fiscal_invoices where tenant_id = any($1::uuid[]) and external_id like 'demo-%')`, [ids]);
  await c.query(`delete from nofiscal.fiscal_invoices where tenant_id = any($1::uuid[]) and external_id like 'demo-%'`, [ids]);
  await c.query(`delete from nofiscal.fiscal_nfe where tenant_id = any($1::uuid[]) and external_id like 'demo-%'`, [ids]);
  const nfse = await semearNfse(c, empresas);
  const nfe = await semearNfe(c, empresas);
  // Os dois PDFs saem de uma nota semeada: se o XML não servisse ao renderizador, o erro aparece aqui e não na demo.
  const { rows: [a] } = await c.query(`select xml_nfse from nofiscal.fiscal_invoices where tenant_id = any($1::uuid[]) and xml_nfse is not null limit 1`, [ids]);
  const { rows: [b] } = await c.query(`select xml_proc from nofiscal.fiscal_nfe where tenant_id = any($1::uuid[]) and xml_proc is not null limit 1`, [ids]);
  const danfse = await renderDanfse(a.xml_nfse);
  const danfe = await renderDanfe(b.xml_proc);
  console.log(`[semear] ${empresas.length} empresas, ${nfse} NFS-e e ${nfe} NF-e na conta ${EMAIL} (DANFSe de ${danfse.byteLength} bytes, DANFE de ${danfe.byteLength} bytes).`);
  console.log(`[semear] entre em ${SITE}/agentes/fiscal/conta/#relatorios com ${EMAIL} e o código 123456.`);
} finally {
  await c.end();
  await pool.end();
}
