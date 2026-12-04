// /agentes/fiscal/conta/ no plano Escritório (.design/agente-fiscal-escritorio.md, "Painel do escritório"): as quatro
// abas (#dados, #empresas, #emitir, #relatorios), as ações por empresa, a troca de faixa, as notas (busca, período, PDF/XML e .zip em lote).
// Mesma página falsa de conta.test.mjs; a rota do PDF (binária) é respondida aqui, antes do dublê da Surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abrir, superficie, sessaoValida, estado, emDias, ORIGEM, TENANT, procuracaoInfo, procuracaoGravada } from './pagina-falsa.mjs';

const EMP_PRONTA = '1a2b3c4d-0000-4000-8000-000000000002';
const EMP_VENCENDO = '1a2b3c4d-0000-4000-8000-000000000003';
const EMP_OFF = '1a2b3c4d-0000-4000-8000-000000000004';
const EMP_MEI = '1a2b3c4d-0000-4000-8000-000000000005';
const NOTA = '9f8e7d6c-0000-4000-8000-00000000000a';
const r = (status, corpo) => () => ({ status, corpo });

function empresas() {
  return [
    { tenant_id: TENANT, cnpj: '11222333000181', razao_social: 'CONTABIL SANDRA LTDA', regime: 'simples', principal: true, ativa: true, codigo_servico_nacional: null, p_tot_trib_sn: null, certificado: null, notas_mes: 0, situacao: 'falta_certificado' },
    { tenant_id: EMP_PRONTA, cnpj: '11444777000161', razao_social: 'PADARIA BOA LTDA', regime: 'simples', principal: false, ativa: true, codigo_servico_nacional: '170201', p_tot_trib_sn: 6.5, certificado: { subject: 'CN=PADARIA BOA LTDA:11444777000161', not_after: emDias(200) }, notas_mes: 30, situacao: 'pronta' },
    { tenant_id: EMP_VENCENDO, cnpj: '04252011000110', razao_social: 'OFICINA RAPIDA LTDA', regime: 'simples', principal: false, ativa: true, codigo_servico_nacional: '170201', p_tot_trib_sn: 4, certificado: { subject: 'CN=OFICINA', not_after: emDias(11.5) }, notas_mes: 7, situacao: 'certificado_vencendo' },
    { tenant_id: EMP_OFF, cnpj: '60701190000104', razao_social: 'LOJA FECHADA LTDA', regime: 'simples', principal: false, ativa: false, codigo_servico_nacional: null, p_tot_trib_sn: null, certificado: null, notas_mes: 0, situacao: 'desativada' },
    { tenant_id: EMP_MEI, cnpj: '33000167000101', razao_social: 'JOANA MEI', regime: 'mei', principal: false, ativa: true, codigo_servico_nacional: null, p_tot_trib_sn: null, certificado: null, notas_mes: 0, situacao: 'falta_dados_fiscais' }
  ];
}

function estadoEscritorio(extra = {}, esc = {}) {
  return estado({
    onboarding_etapa: 'concluido', plano: 'escritorio_5',
    empresa: { cnpj: '11222333000181', razao_social: 'CONTABIL SANDRA LTDA', municipio: null, uf: null, cnae: '6920601', regime: 'simples', responsavel: 'Sandra Teste', email: 'sandra@exemplo.com', telefone: '+5511987654321' },
    assinatura: { status: 'paga', com_teste: false, trial_ends_at: null, periodo_fim: '2026-12-05T15:00:00.000Z', cancelamento_agendado_para: null, cortesia: false, ciclo: 'mensal' },
    escritorio: { escritorio_tenant_id: TENANT, plano: 'escritorio_5', max_empresas: 100000, empresas_ativas: 4, notas_limite: 500, notas_mes: 37, empresas: empresas(), ...esc },
    ...extra
  });
}

const NOTAS = [
  {
    invoice_id: NOTA, criada_em: '2026-11-04T13:00:00.000Z', emitida_em: '2026-11-04T13:01:00.000Z', situacao: 'issued', numero: 1467,
    empresa: { tenant_id: EMP_PRONTA, cnpj: '11444777000161', razao_social: 'PADARIA BOA LTDA' },
    tomador: { nome: 'Tomador Um', documento: '11444777000161', email: 'fin@tomador.test' },
    descricao: 'Honorários contábeis', codigo_tributacao: '170201', valor: '1500.50', motivo: null, tem_pdf: true,
    entregas: [
      { canal: 'email', papel: 'tomador', destino: 'fin@tomador.test', status: 'enviado', em: '2026-11-04T13:02:00.000Z' },
      { canal: 'whatsapp', papel: 'escritorio', destino: '+5511999990000', status: 'falhou', em: '2026-11-04T13:02:00.000Z' }
    ]
  },
  {
    invoice_id: '9f8e7d6c-0000-4000-8000-00000000000b', criada_em: '2026-11-03T10:00:00.000Z', emitida_em: null, situacao: 'rejected', numero: null,
    empresa: { tenant_id: EMP_VENCENDO, cnpj: '04252011000110', razao_social: 'OFICINA RAPIDA LTDA' },
    tomador: { nome: 'Tomador Dois', documento: '52998224725', email: null },
    descricao: 'Revisão', codigo_tributacao: '170201', valor: '80.00', motivo: 'E0712 código inválido', tem_pdf: false, entregas: []
  }
];

// Um .zip vazio (só o fim do diretório): o bastante para o painel juntar as partes.
const ZIP_VAZIO = new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]);
/** Dublê da Surface + as rotas binárias: PDF e XML da nota e as partes do .zip (2 notas por parte). */
function rede(respostas = {}) {
  const base = superficie({ 'fiscal-conta:estado': r(200, estadoEscritorio()), ...respostas });
  const pdfs = [];
  const xmls = [];
  const lotes = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(String(url), ORIGEM);
    if (u.pathname === '/agentes/fiscal/api/v1/fiscal/relatorio/' && u.searchParams.get('baixar') === 'xml') {
      xmls.push({ url: u.href, headers: init.headers || {} });
      return new Response('<NFSe/>', { status: 200, headers: { 'content-type': 'application/xml', 'content-disposition': 'attachment; filename="nfse-1467.xml"' } });
    }
    if (u.pathname === '/agentes/fiscal/api/v1/fiscal/relatorio/' && typeof init.body === 'string' && JSON.parse(init.body).acao === 'lote') {
      const corpo = JSON.parse(init.body);
      lotes.push(corpo);
      const n = Math.min(2, corpo.ids.length);
      return new Response(ZIP_VAZIO, {
        status: 200, headers: { 'content-type': 'application/zip', 'x-lote-consumidos': String(n), 'x-lote-notas': String(n), 'x-lote-falhas': '0' }
      });
    }
    if (u.pathname === '/agentes/fiscal/api/v1/fiscal/nota-pdf/') {
      pdfs.push({ url: u.href, headers: init.headers || {} });
      return new Response(new Uint8Array([37, 80, 68, 70, 45]), {
        status: 200, headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="nfse-1467.pdf"' }
      });
    }
    return base.fetch(url, init);
  };
  return { ...base, fetch, pdfs, xmls, lotes };
}

async function painel(respostas, caminho = '/agentes/fiscal/conta/') {
  const p = await abrir(caminho, { rede: rede(respostas), local: { 'nofiscal.sessao': sessaoValida() } });
  return p;
}

const linhaDe = (p, tenant) => p.$('fa-empresas-linhas').querySelector(`button[data-tenant="${tenant}"]`).closest('tr');
const botaoDe = (p, tenant, acao) => p.$('fa-empresas-linhas').querySelector(`button[data-tenant="${tenant}"][data-acao="${acao}"]`);
function mesAtual() {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
  return `${p.year}-${p.month}`;
}

test('abas e Meus dados do escritório', async () => {
  const p = await painel();
  assert.ok(p.visivel('fa-abas'));
  assert.equal(p.$('fa-abas').getAttribute('role'), 'tablist');
  // A aba Guias só aparece com o módulo ligado (conta-guias.test.mjs); sem ele, as abas de sempre.
  const abas = [...p.$('fa-abas').querySelectorAll('[role=tab]')].filter((a) => !a.hidden);
  assert.deepEqual(abas.map((a) => p.texto(a)), ['Meus dados', 'Minhas empresas', 'Emitir', 'Relatórios', 'NF-e', 'API']);
  assert.equal(p.visivel('fa-aba-guias'), false);
  assert.equal(p.$('fa-aba-dados').getAttribute('aria-selected'), 'true');
  assert.equal(p.$('fa-painel-dados').getAttribute('role'), 'tabpanel');
  assert.ok(p.visivel('fa-painel-dados'));
  assert.equal(p.visivel('fa-painel-empresas'), false);

  const t = p.textoVisivel();
  for (const s of ['Escritório', 'CONTABIL SANDRA LTDA', '11.222.333/0001-81', 'Sandra Teste', 'sandra@exemplo.com', '500 documentos · R$ 297/mês', '37 de 500', '05/12/2026']) {
    assert.ok(t.includes(s), `"${s}" em Meus dados`);
  }
  assert.equal(p.texto('fa-status'), 'Ativa');
  // Certificado, dados fiscais e apagar não ficam em Meus dados do escritório; o botão Inicial/Pro some.
  assert.equal(p.visivel('certificado'), false);
  assert.equal(p.visivel('fa-secao-fiscal'), false);
  assert.equal(p.visivel('fa-secao-apagar'), false);
  assert.equal(p.visivel('fa-trocar-plano'), false);
  assert.ok(p.visivel('fa-abrir-cartao'));
  assert.ok(p.visivel('fa-secao-cancelar'));
  assert.equal(p.visivel('fa-retomar'), false);

  // Trocar faixa: as cinco faixas por volume, a atual marcada; confirma antes de chamar.
  await p.clicar('fa-abrir-faixas');
  const faixas = [...p.$('fa-faixas-lista').querySelectorAll('button')];
  assert.deepEqual(faixas.map((b) => b.querySelector('b').textContent), ['500 documentos', '1.000 documentos', '2.000 documentos', '5.000 documentos', '10.000 documentos']);
  assert.ok(p.texto(faixas[1]).includes('R$ 497/mês') && p.texto(faixas[2]).includes('R$ 797/mês') && p.texto(faixas[4]).includes('R$ 2.497/mês'));
  assert.ok(p.texto(faixas[2]).includes('empresas ilimitadas'));
  assert.equal(faixas[0].disabled, true);
  await p.clicar(faixas[2]);
  assert.equal(p.rede.de('fiscal-conta:trocar_plano').length, 0, 'só pergunta');
  assert.match(p.texto('fa-faixa-pergunta'), /^Trocar para a faixa 2\.000 documentos, R\$ 797\/mês\?/);
  await p.clicar('fa-faixa-sim');
  assert.deepEqual(p.rede.de('fiscal-conta:trocar_plano')[0].corpo, { acao: 'trocar_plano', plano: 'escritorio_20' });
});

test('troca de faixa recusada e aba pelo endereço', async () => {
  const p = await painel({
    'fiscal-conta:trocar_plano': r(409, { ok: false, error_code: 'EMPRESAS_ACIMA_DO_LIMITE', mensagem: 'Você tem 6 empresas ativas, e esta faixa permite até 5. Desative empresas antes de trocar.' }),
    'fiscal-conta:estado': r(200, estadoEscritorio({}, { plano: 'escritorio_20', max_empresas: 20, empresas_ativas: 6 }))
  }, '/agentes/fiscal/conta/#empresas');
  // Recarregar com #empresas abre a aba.
  assert.equal(p.$('fa-aba-empresas').getAttribute('aria-selected'), 'true');
  assert.ok(p.visivel('fa-painel-empresas'));
  assert.equal(p.visivel('fa-painel-dados'), false);
  await p.clicar('fa-aba-dados');
  assert.equal(p.window.location.hash, '#dados');
  await p.clicar('fa-abrir-faixas');
  const cinco = p.$('fa-faixas-lista').querySelector('[data-faixa="escritorio_5"]');
  // A faixa não limita empresas (23/11/2026): o botão não avisa; a recusa que sobra vem do servidor (pacote da conta).
  assert.equal(p.texto(cinco).includes('Você tem 6 empresas ativas'), false);
  await p.clicar(cinco);
  await p.clicar('fa-faixa-sim');
  assert.equal(p.texto('fa-aviso-plano'), 'Você tem 6 empresas ativas, e esta faixa permite até 5. Desative empresas antes de trocar.');
  // Teclado: seta para a direita leva à aba seguinte.
  p.$('fa-aba-dados').dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await p.esvaziar();
  assert.equal(p.$('fa-aba-empresas').getAttribute('aria-selected'), 'true');
  assert.equal(p.window.document.activeElement, p.$('fa-aba-empresas'));
});

