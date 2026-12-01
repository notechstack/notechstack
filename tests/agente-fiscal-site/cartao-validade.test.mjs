// Validade do cartão (Lucca, 30/11/2026): um cliente digitou "1034" e recebeu "Use o formato MM/AA.".
// O campo aceita só números (e outros separadores), formata ao digitar e manda ao Pagar.me o mesmo
// exp_month/exp_year de antes. nofiscal.js e as páginas rodam de verdade no jsdom; a rede é o dublê.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrir, abrirNaEtapa, superficie, sessaoValida, estado, preencherCartao, CARTAO } from './pagina-falsa.mjs';

const r = (status, corpo) => () => ({ status, corpo });
const js = (x) => JSON.parse(JSON.stringify(x));
const HOJE = new Date(2026, 10, 30); // 30/11/2026

async function nf() {
  const p = await abrir('/agentes/fiscal/comecar/?plano=pro');
  return p.window.noFiscal;
}

test('normaliza o que a pessoa digita para MM/AA', async () => {
  const f = await nf();
  const casos = {
    '1034': '10/34', '10/34': '10/34', '10 34': '10/34', '10-34': '10/34', '10/2034': '10/34', '102034': '10/34',
    '1/34': '01/34', '134': '01/34', ' 10 / 34 ': '10/34', '11/26': '11/26', '12/2046': '12/46'
  };
  for (const [entrada, saida] of Object.entries(casos)) {
    const v = js(f.validadeCartao(entrada, HOJE));
    assert.equal(v.texto, saida, entrada);
    assert.equal(v.erro, undefined, entrada);
  }
  assert.deepEqual(js(f.validadeCartao('1034', HOJE)), { mes: 10, ano: 2034, texto: '10/34' });
});

test('recusa mês inválido, cartão vencido e formato estranho com mensagem clara', async () => {
  const f = await nf();
  const erro = (v) => f.validadeCartao(v, HOJE).erro;
  for (const v of ['1334', '00/34', '13/34', '0034']) assert.equal(erro(v), 'Mês inválido: use de 01 a 12.', v);
  for (const v of ['10/26', '1026', '12/2025', '01/20']) assert.equal(erro(v), 'Este cartão está vencido. Confira a validade ou use outro cartão.', v);
  for (const v of ['', '1', '10', '10/3', '10/203', 'ab/cd', '10/34/1', '12345']) assert.equal(erro(v), 'Use o formato MM/AA.', JSON.stringify(v));
  assert.equal(erro('10/99'), 'Confira o ano da validade.');
  // O mês corrente ainda vale (vence no fim do mês impresso).
  assert.equal(erro('11/26'), undefined);
  // validarCartao usa a mesma regra.
  assert.equal(f.validarCartao({ validade: '1034' }, HOJE).validade, undefined);
  assert.equal(f.validarCartao({ validade: '1334' }, HOJE).validade, 'Mês inválido: use de 01 a 12.');
});

test('máscara ao digitar, apagar e colar', async () => {
  const f = await nf();
  // Digitando 1-0-3-4, um caractere por vez, como o campo recebe.
  let v = '';
  for (const c of '1034') v = f.formatarValidade(v + c, false);
  assert.equal(v, '10/34');
  assert.equal(f.formatarValidade('5', false), '05/');
  assert.equal(f.formatarValidade('1', false), '1');
  assert.equal(f.formatarValidade('10', false), '10/');
  // Backspace logo depois da barra: não devolve a barra.
  assert.equal(f.formatarValidade('10', true), '10');
  assert.equal(f.formatarValidade('1', true), '1');
  assert.equal(f.formatarValidade('', true), '');
  // Colar.
  assert.equal(f.formatarValidade('10/2034', false), '10/2034');
  assert.equal(f.formatarValidade('10 34', false), '10/34');
  assert.equal(f.formatarValidade('10-34', false), '10/34');
  assert.equal(f.formatarValidade('1/34', false), '1/34');
  assert.equal(f.formatarValidade('1034', false), '10/34');
});