test('Minhas empresas: situações e ações por linha', async () => {
  const p = await painel({
    'fiscal-conta:empresa_configurar': (c) => ({ status: 200, corpo: estadoEscritorio() }),
    'fiscal-conta:empresa_ativar': (c) => ({ status: 200, corpo: estadoEscritorio() })
  });
  await p.clicar('fa-aba-empresas');
  assert.equal(p.window.location.hash, '#empresas');
  const linhas = [...p.$('fa-empresas-linhas').querySelectorAll('tr')];
  assert.equal(linhas.length, 5);
  const situacoes = linhas.map((l) => p.texto(l.querySelector('.nf-status')));
  assert.deepEqual(situacoes, ['Falta certificado A1', 'Pronta', 'Certificado vence em 12 dias', 'Desativada', 'Faltam dados fiscais']);
  assert.ok(p.texto(linhas[0]).includes('Escritório'), 'a empresa do escritório tem o selo');
  assert.equal(botaoDe(p, TENANT, 'desativar'), null, 'a empresa principal não se desativa');
  assert.equal(p.texto(botaoDe(p, EMP_PRONTA, 'cert')), 'Trocar A1');
  assert.equal(p.texto(botaoDe(p, TENANT, 'cert')), 'Enviar A1');
  assert.equal(botaoDe(p, EMP_OFF, 'cert'), null, 'desativada: só Reativar');
  assert.ok(botaoDe(p, EMP_OFF, 'reativar'));
  assert.ok(p.texto('fa-empresas-resumo').startsWith('4 empresas ativas, sem limite de empresas no seu plano.'));

  // Enviar o A1 de uma empresa: o mesmo endpoint, com o tenant_id da linha.
  await p.clicar(botaoDe(p, EMP_PRONTA, 'cert'));
  assert.ok(p.visivel('fa-form-emp-cert'));
  assert.equal(p.texto('fa-empresa-acao-titulo'), 'Certificado A1 de PADARIA BOA LTDA');
  await p.enviar('fa-form-emp-cert');
  assert.equal(p.texto('fa-emp-pfx-erro'), 'Escolha o arquivo do certificado.');
  await p.arquivos('fa-emp-pfx', [['padaria.pfx', new Uint8Array([1, 2]), 'application/x-pkcs12']]);
  await p.preencher('fa-emp-pfx-senha', 'segredo');
  await p.enviar('fa-form-emp-cert');
  const [cert] = p.rede.de('app:certificate');
  assert.equal(cert.corpo.tenant_id, EMP_PRONTA);
  assert.equal(cert.headers.authorization, 'Bearer at-0');
  assert.equal(p.visivel('fa-empresa-acao'), false);
  assert.equal(p.texto('fa-aviso-empresas'), 'Certificado de CLINICA AURORA LTDA válido até 31/03/2027');
  assert.ok(p.rede.de('fiscal-conta:estado').length >= 2, 'recarrega as situações');

  // A1 recusado: o mesmo texto do formulário de certificado.
  const q = await painel({ 'app:certificate': r(422, { error: { code: 'CERT_CNPJ_DIFERENTE', message: 'x' } }) }, '/agentes/fiscal/conta/#empresas');
  await q.clicar(botaoDe(q, EMP_VENCENDO, 'cert'));
  await q.arquivos('fa-emp-pfx', [['outro.pfx', new Uint8Array([1]), 'application/x-pkcs12']]);
  await q.preencher('fa-emp-pfx-senha', 'x');
  await q.enviar('fa-form-emp-cert');
  assert.equal(q.texto('fa-aviso-emp-cert'), 'Este certificado é de outro CNPJ');

  // Dados fiscais de uma empresa MEI: sem o % do Simples; o código vem da busca na lista nacional.
  await p.clicar(botaoDe(p, EMP_MEI, 'fiscal'));
  assert.ok(p.visivel('fa-form-emp-fiscal'));
  assert.equal(p.visivel('fa-emp-campo-percentual'), false);
  await p.esvaziar(40);
  await p.preencher('fa-emp-busca-codigo', 'Medicina');
  const opcao = p.$('fa-emp-seletor').querySelector('.nf-resultados input[value="040101"]');
  assert.ok(opcao, 'a busca mostra o código');
  opcao.checked = true;
  opcao.dispatchEvent(new p.window.Event('change', { bubbles: true }));
  await p.preencher('fa-emp-nbs', '1.1502.10.00');
  await p.enviar('fa-form-emp-fiscal');
  assert.deepEqual(p.rede.de('fiscal-conta:empresa_configurar')[0].corpo, { acao: 'empresa_configurar', tenant_id: EMP_MEI, codigo_servico_nacional: '040101', nbs_padrao: '115021000' });
  assert.equal(p.texto('fa-aviso-empresas'), 'Dados fiscais de JOANA MEI salvos.');

  // Simples: com o % (já preenchido) e o código atual escolhido.
  await p.clicar(botaoDe(p, EMP_PRONTA, 'fiscal'));
  assert.ok(p.visivel('fa-emp-campo-percentual'));
  assert.equal(p.$('fa-emp-percentual').value, '6,5');
  await p.esvaziar(40);
  await p.preencher('fa-emp-percentual', '7');
  await p.enviar('fa-form-emp-fiscal');
  assert.deepEqual(p.rede.de('fiscal-conta:empresa_configurar')[1].corpo, { acao: 'empresa_configurar', tenant_id: EMP_PRONTA, codigo_servico_nacional: '170201', nbs_padrao: null, p_tot_trib_sn: 7 });

  // Desativar pergunta antes; reativar vai direto.
  await p.clicar(botaoDe(p, EMP_PRONTA, 'desativar'));
  assert.ok(p.visivel('fa-confirmar-desativar'));
  assert.match(p.texto('fa-desativar-pergunta'), /^Desativar PADARIA BOA LTDA\? Ela para de emitir/);
  assert.equal(p.rede.de('fiscal-conta:empresa_ativar').length, 0);
  await p.clicar('fa-desativar-sim');
  assert.deepEqual(p.rede.de('fiscal-conta:empresa_ativar')[0].corpo, { acao: 'empresa_ativar', tenant_id: EMP_PRONTA, ativa: false });
  assert.equal(p.texto('fa-aviso-empresas'), 'Empresa desativada: PADARIA BOA LTDA.');
  await p.clicar(botaoDe(p, EMP_OFF, 'reativar'));
  assert.deepEqual(p.rede.de('fiscal-conta:empresa_ativar')[1].corpo, { acao: 'empresa_ativar', tenant_id: EMP_OFF, ativa: true });
});

test('Minhas empresas: filtro por razão social ou CNPJ, que sobrevive ao redesenho', async () => {
  // Pedido de cliente (03/12/2026): escritório com dezenas de CNPJs precisa achar a empresa pelo nome ou pelo CNPJ.
  const SADOCK = '1a2b3c4d-0000-4000-8000-000000000006';
  const comSadock = () => estadoEscritorio({}, { empresas_ativas: 5, empresas: [...empresas(), { tenant_id: SADOCK, cnpj: '49607608000178', razao_social: 'E TESCH SADOCK SERVIÇOS CONTÁBEIS LTDA', regime: 'simples', principal: false, ativa: true, codigo_servico_nacional: '170201', p_tot_trib_sn: 6, certificado: null, notas_mes: 2, situacao: 'falta_certificado' }] });
  const p = await painel({
    'fiscal-conta:estado': r(200, comSadock()),
    'fiscal-conta:empresa_ativar': () => ({ status: 200, corpo: comSadock() })
  }, '/agentes/fiscal/conta/#empresas');
  assert.ok(p.$('conteudo').classList.contains('nf-main--escritorio'), 'conta Escritório ganha a página larga');
  assert.ok(p.visivel('fa-filtro-empresas'));
  const nomes = () => [...p.$('fa-empresas-linhas').querySelectorAll('tr')].map((l) => p.texto(l.querySelector('th, td')));
  assert.equal(nomes().length, 6);
  assert.equal(p.texto('fa-filtro-contador'), '');

  for (const termo of ['49.607.608', '49607608', 'sadock', 'SADOCK', 'servicos contabeis', '49.607.608/0001-78', '  sadock  ']) {
    await p.preencher('fa-filtro-empresa', termo);
    assert.deepEqual(nomes(), ['E TESCH SADOCK SERVIÇOS CONTÁBEIS LTDA'], termo);
    assert.equal(p.texto('fa-filtro-contador'), '1 de 6 empresas', termo);
  }
  await p.preencher('fa-filtro-empresa', 'ltda');
  assert.equal(nomes().length, 5);
  assert.equal(p.texto('fa-filtro-contador'), '5 de 6 empresas');
  // Número que não é de CNPJ não acha por dígito dentro do nome (e não inventa resultado).
  await p.preencher('fa-filtro-empresa', 'xyz 123');
  assert.deepEqual(nomes(), ['Nenhuma empresa encontrada para “xyz 123”.']);
  assert.equal(p.texto('fa-filtro-contador'), '0 de 6 empresas');

  // Depois de uma ação (aqui, Desativar) a tabela é redesenhada com o mesmo filtro.
  await p.preencher('fa-filtro-empresa', 'padaria');
  assert.deepEqual(nomes(), ['PADARIA BOA LTDA']);
  await p.clicar(botaoDe(p, EMP_PRONTA, 'desativar'));
  await p.clicar('fa-desativar-sim');
  assert.equal(p.texto('fa-aviso-empresas'), 'Empresa desativada: PADARIA BOA LTDA.');
  assert.deepEqual(nomes(), ['PADARIA BOA LTDA']);
  assert.equal(p.$('fa-filtro-empresa').value, 'padaria');
  assert.equal(p.texto('fa-filtro-contador'), '1 de 6 empresas');

  // Limpar o campo volta a lista inteira.
  await p.preencher('fa-filtro-empresa', '');
  assert.equal(nomes().length, 6);
  assert.equal(p.texto('fa-filtro-contador'), '');
});

test('Minhas empresas: sem filtro quando só há a empresa do escritório', async () => {
  const so = estadoEscritorio({}, { empresas_ativas: 1, empresas: empresas().slice(0, 1) });
  const p = await painel({ 'fiscal-conta:estado': r(200, so) }, '/agentes/fiscal/conta/#empresas');
  assert.equal(p.visivel('fa-filtro-empresas'), false);
  assert.equal(p.$('fa-empresas-linhas').querySelectorAll('tr').length, 1);
});

test('atualizar dados da Receita de empresa já cadastrada', async () => {
  // Caso de 19/11/2026: a empresa mudou de razão social na Receita; o painel não deixava corrigir.
  const renomeada = () => {
    const lista = empresas();
    lista[1] = { ...lista[1], razao_social: 'PADARIA NOVA ERA LTDA' };
    return estadoEscritorio({}, { empresas: lista });
  };
  let resposta = () => ({ status: 200, corpo: { ...renomeada(), atualizada: { tenant_id: EMP_PRONTA, mudou: ['razao_social'], antes: { razao_social: 'PADARIA BOA LTDA' }, depois: { razao_social: 'PADARIA NOVA ERA LTDA', regime: 'simples' } } } });
  const p = await painel({ 'fiscal-conta:empresa_atualizar_receita': (c) => resposta(c) }, '/agentes/fiscal/conta/#empresas');

  // Botão em cada empresa ativa (inclusive a do escritório); a desativada não tem.
  for (const t of [TENANT, EMP_PRONTA, EMP_VENCENDO, EMP_MEI]) assert.equal(p.texto(botaoDe(p, t, 'receita')), 'Atualizar dados da Receita');
  assert.equal(botaoDe(p, EMP_OFF, 'receita'), null);
  assert.equal(botaoDe(p, EMP_PRONTA, 'receita').getAttribute('aria-label'), 'Atualizar dados da Receita: PADARIA BOA LTDA');

  await p.clicar(botaoDe(p, EMP_PRONTA, 'receita'));
  assert.deepEqual(p.rede.de('fiscal-conta:empresa_atualizar_receita')[0].corpo, { acao: 'empresa_atualizar_receita', tenant_id: EMP_PRONTA });
  assert.equal(p.texto(linhaDe(p, EMP_PRONTA).querySelector('th')), 'PADARIA NOVA ERA LTDA', 'a linha mostra o nome novo');
  assert.equal(p.texto('fa-aviso-empresas'), 'Dados atualizados pela Receita Federal: razão social agora é PADARIA NOVA ERA LTDA.');
  assert.equal(p.visivel('fa-empresa-acao'), false, 'não abre painel: é uma ação só');

  // Já igual à Receita.
  resposta = () => ({ status: 200, corpo: { ...renomeada(), atualizada: { tenant_id: EMP_PRONTA, mudou: [], antes: {}, depois: {} } } });
  await p.clicar(botaoDe(p, EMP_PRONTA, 'receita'));
  assert.equal(p.texto('fa-aviso-empresas'), 'Os dados de PADARIA NOVA ERA LTDA já estão iguais aos da Receita Federal.');

  // MEI que virou Simples: avisa do percentual, com atalho para os dados fiscais.
  resposta = () => ({ status: 200, corpo: { ...estadoEscritorio(), atualizada: { tenant_id: EMP_MEI, mudou: ['regime'], antes: { regime: 'mei' }, depois: { razao_social: 'JOANA MEI', regime: 'simples' } } } });
  await p.clicar(botaoDe(p, EMP_MEI, 'receita'));
  assert.equal(p.texto('fa-aviso-empresas'), 'Dados atualizados pela Receita Federal: regime agora é Simples Nacional. Informe o percentual do Simples nos dados fiscais. Dados fiscais');
  await p.clicar(p.$('fa-aviso-empresas').querySelector('button[data-acao="fiscal"]'));
  assert.ok(p.visivel('fa-form-emp-fiscal'));
  assert.equal(p.texto('fa-empresa-acao-titulo'), 'Dados fiscais de JOANA MEI');

  // Saiu do Simples: o mesmo aviso do cadastro, e a linha não muda.
  resposta = () => ({ status: 422, corpo: { ok: false, error_code: 'CNPJ_FORA_DO_SIMPLES', mensagem: 'O nó.fiscal atende MEI e empresas do Simples Nacional. Na Receita Federal, este CNPJ não está no Simples', campo: 'cnpj' } });
  await p.clicar(botaoDe(p, EMP_VENCENDO, 'receita'));
  assert.equal(p.texto('fa-aviso-empresas'), 'Não atualizamos OFICINA RAPIDA LTDA. O nó.fiscal atende MEI e empresas do Simples Nacional. Na Receita Federal, este CNPJ não está no Simples.');
  assert.equal(p.texto(linhaDe(p, EMP_VENCENDO).querySelector('th')), 'OFICINA RAPIDA LTDA');

  // Receita fora do ar: a mensagem da função.
  resposta = () => ({ status: 503, corpo: { ok: false, error_code: 'CONSULTA_INDISPONIVEL', mensagem: 'Não conseguimos confirmar o CNPJ na Receita Federal agora. Tente de novo em alguns minutos.' } });
  await p.clicar(botaoDe(p, EMP_VENCENDO, 'receita'));
  assert.equal(p.texto('fa-aviso-empresas'), 'Não conseguimos confirmar o CNPJ na Receita Federal agora. Tente de novo em alguns minutos.');
});

test('adicionar empresa e limite da faixa', async () => {
  let resposta = r(409, { ok: false, error_code: 'EMPRESAS_ACIMA_DO_LIMITE', mensagem: 'Seu plano permite até 5 empresas.', limite: 5 });
  const p = await painel({ 'fiscal-conta:empresa_adicionar': (c, ch, m) => resposta(c, ch, m) }, '/agentes/fiscal/conta/#empresas');
  await p.clicar('fa-abrir-adicionar');
  assert.ok(p.visivel('fa-form-adicionar'));
  await p.preencher('fa-add-cnpj', '11.111.111/1111-11');
  await p.enviar('fa-form-adicionar');
  assert.equal(p.texto('fa-add-cnpj-erro'), 'CNPJ inválido: estes 14 números não formam um CNPJ. Confira se não trocou algum.');
  assert.equal(p.rede.de('fiscal-conta:empresa_adicionar').length, 0);

  await p.preencher('fa-add-cnpj', '11.444.777/0001-61');
  await p.enviar('fa-form-adicionar');
  assert.deepEqual(p.rede.de('fiscal-conta:empresa_adicionar')[0].corpo, { acao: 'empresa_adicionar', cnpj: '11444777000161' });
  assert.ok(p.texto('fa-aviso-adicionar').startsWith('Seu plano permite até 5 empresas.'));
  const irFaixa = p.$('fa-aviso-adicionar').querySelector('[data-ir-faixa]');
  assert.equal(p.texto(irFaixa), 'Trocar faixa');
  await p.clicar(irFaixa);
  assert.equal(p.$('fa-aba-dados').getAttribute('aria-selected'), 'true');
  assert.ok(p.visivel('fa-faixas'), 'abre as faixas');

  // Fora do Simples: o texto do servidor vai para o campo.
  resposta = r(422, { ok: false, error_code: 'CNPJ_FORA_DO_SIMPLES', campo: 'cnpj', mensagem: 'O nó.fiscal atende MEI e empresas do Simples Nacional. Na Receita Federal, este CNPJ não está no Simples' });
  await p.clicar('fa-aba-empresas');
  await p.enviar('fa-form-adicionar');
  assert.equal(p.texto('fa-add-cnpj-erro'), 'O nó.fiscal atende MEI e empresas do Simples Nacional. Na Receita Federal, este CNPJ não está no Simples');

  // Adicionada: a tabela vem do estado devolvido.
  const novo = empresas().concat([{ tenant_id: '1a2b3c4d-0000-4000-8000-000000000006', cnpj: '11444777000161', razao_social: 'CLIENTE NOVO LTDA', regime: 'simples', principal: false, ativa: true, certificado: null, notas_mes: 0, situacao: 'falta_certificado' }]);
  resposta = r(200, { ...estadoEscritorio({}, { empresas: novo, empresas_ativas: 5 }), adicionada: { tenant_id: '1a2b3c4d-0000-4000-8000-000000000006', reativada: false } });
  await p.enviar('fa-form-adicionar');
  assert.equal(p.visivel('fa-form-adicionar'), false);
  assert.equal(p.$('fa-empresas-linhas').querySelectorAll('tr').length, 6);
  assert.match(p.texto('fa-aviso-empresas'), /^Empresa adicionada\. Agora escolha como ela vai assinar as notas: com o certificado A1 dela ou com procuração ao escritório\./);
  // A escolha já vem no aviso, com o tenant_id da empresa nova.
  const escolhas = [...p.$('fa-aviso-empresas').querySelectorAll('button[data-acao]')].map((b) => [b.getAttribute('data-acao'), b.getAttribute('data-tenant'), p.texto(b)]);
  assert.deepEqual(escolhas, [
    ['cert', '1a2b3c4d-0000-4000-8000-000000000006', 'Enviar o A1 da empresa'],
    ['proc', '1a2b3c4d-0000-4000-8000-000000000006', 'Usar procuração ao escritório']
  ]);
  await p.clicar(p.$('fa-aviso-empresas').querySelector('button[data-acao="proc"]'));
  assert.ok(p.visivel('fa-emp-proc'), 'abre a procuração da empresa nova');
  assert.equal(p.texto('fa-empresa-acao-titulo'), 'Procuração de CLIENTE NOVO LTDA');
  assert.deepEqual(p.rede.de('app:procuracao:consultar').at(-1).corpo, { tenant_id: '1a2b3c4d-0000-4000-8000-000000000006', acao: 'consultar' });
});

test('procuração da empresa cliente ao escritório', async () => {
  const p = await painel({}, '/agentes/fiscal/conta/#empresas');
  // A empresa do escritório é a procuradora: assina com o A1 dela e não tem a ação.
  assert.equal(botaoDe(p, TENANT, 'proc'), null);
  assert.equal(p.texto(botaoDe(p, EMP_VENCENDO, 'proc')), 'Procuração');
  await p.clicar(botaoDe(p, EMP_VENCENDO, 'proc'));
  assert.ok(p.visivel('fa-emp-proc'));
  assert.equal(p.visivel('fa-form-emp-cert'), false);
  assert.equal(p.texto('fa-empresa-acao-titulo'), 'Procuração de OFICINA RAPIDA LTDA');
  assert.equal(p.texto('fa-emp-proc-doc'), '11.222.333/0001-81', 'o procurador é o CNPJ do escritório');
  assert.match(p.texto('fa-emp-proc'), /o escritório assina as notas desta empresa com o certificado A1 do escritório/);
  assert.match(p.texto('fa-emp-proc'), /Procuração antiga do e-CAC sem o serviço NFS-e não vale/);
  assert.doesNotMatch(p.texto('fa-emp-proc'), /60\.342\.339|NO TECH/i, 'a nó não aparece como procuradora');

  await p.preencher('fa-emp-proc-validade', '2099-12-31');
  await p.enviar('fa-emp-proc-form');
  assert.deepEqual(p.rede.de('app:procuracao:declarar')[0].corpo, { tenant_id: EMP_VENCENDO, acao: 'declarar', valida_ate: '2099-12-31' });
  assert.equal(p.texto('fa-emp-proc-aviso'), 'Procuração conferida na Receita: as notas desta empresa saem assinadas pelo escritório.');
});

test('procuração pendente e escritório sem A1', async () => {
  const pendente = () => ({
    status: 200,
    corpo: { ...procuracaoInfo({ modo: 'procuracao', procuracao: procuracaoGravada({ status: 'declarada', ultimo_erro: 'E2245' }) }), conferencia: 'nao_encontrada' }
  });
  const p = await painel({ 'app:procuracao:declarar': pendente }, '/agentes/fiscal/conta/#empresas');
  await p.clicar(botaoDe(p, EMP_MEI, 'proc'));
  await p.enviar('fa-emp-proc-form');
  assert.match(p.texto('fa-emp-proc-aviso'), /A Receita ainda não mostra a procuração/);
  assert.ok(p.visivel('fa-emp-proc-conferir'), 'oferece conferir de novo');

  const q = await painel({
    'app:procuracao:consultar': () => ({ status: 200, corpo: procuracaoInfo({ disponivel: false, motivo: 'ESCRITORIO_SEM_CERTIFICADO', procurador: null }) })
  }, '/agentes/fiscal/conta/#empresas');
  await q.clicar(botaoDe(q, EMP_MEI, 'proc'));
  assert.match(q.texto('fa-emp-proc-indisponivel'), /o escritório precisa ter o próprio certificado A1/);
  assert.equal(q.visivel('fa-emp-proc-passos'), false);
});

/** Resposta de /v1/fiscal/relatorio `listar` com as notas dadas. */
function listaDeNotas(c, notas, totais = {}) {
  return {
    status: 200,
    corpo: {
      tipo: 'nfse', de: c.de, ate: c.ate, pagina: c.pagina || 1, por_pagina: 50, total: totais.total ?? notas.length,
      com_arquivo: totais.com_arquivo ?? notas.filter((n) => n.tem_pdf).length,
      totais: { emitidas: 0, valor_emitido: 0, recusadas: 0, na_fila: 0, canceladas: 0, ...totais.cartoes }, notas
    }
  };
}

test('Relatórios: totais, tabela com baixar na primeira coluna, entregas, PDF e XML', async () => {
  const p = await painel({
    'app:relatorio:listar': (c) => (!c.tenant_id && !c.busca
      ? listaDeNotas(c, NOTAS, { cartoes: { emitidas: 1, valor_emitido: '1500.50', recusadas: 1 } })
      : listaDeNotas(c, []))
  });
  assert.equal(p.rede.de('app:relatorio:listar').length, 0, 'só carrega ao abrir a aba');
  await p.clicar('fa-aba-relatorios');
  assert.equal(p.window.location.hash, '#relatorios');
  // Padrão: os últimos 30 dias (dias de São Paulo).
  const trinta = p.window.contaNotas.periodo('30');
  assert.deepEqual(p.rede.de('app:relatorio:listar')[0].corpo, { tipo: 'nfse', de: trinta.de, ate: trinta.ate, acao: 'listar', pagina: 1, por_pagina: 50 });
  assert.equal(p.$('fa-rel-de').value, trinta.de);
  // Filtros e lote ficam recolhidos; o botão diz o período em uso.
  assert.equal(p.visivel('fa-rel-painel-filtros'), false);
  assert.equal(p.visivel('fa-rel-lote'), false);
  assert.equal(p.texto('fa-rel-abrir-filtros'), 'Filtros');
  assert.equal(p.texto('fa-rel-resumo'), 'Últimos 30 dias · 2 notas');
  await p.clicar('fa-rel-abrir-filtros');
  assert.equal(p.visivel('fa-rel-painel-filtros'), true);
  assert.equal(p.$('fa-rel-abrir-filtros').getAttribute('aria-expanded'), 'true');
  assert.equal(p.$('fa-rel-form').querySelector('[data-periodo="30"]').getAttribute('aria-pressed'), 'true');
  assert.equal(p.$('fa-rel-empresa').options.length, 6, 'todas + as cinco empresas');
  assert.equal(p.texto('fa-rel-emitidas'), '1');
  assert.equal(p.texto('fa-rel-valor'), 'R$ 1.500,50');
  assert.equal(p.texto('fa-rel-recusadas'), '1');
  assert.equal(p.texto('fa-rel-fila'), '0');

  const linhas = [...p.$('fa-notas-linhas').querySelectorAll('tr')];
  assert.equal(linhas.length, 2);
  const tds = [...linhas[0].querySelectorAll('td')];
  const celulas = tds.map((td) => p.texto(td));
  // Baixar é a primeira coluna (fixa): caixa de seleção, PDF e XML.
  assert.ok(tds[0].classList.contains('nf-col-acoes'));
  assert.equal(celulas[0], 'PDFXML');
  assert.ok(tds[0].querySelector('input[type=checkbox][data-sel]'));
  assert.equal(celulas[1], '04/11/2026');
  assert.equal(celulas[2], '1467');
  assert.ok(celulas[3].startsWith('PADARIA BOA LTDA'));
  assert.ok(celulas[4].startsWith('Tomador Um'));
  assert.equal(celulas[5], 'Honorários contábeis');
  assert.equal(celulas[6], '17.02.01');
  assert.equal(celulas[7], '1.500,50');
  assert.equal(celulas[8], 'Emitida');
  assert.ok(celulas[9].includes('✓ fin@tomador.test e-mail · enviado'), celulas[9]);
  assert.ok(celulas[9].includes('✗ (11) 99999-0000 WhatsApp · falhou'), celulas[9]);
  assert.ok(p.texto(linhas[1]).includes('Recusada') && p.texto(linhas[1]).includes('E0712 código inválido'));
  assert.equal(linhas[1].querySelector('[data-pdf]'), null, 'recusada: sem PDF');
  assert.equal(linhas[1].querySelector('[data-xml]'), null, 'recusada: sem XML');
  assert.equal(linhas[1].querySelector('input[data-sel]').disabled, true, 'recusada: não dá para selecionar');

  // PDF: GET com a sessão e download com o nome que a rota manda.
  const criados = [];
  const cliques = [];
  p.window.URL.createObjectURL = (b) => { criados.push(b); return 'blob:nota'; };
  p.window.URL.revokeObjectURL = () => {};
  p.window.HTMLAnchorElement.prototype.click = function () { cliques.push({ href: this.href, download: this.download }); };
  await p.clicar(linhas[0].querySelector('[data-pdf]'));
  assert.equal(p.rede.pdfs.length, 1);
  assert.equal(p.rede.pdfs[0].url, `${ORIGEM}/agentes/fiscal/api/v1/fiscal/nota-pdf/?invoice_id=${NOTA}`);
  assert.equal(p.rede.pdfs[0].headers.Authorization, 'Bearer at-0');
  assert.equal(criados.length, 1);
  assert.deepEqual(cliques, [{ href: 'blob:nota', download: 'nfse-1467.pdf' }]);
  // XML da mesma nota.
  await p.clicar(linhas[0].querySelector('[data-xml]'));
  assert.equal(p.rede.xmls[0].url, `${ORIGEM}/agentes/fiscal/api/v1/fiscal/relatorio/?baixar=xml&invoice_id=${NOTA}`);
  assert.equal(p.rede.xmls[0].headers.Authorization, 'Bearer at-0');
  assert.deepEqual(cliques.at(-1), { href: 'blob:nota', download: 'nfse-1467.xml' });

  // Uma empresa sem notas no período.
  p.$('fa-rel-empresa').value = EMP_PRONTA;
  p.$('fa-rel-empresa').dispatchEvent(new p.window.Event('change', { bubbles: true }));
  await p.esvaziar(60);
  assert.deepEqual(p.rede.de('app:relatorio:listar').at(-1).corpo, { tipo: 'nfse', de: trinta.de, ate: trinta.ate, tenant_id: EMP_PRONTA, acao: 'listar', pagina: 1, por_pagina: 50 });
  assert.match(p.texto('fa-rel-vazio'), /^Nenhuma nota de \d{2}\/\d{2}\/\d{4} a \d{2}\/\d{2}\/\d{4} com este filtro$/);
  assert.equal(p.visivel('fa-rel-rolagem'), false);
  // Fechado ou aberto, a linha de resumo diz o que a lista mostra.
  assert.equal(p.texto('fa-rel-resumo'), 'Últimos 30 dias · PADARIA BOA LTDA · 0 notas');
  assert.equal(p.$('fa-rel-abrir-lote').disabled, true, 'sem arquivo para baixar');
  assert.deepEqual(p.erros, []);
});