test('campo das duas páginas: maxlength cabe "10/2034" e a máscara está ligada', async () => {
  const p = await abrir('/agentes/fiscal/comecar/?plano=pro');
  const el = p.$('fc-cc-validade');
  assert.equal(el.getAttribute('maxlength'), '7');
  await p.preencher('fc-cc-validade', '1034');
  assert.equal(el.value, '10/34');
  await p.preencher('fc-cc-validade', '1/34');
  el.dispatchEvent(new p.window.Event('blur'));
  assert.equal(el.value, '01/34', 'ao sair do campo, vira MM/AA');

  const c = await abrir('/agentes/fiscal/conta/', { local: { 'nofiscal.sessao': sessaoValida() } });
  assert.equal(c.$('fa-cc-validade').getAttribute('maxlength'), '7');
  await c.preencher('fa-cc-validade', '1034');
  assert.equal(c.$('fa-cc-validade').value, '10/34');
});

test('cadastro: "1034" passa e o Pagar.me recebe exp_month 10 e exp_year 2034', async () => {
  const p = await abrirNaEtapa('pagamento');
  await preencherCartao(p, 'fc', { ...CARTAO, validade: '1034' });
  await p.marcar('fc-aceite');
  await p.enviar('fc-form-3');
  assert.equal(p.texto('fc-cc-validade-erro'), '');
  const [tok] = p.rede.de('pagarme:tokens');
  assert.ok(tok, 'tokenização no Pagar.me');
  assert.equal(tok.corpo.card.exp_month, 10);
  assert.equal(tok.corpo.card.exp_year, 2034);
  assert.equal(p.etapa(), 4);
});

test('cadastro: formato antigo "12/30" segue mandando o mesmo ao Pagar.me', async () => {
  const p = await abrirNaEtapa('pagamento');
  await preencherCartao(p);
  await p.marcar('fc-aceite');
  await p.enviar('fc-form-3');
  const [tok] = p.rede.de('pagarme:tokens');
  assert.equal(tok.corpo.card.exp_month, 12);
  assert.equal(tok.corpo.card.exp_year, 2030);
});

test('cadastro: mês inválido e cartão vencido barram antes do Pagar.me', async () => {
  for (const [validade, msg] of [['1334', 'Mês inválido: use de 01 a 12.'], ['0120', 'Este cartão está vencido. Confira a validade ou use outro cartão.']]) {
    const p = await abrirNaEtapa('pagamento');
    await preencherCartao(p, 'fc', { ...CARTAO, validade });
    await p.marcar('fc-aceite');
    await p.enviar('fc-form-3');
    assert.equal(p.texto('fc-cc-validade-erro'), msg, validade);
    assert.equal(p.rede.de('pagarme:tokens').length, 0, validade);
    assert.equal(p.etapa(), 3);
  }
});

test('troca de cartão na conta: "10 2034" passa e vai como 10/2034', async () => {
  const paga = { status: 'paga', com_teste: false, trial_ends_at: null, periodo_fim: '2026-12-15T15:00:00.000Z', cancelamento_agendado_para: null };
  const rede = superficie({ 'fiscal-conta:estado': r(200, estado({ onboarding_etapa: 'concluido', assinatura: paga })) });
  const p = await abrir('/agentes/fiscal/conta/', { rede, local: { 'nofiscal.sessao': sessaoValida() } });
  await p.clicar('fa-abrir-cartao');
  await preencherCartao(p, 'fa', { ...CARTAO, validade: '10 2034' });
  await p.enviar('fa-form-cartao');
  assert.equal(p.texto('fa-cc-validade-erro'), '');
  const [tok] = p.rede.de('pagarme:tokens');
  assert.ok(tok, 'tokenização no Pagar.me');
  assert.equal(tok.corpo.card.exp_month, 10);
  assert.equal(tok.corpo.card.exp_year, 2034);
  assert.equal(p.rede.de('fiscal-conta:trocar_cartao').length, 1);
});