test('Relatórios: busca, situação, atalhos de período e datas livres vão ao servidor', async () => {
  const p = await painel({ 'app:relatorio:listar': (c) => listaDeNotas(c, NOTAS) }, '/agentes/fiscal/conta/#relatorios');
  const ultimo = () => p.rede.de('app:relatorio:listar').at(-1).corpo;
  // Busca: espera a pessoa parar de digitar; Enter manda na hora.
  p.$('fa-rel-busca').value = '  11.444.777/0001-61 ';
  await p.enviar('fa-rel-form');
  assert.equal(ultimo().busca, '11.444.777/0001-61');
  p.$('fa-rel-situacao').value = 'emitida';
  p.$('fa-rel-situacao').dispatchEvent(new p.window.Event('change', { bubbles: true }));
  await p.esvaziar(60);
  assert.equal(ultimo().situacao, 'emitida');
  assert.equal(ultimo().busca, '11.444.777/0001-61', 'os filtros somam');

  for (const atalho of ['hoje', '7', 'mes', 'mes-passado']) {
    await p.clicar(p.$('fa-rel-form').querySelector(`[data-periodo="${atalho}"]`));
    const esperado = p.window.contaNotas.periodo(atalho);
    assert.deepEqual([ultimo().de, ultimo().ate], [esperado.de, esperado.ate], atalho);
    assert.equal(p.$('fa-rel-form').querySelectorAll('[aria-pressed="true"]').length, 1);
  }
  // As contas dos atalhos, com um "hoje" fixo.
  const per = p.window.contaNotas.periodo;
  assert.deepEqual({ ...per('hoje', '2026-12-01') }, { de: '2026-12-01', ate: '2026-12-01' });
  assert.deepEqual({ ...per('7', '2026-12-01') }, { de: '2026-11-25', ate: '2026-12-01' });
  assert.deepEqual({ ...per('30', '2026-12-01') }, { de: '2026-11-02', ate: '2026-12-01' });
  assert.deepEqual({ ...per('mes', '2026-12-15') }, { de: '2026-12-01', ate: '2026-12-15' });
  assert.deepEqual({ ...per('mes-passado', '2026-03-10') }, { de: '2026-02-01', ate: '2026-02-28' });
  assert.deepEqual({ ...per('mes-passado', '2027-01-05') }, { de: '2026-12-01', ate: '2026-12-31' });

  // Período livre (ex.: os últimos 8 dias): nenhum atalho fica marcado.
  p.$('fa-rel-de').value = '2026-11-23';
  p.$('fa-rel-ate').value = '2026-11-30';
  p.$('fa-rel-ate').dispatchEvent(new p.window.Event('change', { bubbles: true }));
  await p.esvaziar(60);
  assert.deepEqual([ultimo().de, ultimo().ate], ['2026-11-23', '2026-11-30']);
  assert.equal(p.$('fa-rel-form').querySelectorAll('[aria-pressed="true"]').length, 0);
  assert.equal(p.texto('fa-rel-resumo'), '23/11/2026 a 30/11/2026 · Emitidas · 2 notas');
  // Período invertido não vai ao servidor.
  const antes = p.rede.de('app:relatorio:listar').length;
  p.$('fa-rel-de').value = '2026-12-05';
  p.$('fa-rel-de').dispatchEvent(new p.window.Event('change', { bubbles: true }));
  await p.esvaziar(60);
  assert.equal(p.rede.de('app:relatorio:listar').length, antes);
  assert.equal(p.texto('fa-aviso-rel'), 'A data inicial é depois da final.');
  assert.deepEqual(p.erros, []);
});

test('Relatórios: baixar tudo num clique, notas marcadas e paginação (.zip em partes, um arquivo só)', async () => {
  const cinco = [1, 2, 3, 4, 5].map((n) => ({ ...NOTAS[0], invoice_id: `9f8e7d6c-0000-4000-8000-00000000010${n}`, numero: 1500 + n }));
  const todos = Array.from({ length: 5 }, (_, i) => `9f8e7d6c-0000-4000-8000-0000000002${String(i).padStart(2, '0')}`);
  const p = await painel({
    'app:relatorio:listar': (c) => listaDeNotas(c, c.pagina === 2 ? [NOTAS[1]] : cinco, { total: 51, com_arquivo: 5 }),
    'app:relatorio:ids': r(200, { tipo: 'nfse', ids: todos, acima_do_limite: false, limite: 5000 })
  }, '/agentes/fiscal/conta/#relatorios');
  const baixados = [];
  p.window.URL.createObjectURL = (b) => { baixados.push(b); return 'blob:zip'; };
  p.window.URL.revokeObjectURL = () => {};
  const cliques = [];
  p.window.HTMLAnchorElement.prototype.click = function () { cliques.push(this.download); };

  assert.equal(p.texto('fa-rel-resumo'), 'Últimos 30 dias · 51 notas');
  assert.equal(p.texto('fa-rel-pag-texto'), '1–5 de 51');
  assert.equal(p.visivel('fa-rel-selecao'), false, 'sem nota marcada, a faixa não aparece');

  // Baixar tudo: abre o menu, escolhe o formato e o download começa, sem marcar nota nenhuma.
  await p.clicar('fa-rel-abrir-lote');
  assert.equal(p.texto('fa-rel-lote-texto'), 'Baixar as 5 notas desta lista em um .zip, com uma pasta por CNPJ:');
  assert.deepEqual([...p.$('fa-rel-lote').querySelectorAll('[data-baixar-tudo]')].map((b) => p.texto(b)), ['PDF e XML', 'Só XML', 'Só PDF']);
  await p.clicar(p.$('fa-rel-lote').querySelector('[data-baixar-tudo="ambos"]'));
  await p.esvaziar(120);
  assert.equal(p.rede.de('app:relatorio:ids').length, 1);
  // 5 notas, 2 por parte → três pedidos, um arquivo.
  assert.deepEqual(p.rede.lotes.map((l) => [l.tipo, l.conteudo, l.ids]), [['nfse', 'ambos', todos], ['nfse', 'ambos', todos.slice(2)], ['nfse', 'ambos', todos.slice(4)]]);
  assert.equal(baixados.length, 1);
  assert.equal(baixados[0].size, 22, 'as partes viram um .zip só');
  assert.match(cliques[0], /^notas-nfse-\d{4}-\d{2}-\d{2}_a_\d{4}-\d{2}-\d{2}\.zip$/);
  assert.match(p.texto('fa-aviso-rel'), /^5 notas em notas-nfse-/);
  assert.equal(p.visivel('fa-rel-lote'), false, 'o menu fecha ao começar');
  assert.equal(p.visivel('fa-rel-progresso'), false);

  // Três caixas marcadas: a faixa aparece acima da tabela e a seleção sobrevive à troca de página.
  const caixas = () => [...p.$('fa-notas-linhas').querySelectorAll('input[data-sel]')];
  for (const c of caixas().slice(0, 3)) { c.checked = true; c.dispatchEvent(new p.window.Event('change', { bubbles: true })); }
  await p.esvaziar();
  assert.equal(p.visivel('fa-rel-selecao'), true);
  assert.equal(p.texto('fa-rel-selecao-texto'), '3 notas marcadas. Baixar em .zip:');
  assert.equal(p.$('fa-rel-todas').indeterminate, true);
  await p.clicar('fa-rel-prox');
  assert.equal(p.rede.de('app:relatorio:listar').at(-1).corpo.pagina, 2);
  assert.equal(p.texto('fa-rel-selecao-texto'), '3 notas marcadas. Baixar em .zip:');
  await p.clicar('fa-rel-ant');
  assert.deepEqual(caixas().map((c) => c.checked), [true, true, true, false, false]);

  // Baixar as marcadas, só XML: sem consultar os ids do filtro.
  p.rede.lotes.length = 0;
  await p.clicar(p.$('fa-rel-selecao').querySelector('[data-baixar-sel="xml"]'));
  await p.esvaziar(80);
  assert.equal(p.rede.de('app:relatorio:ids').length, 1);
  assert.deepEqual(p.rede.lotes.map((l) => [l.conteudo, l.ids.length]), [['xml', 3], ['xml', 1]]);
  assert.deepEqual(p.rede.lotes[0].ids, cinco.slice(0, 3).map((n) => n.invoice_id));
  assert.equal(baixados.length, 2);
  assert.match(p.texto('fa-aviso-rel'), /^3 notas em notas-nfse-/);

  // Notas por página: 10, 20, 50 ou 100; trocar volta à página 1 e a escolha fica guardada no navegador.
  assert.deepEqual([...p.$('fa-rel-por-pagina').options].map((o) => o.value), ['10', '20', '50', '100']);
  await p.clicar('fa-rel-prox');
  p.$('fa-rel-por-pagina').value = '20';
  p.$('fa-rel-por-pagina').dispatchEvent(new p.window.Event('change', { bubbles: true }));
  await p.esvaziar(60);
  assert.deepEqual([p.rede.de('app:relatorio:listar').at(-1).corpo.pagina, p.rede.de('app:relatorio:listar').at(-1).corpo.por_pagina], [1, 20]);
  assert.equal(p.window.localStorage.getItem('nofiscal.notas.por_pagina'), '20');
  assert.equal(p.visivel('fa-rel-selecao'), true, 'a seleção fica');

  // Limpar tira a faixa; filtro novo também zera a seleção.
  await p.clicar('fa-rel-sel-limpar');
  assert.equal(p.visivel('fa-rel-selecao'), false);
  caixas()[0].checked = true;
  caixas()[0].dispatchEvent(new p.window.Event('change', { bubbles: true }));
  await p.clicar(p.$('fa-rel-form').querySelector('[data-periodo="hoje"]'));
  assert.equal(p.visivel('fa-rel-selecao'), false);
  assert.deepEqual(p.erros, []);
});

test('Relatórios: lista acima do limite do lote pede um período menor', async () => {
  const p = await painel({
    'app:relatorio:listar': (c) => listaDeNotas(c, NOTAS, { total: 9000, com_arquivo: 8000 }),
    'app:relatorio:ids': r(200, { tipo: 'nfse', ids: [], acima_do_limite: true, limite: 5000 })
  }, '/agentes/fiscal/conta/#relatorios');
  await p.clicar('fa-rel-abrir-lote');
  await p.clicar(p.$('fa-rel-lote').querySelector('[data-baixar-tudo="xml"]'));
  await p.esvaziar(60);
  assert.equal(p.rede.lotes.length, 0);
  assert.match(p.texto('fa-aviso-rel'), /^Este filtro tem mais de 5\.000 notas com arquivo\. Diminua o período/);
});

test('conta Inicial/Pro continua sem abas', async () => {
  const p = await abrir('/agentes/fiscal/conta/', { rede: superficie(), local: { 'nofiscal.sessao': sessaoValida() } });
  assert.equal(p.visivel('fa-abas'), false);
  assert.ok(p.visivel('certificado'));
  assert.ok(p.visivel('fa-secao-fiscal'));
  assert.ok(p.visivel('fa-secao-apagar'));
  assert.ok(p.visivel('fa-trocar-plano'));
  assert.equal(p.visivel('fa-painel-empresas'), false);
  assert.equal(p.visivel('fa-painel-relatorios'), false);
  assert.equal(p.$('fa-painel-dados').getAttribute('role'), null);
  assert.equal(p.texto('fa-empresa-titulo'), 'Empresa');
  assert.equal(p.rede.de('app:relatorio:listar').length, 0);
});

test('situação mostra quem emite por procuração e o que falta à empresa cliente', async () => {
  const lista = empresas().map((e) =>
    e.tenant_id === EMP_PRONTA ? { ...e, modo_autenticacao: 'procuracao', procuracao: { status: 'confirmada', valida_ate: null } }
      : e.tenant_id === EMP_VENCENDO ? { ...e, certificado: null, situacao: 'falta_certificado' }
      : e);
  const p = await painel({ 'fiscal-conta:estado': r(200, estadoEscritorio({}, { empresas: lista })) }, '/agentes/fiscal/conta/#empresas');
  assert.equal(p.texto(linhaDe(p, TENANT).querySelector('.nf-status')), 'Falta certificado A1', 'o escritório só resolve com o A1 dele');
  assert.equal(p.texto(linhaDe(p, EMP_VENCENDO).querySelector('.nf-status')), 'Falta A1 ou procuração');
  assert.equal(p.texto(linhaDe(p, EMP_PRONTA).querySelector('.nf-por-procuracao')), 'por procuração ao escritório');
  assert.equal(linhaDe(p, EMP_VENCENDO).querySelector('.nf-por-procuracao'), null);
});

test('pacote por notas: limite da conta no resumo e nas faixas', async () => {
  const p = await painel({
    'fiscal-conta:estado': r(200, estadoEscritorio({}, { plano: 'escritorio_20', max_empresas: 200, max_empresas_override: 200, empresas_ativas: 180, notas_limite: 2000 }))
  }, '/agentes/fiscal/conta/#empresas');
  assert.ok(p.texto('fa-empresas-resumo').startsWith('180 de 200 empresas ativas no seu pacote.'));
  // Com pacote, o limite vale em qualquer faixa: nenhuma faixa avisa "Você tem 180 empresas ativas".
  await p.clicar('fa-aba-dados');
  assert.ok(p.texto('fa-plano-uso').includes('180 de 200'));
  await p.clicar('fa-abrir-faixas');
  assert.equal(p.texto(p.$('fa-faixas-lista')).includes('Você tem 180 empresas ativas'), false);
});

test('Emitir: nota avulsa conferida antes de emitir e lote por planilha com confirmação', async () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const LOTE_ID = '5e5e5e5e-0000-4000-8000-000000000001';
  const contexto = {
    empresas: [
      { tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181', principal: true, codigo_servico_nacional: '170201', bloqueio: null },
      { tenant_id: EMP_PRONTA, razao_social: 'PADARIA BOA LTDA', cnpj: '11444777000161', principal: false, codigo_servico_nacional: '170201', bloqueio: null },
      { tenant_id: EMP_VENCENDO, razao_social: 'OFICINA RAPIDA LTDA', cnpj: '04252011000110', principal: false, codigo_servico_nacional: '170201', bloqueio: { codigo: 'CERT_EXPIRED', motivo: 'o certificado A1 de OFICINA RAPIDA LTDA venceu' } }
    ],
    franquia: { limite: 500, no_mes: 37 }
  };
  const resumo = {
    resumo: {
      empresa: { tenant_id: EMP_PRONTA, razao_social: 'PADARIA BOA LTDA', cnpj: '11444777000161' },
      tomador: { documento: '52998224725', tipo: 'cpf', nome: 'Maria Tomadora', email: 'maria@tomador.test' },
      servico: { codigo: '170201', nome: 'Contabilidade', descricao: 'Honorários de novembro' },
      competencia: { mes: '2026-11', texto: '11/2026' },
      valor: '350.00', valor_texto: 'R$ 350,00'
    },
    bloqueio: null,
    avisos: ['Já há uma nota igual neste mês (mesma empresa, cliente e valor). Confira antes de emitir de novo.']
  };
  const lote = {
    lote_id: LOTE_ID, status: 'aguardando_confirmacao', arquivo: 'novembro.csv', expira_em: '2026-11-17T15:30:00.000Z',
    linhas: 3, prontas: 2, total: '1150.00',
    por_empresa: [
      { tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', notas: 1, total: '150.00' },
      { tenant_id: EMP_PRONTA, razao_social: 'PADARIA BOA LTDA', notas: 1, total: '1000.00' }
    ],
    problemas: [{ linha: 4, codigo: 'CERT_EXPIRED', motivo: 'o certificado A1 de OFICINA RAPIDA LTDA venceu' }],
    franquia: { limite: 500, no_mes: 499, acima: 1 },
    competencias: 'Competência: 11/2026 (2 notas).',
    resumo_texto: 'Li a planilha novembro.csv: 3 linhas.'
  };
  const p = await painel({
    'app:emissao:contexto': r(200, contexto),
    'app:emissao:modelos': (c) => ({
      status: 200,
      corpo: { modelos: c.tenant_id === EMP_PRONTA ? [{ id: 'm1', nome: 'Prontia', documento: '11444777000161', nome_tomador: 'Prontia Ltda', email: 'fin@prontia.test', codigo: '170201', descricao: 'Consultoria mensal', valor_padrao: '350.00' }] : [] }
    }),
    'app:emissao:avulsa_conferir': r(200, resumo),
    'app:emissao:avulsa_emitir': r(200, { invoice_id: NOTA, status: 'queued' }),
    'app:emissao:lote_ler': r(200, lote),
    'app:emissao:lote_confirmar': r(200, { emitindo: 2, barradas: [] }),
    'app:relatorio:listar': (c) => ({ status: 200, corpo: { tipo: 'nfse', de: c.de, ate: c.ate, pagina: 1, por_pagina: 50, total: 0, com_arquivo: 0, totais: { emitidas: 0, valor_emitido: 0, recusadas: 0, na_fila: 2, canceladas: 0 }, notas: [] } })
  });
  assert.equal(p.rede.de('app:emissao:contexto').length, 0, 'só carrega ao abrir a aba');
  await p.clicar('fa-aba-emitir');
  assert.equal(p.window.location.hash, '#emitir');
  assert.ok(p.visivel('fa-painel-emitir'));
  assert.equal(p.rede.de('app:emissao:contexto').length, 1);
  assert.deepEqual([...p.$('fa-av-empresa').options].map((o) => p.texto(o)), [
    'CONTABIL SANDRA LTDA (escritório) · 11.222.333/0001-81', 'PADARIA BOA LTDA · 11.444.777/0001-61', 'OFICINA RAPIDA LTDA · 04.252.011/0001-10'
  ]);

  // Empresa bloqueada: o mesmo motivo do agente, com o caminho para resolver.
  await p.preencher('fa-av-empresa', EMP_VENCENDO);
  assert.ok(p.visivel('fa-av-bloqueio'));
  assert.equal(p.texto('fa-av-bloqueio'), 'Esta empresa não emite agora: o certificado A1 de OFICINA RAPIDA LTDA venceu. Resolver em Minhas empresas');

  // Cliente salvo preenche o formulário; "Cliente novo" limpa.
  await p.preencher('fa-av-empresa', EMP_PRONTA);
  assert.equal(p.visivel('fa-av-bloqueio'), false);
  assert.deepEqual(p.rede.de('app:emissao:modelos').map((c) => c.corpo.tenant_id), [TENANT, EMP_VENCENDO, EMP_PRONTA]);
  assert.deepEqual([...p.$('fa-av-modelo').options].map((o) => p.texto(o)), ['Cliente novo', 'Prontia · 11.444.777/0001-61']);
  await p.preencher('fa-av-modelo', '0');
  assert.deepEqual(['fa-av-documento', 'fa-av-nome', 'fa-av-email', 'fa-av-valor', 'fa-av-descricao'].map((id) => p.$(id).value),
    ['11.444.777/0001-61', 'Prontia Ltda', 'fin@prontia.test', '350,00', 'Consultoria mensal']);
  await p.preencher('fa-av-modelo', '');
  assert.equal(p.$('fa-av-nome').value, '');

  // Conferir: sem documento válido nem chama o servidor.
  await p.preencher('fa-av-documento', '123');
  await p.enviar('fa-form-avulsa');
  assert.equal(p.texto('fa-av-documento-erro'), 'O CPF tem 11 números e o CNPJ, 14; aqui há 3. Confira. Para consumidor que não se identifica, marque "Tomador não informado".');
  assert.equal(p.rede.de('app:emissao:avulsa_conferir').length, 0);

  await p.preencher('fa-av-documento', '529.982.247-25');
  await p.preencher('fa-av-nome', 'Maria Tomadora');
  await p.preencher('fa-av-email', 'maria@tomador.test');
  await p.preencher('fa-av-valor', '350');
  await p.preencher('fa-av-descricao', 'Honorários de novembro');
  // Competência (Betha, 30/11/2026): o seletor de mês nunca passa do mês de hoje.
  assert.match(p.$('fa-av-competencia').max, /^\d{4}-\d{2}$/);
  await p.preencher('fa-av-competencia', '2026-11');
  await p.enviar('fa-form-avulsa');
  assert.deepEqual(p.rede.de('app:emissao:avulsa_conferir')[0].corpo, {
    tenant_id: EMP_PRONTA, documento: '529.982.247-25', nome: 'Maria Tomadora', email: 'maria@tomador.test', valor: '350',
    codigo: '170201', descricao: 'Honorários de novembro', acao: 'avulsa_conferir',
    informacoes_complementares: '', municipio_prestacao: '', competencia: '2026-11',
    // Endereço do cliente (opcional; Bragantina, 24/11/2026): em branco, o servidor usa o da Receita (CNPJ) ou nenhum (CPF).
    tomador_cep: '', tomador_logradouro: '', tomador_numero: '', tomador_complemento: '', tomador_bairro: '', tomador_municipio: '',
    // "Salvar este cliente" vem marcada, com o nome do cliente (01/12/2026).
    salvar_cliente: true, cliente_nome: 'Maria Tomadora'
  });
  assert.ok(p.visivel('fa-av-resumo'));
  assert.equal(p.visivel('fa-form-avulsa'), false);
  const doResumo = p.texto('fa-av-resumo');
  for (const s of ['PADARIA BOA LTDA · 11.444.777/0001-61', 'Maria Tomadora', '529.982.247-25', 'maria@tomador.test', '17.02.01 Contabilidade', 'Honorários de novembro', 'R$ 350,00', 'Competência', '11/2026 (diferente do mês da emissão)', 'Já há uma nota igual neste mês']) {
    assert.ok(doResumo.includes(s), `"${s}" no resumo`);
  }
  assert.equal(p.rede.de('app:emissao:avulsa_emitir').length, 0, 'só emite no segundo clique');

  // Emitir: o mesmo pedido conferido, com uma chave (idempotência no servidor).
  await p.clicar('fa-av-emitir');
  const emitir = p.rede.de('app:emissao:avulsa_emitir');
  assert.equal(emitir.length, 1);
  assert.match(emitir[0].corpo.chave, UUID);
  assert.equal(emitir[0].corpo.tenant_id, EMP_PRONTA);
  assert.equal(emitir[0].corpo.valor, '350');
  assert.ok(p.visivel('fa-form-avulsa'));
  assert.equal(p.$('fa-av-nome').value, '');
  assert.match(p.texto('fa-aviso-emitir'), /^Nota de Maria Tomadora na fila da Sefin\./);

  // Lote: sem arquivo, avisa; com a planilha, mostra o resumo e só emite no "confirmar".
  await p.enviar('fa-form-lote');
  assert.equal(p.texto('fa-lote-arquivo-erro'), 'Escolha a planilha (.xlsx ou .csv).');
  await p.arquivos('fa-lote-arquivo', [['novembro.csv', 'cnpj_prestador;cpf_cnpj_tomador;nome_tomador;valor\n', 'text/csv']]);
  await p.enviar('fa-form-lote');
  const ler = p.rede.de('app:emissao:lote_ler');
  assert.equal(ler.length, 1);
  assert.equal(ler[0].corpo.arquivo.name, 'novembro.csv');
  assert.equal(p.texto('fa-lote-resumo-titulo'), 'Planilha novembro.csv: 3 linhas');
  assert.deepEqual(['fa-lote-linhas', 'fa-lote-prontas', 'fa-lote-total', 'fa-lote-problemas-n'].map((id) => p.texto(id)), ['3', '2', 'R$ 1.150', '1']);
  assert.match(p.texto('fa-lote-empresas'), /PADARIA BOA LTDA: 1 nota, R\$ 1\.000/);
  assert.match(p.texto('fa-lote-franquia'), /^Franquia: com estas notas, o mês chega a 501 notas, 1 acima das 500 do seu plano\. As notas saem normalmente\.\s*Competência: 11\/2026 \(2 notas\)\.$/);
  assert.deepEqual([...p.$('fa-lote-problemas').querySelectorAll('td')].map((td) => p.texto(td)), ['4', 'o certificado A1 de OFICINA RAPIDA LTDA venceu']);
  assert.equal(p.texto('fa-lote-confirmar'), 'Emitir as 2 notas prontas');
  assert.equal(p.rede.de('app:emissao:lote_confirmar').length, 0);
  await p.clicar('fa-lote-confirmar');
  assert.deepEqual(p.rede.de('app:emissao:lote_confirmar')[0].corpo, { acao: 'lote_confirmar', lote_id: LOTE_ID });
  assert.equal(p.visivel('fa-lote-resumo'), false);
  assert.match(p.texto('fa-aviso-lote'), /^Confirmado: 2 notas na fila da Sefin\. Cada cliente com e-mail recebe a nota\./);

  // "Ver em Relatórios" leva à aba, que busca de novo.
  await p.clicar(p.$('fa-aviso-lote').querySelector('[data-ir-aba]'));
  assert.equal(p.window.location.hash, '#relatorios');
  assert.equal(p.rede.de('app:relatorio:listar').length, 1);
  assert.deepEqual(p.erros, []);
});

test('Emitir: "Tomador não informado" esconde cliente, endereço e retenção e manda só a marca', async () => {
  const p = await painel({
    'app:emissao:contexto': r(200, { empresas: [{ tenant_id: TENANT, razao_social: 'CLINICA BEM ESTAR LTDA', cnpj: '11222333000181', principal: true, codigo_servico_nacional: '040101', bloqueio: null, regime: 'simples', retencao: { retem_iss: true, aliquota_iss: '2.00', retem_inss: false, inss_percentual: null } }], franquia: { limite: 500, no_mes: 0 } }),
    'app:emissao:modelos': r(200, { modelos: [] }),
    'app:emissao:avulsa_conferir': r(200, {
      resumo: {
        empresa: { tenant_id: TENANT, razao_social: 'CLINICA BEM ESTAR LTDA', cnpj: '11222333000181' },
        tomador: null, tomador_nao_informado: true, tomador_rotulo: 'não informado (consumidor não identificado)',
        servico: { codigo: '040101', nome: 'Medicina', descricao: 'Consulta avulsa' }, valor: '150.00', valor_texto: 'R$ 150,00', retencao: null
      },
      bloqueio: null,
      avisos: ['Nota sem tomador (Tomador/Adquirente não informado): sai sem CPF/CNPJ do cliente, sem retenção e não vira cliente salvo.']
    }),
    'app:emissao:avulsa_emitir': r(200, { invoice_id: NOTA, status: 'queued' })
  }, '/agentes/fiscal/conta/#emitir');
  await p.preencher('fa-av-documento', '529.982.247-25');
  await p.preencher('fa-av-end-cep', '12900-000');
  await p.clicar('fa-av-sem-tomador');
  assert.equal(p.$('fa-av-sem-tomador').checked, true);
  for (const id of ['fa-av-documento', 'fa-av-nome', 'fa-av-email']) assert.equal(p.$(id).closest('.nf-campo').style.display, 'none', id);
  assert.equal(p.$('fa-av-end').style.display, 'none');
  assert.equal(p.$('fa-av-retencao').style.display, 'none');
  assert.equal(p.$('fa-av-modelo').disabled, true);
  assert.equal(p.$('fa-av-documento').value, '');

  await p.preencher('fa-av-valor', '150');
  await p.preencher('fa-av-descricao', 'Consulta avulsa');
  await p.enviar('fa-form-avulsa');
  const corpo = p.rede.de('app:emissao:avulsa_conferir')[0].corpo;
  assert.equal(corpo.tomador_nao_informado, true);
  for (const k of ['documento', 'nome', 'email', 'retem_iss', 'retem_inss', 'tomador_cep']) assert.equal(k in corpo, false, k);
  const doResumo = p.texto('fa-av-resumo');
  assert.ok(doResumo.includes('Não informado (consumidor não identificado)'));
  assert.ok(!doResumo.includes('Cliente'));
  assert.ok(doResumo.includes('Nota sem tomador'));
  await p.clicar('fa-av-emitir');
  assert.equal(p.rede.de('app:emissao:avulsa_emitir')[0].corpo.tomador_nao_informado, true);
  assert.match(p.texto('fa-aviso-emitir'), /^Nota sem tomador na fila da Sefin\./);
  assert.equal(p.$('fa-av-sem-tomador').checked, true, 'fica marcada para a próxima');

  // Desmarcar devolve os campos.
  await p.clicar('fa-av-sem-tomador');
  assert.equal(p.$('fa-av-documento').closest('.nf-campo').style.display, '');
  assert.equal(p.$('fa-av-modelo').disabled, false);
  assert.deepEqual(p.erros, []);
});

test('Emitir: "Salvar este cliente" com cliente novo, nome editável, e o select já traz o cliente salvo', async () => {
  const salvo = { id: 'm9', nome: 'Maria', documento: '52998224725', nome_tomador: 'Maria Tomadora', email: null, codigo: '170201', descricao: 'Honorários', valor_padrao: null,
    endereco: { cep: '12900000', logradouro: 'Rua das Flores', numero: '120', complemento: '', bairro: 'Centro', municipio: 'Bragança Paulista/SP' } };
  const antigo = { id: 'm1', nome: 'Prontia', documento: '11444777000161', nome_tomador: 'Prontia Ltda', email: null, codigo: '170201', descricao: 'Consultoria', valor_padrao: null, endereco: null };
  let emitiu = false;
  const p = await painel({
    'app:emissao:contexto': r(200, { empresas: [{ tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181', principal: true, codigo_servico_nacional: '170201', bloqueio: null, regime: 'simples' }], franquia: { limite: 500, no_mes: 0 } }),
    'app:emissao:modelos': () => ({ status: 200, corpo: { modelos: emitiu ? [salvo, antigo] : [antigo] } }),
    'app:emissao:avulsa_conferir': r(200, {
      resumo: { empresa: { tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181' }, tomador: { documento: '52998224725', tipo: 'cpf', nome: 'Maria Tomadora', email: null }, servico: { codigo: '170201', nome: 'Contabilidade', descricao: 'Honorários' }, valor: '350.00', valor_texto: 'R$ 350,00' },
      bloqueio: null, avisos: ['O cliente será salvo como Maria.']
    }),
    'app:emissao:avulsa_emitir': () => { emitiu = true; return { status: 200, corpo: { invoice_id: NOTA, status: 'queued', cliente_salvo: { id: 'm9', nome: 'Maria', acao: 'criado', nome_pedido: null } } }; }
  }, '/agentes/fiscal/conta/#emitir');
  const mostra = (id) => p.$(id).style.display !== 'none';
  assert.equal(p.texto(p.$('fa-av-modelo').closest('.nf-campo').querySelector('.nf-dica')), 'Clientes salvos pelo WhatsApp ou aqui pelo painel.');

  // Cliente novo: a caixa aparece marcada e o nome acompanha o do cliente até ser editado.
  assert.equal(p.$('fa-av-salvar').checked, true);
  assert.ok(mostra('fa-av-salvar-caixa') && mostra('fa-av-salvar-campo'));
  await p.preencher('fa-av-nome', 'Maria Tomadora');
  assert.equal(p.$('fa-av-salvar-nome').value, 'Maria Tomadora');
  await p.preencher('fa-av-salvar-nome', 'Maria');
  await p.preencher('fa-av-nome', 'Maria Tomadora ');
  assert.equal(p.$('fa-av-salvar-nome').value, 'Maria', 'editado, não volta a seguir o nome');

  // Cliente já salvo, sem tomador ou no exterior: a caixa some.
  await p.preencher('fa-av-modelo', '0');
  assert.equal(mostra('fa-av-salvar-caixa'), false);
  await p.preencher('fa-av-modelo', '');
  assert.ok(mostra('fa-av-salvar-caixa'));
  assert.equal(p.$('fa-av-salvar-nome').value, '', 'voltar a "Cliente novo" recomeça a sugestão');
  await p.clicar('fa-av-sem-tomador');
  assert.equal(mostra('fa-av-salvar-caixa'), false);
  await p.clicar('fa-av-sem-tomador');
  await p.clicar('fa-av-exterior');
  assert.equal(mostra('fa-av-salvar-caixa'), false);
  await p.clicar('fa-av-exterior');
  assert.ok(mostra('fa-av-salvar-caixa'));

  // Desmarcada: some o nome e o pedido vai sem a marca.
  await p.preencher('fa-av-documento', '529.982.247-25');
  await p.preencher('fa-av-nome', 'Maria Tomadora');
  await p.preencher('fa-av-valor', '350');
  await p.preencher('fa-av-descricao', 'Honorários');
  await p.marcar('fa-av-salvar', false);
  assert.equal(mostra('fa-av-salvar-campo'), false);
  await p.enviar('fa-form-avulsa');
  const semMarca = p.rede.de('app:emissao:avulsa_conferir')[0].corpo;
  assert.equal('salvar_cliente' in semMarca, false);
  assert.equal('cliente_nome' in semMarca, false);

  // Marcada de novo, com outro nome: a conferência e a emissão levam o nome.
  await p.clicar('fa-av-corrigir');
  await p.marcar('fa-av-salvar', true);
  await p.preencher('fa-av-salvar-nome', 'Maria');
  await p.enviar('fa-form-avulsa');
  const comMarca = p.rede.de('app:emissao:avulsa_conferir')[1].corpo;
  assert.equal(comMarca.salvar_cliente, true);
  assert.equal(comMarca.cliente_nome, 'Maria');
  assert.ok(p.texto('fa-av-resumo').includes('O cliente será salvo como Maria.'));
  await p.clicar('fa-av-emitir');
  const emitir = p.rede.de('app:emissao:avulsa_emitir')[0].corpo;
  assert.equal(emitir.salvar_cliente, true);
  assert.equal(emitir.cliente_nome, 'Maria');
  assert.match(p.texto('fa-aviso-emitir'), /Cliente salvo como Maria\./);

  // Sem recarregar: a lista é buscada de novo e o select já traz o cliente; a caixa volta marcada e em branco.
  assert.equal(p.rede.de('app:emissao:modelos').length, 2);
  assert.deepEqual([...p.$('fa-av-modelo').options].map((o) => p.texto(o)), ['Cliente novo', 'Maria · 529.982.247-25', 'Prontia · 11.444.777/0001-61']);
  assert.equal(p.$('fa-av-salvar').checked, true);
  assert.equal(p.$('fa-av-salvar-nome').value, '');

  // Escolher o cliente salvo devolve o endereço escrito nos campos.
  await p.preencher('fa-av-modelo', '0');
  assert.deepEqual(['cep', 'logradouro', 'numero', 'bairro', 'municipio'].map((k) => p.$('fa-av-end-' + k).value), ['12900000', 'Rua das Flores', '120', 'Centro', 'Bragança Paulista/SP']);
  assert.deepEqual(p.erros, []);
});

test('Emitir: planilha repetida oferece descartar a anterior, e bloqueio no emitir trava o botão', async () => {
  const ANTERIOR = '5e5e5e5e-0000-4000-8000-000000000002';
  const p = await painel({
    'app:emissao:contexto': r(200, { empresas: [{ tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181', principal: true, codigo_servico_nacional: '170201', bloqueio: null }], franquia: { limite: 500, no_mes: 0 } }),
    'app:emissao:modelos': r(200, { modelos: [] }),
    'app:emissao:lote_ler': r(422, { motivo: 'repetida', lote_id: ANTERIOR, error: { code: 'PLANILHA_RECUSADA', message: 'Esta planilha já foi lida e está esperando confirmação (aqui ou no WhatsApp). Descarte a anterior para ler de novo.' } }),
    'app:emissao:lote_descartar': r(200, { descartado: true }),
    'app:emissao:avulsa_conferir': r(200, { resumo: { empresa: { tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181' }, tomador: { documento: '52998224725', tipo: 'cpf', nome: 'Zé', email: null }, servico: { codigo: '170201', nome: null, descricao: 'Prestação de serviços' }, valor: '10.00', valor_texto: 'R$ 10,00' }, bloqueio: null, avisos: [] }),
    'app:emissao:avulsa_emitir': r(409, { bloqueio: 'PAYMENT_NOT_APPROVED', error: { code: 'EMISSAO_BLOQUEADA', message: 'Não dá para emitir: a assinatura da conta não está ativa.' } })
  }, '/agentes/fiscal/conta/#emitir');
  assert.ok(p.visivel('fa-painel-emitir'), 'abre na aba do endereço');

  await p.arquivos('fa-lote-arquivo', [['novembro.xlsx', 'PK', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']]);
  await p.enviar('fa-form-lote');
  assert.match(p.texto('fa-aviso-lote'), /^Esta planilha já foi lida e está esperando confirmação/);
  await p.clicar(p.$('fa-aviso-lote').querySelector('[data-descartar-lote]'));
  assert.deepEqual(p.rede.de('app:emissao:lote_descartar')[0].corpo, { acao: 'lote_descartar', lote_id: ANTERIOR });
  assert.match(p.texto('fa-aviso-lote'), /^A planilha anterior foi descartada\./);

  await p.preencher('fa-av-documento', '52998224725');
  await p.preencher('fa-av-nome', 'Zé');
  await p.preencher('fa-av-valor', '10');
  await p.enviar('fa-form-avulsa');
  await p.clicar('fa-av-emitir');
  assert.equal(p.$('fa-av-emitir').disabled, true);
  assert.equal(p.texto('fa-av-avisos'), 'Não dá para emitir: a assinatura da conta não está ativa.');
  assert.deepEqual(p.erros, []);
});

test('retenção: as caixas do Adicionar empresa viram o padrão; no Emitir vêm marcadas e aparecem no resumo', async () => {
  const NOVA = '1a2b3c4d-0000-4000-8000-000000000006';
  const novo = empresas().concat([{ tenant_id: NOVA, cnpj: '11444777000161', razao_social: 'CLIENTE NOVO LTDA', regime: 'simples', principal: false, ativa: true, certificado: null, notas_mes: 0, situacao: 'falta_certificado' }]);
  const padrao = { retem_iss: true, aliquota_iss: '2.50', retem_inss: true, inss_percentual: '11.00' };
  const contexto = {
    empresas: [
      { tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181', principal: true, codigo_servico_nacional: '170201', bloqueio: null, regime: 'simples', retencao: { retem_iss: false, aliquota_iss: null, retem_inss: false, inss_percentual: null } },
      { tenant_id: EMP_PRONTA, razao_social: 'PADARIA BOA LTDA', cnpj: '11444777000161', principal: false, codigo_servico_nacional: '170201', bloqueio: null, regime: 'simples', retencao: padrao },
      { tenant_id: EMP_MEI, razao_social: 'JOANA MEI', cnpj: '04252011000110', principal: false, codigo_servico_nacional: '170201', bloqueio: null, regime: 'mei', retencao: { retem_iss: false, aliquota_iss: null, retem_inss: false, inss_percentual: null } }
    ],
    franquia: { limite: 500, no_mes: 3 }
  };
  const resumo = {
    resumo: {
      empresa: { tenant_id: EMP_PRONTA, razao_social: 'PADARIA BOA LTDA', cnpj: '11444777000161' },
      tomador: { documento: '11222333000181', tipo: 'cnpj', nome: 'Clínica Saúde', email: null },
      servico: { codigo: '170201', nome: 'Contabilidade', descricao: 'Manutenção' },
      valor: '1500.00', valor_texto: 'R$ 1.500,00',
      retencao: { iss: { aliquota: '2.50', valor: '37.50' }, inss: { valor: '165.00' }, liquido: '1297.50' },
      endereco_tomador: { cMun: '3550308', cep: '01310100', logradouro: 'AVENIDA PAULISTA', numero: '1000', complemento: null, bairro: 'BELA VISTA' }
    },
    bloqueio: null,
    avisos: []
  };
  const p = await painel({
    'fiscal-conta:empresa_adicionar': r(200, { ...estadoEscritorio({}, { empresas: novo, empresas_ativas: 5 }), adicionada: { tenant_id: NOVA, reativada: false } }),
    'app:emissao:empresa_retencao': (c) => ({ status: 200, corpo: { tenant_id: c.tenant_id, retencao: {} } }),
    'app:emissao:contexto': r(200, contexto),
    'app:emissao:modelos': r(200, { modelos: [] }),
    'app:emissao:avulsa_conferir': r(200, resumo)
  }, '/agentes/fiscal/conta/#empresas');

  // Adicionar empresa: marcar abre o campo; o campo errado nem chama o servidor.
  await p.clicar('fa-abrir-adicionar');
  assert.equal(p.visivel('fa-add-campo-iss'), false);
  await p.clicar('fa-add-retem-iss');
  assert.ok(p.visivel('fa-add-campo-iss'), 'marcar ISS abre a alíquota');
  await p.clicar('fa-add-retem-inss');
  assert.ok(p.visivel('fa-add-campo-inss'), 'marcar INSS abre o percentual');
  await p.preencher('fa-add-cnpj', '11.444.777/0001-61');
  await p.preencher('fa-add-aliquota-iss', '7');
  await p.enviar('fa-form-adicionar');
  assert.equal(p.texto('fa-add-aliquota-iss-erro'), 'Informe a alíquota do ISS retido, de 2% a 5% (por exemplo 2,5).');
  assert.equal(p.texto('fa-add-inss-erro'), 'Informe o percentual do INSS retido, por exemplo 11.');
  assert.equal(p.rede.de('fiscal-conta:empresa_adicionar').length, 0);

  await p.preencher('fa-add-aliquota-iss', '2,5');
  await p.preencher('fa-add-inss', '11');
  await p.enviar('fa-form-adicionar');
  assert.equal(p.rede.de('fiscal-conta:empresa_adicionar').length, 1);
  assert.deepEqual(p.rede.de('app:emissao:empresa_retencao')[0].corpo, {
    acao: 'empresa_retencao', tenant_id: NOVA, retem_iss: true, aliquota_iss: '2,5', retem_inss: true, inss_percentual: '11'
  });
  assert.match(p.texto('fa-aviso-empresas'), /^Empresa adicionada\. Retenção salva\. Agora escolha/);

  // Emitir: as caixas vêm com o padrão da empresa; MEI não vê as caixas.
  await p.clicar('fa-aba-emitir');
  await p.preencher('fa-av-empresa', EMP_MEI);
  assert.equal(p.visivel('fa-av-retencao'), false, 'MEI não tem retenção');
  await p.preencher('fa-av-empresa', EMP_PRONTA);
  assert.ok(p.visivel('fa-av-retencao'));
  assert.equal(p.$('fa-av-retem-iss').checked, true);
  assert.equal(p.$('fa-av-aliquota-iss').value, '2,5');
  assert.equal(p.$('fa-av-retem-inss').checked, true);
  assert.equal(p.$('fa-av-inss').value, '11%');

  await p.preencher('fa-av-documento', '11.222.333/0001-81');
  await p.preencher('fa-av-nome', 'Clínica Saúde');
  await p.preencher('fa-av-valor', '1500');
  await p.enviar('fa-form-avulsa');
  const corpo = p.rede.de('app:emissao:avulsa_conferir')[0].corpo;
  assert.deepEqual([corpo.retem_iss, corpo.aliquota_iss, corpo.retem_inss, corpo.inss], [true, '2,5', true, '11%']);
  const doResumo = p.texto('fa-av-resumo');
  for (const s of ['ISS retido pelo tomador', '2,5% (R$ 37,50)', 'INSS retido', 'R$ 165,00', 'Valor líquido', 'R$ 1.297,50', 'AVENIDA PAULISTA, 1000 · BELA VISTA · CEP 01310-100']) {
    assert.ok(doResumo.includes(s), `"${s}" no resumo`);
  }
});

test('obra (E0370): o bloco "Dados da obra" aparece só nos códigos de construção civil, vai no pedido e no resumo', async () => {
  const semRetencao = { retem_iss: false, aliquota_iss: null, retem_inss: false, inss_percentual: null };
  const contexto = {
    empresas: [
      { tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181', principal: true, codigo_servico_nacional: '170201', bloqueio: null, regime: 'simples', retencao: semRetencao },
      { tenant_id: EMP_MEI, razao_social: 'ELISIO MEI', cnpj: '04252011000110', principal: false, codigo_servico_nacional: '070201', bloqueio: null, regime: 'mei', retencao: semRetencao }
    ],
    franquia: { limite: 500, no_mes: 3 }
  };
  const resumo = {
    resumo: {
      empresa: { tenant_id: EMP_MEI, razao_social: 'ELISIO MEI', cnpj: '04252011000110' },
      tomador: { documento: '11222333000181', tipo: 'cnpj', nome: 'Sakata Seed', email: null },
      servico: { codigo: '070201', nome: 'Execução de obras', descricao: 'Alvenaria' },
      obra: 'Rua das Flores, 120 - Centro, CEP 12900-000',
      valor: '3800.00', valor_texto: 'R$ 3.800,00', retencao: null, endereco_tomador: null
    },
    bloqueio: null,
    avisos: []
  };
  let primeira = true;
  const p = await painel({
    'app:emissao:contexto': r(200, contexto),
    'app:emissao:modelos': r(200, { modelos: [] }),
    'app:emissao:avulsa_conferir': () => {
      if (primeira) { primeira = false; return { status: 422, corpo: { error: { code: 'VALIDATION_FAILED', message: 'Dados da obra: endereço da obra sem bairro.' }, campo: 'obra' } }; }
      return { status: 200, corpo: resumo };
    }
  }, '/agentes/fiscal/conta/#emitir');

  await p.clicar('fa-aba-emitir');
  await p.preencher('fa-av-empresa', TENANT);
  assert.equal(p.visivel('fa-av-obra'), false, 'código 17.02.01: sem o bloco da obra');
  await p.preencher('fa-av-empresa', EMP_MEI);
  assert.ok(p.visivel('fa-av-obra'), 'código 07.02.01: o bloco da obra aparece');

  await p.preencher('fa-av-documento', '11.222.333/0001-81');
  await p.preencher('fa-av-nome', 'Sakata Seed');
  await p.preencher('fa-av-valor', '3800');
  await p.preencher('fa-av-obra-cep', '12900-000');
  await p.preencher('fa-av-obra-logradouro', 'Rua das Flores');
  await p.preencher('fa-av-obra-numero', '120');
  await p.enviar('fa-form-avulsa');
  assert.equal(p.texto('fa-av-obra-erro'), 'Dados da obra: endereço da obra sem bairro.');

  await p.preencher('fa-av-obra-bairro', 'Centro');
  await p.enviar('fa-form-avulsa');
  const corpo = p.rede.de('app:emissao:avulsa_conferir')[1].corpo;
  assert.deepEqual(
    [corpo.obra_cep, corpo.obra_logradouro, corpo.obra_numero, corpo.obra_bairro, corpo.obra_complemento, corpo.obra_cno],
    ['12900-000', 'Rua das Flores', '120', 'Centro', '', '']
  );
  assert.ok(p.texto('fa-av-resumo').includes('Rua das Flores, 120 - Centro, CEP 12900-000'), 'a obra no resumo');
});

test('locação: o bloco do imóvel aparece no 99.03.01 e o do bem no 99.04.01; os dados vão no pedido e o resumo diz que é locação', async () => {
  const semRetencao = { retem_iss: false, aliquota_iss: null, retem_inss: false, inss_percentual: null };
  const contexto = {
    empresas: [
      { tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181', principal: true, codigo_servico_nacional: '170201', bloqueio: null, regime: 'simples', retencao: semRetencao },
      { tenant_id: EMP_MEI, razao_social: 'IMOBILIARIA MODELO', cnpj: '04252011000110', principal: false, codigo_servico_nacional: '990301', bloqueio: null, regime: 'presumido', retencao: semRetencao }
    ],
    franquia: { limite: 500, no_mes: 3 }
  };
  const resumo = {
    resumo: {
      empresa: { tenant_id: EMP_MEI, razao_social: 'IMOBILIARIA MODELO', cnpj: '04252011000110' },
      tomador: { documento: '11222333000181', tipo: 'cnpj', nome: 'Inquilino Ltda', email: null },
      servico: { codigo: '990301', nome: 'Locação de bens imóveis.', descricao: 'Aluguel de dezembro' },
      locacao: ['Tipo: locação de imóvel residencial (99.03.01), sem ISS', 'Imóvel: Rua das Flores, 120 - Centro, CEP 13015-100, Campinas/SP'],
      valor: '2500.00', valor_texto: 'R$ 2.500,00', retencao: null, endereco_tomador: null
    },
    bloqueio: null,
    avisos: []
  };
  let primeira = true;
  const p = await painel({
    'app:emissao:contexto': r(200, contexto),
    'app:emissao:modelos': r(200, { modelos: [] }),
    'app:emissao:avulsa_conferir': () => {
      if (primeira) { primeira = false; return { status: 422, corpo: { error: { code: 'VALIDATION_FAILED', message: 'Nota de locação de imóvel exige os dados do imóvel.' }, campo: 'locacao' } }; }
      return { status: 200, corpo: resumo };
    }
  }, '/agentes/fiscal/conta/#emitir');

  await p.clicar('fa-aba-emitir');
  await p.preencher('fa-av-empresa', TENANT);
  assert.equal(p.visivel('fa-av-loc'), false, 'código 17.02.01: sem o bloco da locação');
  await p.preencher('fa-av-empresa', EMP_MEI);
  assert.ok(p.visivel('fa-av-loc'), 'código 99.03.01: o bloco da locação aparece');
  assert.ok(p.visivel('fa-av-loc-imovel'), 'com os dados do imóvel');
  assert.equal(p.visivel('fa-av-loc-bem'), false, 'e sem os do bem');

  await p.preencher('fa-av-documento', '11.222.333/0001-81');
  await p.preencher('fa-av-nome', 'Inquilino Ltda');
  await p.preencher('fa-av-valor', '2500');
  await p.preencher('fa-av-loc-cep', '13015-100');
  await p.preencher('fa-av-loc-logradouro', 'Rua das Flores');
  await p.preencher('fa-av-loc-numero', '120');
  await p.enviar('fa-form-avulsa');
  assert.equal(p.texto('fa-av-loc-erro'), 'Nota de locação de imóvel exige os dados do imóvel.');

  await p.preencher('fa-av-loc-bairro', 'Centro');
  await p.preencher('fa-av-loc-residencial', 'sim');
  await p.enviar('fa-form-avulsa');
  const corpo = p.rede.de('app:emissao:avulsa_conferir')[1].corpo;
  assert.deepEqual(
    [corpo.locacao_cep, corpo.locacao_logradouro, corpo.locacao_numero, corpo.locacao_bairro, corpo.locacao_residencial, corpo.locacao_cidade],
    ['13015-100', 'Rua das Flores', '120', 'Centro', 'sim', '']
  );
  assert.equal(corpo.bem_ncm, undefined, 'campos do bem não vão na locação de imóvel');
  const texto = p.texto('fa-av-resumo');
  assert.ok(texto.includes('locação de imóvel residencial (99.03.01), sem ISS'), 'o resumo diz que é locação');
  assert.ok(texto.includes('Rua das Flores, 120 - Centro, CEP 13015-100, Campinas/SP'), 'o imóvel no resumo');
});

test('E0240: "Corrigir endereço do cliente" no resumo e "Corrigir endereço" na nota recusada de Relatórios', async () => {
  const RECUSADA = '9f8e7d6c-0000-4000-8000-00000000000c';
  const ENDERECO = { cep: '13244238', logradouro: 'AVENIDA SAO LUIZ', numero: '120', complemento: '', bairro: 'ESTANCIA COMANDANTE BARROS', municipio: 'Jarinu/SP' };
  const recusada = {
    invoice_id: RECUSADA, criada_em: '2026-12-01T13:00:00.000Z', emitida_em: null, situacao: 'rejected', numero: 12,
    empresa: { tenant_id: EMP_PRONTA, cnpj: '11444777000161', razao_social: 'PADARIA BOA LTDA' },
    tomador: { nome: 'OMNI PROJETOS', documento: '12345678000195', email: null },
    descricao: 'Projetos', codigo_tributacao: '170201', valor: '1500.00', motivo: 'E0240: O CEP informado...', tem_pdf: false, entregas: [],
    corrigir_endereco: { formulario: { ...ENDERECO, cep: '13240000' } }
  };
  let tentativas = 0;
  const p = await painel({
    'app:emissao:contexto': r(200, { empresas: [{ tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181', principal: true, codigo_servico_nacional: '170201', bloqueio: null, regime: 'simples' }], franquia: { limite: 500, no_mes: 0 } }),
    'app:emissao:modelos': r(200, { modelos: [] }),
    'app:emissao:avulsa_conferir': r(200, {
      resumo: {
        empresa: { tenant_id: TENANT, razao_social: 'CONTABIL SANDRA LTDA', cnpj: '11222333000181' }, tomador: { documento: '12345678000195', tipo: 'cnpj', nome: 'OMNI PROJETOS', email: null },
        servico: { codigo: '170201', nome: 'Contabilidade', descricao: 'Projetos' }, valor: '1500.00', valor_texto: 'R$ 1.500,00',
        endereco_tomador: { cMun: '3525201', cep: '13244238', logradouro: 'AVENIDA SAO LUIZ', numero: '120', complemento: null, bairro: 'ESTANCIA COMANDANTE BARROS' },
        endereco_origem: 'receita', endereco_formulario: ENDERECO, cep_ajustado: { de: '13240000', para: '13244238' }, cep_suspeito: false
      },
      bloqueio: null, avisos: ['O CEP da Receita (13240-000) não existe mais nos Correios; usei 13244-238, o CEP de AVENIDA SAO LUIZ em Jarinu/SP nos Correios. Se não for esse, corrija o CEP.']
    }),
    'app:relatorio:listar': (c) => listaDeNotas(c, [recusada]),
    'app:emissao:nota_corrigir_endereco': () => (++tentativas === 1
      ? { status: 200, corpo: { conferir_cep: 'O CEP 13240-000 não existe nos Correios: a Sefin deve recusar a nota (E0240). Corrija o CEP antes de emitir.' } }
      : { status: 200, corpo: { invoice_id: NOTA, status: 'queued', clientes_atualizados: ['Omni'] } })
  }, '/agentes/fiscal/conta/#emitir');

  // Resumo: o aviso do CEP e o botão que volta ao formulário com o endereço nos campos.
  await p.preencher('fa-av-documento', '12.345.678/0001-95');
  await p.preencher('fa-av-nome', 'OMNI PROJETOS');
  await p.preencher('fa-av-valor', '1500');
  await p.preencher('fa-av-descricao', 'Projetos');
  await p.enviar('fa-form-avulsa');
  assert.ok(p.texto('fa-av-resumo').includes('usei 13244-238'));
  assert.equal(p.$('fa-av-corrigir-end').hidden, false);
  await p.clicar('fa-av-corrigir-end');
  assert.equal(p.$('fa-av-resumo').hidden, true);
  assert.deepEqual(['cep', 'logradouro', 'numero', 'bairro', 'municipio'].map((k) => p.$('fa-av-end-' + k).value), ['13244238', 'AVENIDA SAO LUIZ', '120', 'ESTANCIA COMANDANTE BARROS', 'Jarinu/SP']);
  await p.preencher('fa-av-end-cep', '13246-014');
  await p.enviar('fa-form-avulsa');
  assert.equal(p.rede.de('app:emissao:avulsa_conferir')[1].corpo.tomador_cep, '13246-014');

  // Relatórios: a recusa E0240 tem "Corrigir endereço"; o formulário vem com o endereço que foi na nota.
  await p.clicar('fa-aba-relatorios');
  const botao = p.$('fa-notas-linhas').querySelector(`button[data-corrigir-nota="${RECUSADA}"]`);
  assert.ok(botao, 'botão na nota recusada');
  await p.clicar(botao);
  assert.equal(p.$('fa-rc').hidden, false);
  assert.equal(p.$('fa-rc-cep').value, '13240000');
  assert.equal(p.$('fa-rc-municipio').value, 'Jarinu/SP');
  // Primeiro envio com o CEP de antes: o aviso dos Correios e "Reemitir assim mesmo".
  await p.clicar('fa-rc-reemitir');
  assert.match(p.texto('fa-aviso-rc'), /não existe nos Correios/);
  assert.equal(p.texto('fa-rc-reemitir'), 'Reemitir assim mesmo');
  await p.preencher('fa-rc-cep', '13244-238');
  await p.clicar('fa-rc-reemitir');
  const pedidos = p.rede.de('app:emissao:nota_corrigir_endereco').map((x) => x.corpo);
  assert.deepEqual(pedidos[0], { acao: 'nota_corrigir_endereco', invoice_id: RECUSADA, confirmar_cep: false, tomador_cep: '13240000', tomador_logradouro: 'AVENIDA SAO LUIZ', tomador_numero: '120', tomador_complemento: '', tomador_bairro: 'ESTANCIA COMANDANTE BARROS', tomador_municipio: 'Jarinu/SP' });
  assert.equal(pedidos[1].confirmar_cep, true);
  assert.equal(pedidos[1].tomador_cep, '13244-238');
  assert.equal(p.$('fa-rc').hidden, true);
  assert.match(p.texto('fa-aviso-rel'), /reenviada para a Sefin com o endereço corrigido\. .*cliente salvo Omni\./);
  assert.deepEqual(p.erros, []);
});

/* CNPJ e CPF/CNPJ em qualquer formato (cliente Omni, 04/12/2026: "o CNPJ precisa dos pontos e barras certinho, se não
   ele não encontra"). Causa: maxlength="18" fazia o navegador cortar o texto colado ANTES de tirar a pontuação; com um
   espaço, tab, NBSP ou caractere invisível na frente, o último número sumia e o painel dizia "CNPJ inválido". */
const COLAGENS = {
  '14 números': '11444777000161',
  'formatado': '11.444.777/0001-61',
  'espaço antes': ' 11.444.777/0001-61',
  'tab e quebra': '\t11.444.777/0001-61\r\n',
  'NBSP antes': ' 11.444.777/0001-61',
  'caractere invisível (zero-width)': '​11.444.777/0001-61​',
  'espaços de PDF': '11. 444. 777/ 0001-61',
  'com rótulo': 'CNPJ: 11.444.777/0001-61',
  'pontuação parcial': '11444777/0001-61',
  'espaços entre os blocos': '11 444 777 0001 61'
};

/** Colagem como o navegador dispara: devolve true se a página cancelou a inserção padrão (e inseriu ela mesma). */
function colar(p, id, texto) {
  const el = p.$(id);
  el.focus();
  const ev = new p.window.Event('paste', { bubbles: true, cancelable: true });
  ev.clipboardData = { getData: () => texto };
  return !el.dispatchEvent(ev);
}

test('máscara de CNPJ e de CPF/CNPJ: funções', async () => {
  const p = await painel({}, '/agentes/fiscal/conta/#empresas');
  const nf = p.window.noFiscal;
  assert.deepEqual(['1', '114', '114447', '114447770', '1144477700016', '11444777000161', '114447770001612345'].map((v) => nf.mascaraCnpj(v)),
    ['1', '11.4', '11.444.7', '11.444.777/0', '11.444.777/0001-6', '11.444.777/0001-61', '11.444.777/0001-61']);
  assert.deepEqual(['529', '5299', '5299822', '52998224725', '529982247251', '11444777000161'].map((v) => nf.mascaraDocumento(v)),
    ['529', '529.9', '529.982.2', '529.982.247-25', '52.998.224/7251', '11.444.777/0001-61']);
  assert.equal(nf.erroCnpj(''), 'Informe o CNPJ.');
  assert.equal(nf.erroCnpj('11.444.777/0001-6'), 'O CNPJ tem 14 números e aqui há 13. Confira.');
  assert.equal(nf.erroCnpj('11.444.777/0001-62'), 'CNPJ inválido: estes 14 números não formam um CNPJ. Confira se não trocou algum.');
  assert.equal(nf.erroCnpj('​11.444.777/0001-61'), '');
  assert.equal(nf.erroDocumento('529.982.247-24'), 'CPF inválido: estes 11 números não formam um CPF. Confira se não trocou algum.');
  assert.equal(nf.erroDocumento('5299822472'), 'O CPF tem 11 números e o CNPJ, 14; aqui há 10. Confira.');
  assert.equal(nf.erroDocumento('529.982.247-25'), '');
});

test('adicionar empresa: CNPJ digitado ou colado em qualquer formato vira 14 números', async () => {
  const p = await painel({ 'fiscal-conta:empresa_adicionar': r(409, { ok: false, error_code: 'EMPRESAS_ACIMA_DO_LIMITE', mensagem: 'Seu plano permite até 5 empresas.' }) }, '/agentes/fiscal/conta/#empresas');
  await p.clicar('fa-abrir-adicionar');
  assert.equal(p.$('fa-add-cnpj').hasAttribute('maxlength'), false, 'sem maxlength: ele cortava o texto colado antes da limpeza');
  let enviados = 0;
  for (const [caso, texto] of Object.entries(COLAGENS)) {
    // Digitado (ou colado aos pedaços): o navegador insere, a máscara limpa e formata.
    await p.preencher('fa-add-cnpj', texto);
    assert.equal(p.$('fa-add-cnpj').value, '11.444.777/0001-61', caso + ' (digitado)');
    await p.enviar('fa-form-adicionar');
    assert.equal(p.visivel('fa-add-cnpj-erro'), false, caso);
    assert.equal(p.rede.de('fiscal-conta:empresa_adicionar').length, ++enviados, caso);
    assert.equal(p.rede.de('fiscal-conta:empresa_adicionar').at(-1).corpo.cnpj, '11444777000161', caso);

    // Colado por cima de outro CNPJ já no campo: o colado substitui o antigo.
    await p.preencher('fa-add-cnpj', '04.252.011/0001-10');
    assert.equal(colar(p, 'fa-add-cnpj', texto), true, caso + ' (colado)');
    await p.esvaziar();
    assert.equal(p.$('fa-add-cnpj').value, '11.444.777/0001-61', caso + ' (colado)');
  }
  // Mais de 14 números: ficam os 14 primeiros.
  await p.preencher('fa-add-cnpj', '11.444.777/0001-6199');
  assert.equal(p.$('fa-add-cnpj').value, '11.444.777/0001-61');
  // Pedaço colado (menos de 14 números): o navegador insere onde está o cursor.
  await p.preencher('fa-add-cnpj', '');
  assert.equal(colar(p, 'fa-add-cnpj', '11.444'), false);
  // Faltando número: diz quantos há, em vez de só "inválido".
  await p.preencher('fa-add-cnpj', '11.444.777/0001-6');
  await p.enviar('fa-form-adicionar');
  assert.equal(p.texto('fa-add-cnpj-erro'), 'O CNPJ tem 14 números e aqui há 13. Confira.');
  assert.equal(p.rede.de('fiscal-conta:empresa_adicionar').length, enviados);
});

test('adicionar empresa: não encontrado na Receita é diferente de CNPJ inválido', async () => {
  const p = await painel({ 'fiscal-conta:empresa_adicionar': r(404, { ok: false, error_code: 'CNPJ_NAO_ENCONTRADO', mensagem: 'Não encontramos este CNPJ na Receita Federal.', campo: 'cnpj' }) }, '/agentes/fiscal/conta/#empresas');
  await p.clicar('fa-abrir-adicionar');
  await p.preencher('fa-add-cnpj', '11444777000161');
  await p.enviar('fa-form-adicionar');
  assert.equal(p.texto('fa-add-cnpj-erro'), 'Não encontramos este CNPJ na Receita Federal. Se os números estão certos, tente de novo em alguns minutos: a consulta pública às vezes demora a ter empresas novas.');
  assert.equal(p.$('fa-add-cnpj').value, '11.444.777/0001-61', 'o CNPJ fica no campo para tentar de novo');
});

test('máscara: apagar um ponto apaga o número antes dele e o cursor não empaca', async () => {
  const p = await painel({}, '/agentes/fiscal/conta/#empresas');
  await p.clicar('fa-abrir-adicionar');
  const el = p.$('fa-add-cnpj');
  await p.preencher('fa-add-cnpj', '11444777000161');
  el.focus();
  // Backspace com o cursor logo depois do primeiro ponto ("11.|444..."): o navegador tira só o ponto.
  el.value = '11444.777/0001-61';
  el.setSelectionRange(2, 2);
  el.dispatchEvent(new p.window.InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  assert.equal(el.value, '14.447.770/0016-1');
  assert.equal(el.selectionStart, 1);
  // Digitando no meio: o cursor fica logo depois do número digitado.
  el.value = '114.447.770/0016-1';
  el.setSelectionRange(2, 2);
  el.dispatchEvent(new p.window.InputEvent('input', { bubbles: true, inputType: 'insertText', data: '1' }));
  assert.equal(el.value, '11.444.777/0001-61');
  assert.equal(el.selectionStart, 2);
});

test('campos de CPF/CNPJ do painel: sem maxlength e com máscara', async () => {
  const p = await painel({}, '/agentes/fiscal/conta/#emitir');
  for (const id of ['fa-av-documento', 'fa-nfa-documento', 'fa-nfa-t-documento', 'fa-guias-cr-doc', 'fa-guias-ct-doc']) {
    assert.equal(p.$(id).hasAttribute('maxlength'), false, id);
    assert.equal(p.$(id).getAttribute('data-nf-documento'), 'documento', id);
    await p.preencher(id, '​ 529.982.247-25');
    assert.equal(p.$(id).value, '529.982.247-25', id);
    await p.preencher(id, '\t11 444 777 0001 61');
    assert.equal(p.$(id).value, '11.444.777/0001-61', id);
    assert.equal(colar(p, id, 'CPF: 529.982.247-25'), true, id);
    assert.equal(p.$(id).value, '529.982.247-25', id);
  }
  assert.equal(p.$('fa-add-cnpj').getAttribute('data-nf-documento'), 'cnpj');
});
