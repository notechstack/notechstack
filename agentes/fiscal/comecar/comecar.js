/* /agentes/fiscal/comecar/: cadastro, código no e-mail, pagamento e onboarding em 7 etapas (critérios 1–25 da
   tarefa agente-fiscal-v2). Fala só com as edge functions e as rotas do app pela forma da Surface; a sessão e as
   chamadas ficam em /agentes/fiscal/nofiscal.js. Quem volta com sessão abre na etapa de `onboarding_etapa`. */
(function () {
  'use strict';
  var nf = window.noFiscal;
  if (!nf || !document.getElementById('fc-etapa-1')) return;
  var $ = nf.$;

  var ETAPA_DO_SERVIDOR = {
    pagamento: 3, certificado: 4, dados_fiscais: 5, clientes: 6, ativacao: 7,
    boas_vindas_conferir: 7, boas_vindas_cliente: 7, boas_vindas_ensaio: 7, concluido: 7
  };
  var MSG = {
    cnpj: 'CNPJ inválido',
    naoEncontrado: 'Não encontramos este CNPJ na Receita Federal. Se os números estão certos, tente de novo em alguns minutos: a consulta pública às vezes demora a ter empresas novas.',
    municipio: 'Seu município ainda não emite pelo padrão nacional. Para empresas do Simples, só atendemos cidades que já usam o Emissor Nacional',
    foraDoSimples: 'O nó.fiscal atende MEI, Simples Nacional e, em algumas cidades, Lucro Presumido e Real. Na Receita Federal, este CNPJ não está no Simples',
    regime: 'Escolha o regime da empresa: Lucro Presumido ou Lucro Real.',
    listaEspera: 'Quer ser avisado quando atendermos o Lucro Presumido na sua cidade? <a data-lead="presumido" href="https://wa.me/5511939289413?text=Ol%C3%A1!%20Minha%20empresa%20%C3%A9%20do%20Lucro%20Presumido%20e%20quero%20ser%20avisado%20quando%20o%20n%C3%B3.fiscal%20atender.%20Minha%20cidade%20%C3%A9%3A%20" target="_blank" rel="noopener noreferrer">Fale com a nó pelo WhatsApp</a>.',
    codigoIncorreto: 'Código incorreto',
    codigoNovo: 'Peça um código novo',
    cnpjComConta: 'Este CNPJ já tem conta. <a href="/agentes/fiscal/conta/">Entre pela sua conta</a>',
    telefoneOutra: 'Este WhatsApp já está ligado a outra empresa',
    vendaFechada: 'Vendas abrem em breve',
    recusado: 'Cartão recusado. Tente outro cartão',
    reteste: 'Este CNPJ, e-mail ou telefone já usou o teste grátis',
    generico: 'Não deu para concluir agora. Tente de novo em alguns minutos.',
    /* Falha nossa no checkout (30/11/2026): a função já avisou a equipe por e-mail; a página não deixa a pessoa no escuro. */
    falhaNossa: 'Não conseguimos concluir o pagamento agora, por um erro nosso. Nada foi cobrado e a equipe da nó já foi avisada: vamos falar com você em seguida.',
    falarComANo: ' <a data-lead="checkout-falhou" href="https://wa.me/5511939289413?text=Ol%C3%A1!%20Tentei%20assinar%20o%20n%C3%B3.fiscal%20e%20o%20pagamento%20n%C3%A3o%20foi%20conclu%C3%ADdo." target="_blank" rel="noopener noreferrer">Se preferir, fale com a nó pelo WhatsApp</a>.'
  };
  /* Assinatura feita sem teste grátis: a primeira cobrança sai na hora. A resposta do checkout pode chegar antes
     de o Pagar.me confirmar a cobrança (status "pendente"), então "aprovado" só com status "paga". */
  function textoSemTeste(d) {
    var reais = d && d.medicao && typeof d.medicao.valor === 'number' ? nf.reais(Math.round(d.medicao.valor * 100)) : '';
    var cobranca = reais ? 'a primeira cobrança (' + reais + ')' : 'a primeira cobrança';
    var inicio = d && d.status === 'paga' ? 'Pagamento aprovado. ' : 'Assinatura feita. ';
    return inicio + 'Como este CNPJ, e-mail ou telefone já usou o teste grátis, ' + cobranca +
      ' é feita agora no cartão. Toque em Continuar para enviar o certificado.';
  }
  var CERT = {
    CERT_SENHA_INVALIDA: 'Senha incorreta',
    CERT_VENCIDO: 'Certificado vencido',
    CERT_CNPJ_DIFERENTE: 'Este certificado é de outro CNPJ',
    VALIDATION_FAILED: 'Este arquivo não é um certificado A1 (.pfx ou .p12) que dê para usar.',
    RATE_LIMITED: 'Muitas tentativas. Tente de novo daqui a uma hora.',
    FORBIDDEN: 'Esta conta não é a dona desta empresa.'
  };

  /* Modo escritório (Lucca, 05/11/2026; .design/agente-fiscal-escritorio.md, "Cadastro do escritório"): o card Escritório
     da LP abre /comecar/?tipo=escritorio&plano=escritorio_5. A empresa do próprio escritório faz as mesmas 7 etapas; a
     etapa 1 fala do escritório e a 3 mostra as faixas (mensal ou anual, pelo `ciclo` da URL, desde 13/11/2026). O tipo e a faixa ficam na
     aba (sessionStorage) para sobreviver ao vai-e-volta do código de e-mail; o plano gravado na conta também liga o modo. */
  var TIPO_KEY = 'nofiscal.tipo';
  var FAIXA_KEY = 'nofiscal.faixa';
  /* Planos por volume (Lucca, 23/11/2026): a tabela e a conta ficam em precos.js, a mesma da LP. A faixa do Escritório
     é o volume de documentos por mês (empresas ilimitadas); os códigos antigos (escritorio_5/20/50) viram apelidos. */
  var P = window.noFiscalPrecos;
  var FAIXAS = P.FAIXAS;
  function ehFaixa(p) { return P.ehEscritorio(p); }
  /* Link com tipo=escritorio ou plano=escritorio_* liga o modo; link com plano Inicial/Pro desliga; sem nada, vale a aba. */
  function escritorioInicial() {
    var q = new URLSearchParams(location.search);
    var plano = q.get('plano');
    if (q.get('tipo') === 'escritorio' || ehFaixa(plano)) { nf.aba.gravar(TIPO_KEY, 'escritorio'); return true; }
    if (plano) { nf.aba.apagar(TIPO_KEY); nf.aba.apagar(FAIXA_KEY); return false; }
    return nf.aba.ler(TIPO_KEY) === 'escritorio';
  }
  function faixaInicial() {
    var p = new URLSearchParams(location.search).get('plano');
    p = P.faixa(p) || P.faixa(nf.aba.ler(FAIXA_KEY)) || 'escritorio_5';
    nf.aba.gravar(FAIXA_KEY, p);
    return p;
  }
  var modoEscritorio = escritorioInicial();

  var CICLO_KEY = 'nofiscal.ciclo'; // antes de st: cicloInicial() roda na criação dele
  /* O ciclo vai no localStorage (o plano fica no servidor; a retomada pode ser em outra aba ou depois do e-mail). */
  var cicloGuardado = {
    ler: function () { try { return localStorage.getItem(CICLO_KEY); } catch (e) { return null; } },
    gravar: function (v) { try { localStorage.setItem(CICLO_KEY, v); } catch (e) { /* sem armazenamento */ } },
    apagar: function () { try { localStorage.removeItem(CICLO_KEY); } catch (e) { /* sem armazenamento */ } }
  };
  var st = {
    escritorio: modoEscritorio,
    plano: modoEscritorio ? faixaInicial() : nf.planoDaUrl(location.search),
    // mensal | semestral | anual (toggle da LP); semestral e anual não aceitam cupom. O Escritório tem os três.
    ciclo: cicloInicial(),
    confirmarSemTeste: false, // semestral/anual sem teste: o servidor pede confirmação antes de cobrar o período
    etapa: 0,
    maxEtapa: 0,             // etapa mais adiantada já aberta: até ela a trilha deixa voltar
    tenantId: null,
    estado: null,
    consulta: null,          // última resposta de consultar_cnpj
    consultando: null,       // promessa da consulta em andamento
    cnpjConsultado: '',
    checkout: null,
    codigoNovo: false,       // o servidor esgotou ou venceu o código: só um código novo resolve
    seletor: null,
    clientesCarregados: false,
    ativacaoPedida: false,
    cupom: null              // cupom aplicado (resposta de validar_cupom); cortesia dispensa cartão
  };
  var CUPOM_KEY = 'nofiscal.cupom';
  /* O que a conta emite: NFS-e e/ou NF-e (o primeiro tipo vem no plano) e, no Escritório, o módulo Guias. Vem do link
     da LP (?notas=nfse,nfe&guias=1) e fica na aba, para sobreviver ao vai-e-volta do código de e-mail. */
  var NOTAS_KEY = 'nofiscal.notas';
  var GUIAS_KEY = 'nofiscal.guias';
  function gravarEscolha(notas, guias) {
    // NF-e e Guias são do Escritório (a NF-e só existe no painel dele); Inicial e Pro emitem NFS-e.
    var e = st.escritorio ? P.escolha(st.plano, notas, guias) : P.escolha(st.plano, ['nfse'], false);
    st.notas = e.notas; st.guias = e.guias;
    nf.aba.gravar(NOTAS_KEY, e.notas.join(','));
    if (e.guias) nf.aba.gravar(GUIAS_KEY, '1'); else nf.aba.apagar(GUIAS_KEY);
  }
  (function () {
    var q = new URLSearchParams(location.search);
    var doLink = !!q.get('plano');
    var notas = doLink ? q.get('notas') : nf.aba.ler(NOTAS_KEY);
    var guias = doLink ? q.get('guias') === '1' : nf.aba.ler(GUIAS_KEY) === '1';
    gravarEscolha(String(notas || 'nfse').split(','), guias);
  })();
  /** A conta do preço com a escolha atual (precos.js): base, módulos, economia, mensal e total do ciclo. */
  function conta() { return P.calcular(st.plano, { notas: st.notas, guias: st.guias, ciclo: st.ciclo }); }
  /** Desconto do cupom em centavos: o servidor o calcula sobre o preço do plano; os módulos entram cheios. */
  function descontoDoCupom() {
    var c = st.cupom;
    if (!c || c.cortesia) return 0;
    return Math.max(0, (Number(c.valor_centavos) || 0) - (Number(c.valor_centavos_com_desconto) || 0));
  }
  /* Link com plano manda no ciclo (sem ?ciclo= é mensal); sem plano no link (retomada), vale o guardado. */
  function cicloInicial() {
    var q = new URLSearchParams(location.search);
    var c = q.get('plano') ? nf.cicloDaUrl(location.search) : P.ciclo(cicloGuardado.ler());
    if (c !== 'mensal') cicloGuardado.gravar(c); else cicloGuardado.apagar();
    return c;
  }
  /** Semestral ou anual (01/12/2026): o período cobrado de uma vez, com desconto, sem cupom e com o Guias à parte. */
  function anual() { return st.ciclo !== 'mensal'; }
  function cicloInfo() { return P.CICLOS[st.ciclo] || P.CICLOS.mensal; }
  /** Centavos que a assinatura cobra por ciclo (sem cupom), com os módulos marcados. */
  function centavosDoPlano() { return conta().total; }
  /** Dias do teste grátis: 7 (todos os planos desde 01/12/2026); 30 só com cupom combinado à parte, no Escritório (dias_de_teste). */
  function diasDeTeste() { return st.cupom && st.cupom.dias_de_teste === 30 ? 30 : 7; }
  function nomeFaixa(p) { return 'Escritório ' + P.milhar(FAIXAS[p].notas); }
  /** Cupom do Escritório com teste de 30 dias: "1º mês grátis, depois R$ X/mês no 1º ano"; sem ele, só o preço e o período. */
  function efeitoDoCupomEscritorio(c) {
    var periodo = c.ciclos === 12 ? ' no 1º ano' : c.ciclos ? ' nos ' + c.ciclos + (c.ciclos === 1 ? ' primeiro mês' : ' primeiros meses') : '';
    var preco = nf.reais(centavosDoPlano() - descontoDoCupom()) + '/mês' + periodo;
    return c.dias_de_teste === 30 ? '1º mês grátis, depois ' + preco : preco;
  }

  /* Textos do modo escritório: [id, texto do escritório]; o texto de Inicial/Pro é guardado para voltar. */
  var TEXTOS_ESCRITORIO = [
    ['fc-h1', 'O agente fiscal do seu escritório em 7 passos'],
    ['fc-trilha-1', 'Seu escritório'],
    ['fc-passo-1', '1 de 7 · Seu escritório'],
    ['fc-titulo-1', 'Dados do escritório'],
    ['fc-cnpj-rotulo', 'CNPJ do escritório'],
    ['fc-empresa-rotulo', 'Nome do escritório'],
    ['fc-telefone-rotulo', 'WhatsApp de quem vai mandar as planilhas'],
    ['fc-telefone-dica', 'É por este número que o escritório manda as planilhas e pede as notas de todas as empresas.'],
    ['fc-a1-pergunta', 'Como as empresas vão assinar as notas?'],
    ['fc-a1-op1-rotulo', 'Certificado A1 próprio'],
    ['fc-a1-op2-rotulo', 'Tenho procurações dos meus clientes']
  ];
  var textosPadrao = null;
  function aplicarModo() {
    if (!textosPadrao) {
      textosPadrao = TEXTOS_ESCRITORIO.map(function (t) { var el = $(t[0]); return el ? el.textContent : null; });
    }
    TEXTOS_ESCRITORIO.forEach(function (t, i) {
      var el = $(t[0]);
      if (el && textosPadrao[i] != null) el.textContent = st.escritorio ? t[1] : textosPadrao[i];
    });
    // A segunda opção da pergunta do A1: "Ainda não tenho" (empresa) ou "Tenho procurações dos meus clientes" (escritório).
    var op2 = $('fc-a1-op2');
    if (op2) { op2.value = st.escritorio ? 'procuracao' : 'nao'; if (op2.checked) mostrarRetornoA1(op2.value); }
    $('fc-faixas').hidden = !st.escritorio;
    $('fc-modulos').hidden = !st.escritorio; // NF-e e Guias são módulos só do Escritório
    if (!st.escritorio) gravarEscolha(['nfse'], false);
    $('fc-escritorio-depois').hidden = !st.escritorio;
    // Escritório: a conta abre direto em Minhas empresas, onde entram as outras empresas.
    $('fc-minha-conta').setAttribute('href', st.escritorio ? '/agentes/fiscal/conta/#empresas' : '/agentes/fiscal/conta/');
    if (st.escritorio) marcarFaixa();
  }
  function marcarFaixa() {
    var radios = document.getElementsByName('fc-faixa');
    for (var i = 0; i < radios.length; i++) radios[i].checked = radios[i].value === st.plano;
  }
  /* O plano da conta manda: escritorio_* liga o modo (e a faixa); Inicial/Pro desliga. */
  function modoDoPlano(plano) {
    if (ehFaixa(plano)) {
      plano = P.faixa(plano);
      st.plano = plano;
      nf.aba.gravar(FAIXA_KEY, plano);
      if (!st.escritorio) { st.escritorio = true; nf.aba.gravar(TIPO_KEY, 'escritorio'); aplicarModo(); }
      else marcarFaixa();
      return;
    }
    if (plano === 'pro' || plano === 'inicial') {
      st.plano = plano;
      if (st.escritorio) { st.escritorio = false; nf.aba.apagar(TIPO_KEY); nf.aba.apagar(FAIXA_KEY); aplicarModo(); }
    }
  }
  // Funil de compra (medicao.js): sem o arquivo, a página funciona igual e não mede.
  var medir = window.noFiscalMedicao || null;
  /** Valor da primeira cobrança em reais: o do plano, ou o do cupom aplicado. */
  function valorAtual() {
    var c = st.cupom;
    if (c && c.cortesia) return 0;
    return (centavosDoPlano() - descontoDoCupom()) / 100;
  }

  /* ---------- etapas ---------- */
  /* A trilha leva de volta a qualquer etapa já alcançada que dê para rever (Lucca, 22/10/2026). Antes da conta
     existir, só a 1 (para corrigir os dados). Depois do pagamento, da 4 até a mais adiantada: empresa, código e
     pagamento já viraram conta e assinatura, e mudam em Minha conta. O servidor só avança a etapa, nunca recua. */
  function podeAbrir(e) {
    if (e === st.etapa || e > st.maxEtapa) return false;
    if (st.maxEtapa >= 4) return e >= 4;
    return e === 1 && !st.tenantId;
  }
  function desenharTrilha() {
    var n = st.etapa;
    var itens = $('fc-trilha').querySelectorAll('li');
    for (var j = 0; j < itens.length; j++) {
      var e = Number(itens[j].getAttribute('data-etapa'));
      var abre = podeAbrir(e);
      itens[j].className = (e === n ? 'is-atual' : e < st.maxEtapa ? 'is-feita' : '') + (abre ? ' is-aberta' : '');
      if (e === n) itens[j].setAttribute('aria-current', 'step'); else itens[j].removeAttribute('aria-current');
      var b = itens[j].querySelector('button');
      b.disabled = !abre;
      if (abre) b.title = 'Voltar para esta etapa';
      else if (e < n && e <= 3 && st.maxEtapa >= 4) b.title = 'Concluída. Dados da empresa e plano ficam em Minha conta.';
      else b.removeAttribute('title');
    }
  }
  function irPara(n) {
    st.etapa = n;
    st.maxEtapa = Math.max(st.maxEtapa, n);
    $('fc-carregando').hidden = true;
    for (var i = 1; i <= 7; i++) $('fc-etapa-' + i).hidden = i !== n;
    desenharTrilha();
    var titulo = $('fc-titulo-' + n);
    if (titulo && typeof titulo.focus === 'function') { titulo.setAttribute('tabindex', '-1'); try { titulo.focus({ preventScroll: true }); } catch (x) { /* foco opcional */ } }
    if (typeof window.scrollTo === 'function') { try { window.scrollTo(0, 0); } catch (x) { /* jsdom */ } }
    if (n === 1 && medir) medir.cadastroIniciado(st.plano);
    var entrar = { 3: abrirPagamento, 4: abrirCertificado, 5: abrirFiscal, 6: abrirClientes, 7: abrirAtivacao }[n];
    if (entrar) entrar();
  }
  function mostrarPlano() {
    desenharEscolha();
    if (st.escritorio && ehFaixa(st.plano)) { mostrarPlanoEscritorio(); return; }
    var rotulo = nf.rotuloPlano(st.plano, centavosDoPlano(), st.ciclo);
    $('fc-plano').textContent = rotulo;
    var c = st.cupom;
    $('fc-plano-pagamento').textContent = !c ? rotulo
      : c.cortesia ? 'Plano ' + nf.nomePlano(st.plano) + ' · cortesia com o cupom ' + c.codigo
      : 'Plano ' + nf.nomePlano(st.plano) + ' · ' + nf.reais(centavosDoPlano() - descontoDoCupom()) + '/mês com o cupom ' + c.codigo;
  }
  /* Rótulos das faixas na etapa 3: o volume e o preço do plano (sem módulos), do mês ou do ano conforme o ciclo. */
  function rotulosDasFaixas() {
    var radios = document.getElementsByName('fc-faixa');
    for (var i = 0; i < radios.length; i++) {
      var f = FAIXAS[radios[i].value], span = radios[i].nextElementSibling;
      if (!f || !span) continue;
      var so = P.calcular(radios[i].value, { ciclo: st.ciclo });
      span.innerHTML = '<b>' + P.milhar(f.notas) + ' documentos/mês</b> · ' +
        (anual() ? nf.reais(so.total) + '/' + cicloInfo().periodo + ' (' + so.off + '% OFF)' : nf.reais(f.centavos) + '/mês');
    }
    var dica = $('fc-faixas-dica');
    if (dica) dica.textContent = 'Empresas ilimitadas em todas as faixas. ' + (anual() ? 'Cobrança ' + cicloInfo().nome + ', de uma vez.' : 'Cobrança mensal.') + ' Dá para trocar de faixa depois, em Minha conta.';
  }
  function mostrarPlanoEscritorio() {
    var base = 'Plano ' + nomeFaixa(st.plano);
    var rotulo = anual()
      ? base + ' ' + cicloInfo().nome + ' · ' + nf.reais(centavosDoPlano()) + '/' + cicloInfo().periodo + ' (' + conta().off + '% OFF) · 7 dias grátis'
      : base + ' · ' + nf.reais(centavosDoPlano()) + '/mês · 7 dias grátis';
    rotulosDasFaixas();
    $('fc-plano').textContent = rotulo;
    var c = st.cupom;
    $('fc-plano-pagamento').textContent = !c ? rotulo
      : c.cortesia ? base + ' · cortesia com o cupom ' + c.codigo
      : base + ' · ' + efeitoDoCupomEscritorio(c) + ' com o cupom ' + c.codigo;
  }
  /* Caixas "O que você vai emitir?" e o resumo do preço, linha a linha, que muda a cada caixa marcada. */
  function desenharEscolha() {
    var c = conta();
    var caixas = document.getElementsByName('fc-modulo');
    for (var i = 0; i < caixas.length; i++) {
      var v = caixas[i].value;
      caixas[i].checked = v === 'guias' ? c.escolha.guias : c.escolha.notas.indexOf(v) >= 0;
      var tag = document.querySelector('[data-modulo-preco="' + v + '"]');
      if (tag) tag.textContent = v === c.incluida ? '' : '+' + nf.reais(P.MODULO) + '/mês';
    }
    var caixa = $('fc-resumo-preco');
    if (!caixa) return;
    var linhas = [];
    function linha(nome, valor, classe) { linhas.push('<li' + (classe ? ' class="' + classe + '"' : '') + '><span>' + nf.esc(nome) + '</span><b>' + nf.esc(valor) + '</b></li>'); }
    var esc = st.escritorio && ehFaixa(st.plano);
    linha('Plano ' + (esc ? nomeFaixa(st.plano) : nf.nomePlano(st.plano)) + ' · ' + P.milhar(c.notasMes) + (esc ? ' documentos/mês' : ' notas/mês'), nf.reais(c.base));
    linha(P.NOMES[c.incluida], 'incluída');
    // No semestral e no anual o Guias é outra assinatura, mensal: fica fora do total do período e entra à parte.
    c.modulos.forEach(function (m) { if (!(anual() && m.tipo === 'guias')) linha(m.nome, '+ ' + nf.reais(m.centavos)); });
    if (c.economia && !anual()) linha('NF-e e Guias juntos', '− ' + nf.reais(c.economia), 'is-desconto');
    var cup = st.cupom, total;
    if (anual()) {
      linha(c.meses + ' meses', nf.reais(c.planoComNota * c.meses));
      linha('Desconto do ' + cicloInfo().nome + ' (' + c.off + '%)', '− ' + nf.reais(c.planoComNota * c.meses - c.total), 'is-desconto');
      total = nf.reais(c.total) + '/' + cicloInfo().periodo;
    } else if (cup && cup.cortesia) {
      linha('Cupom ' + cup.codigo, 'cortesia', 'is-desconto');
      total = 'R$ 0';
    } else {
      if (cup && descontoDoCupom()) linha('Cupom ' + cup.codigo + (cup.ciclos === 12 ? ' (1º ano)' : ''), '− ' + nf.reais(descontoDoCupom()), 'is-desconto');
      total = nf.reais(c.total - descontoDoCupom()) + '/mês';
    }
    linhas.push('<li class="is-total"><span>Total</span><b>' + nf.esc(total) + '</b></li>');
    if (c.guiasAParte) linhas.push('<li><span>Guias, cobrado por mês em outra fatura</span><b>+ ' + nf.esc(nf.reais(c.guiasAParte)) + '/mês</b></li>');
    var hoje = cup && cup.cortesia ? 'Sem cobrança com este cupom.'
      : 'Hoje você não paga nada: a primeira cobrança é depois dos ' + diasDeTeste() + ' dias grátis.';
    caixa.innerHTML = '<ul>' + linhas.join('') + '</ul><p>' + nf.esc(hoje) + '</p>';
  }
  /* Marcar ou desmarcar uma caixa: refaz a conta. Sem nenhum tipo de nota o plano não emite nada, então a última
     caixa de nota não desmarca. */
  function trocarModulos(ev) {
    var alvo = ev.target;
    if (!alvo || alvo.name !== 'fc-modulo') return;
    var notas = [], guias = false, caixas = document.getElementsByName('fc-modulo');
    for (var i = 0; i < caixas.length; i++) {
      if (!caixas[i].checked) continue;
      if (caixas[i].value === 'guias') guias = true; else notas.push(caixas[i].value);
    }
    if (!notas.length) { alvo.checked = true; return; }
    var eramDuas = st.notas.length === 2;
    gravarEscolha(notas, guias);
    mostrarCupom(); // redesenha o plano, o resumo e o texto do cupom com o total novo
    // O desconto do cupom é calculado sobre o plano com o segundo tipo de nota: mudou isso, confere de novo.
    if (st.cupom && !st.cupom.cortesia && eramDuas !== (st.notas.length === 2)) { $('fc-cupom-codigo').value = st.cupom.codigo; aplicarCupom(); }
    if (medir) medir.checkoutIniciado(st.plano, valorAtual(), st.cupom && st.cupom.codigo, st.ciclo);
  }
  function etapaDoEstado(e) {
    var n = ETAPA_DO_SERVIDOR[e.onboarding_etapa] || 3;
    // O servidor pode ainda não ter avançado a etapa depois do A1 ou dos dados fiscais.
    if (n === 4 && e.certificado) n = 5;
    if (n === 5 && e.fiscal && e.fiscal.codigo_servico_nacional) n = 6;
    return n;
  }
  function aplicarEstado(e) {
    st.estado = e;
    st.tenantId = e.tenant_id || st.tenantId;
    modoDoPlano(e.plano);
    mostrarPlano();
  }

  function carregarEstado() {
    return nf.funcao('fiscal-conta', { acao: 'estado' }).then(function (r) {
      if (r.ok) { aplicarEstado(r.dados); return r; }
      return r;
    });
  }

  /* ---------- 1 · Sua empresa ---------- */
  function lerEtapa1() {
    return {
      cnpj: nf.digitos($('fc-cnpj').value),
      empresa: nf.texto($('fc-empresa').value),
      responsavel: nf.texto($('fc-responsavel').value),
      email: nf.texto($('fc-email').value).toLowerCase(),
      telefone: $('fc-telefone').value,
      a1: respostaA1()
    };
  }
  function preencherEtapa1(d) {
    if (!d) return;
    if (d.cnpj) $('fc-cnpj').value = nf.formatarCnpj(d.cnpj);
    if (d.empresa) $('fc-empresa').value = d.empresa;
    if (d.responsavel) $('fc-responsavel').value = d.responsavel;
    if (d.email) $('fc-email').value = d.email;
    if (d.telefone) $('fc-telefone').value = d.telefone;
    if (Object.prototype.hasOwnProperty.call(RETORNO_A1, d.a1)) {
      var r = document.querySelector('input[name="fc-a1"][value="' + d.a1 + '"]');
      if (r) { r.checked = true; mostrarRetornoA1(d.a1); }
    }
  }
  function limparErros1() {
    ['fc-cnpj', 'fc-empresa', 'fc-responsavel', 'fc-email', 'fc-telefone', 'fc-a1'].forEach(function (id) { nf.erroCampo(id, ''); });
    nf.aviso($('fc-aviso-1'), '');
  }

  /* Como a empresa assina as notas (Lucca, 13/11/2026; antes eram quatro respostas e um aviso no topo): obrigatória, mas
     qualquer resposta segue; ela orienta e vai ao funil (medicao.js, nofiscal_a1) com o regime do CNPJ.
     Procuração eletrônica (migrações 20261111180000 e 20261111220000): a empresa cliente autoriza o escritório, que assina
     as notas dela com o A1 do escritório. Por isso o A1 do escritório continua sendo pedido na etapa 4. */
  var LINK_A1 = ' <a href="/agentes/fiscal/#certificado-a1" target="_blank" rel="noopener">Como conseguir um A1</a>';
  var RETORNO_A1 = {
    sim: 'Ótimo. Você envia o arquivo (.pfx ou .p12) e a senha na etapa 4, depois do pagamento.',
    nao: 'Dá para seguir o cadastro agora. O A1 entra na etapa 4, e sem ele o agente não emite.' + LINK_A1,
    procuracao: 'Ótimo. As empresas clientes entram por procuração, em Minha conta, sem o A1 delas. Na etapa 4 você envia só o ' +
      'A1 do escritório: é com ele que as notas delas são assinadas.'
  };
  function respostaA1() {
    var r = document.querySelector('input[name="fc-a1"]:checked');
    return r ? r.value : '';
  }
  function mostrarRetornoA1(v) {
    var el = $('fc-a1-retorno');
    el.innerHTML = RETORNO_A1[v] || '';
    el.hidden = !RETORNO_A1[v];
  }
  function validarEtapa1(d) {
    var erros = {};
    if (!nf.cnpjValido(d.cnpj)) erros['fc-cnpj'] = nf.erroCnpj(d.cnpj);
    if (!$('fc-regime').hidden && !regimeEscolhido()) erros['fc-regime'] = MSG.regime;
    if (d.empresa.length < 2) erros['fc-empresa'] = st.escritorio ? 'Informe o nome do escritório.' : 'Informe o nome da empresa.';
    if (d.responsavel.length < 3) erros['fc-responsavel'] = 'Informe o nome do responsável.';
    if (!nf.emailValido(d.email)) erros['fc-email'] = 'Informe um e-mail válido.';
    if (!nf.telefoneE164(d.telefone)) erros['fc-telefone'] = 'Informe o WhatsApp com DDD.';
    if (!d.a1) erros['fc-a1'] = 'Escolha uma opção.';
    return erros;
  }
  // Sem o regime na resposta (fiscal-cadastro anterior ao MEI), a dica fica como antes.
  var ROTULO_REGIME = { mei: 'MEI', simples: 'Simples Nacional', presumido: 'Lucro Presumido', real: 'Lucro Real' };
  /** Fora do Simples numa cidade de emissor nacional pleno: fiscal-cadastro devolve `regimes_possiveis` e a pessoa escolhe. */
  function regimeEscolhido() {
    var r = document.querySelector('input[name="fc-regime"]:checked');
    return r ? r.value : '';
  }
  function mostrarRegime(possiveis) {
    $('fc-regime').hidden = !possiveis;
    if (!possiveis) { var r = document.querySelector('input[name="fc-regime"]:checked'); if (r) r.checked = false; nf.erroCampo('fc-regime', ''); }
  }
  function municipioBloqueado() { return !!(st.consulta && st.consulta.cnpj === st.cnpjConsultado && st.consulta.padrao_nacional === false); }

  function consultarCnpj() {
    var cnpj = nf.digitos($('fc-cnpj').value);
    if (cnpj.length !== 14) { st.cnpjConsultado = ''; return Promise.resolve(); }
    if (!nf.cnpjValido(cnpj)) { nf.erroCampo('fc-cnpj', nf.erroCnpj(cnpj)); return Promise.resolve(); }
    if (cnpj === st.cnpjConsultado && st.consultando) return st.consultando;
    st.cnpjConsultado = cnpj;
    st.consulta = null;
    mostrarRegime(false);
    nf.erroCampo('fc-cnpj', '');
    nf.aviso($('fc-aviso-1'), '');
    $('fc-cnpj-dica').textContent = 'Consultando o CNPJ…';
    st.consultando = nf.funcao('fiscal-cadastro', { acao: 'consultar_cnpj', cnpj: cnpj }, { auth: false }).then(function (r) {
      if (cnpj !== st.cnpjConsultado) return;
      if (r.ok) {
        st.consulta = { cnpj: cnpj, razao_social: r.dados.razao_social, municipio: r.dados.municipio, uf: r.dados.uf, cnae: r.dados.cnae, regime: r.dados.regime, padrao_nacional: r.dados.padrao_nacional, regimes_possiveis: r.dados.regimes_possiveis || null };
        mostrarRegime(!!st.consulta.regimes_possiveis);
        // Cidade onde ninguém emitiu Presumido ainda: a primeira nota confirma (mensagem do fiscal-cadastro).
        if (st.consulta.regimes_possiveis) $('fc-regime-dica').textContent = r.dados.municipio_a_conferir && r.dados.mensagem_regime
          ? r.dados.mensagem_regime + '.'
          : 'Este CNPJ não está no Simples. Na sua cidade, a prefeitura usa o Emissor Nacional para todas as empresas, e o nó.fiscal emite também para Lucro Presumido e Real.';
        if (r.dados.razao_social) $('fc-empresa').value = r.dados.razao_social;
        $('fc-cnpj-dica').textContent = [r.dados.municipio && (r.dados.municipio + (r.dados.uf ? '/' + r.dados.uf : '')), r.dados.cnae && ('CNAE ' + r.dados.cnae), ROTULO_REGIME[r.dados.regime]].filter(Boolean).join(' · ');
        if (r.dados.padrao_nacional === false) nf.aviso($('fc-aviso-1'), MSG.municipio, 'erro');
      } else if (r.codigo === 'CNPJ_INVALIDO') {
        $('fc-cnpj-dica').textContent = '';
        nf.erroCampo('fc-cnpj', MSG.cnpj);
      } else if (r.codigo === 'CNPJ_NAO_ENCONTRADO') {
        $('fc-cnpj-dica').textContent = '';
        st.cnpjConsultado = '';
        nf.erroCampo('fc-cnpj', MSG.naoEncontrado);
      } else if (r.codigo === 'CNPJ_INATIVO' || r.codigo === 'CNPJ_FORA_DO_SIMPLES') {
        $('fc-cnpj-dica').textContent = '';
        st.cnpjConsultado = ''; // ao enviar, consulta de novo e mostra o erro outra vez
        nf.erroCampo('fc-cnpj', r.mensagem || (r.codigo === 'CNPJ_INATIVO' ? 'Este CNPJ não está ativo na Receita Federal.' : MSG.foraDoSimples));
        if (r.dados && r.dados.lista_espera) nf.aviso($('fc-aviso-1'), MSG.listaEspera, 'erro');
      } else {
        // Consulta fora do ar (503) ou sem rede: sem a Receita confirmar, não segue (Lucca, 22/10/2026).
        $('fc-cnpj-dica').textContent = '';
        st.cnpjConsultado = '';
        nf.erroCampo('fc-cnpj', 'Não conseguimos confirmar o CNPJ na Receita Federal agora. Tente de novo em alguns minutos.');
      }
    }).then(function () { if (cnpj === st.cnpjConsultado) st.consultando = null; });
    return st.consultando;
  }

  function enviarEtapa1(ev) {
    ev.preventDefault();
    limparErros1();
    var d = lerEtapa1();
    var erros = validarEtapa1(d);
    Object.keys(erros).forEach(function (id) { nf.erroCampo(id, erros[id]); });
    if (Object.keys(erros).length) return;
    var botao = $('fc-continuar-1');
    nf.ocupado(botao, true);
    var consulta = d.cnpj !== st.cnpjConsultado || st.consultando ? consultarCnpj() : Promise.resolve();
    consulta.then(function () {
      if (municipioBloqueado()) { nf.aviso($('fc-aviso-1'), MSG.municipio, 'erro'); return; }
      if ($('fc-cnpj-erro') && !$('fc-cnpj-erro').hidden) return;
      // Só segue com o CNPJ confirmado na Receita (a criação confere de novo no servidor).
      if (!st.consulta || st.consulta.cnpj !== d.cnpj) return;
      d.empresa = nf.texto($('fc-empresa').value);
      nf.cadastro.gravar(d);
      if (st.consulta.regimes_possiveis) st.regimeDeclarado = regimeEscolhido();
      if (medir) medir.a1(d.a1, st.consulta.regime || st.regimeDeclarado, st.plano);
      return nf.sessao.token().then(function (token) {
        if (token) return criar();
        return pedirCodigo(d.email, $('fc-aviso-1'));
      });
    }).then(function () { nf.ocupado(botao, false); });
  }

  function pedirCodigo(email, avisoEl) {
    return nf.pedirCodigo(email).then(function (r) {
      if (r.ok) {
        st.codigoNovo = false;
        $('fc-email-mascarado').textContent = nf.mascararEmail(email);
        // Só na demonstração local (config.js da demo): o código fixo que fiscal-acesso aceita em localhost.
        if (nf.config.codigoFixoDemo) { $('fc-codigo-demo').textContent = 'Demonstração: use o código ' + nf.config.codigoFixoDemo + '.'; $('fc-codigo-demo').hidden = false; }
        $('fc-codigo').value = '';
        nf.erroCampo('fc-codigo', '');
        nf.aviso($('fc-aviso-2'), '');
        if (st.etapa !== 2) irPara(2);
        return true;
      }
      if (r.status === 429) nf.aviso(avisoEl, 'Você pediu códigos demais nesta hora. Tente de novo daqui a pouco.', 'erro');
      else if (r.status === 400) nf.erroCampo('fc-email', 'Informe um e-mail válido.');
      else nf.aviso(avisoEl, r.mensagem || MSG.generico, 'erro');
      return false;
    });
  }

  /* ---------- 2 · Código ---------- */
  // Tentativas e validade são contadas em fiscal-acesso {acao:'verificar'} (Landing do lote A).
  function enviarCodigo(ev) {
    ev.preventDefault();
    var d = nf.cadastro.ler();
    var codigo = nf.digitos($('fc-codigo').value);
    nf.aviso($('fc-aviso-2'), '');
    if (st.codigoNovo) { nf.erroCampo('fc-codigo', MSG.codigoNovo); return; }
    if (codigo.length !== 6) { nf.erroCampo('fc-codigo', 'O código tem 6 dígitos.'); return; }
    nf.erroCampo('fc-codigo', '');
    var botao = $('fc-confirmar-codigo');
    nf.ocupado(botao, true, 'Conferindo…');
    nf.verificarCodigo(d.email, codigo).then(function (r) {
      if (r.ok) return st.tenantId ? retomar() : criar();
      var e = nf.erroDoCodigo(r);
      st.codigoNovo = e.novo;
      nf.erroCampo('fc-codigo', e.mensagem);
    }).then(function () { nf.ocupado(botao, false); });
  }

  function criar() {
    var d = nf.cadastro.ler();
    return nf.funcao('fiscal-cadastro', {
      acao: 'criar', cnpj: d.cnpj, razao_social: d.empresa, responsavel: d.responsavel,
      telefone: nf.telefoneE164(d.telefone), plano: st.plano,
      // Presumido ou Real: só vale se a Receita disser "fora do Simples" (fiscal-cadastro confere).
      regime: st.regimeDeclarado || undefined,
      // Escritório: fiscal-cadastro exige a faixa no plano quando vem o tipo.
      tipo: st.escritorio ? 'escritorio' : undefined
    }).then(function (r) {
      if (r.ok && r.dados.tenant_id) {
        st.tenantId = r.dados.tenant_id;
        if (medir && (r.dados.novo === true || (r.dados.novo === undefined && r.dados.etapa === 'pagamento'))) medir.cadastroConcluido(st.plano);
        irPara(ETAPA_DO_SERVIDOR[r.dados.etapa] || 3);
        return;
      }
      if (r.status === 401) return;           // sessão vencida: o evento já levou à etapa do código
      var aviso = null, campo = null;
      if (r.codigo === 'CNPJ_JA_CADASTRADO') aviso = MSG.cnpjComConta;
      else if (r.codigo === 'TELEFONE_DE_OUTRA_EMPRESA') { aviso = MSG.telefoneOutra; campo = ['fc-telefone', MSG.telefoneOutra]; }
      else if (r.codigo === 'CONTA_JA_TEM_EMPRESA') aviso = (st.escritorio ? 'Este e-mail já tem uma conta no nó.fiscal.' : 'Este e-mail já tem uma empresa cadastrada.') + ' <a href="/agentes/fiscal/conta/">Entre pela sua conta</a>';
      else if (r.codigo === 'MUNICIPIO_FORA_DO_PADRAO') aviso = MSG.municipio;
      else if (r.codigo === 'CNPJ_FORA_DO_SIMPLES') {
        campo = ['fc-cnpj', r.mensagem || MSG.foraDoSimples];
        if (r.dados && r.dados.lista_espera) aviso = MSG.listaEspera;
      }
      else if (r.codigo === 'REGIME_A_DECLARAR') { mostrarRegime(true); campo = ['fc-regime', MSG.regime]; }
      else if (r.codigo === 'CNPJ_INVALIDO') campo = ['fc-cnpj', MSG.cnpj];
      else if (r.codigo === 'CNPJ_NAO_ENCONTRADO') campo = ['fc-cnpj', MSG.naoEncontrado];
      else aviso = nf.esc(r.mensagem || MSG.generico);
      if (st.etapa !== 1) irPara(1);
      if (aviso) nf.aviso($('fc-aviso-1'), aviso, 'erro');
      if (campo) nf.erroCampo(campo[0], campo[1]);
    });
  }

  /* Volta à etapa em que a pessoa parou, pelo estado da conta. */
  function retomar() {
    return carregarEstado().then(function (r) {
      if (r.ok) { irPara(etapaDoEstado(r.dados)); return; }
      if (r.codigo === 'CONTA_SEM_EMPRESA') { preencherEtapa1(nf.cadastro.ler()); irPara(1); return; }
      if (r.status === 401) { nf.sessao.limpar(); preencherEtapa1(nf.cadastro.ler()); irPara(1); return; }
      preencherEtapa1(nf.cadastro.ler());
      irPara(1);
      nf.aviso($('fc-aviso-1'), nf.esc(r.mensagem || MSG.generico), 'erro');
    });
  }

  /* Sessão vencida no meio: volta para a etapa do código, mantendo o que já foi digitado (Unresolved 12). */
  window.addEventListener('nofiscal:sessao-vencida', function () {
    var d = nf.cadastro.ler();
    if (!d.email) { nf.navegar('/agentes/fiscal/conta/'); return; }
    pedirCodigo(d.email, $('fc-aviso-1')).then(function (ok) {
      if (ok) nf.aviso($('fc-aviso-2'), 'Sua sessão venceu. Mandamos um código novo para continuar de onde você parou.', 'info');
    });
  });

  /* ---------- 3 · Pagamento ---------- */
  function abrirPagamento() {
    var d = nf.cadastro.ler();
    var uf = $('fc-en-uf');
    if (uf.options.length <= 1) nf.UFS.forEach(function (u) { var o = document.createElement('option'); o.value = u; o.textContent = u; uf.appendChild(o); });
    mostrarPlano();
    var pagar = $('fc-pagar');
    pagar.disabled = true;
    nf.funcao('assinatura-fiscal', undefined, { metodo: 'GET', auth: false }).then(function (r) {
      if (!r.ok) { nf.aviso($('fc-aviso-3'), 'Não deu para abrir o pagamento agora. Recarregue a página em alguns minutos.', 'erro'); return; }
      st.checkout = r.dados;
      // Semestral ou anual sem os planos no Pagar.me: segue no mensal e avisa.
      var anualOk = st.ciclo === 'semestral' ? r.dados.semestral_disponivel === true
        : st.escritorio ? r.dados.escritorio_anual_disponivel === true : r.dados.anual_disponivel === true;
      if (anual() && !anualOk) {
        nf.aviso($('fc-aviso-3'), 'O plano ' + cicloInfo().nome + ' ainda não está disponível. Seguimos com o mensal.', 'info');
        st.ciclo = 'mensal';
        cicloGuardado.apagar();
      }
      $('fc-cupom').hidden = anual();
      $('fc-texto-anual').hidden = !anual();
      $('fc-texto-anual').textContent = ' No ' + cicloInfo().nome + ', essa cobrança é o ' + (st.ciclo === 'anual' ? 'ano inteiro' : 'semestre inteiro (6 meses)') + ', de uma vez, com desconto; a franquia de notas continua mensal.';
      // Escritório sem os planos no Pagar.me (GET sem escritorio_disponivel): só a cortesia passa; o resto fala com a Nó.
      if (escritorioIndisponivel()) nf.aviso($('fc-aviso-3'), 'O plano Escritório ainda não está disponível para assinatura. Fale com a Nó pelo WhatsApp.', 'info');
      mostrarPlano();
      if (medir) medir.checkoutIniciado(st.plano, valorAtual(), st.cupom && st.cupom.codigo, st.ciclo);
      $('fc-aceite-texto').textContent = r.dados.aceite_texto || '';
      atualizarPagar();
      // Cupom vindo do link (?cupom=) ou guardado nesta aba: aplica sozinho. Os de fundador da Black Friday (FUNDADOR*,
      // até 30/11/2026) não se aplicam mais sozinhos: link antigo cai no preço cheio com 7 dias grátis.
      var guardado = new URLSearchParams(location.search).get('cupom') || nf.aba.ler(CUPOM_KEY);
      if (guardado && /^FUNDADOR/i.test(guardado)) { nf.aba.apagar(CUPOM_KEY); guardado = null; }
      if (guardado && !st.cupom && !anual()) { $('fc-cupom-codigo').value = guardado; abrirCampoCupom(); aplicarCupom(); }
    });
  }
  /* Botão de pagar: cortesia não depende da venda aberta nem do cartão. */
  function atualizarPagar() {
    var pagar = $('fc-pagar');
    var cortesia = !!(st.cupom && st.cupom.cortesia);
    $('fc-cobranca').hidden = cortesia;
    $('fc-texto-cobranca').hidden = cortesia;
    $('fc-dias-cobranca').textContent = diasDeTeste() + ' dias';
    if (cortesia) { pagar.disabled = false; pagar.textContent = 'Ativar com o cupom'; return; }
    if (escritorioIndisponivel()) { pagar.disabled = true; pagar.textContent = MSG.vendaFechada; return; }
    if (st.checkout && st.checkout.venda_aberta === true) { pagar.disabled = false; pagar.textContent = 'Começar ' + diasDeTeste() + ' dias grátis'; }
    else { pagar.disabled = true; pagar.textContent = MSG.vendaFechada; }
  }
  function escritorioIndisponivel() { return !!(st.escritorio && st.checkout && st.checkout.escritorio_disponivel === false); }

  /* ---------- faixa do Escritório ---------- */
  /* Trocar a faixa reaplica o cupom: um cupom de faixa vale só na própria faixa (o servidor responde CUPOM_PLANO). */
  function trocarFaixa(ev) {
    var p = ev.target && ev.target.value;
    if (!FAIXAS[p] || p === st.plano) return;
    st.plano = p;
    nf.aba.gravar(FAIXA_KEY, p);
    nf.erroCampo('fc-cupom-codigo', '');
    var codigo = st.cupom && st.cupom.codigo;
    st.cupom = null;
    mostrarCupom();
    if (codigo) { $('fc-cupom-codigo').value = codigo; abrirCampoCupom(); aplicarCupom(); }
    if (medir) medir.checkoutIniciado(st.plano, valorAtual(), null, st.ciclo);
  }

  /* ---------- cupom ---------- */
  function abrirCampoCupom() { $('fc-cupom-abrir').hidden = true; $('fc-cupom-campo').hidden = false; }
  function mostrarCupom() {
    var c = st.cupom;
    $('fc-cupom-ok').hidden = !c;
    $('fc-cupom-campo').hidden = !!c;
    $('fc-cupom-abrir').hidden = true;
    if (c) {
      var efeito = c.cortesia ? 'assinatura sem cobrança, sem cartão'
        // Escritório com cupom de teste de 30 dias: "1º mês grátis, depois R$ X/mês no 1º ano".
        : st.escritorio && c.dias_de_teste === 30 ? nf.esc(efeitoDoCupomEscritorio(c))
        : '<s>' + nf.esc(nf.reais(centavosDoPlano())) + '</s> ' + nf.esc(nf.reais(centavosDoPlano() - descontoDoCupom())) + '/mês' +
          (c.ciclos ? ' nos ' + c.ciclos + (c.ciclos === 1 ? ' primeiro mês' : ' primeiros meses') : '');
      $('fc-cupom-resumo').innerHTML = 'Cupom <b>' + nf.esc(c.codigo) + '</b> aplicado: ' + efeito + '.';
    }
    mostrarPlano();
    atualizarPagar();
  }
  function aplicarCupom() {
    var codigo = nf.texto($('fc-cupom-codigo').value).toUpperCase();
    nf.erroCampo('fc-cupom-codigo', '');
    if (!/^[A-Z0-9_-]{3,40}$/.test(codigo)) { nf.erroCampo('fc-cupom-codigo', 'Cupom não encontrado. Confira o código.'); return; }
    var botao = $('fc-cupom-aplicar');
    nf.ocupado(botao, true, 'Aplicando…');
    nf.funcao('assinatura-fiscal', { acao: 'validar_cupom', codigo: codigo, plano: st.plano, ciclo: st.ciclo, notas: st.notas }).then(function (r) {
      if (r.ok && r.dados.cupom) {
        st.cupom = r.dados.cupom;
        nf.aba.gravar(CUPOM_KEY, st.cupom.codigo);
        mostrarCupom();
        return;
      }
      if (r.status === 401) return;
      nf.aba.apagar(CUPOM_KEY);
      nf.erroCampo('fc-cupom-codigo', r.mensagem || 'Cupom não encontrado. Confira o código.');
    }).then(function () { nf.ocupado(botao, false); });
  }
  function removerCupom() {
    st.cupom = null;
    nf.aba.apagar(CUPOM_KEY);
    $('fc-cupom-codigo').value = '';
    mostrarCupom();
    $('fc-cupom-campo').hidden = false;
  }
  /* Assinatura sem cobrança: só o aceite. */
  function enviarCortesia() {
    nf.erroCampo('fc-aceite', '');
    nf.aviso($('fc-aviso-3'), '');
    if (!$('fc-aceite').checked) { nf.erroCampo('fc-aceite', 'Para continuar, aceite os Termos de Uso e a Política de Privacidade.'); return; }
    var botao = $('fc-pagar');
    nf.ocupado(botao, true, 'Ativando…');
    var concluiu = false;
    nf.funcao('assinatura-fiscal', {
      plano: st.plano, notas: st.notas, guias: st.guias || undefined, cupom: st.cupom.codigo, termos_aceite: true, aceite_texto: nf.texto($('fc-aceite-texto').textContent)
    }).then(function (r) {
      if (r.ok) { concluiu = true; if (medir) medir.cortesia(st.plano, st.cupom.codigo); nf.aba.apagar(CUPOM_KEY); irPara(4); return; }
      if (r.status === 401) return;
      if (/^CUPOM_/.test(r.codigo || '')) { removerCupom(); nf.erroCampo('fc-cupom-codigo', r.mensagem); return; }
      if (r.status === 409) {
        return carregarEstado().then(function (e) {
          if (e.ok && etapaDoEstado(e.dados) > 3) { concluiu = true; irPara(etapaDoEstado(e.dados)); }
          else nf.aviso($('fc-aviso-3'), nf.esc(r.mensagem || MSG.generico), 'erro');
        });
      }
      nf.aviso($('fc-aviso-3'), nf.esc(r.mensagem || MSG.generico), 'erro');
    }).then(function () {
      nf.ocupado(botao, false);
      if (concluiu) botao.disabled = true;
    });
  }
  /* A assinatura saiu, mas um módulo não ligou (o servidor devolve `modulos_pendentes`): avisa, sem travar o cadastro. */
  function avisarModulosPendentes(pendentes) {
    var aviso = $('fc-aviso-4');
    if (!aviso || !pendentes || !pendentes.length) return;
    var nomes = pendentes.map(function (m) { return P.NOMES[m] || m; }).join(' e ');
    nf.aviso(aviso, 'Assinatura feita. ' + nf.esc(nomes) + ' ainda não ' + (pendentes.length > 1 ? 'foram ligados' : 'foi ligado') +
      ' na sua conta: a nó liga para você e avisa pelo WhatsApp. Pode seguir com o cadastro.', 'info');
  }
  function lerCartao() {
    return {
      numero: $('fc-cc-numero').value, nome: $('fc-cc-nome').value, validade: $('fc-cc-validade').value, cvv: $('fc-cc-cvv').value,
      endereco: {
        cep: $('fc-en-cep').value, rua: $('fc-en-rua').value, numero: $('fc-en-numero').value, complemento: $('fc-en-complemento').value,
        bairro: $('fc-en-bairro').value, cidade: $('fc-en-cidade').value, uf: $('fc-en-uf').value
      }
    };
  }
  var CAMPO_CARTAO = { numero: 'fc-cc-numero', nome: 'fc-cc-nome', validade: 'fc-cc-validade', cvv: 'fc-cc-cvv', cep: 'fc-en-cep', rua: 'fc-en-rua', end_numero: 'fc-en-numero', bairro: 'fc-en-bairro', cidade: 'fc-en-cidade', uf: 'fc-en-uf' };
  function limparCartao() { ['fc-cc-numero', 'fc-cc-nome', 'fc-cc-validade', 'fc-cc-cvv'].forEach(function (id) { $(id).value = ''; }); }

  function enviarPagamento(ev) {
    ev.preventDefault();
    if (st.cupom && st.cupom.cortesia) { enviarCortesia(); return; }
    if (!st.checkout || st.checkout.venda_aberta !== true || escritorioIndisponivel()) return;
    Object.keys(CAMPO_CARTAO).forEach(function (k) { nf.erroCampo(CAMPO_CARTAO[k], ''); });
    nf.erroCampo('fc-aceite', '');
    nf.aviso($('fc-aviso-3'), '');
    var c = lerCartao();
    var erros = nf.validarCartao(c);
    var falhou = Object.keys(erros).length > 0;
    Object.keys(erros).forEach(function (k) { nf.erroCampo(CAMPO_CARTAO[k], erros[k]); });
    if (!$('fc-aceite').checked) { nf.erroCampo('fc-aceite', 'Para continuar, aceite os Termos de Uso e a Política de Privacidade.'); falhou = true; }
    if (falhou) return;
    var botao = $('fc-pagar');
    nf.ocupado(botao, true, 'Processando…');
    var cupomUsado = st.cupom ? st.cupom.codigo : undefined;
    if (medir) medir.pagamentoInfo(st.plano, valorAtual());
    var concluiu = false;
    nf.tokenizarCartao(st.checkout.public_key, c).then(function (token) {
      limparCartao();
      return nf.funcao('assinatura-fiscal', {
        plano: st.plano, notas: st.notas, guias: st.guias || undefined, ciclo: st.ciclo, confirmar_sem_teste: st.confirmarSemTeste || undefined,
        card_token: token, endereco: nf.enderecoDoCartao(c.endereco),
        termos_aceite: true, aceite_texto: nf.texto($('fc-aceite-texto').textContent),
        cupom: cupomUsado,
        // Consentimento e cookies da Meta para a CAPI da compra (assinatura-fiscal/medicao.ts).
        medicao: medir ? medir.paraServidor() : { consent: 'denied' }
      }).then(function (r) {
        if (r.ok) {
          concluiu = true;
          if (medir) medir.compra(r.dados.medicao, st.plano, cupomUsado);
          nf.aba.apagar(CUPOM_KEY);
          cicloGuardado.apagar();
          if (r.dados.com_teste === false) {
            // Lucca, 04/11/2026: o aviso sozinho ("já usou o teste grátis") parecia recusa depois de pagar.
            nf.aviso($('fc-aviso-3'), nf.esc(textoSemTeste(r.dados)), 'ok');
            botao.hidden = true;
            $('fc-seguir-sem-teste').hidden = false;
            return;
          }
          irPara(4);
          avisarModulosPendentes(r.dados.modulos_pendentes);
          return;
        }
        if (r.status === 401) return;
        if (r.codigo === 'CONFIRMAR_SEM_TESTE') {
          // Nada foi cobrado; o cartão já foi limpo, então a pessoa digita de novo para confirmar.
          st.confirmarSemTeste = true;
          var valor = r.dados && r.dados.valor_centavos ? nf.reais(r.dados.valor_centavos) : 'o valor do ' + cicloInfo().periodo;
          nf.aviso($('fc-aviso-3'), nf.esc(r.mensagem || MSG.reteste) + ' Para assinar mesmo assim, informe o cartão de novo e confirme o pagamento de ' + nf.esc(valor) + '.', 'info');
          botao.dataset.rotulo = 'Pagar ' + valor + ' agora'; // nf.ocupado(botao, false) devolve este rótulo
          return;
        }
        if ((r.status === 402 || r.codigo === 'PAGAMENTO_RECUSADO') && medir) medir.pagamentoRecusado(st.plano);
        if (r.status === 402 || r.codigo === 'PAGAMENTO_RECUSADO') { nf.aviso($('fc-aviso-3'), MSG.recusado, 'erro'); return; }
        if (/^CUPOM_/.test(r.codigo || '')) { removerCupom(); nf.erroCampo('fc-cupom-codigo', r.mensagem); return; }
        if (r.codigo === 'PLANO_INDISPONIVEL' || r.codigo === 'INTERNAL') {
          nf.aviso($('fc-aviso-3'), nf.esc(r.mensagem || MSG.falhaNossa) + MSG.falarComANo, 'erro');
          return;
        }
        if (r.status === 409) {
          // Assinatura já registrada (ex.: segundo clique): o estado diz onde a pessoa está.
          return carregarEstado().then(function (e) {
            if (e.ok && etapaDoEstado(e.dados) > 3) { concluiu = true; irPara(etapaDoEstado(e.dados)); }
            else nf.aviso($('fc-aviso-3'), nf.esc(r.mensagem || MSG.generico), 'erro');
          });
        }
        nf.aviso($('fc-aviso-3'), nf.esc(r.mensagem || MSG.generico), 'erro');
      });
    }, function () {
      nf.aviso($('fc-aviso-3'), 'Confira os dados do cartão.', 'erro');
    }).then(function () {
      nf.ocupado(botao, false);
      // Assinatura feita: o botão não volta, para um segundo clique não criar outra cobrança.
      if (concluiu) botao.disabled = true;
    });
  }

  /* ---------- 4 · Certificado ---------- */
  // Com o A1 já gravado, a etapa segue com "Continuar" e deixa trocar o arquivo (o servidor substitui o anterior).
  function mostrarCertificado(subject, notAfter) {
    nf.aviso($('fc-aviso-4'), nf.esc('Certificado de ' + nf.titular(subject) + ' válido até ' + nf.dataBR(notAfter)), 'ok');
    var enviar = $('fc-enviar-a1');
    enviar.textContent = 'Enviar outro certificado';
    enviar.className = 'fi-btn fi-btn--borda';
    $('fc-continuar-4').hidden = false;
  }
  function abrirCertificado() {
    var c = st.estado && st.estado.certificado;
    if (c && c.subject) mostrarCertificado(c.subject, c.not_after);
  }
  // Envio do A1 (Lucca, 22/10/2026): círculo de carregamento por cima da página; aprovado avança direto para os
  // dados fiscais (com o aviso do certificado lá em cima), recusado abre um pop-up com o motivo.
  var CARREGAMENTO_MINIMO_MS = 700;
  function enviarCertificado(ev) {
    ev.preventDefault();
    nf.erroCampo('fc-pfx', ''); nf.erroCampo('fc-pfx-senha', ''); nf.aviso($('fc-aviso-4'), '');
    var arquivo = $('fc-pfx').files && $('fc-pfx').files[0];
    var senha = $('fc-pfx-senha').value;
    if (!arquivo) { nf.erroCampo('fc-pfx', 'Escolha o arquivo do certificado.'); return; }
    if (!senha) { nf.erroCampo('fc-pfx-senha', 'Informe a senha do certificado.'); return; }
    var form = new FormData();
    form.append('tenant_id', st.tenantId);
    form.append('pfx', arquivo, arquivo.name || 'certificado.pfx');
    form.append('senha', senha);
    var botao = $('fc-enviar-a1');
    nf.ocupado(botao, true, 'Enviando…');
    nf.carregando(true, 'Conferindo o certificado…');
    var inicio = Date.now();
    nf.app('/v1/onboarding/certificate', form).then(function (r) {
      var falta = Math.max(0, CARREGAMENTO_MINIMO_MS - (Date.now() - inicio));
      return new Promise(function (ok) { setTimeout(function () { ok(r); }, falta); });
    }).then(function (r) {
      nf.carregando(false);
      $('fc-pfx-senha').value = '';
      if (r.ok) {
        st.estado = st.estado || {};
        st.estado.certificado = { subject: r.dados.subject, not_after: r.dados.not_after };
        mostrarCertificado(r.dados.subject, r.dados.not_after);
        nf.aviso($('fc-cert-ok'), nf.esc('Certificado de ' + nf.titular(r.dados.subject) + ' aceito, válido até ' + nf.dataBR(r.dados.not_after) + '.'), 'ok');
        irPara(5);
        return;
      }
      if (r.status === 401) return;
      var msg = CERT[r.codigo] || r.mensagem || MSG.generico;
      if (r.codigo === 'CERT_SENHA_INVALIDA') nf.erroCampo('fc-pfx-senha', msg);
      nf.aviso($('fc-aviso-4'), nf.esc(msg), 'erro');
      return nf.popup('Não deu para usar este certificado', msg, 'Tentar de novo');
    }).then(function () { nf.carregando(false); nf.ocupado(botao, false); });
  }

  /* ---------- 5 · Dados fiscais ---------- */
  /** MEI não informa o percentual do Simples na nota (a Sefin recusa, regra E0710). */
  function regimeAtual() {
    var empresa = st.estado && st.estado.empresa;
    return (empresa && empresa.regime) || (st.consulta && (st.consulta.regime || st.regimeDeclarado)) || '';
  }
  function ehMei() { return regimeAtual() === 'mei'; }
  /** Lucro Presumido e Real: pTotTrib federal e municipal no lugar do percentual do Simples (E0713). */
  function ehNaoOptante() { var r = regimeAtual(); return r === 'presumido' || r === 'real'; }
  /** Contador e resumo: Pro e Escritório (nofiscal.plano_completo, migração 20261105180000). */
  function planoCompleto() { return st.plano === 'pro' || ehFaixa(st.plano); }
  function abrirFiscal() {
    var pro = planoCompleto();
    $('fc-pro').hidden = !pro;
    $('fc-campo-percentual').hidden = ehMei() || ehNaoOptante();
    $('fc-campo-tottrib').hidden = !ehNaoOptante();
    var dia = $('fc-resumo-dia-mes');
    if (dia.options.length === 0) for (var i = 1; i <= 28; i++) { var o = document.createElement('option'); o.value = String(i); o.textContent = String(i); dia.appendChild(o); }
    var f = (st.estado && st.estado.fiscal) || {};
    if (f.p_tot_trib_sn != null && !$('fc-percentual').value) $('fc-percentual').value = String(f.p_tot_trib_sn).replace('.', ',');
    if (f.p_tot_trib && !$('fc-pct-fed').value) {
      $('fc-pct-fed').value = String(f.p_tot_trib.fed).replace('.', ',');
      $('fc-pct-mun').value = String(f.p_tot_trib.mun).replace('.', ',');
    }
    if (f.contador_email && !$('fc-contador').value) $('fc-contador').value = f.contador_email;
    if (f.resumo && f.resumo.frequencia) {
      marcarResumo(f.resumo.frequencia);
      $(f.resumo.frequencia === 'semanal' ? 'fc-resumo-dia-semana' : 'fc-resumo-dia-mes').value = String(f.resumo.dia);
    }
    if (!st.seletor) {
      var cnae = (st.estado && st.estado.empresa && st.estado.empresa.cnae) || (st.consulta && st.consulta.cnae) || '';
      st.seletor = nf.seletorCodigo($('fc-seletor'), { cnae: cnae, atual: f.codigo_servico_nacional });
    }
  }
  function marcarResumo(valor) {
    var radios = document.getElementsByName('fc-resumo');
    for (var i = 0; i < radios.length; i++) radios[i].checked = radios[i].value === valor;
  }
  function resumoEscolhido() {
    var radios = document.getElementsByName('fc-resumo');
    for (var i = 0; i < radios.length; i++) {
      if (!radios[i].checked) continue;
      if (radios[i].value === 'mensal') return { frequencia: 'mensal', dia: Number($('fc-resumo-dia-mes').value) };
      if (radios[i].value === 'semanal') return { frequencia: 'semanal', dia: Number($('fc-resumo-dia-semana').value) };
    }
    return null;
  }
  var CAMPO_FISCAL = { codigo_servico_nacional: 'fc-codigo-servico', p_tot_trib_sn: 'fc-percentual', p_tot_trib: 'fc-pct-fed', contador_email: 'fc-contador' };
  function enviarFiscal(ev) {
    ev.preventDefault();
    Object.keys(CAMPO_FISCAL).forEach(function (k) { nf.erroCampo(CAMPO_FISCAL[k], ''); });
    nf.aviso($('fc-aviso-5'), '');
    var codigo = st.seletor ? st.seletor.valor() : '';
    var mei = ehMei(), normal = ehNaoOptante();
    var pct = mei || normal ? null : nf.percentual($('fc-percentual').value);
    var falhou = false;
    nf.erroCampo('fc-pct-mun', '');
    if (!/^\d{6}$/.test(codigo)) { nf.erroCampo('fc-codigo-servico', 'Escolha o código de serviço.'); falhou = true; }
    if (!mei && !normal && pct === null) { nf.erroCampo('fc-percentual', 'Use um número de 0 a 100, com até 2 casas.'); falhou = true; }
    var corpo = { acao: 'configurar', codigo_servico_nacional: codigo };
    if (normal) {
      var fed = nf.percentual($('fc-pct-fed').value), mun = nf.percentual($('fc-pct-mun').value);
      if (fed === null) { nf.erroCampo('fc-pct-fed', 'Use um número de 0 a 100, com até 2 casas.'); falhou = true; }
      if (mun === null) { nf.erroCampo('fc-pct-mun', 'Use um número de 0 a 100, com até 2 casas.'); falhou = true; }
      corpo.p_tot_trib = { fed: fed, est: '0', mun: mun };
    } else if (!mei) corpo.p_tot_trib_sn = pct;
    if (planoCompleto()) {
      var contador = nf.texto($('fc-contador').value);
      if (contador && !nf.emailValido(contador)) { nf.erroCampo('fc-contador', 'Informe um e-mail válido ou deixe em branco.'); falhou = true; }
      corpo.contador_email = contador || null;
      corpo.resumo = resumoEscolhido();
    }
    if (falhou) return;
    var botao = $('fc-salvar-fiscal');
    nf.ocupado(botao, true, 'Salvando…');
    nf.funcao('fiscal-conta', corpo).then(function (r) {
      if (r.ok) {
        if (r.dados && r.dados.tenant_id) aplicarEstado(r.dados);
        irPara(6);
        return;
      }
      if (r.status === 401) return;
      if (r.codigo === 'DADOS_FISCAIS_INVALIDOS' && CAMPO_FISCAL[r.dados.campo]) { nf.erroCampo(CAMPO_FISCAL[r.dados.campo], r.mensagem || 'Confira este campo.'); return; }
      if (r.codigo === 'PLANO_SEM_RESUMO') { nf.aviso($('fc-aviso-5'), 'O resumo das notas é do plano Pro.', 'erro'); return; }
      nf.aviso($('fc-aviso-5'), nf.esc(r.mensagem || MSG.generico), 'erro');
    }).then(function () { nf.ocupado(botao, false); });
  }

  /* ---------- 6 · Seus clientes ---------- */
  var CAMPOS_CLIENTE = [
    ['nome', 'Nome do modelo'], ['tomador_nome', 'Cliente'], ['tomador_documento', 'CPF ou CNPJ'], ['tomador_email', 'E-mail'],
    ['codigo_servico_nacional', 'Serviço'], ['descricao', 'Descrição'], ['valor_padrao', 'Último valor (R$)']
  ];
  var candidatos = [];
  function valorExibido(k, v) {
    if (v == null) return '';
    if (k === 'tomador_documento') return nf.formatarDocumento(v);
    if (k === 'valor_padrao') { var n = Number(v); return isNaN(n) ? String(v) : n.toFixed(2).replace('.', ','); }
    return String(v);
  }
  function cartaoCliente(c, i) {
    return '<article class="nf-cliente" data-i="' + i + '">' +
      '<label class="nf-salvar-modelo"><input type="checkbox" data-campo="salvar" checked> Salvar como modelo</label>' +
      '<div class="nf-cliente-campos">' + CAMPOS_CLIENTE.map(function (p) {
        var id = 'fc-cli-' + i + '-' + p[0];
        var tag = p[0] === 'descricao' ? 'textarea' : 'input';
        var val = nf.esc(valorExibido(p[0], c[p[0]]));
        return '<div class="nf-campo' + (p[0] === 'descricao' ? ' nf-campo--largo' : '') + '"><label for="' + id + '">' + p[1] + '</label>' +
          (tag === 'textarea' ? '<textarea id="' + id + '" data-campo="' + p[0] + '" rows="2">' + val + '</textarea>' : '<input id="' + id + '" data-campo="' + p[0] + '" value="' + val + '">') + '</div>';
      }).join('') + '</div></article>';
  }
  function desenharClientes() {
    $('fc-clientes').innerHTML = candidatos.map(cartaoCliente).join('');
    $('fc-salvar-clientes').hidden = candidatos.length === 0;
  }
  /* Lê os cartões como estão na tela (a pessoa pode ter editado). */
  function lerClientes() {
    var saida = [];
    var cartoes = $('fc-clientes').querySelectorAll('.nf-cliente');
    for (var i = 0; i < cartoes.length; i++) {
      var el = cartoes[i], base = candidatos[Number(el.getAttribute('data-i'))] || {};
      if (!el.querySelector('[data-campo="salvar"]').checked) continue;
      var m = { tomador_endereco: base.tomador_endereco || null, origem: base.origem || null };
      CAMPOS_CLIENTE.forEach(function (p) { m[p[0]] = nf.texto(el.querySelector('[data-campo="' + p[0] + '"]').value) || null; });
      if (m.tomador_documento) m.tomador_documento = nf.digitos(m.tomador_documento);
      if (m.codigo_servico_nacional) m.codigo_servico_nacional = nf.digitos(m.codigo_servico_nacional);
      if (m.valor_padrao) { var v = Number(String(m.valor_padrao).replace(/\./g, '').replace(',', '.')); m.valor_padrao = isNaN(v) ? m.valor_padrao : v.toFixed(2); }
      saida.push(m);
    }
    return saida;
  }
  function guardarEdicoes() {
    var cartoes = $('fc-clientes').querySelectorAll('.nf-cliente');
    for (var i = 0; i < cartoes.length; i++) {
      var el = cartoes[i], c = candidatos[Number(el.getAttribute('data-i'))];
      if (!c) continue;
      CAMPOS_CLIENTE.forEach(function (p) { c[p[0]] = el.querySelector('[data-campo="' + p[0] + '"]').value; });
      c._salvar = el.querySelector('[data-campo="salvar"]').checked;
    }
  }
  function acrescentar(c) {
    guardarEdicoes();
    var doc = nf.digitos(c.tomador_documento);
    for (var i = 0; doc && i < candidatos.length; i++) if (nf.digitos(candidatos[i].tomador_documento) === doc) { candidatos[i] = c; desenharClientes(); return; }
    candidatos.push(c);
    desenharClientes();
  }
  function oferecerPdfs(textoAviso) {
    $('fc-pdfs').hidden = false;
    $('fc-mais-pdfs').hidden = true;
    if (textoAviso) $('fc-pdfs-texto').textContent = textoAviso;
  }
  function abrirClientes() {
    if (st.clientesCarregados) return;
    st.clientesCarregados = true;
    $('fc-buscando').hidden = false;
    nf.app('/v1/onboarding/clientes', { tenant_id: st.tenantId, acao: 'buscar_adn' }).then(function (r) {
      $('fc-buscando').hidden = true;
      var lista = r.ok && Array.isArray(r.dados.candidatos) ? r.dados.candidatos : [];
      if (lista.length) {
        candidatos = lista.slice();
        desenharClientes();
        $('fc-mais-pdfs').hidden = false;
        return;
      }
      if (r.codigo === 'ADN_INDISPONIVEL') oferecerPdfs('O Ambiente de Dados Nacional não respondeu agora. Envie os PDFs das notas (DANFSe) que você já emitiu, até 30, e a gente lê os dados de cada cliente.');
      else oferecerPdfs();
    });
  }
  function enviarPdfs() {
    var arquivos = Array.prototype.slice.call($('fc-pdf').files || []);
    if (!arquivos.length) return;
    var avisoEl = $('fc-aviso-pdf');
    var problemas = [];
    var lidos = 0;
    function proximo(i) {
      if (i >= arquivos.length) return Promise.resolve();
      nf.aviso(avisoEl, nf.esc('Lendo ' + (i + 1) + ' de ' + arquivos.length + '…'), 'info');
      var form = new FormData();
      form.append('tenant_id', st.tenantId);
      form.append('acao', 'ler_pdf');
      form.append('arquivo', arquivos[i], arquivos[i].name || 'nota.pdf');
      return nf.app('/v1/onboarding/clientes', form).then(function (r) {
        if (r.ok && r.dados.candidato) { lidos++; acrescentar(r.dados.candidato); return proximo(i + 1); }
        if (r.codigo === 'LIMITE_PDFS' || r.status === 429) { problemas.push('Você chegou ao limite de 30 PDFs.'); return; }
        if (r.status === 401) return;
        problemas.push((arquivos[i].name || 'PDF') + ': ' + (r.codigo === 'PDF_ILEGIVEL' ? 'não conseguimos ler este PDF como nota (DANFSe).' : (r.mensagem || 'não deu para ler agora.')));
        return proximo(i + 1);
      });
    }
    proximo(0).then(function () {
      $('fc-pdf').value = '';
      var resumo = lidos ? (lidos === 1 ? '1 nota lida.' : lidos + ' notas lidas.') : '';
      nf.aviso(avisoEl, nf.esc([resumo].concat(problemas).filter(Boolean).join(' ')), problemas.length ? 'erro' : 'ok');
    });
  }
  function salvarClientes() {
    nf.aviso($('fc-aviso-6'), '');
    var modelos = lerClientes();
    if (!modelos.length) { nf.aviso($('fc-aviso-6'), 'Marque ao menos um cliente, ou toque em “Pular por enquanto”.', 'erro'); return; }
    var botao = $('fc-salvar-clientes');
    nf.ocupado(botao, true, 'Salvando…');
    nf.app('/v1/onboarding/clientes', { tenant_id: st.tenantId, acao: 'salvar', modelos: modelos }).then(function (r) {
      if (r.ok) {
        var ignorados = Array.isArray(r.dados.ignorados) ? r.dados.ignorados : [];
        // Quem voltou a esta etapa pela trilha salva de novo os mesmos cartões: o nome repetido já está salvo.
        if (st.maxEtapa > 6) ignorados = ignorados.filter(function (x) { return x.motivo !== 'nome_repetido'; });
        if (!ignorados.length) { irPara(7); return; }
        var salvos = Number(r.dados.salvos) || 0;
        nf.aviso($('fc-aviso-6'), nf.esc((salvos === 1 ? '1 cliente salvo.' : salvos + ' clientes salvos.') + ' Ficaram de fora: ' +
          ignorados.map(function (x) { return (x.nome || 'sem nome') + ' (' + (x.motivo || 'inválido') + ')'; }).join('; ') + '.'), 'info');
        botao.hidden = true;
        $('fc-pular').hidden = true;
        $('fc-continuar-6').hidden = false;
        return;
      }
      if (r.status === 401) return;
      nf.aviso($('fc-aviso-6'), nf.esc(r.mensagem || MSG.generico), 'erro');
    }).then(function () { nf.ocupado(botao, false); });
  }

  /* ---------- 7 · Concluir no WhatsApp ---------- */
  function abrirAtivacao() {
    if (st.estado && st.estado.onboarding_etapa === 'concluido') {
      $('fc-titulo-7').textContent = 'Tudo pronto';
      $('fc-ativar-texto').textContent = 'A configuração está completa. Para emitir, é só mandar uma mensagem ao agente no WhatsApp com o cliente e o valor.';
      return;
    }
    if (st.ativacaoPedida) return;
    st.ativacaoPedida = true;
    var tel = (st.estado && st.estado.empresa && st.estado.empresa.telefone) || nf.telefoneE164(nf.cadastro.ler().telefone);
    nf.app('/v1/onboarding/ativacao', { tenant_id: st.tenantId }).then(function (r) {
      if (r.ok && r.dados.whatsapp_url) {
        var link = $('fc-whatsapp');
        link.href = r.dados.whatsapp_url;
        link.hidden = false;
        $('fc-ativar-texto').textContent = 'Toque no botão: o WhatsApp abre com a mensagem de ativação pronta. Mande do número que você cadastrou: ' +
          'o código no fim da mensagem liga esse WhatsApp à sua conta. Depois, o agente confere o cadastro com você e você já ' +
          'pode mandar a primeira nota.';
        $('fc-ativar-numero').textContent = tel ? nf.formatarTelefone(tel) : '';
        $('fc-ativar-mensagem').textContent = r.dados.mensagem || ('ATIVAR ' + r.dados.codigo);
        $('fc-ativacao').hidden = false;
        var v = $('fc-ativar-validade');
        v.textContent = 'O código vale até ' + nf.diaMes(r.dados.expira_em) + ' às ' + nf.horaBR(r.dados.expira_em) + '. Depois disso, gere outro em Minha conta.';
        v.hidden = false;
        return;
      }
      st.ativacaoPedida = false;
      if (r.status === 401) return;
      if (r.codigo === 'JA_ATIVADO') {
        $('fc-ativar-texto').textContent = 'Seu WhatsApp já está ativado. Continue a conversa com o agente por lá.';
        var numero = nf.digitos(nf.config.whatsappAgente);
        if (numero) { var a = $('fc-whatsapp'); a.href = 'https://wa.me/' + numero; a.hidden = false; }
        return;
      }
      nf.aviso($('fc-aviso-7'), nf.esc(r.mensagem || MSG.generico), 'erro');
    });
  }

  /* ---------- ligações ---------- */
  $('fc-whatsapp').addEventListener('click', function () { if (medir) medir.ativacaoWhatsapp(); });
  $('fc-trilha').addEventListener('click', function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
    if (!b || b.disabled) return;
    var e = Number(b.parentNode.getAttribute('data-etapa'));
    if (podeAbrir(e)) irPara(e);
  });
  $('fc-form-1').addEventListener('submit', enviarEtapa1);
  // Máscara do CNPJ: digitado ou colado em qualquer formato (sem maxlength, que cortava o texto colado).
  nf.ligarDocumento($('fc-cnpj'), 'cnpj');
  $('fc-cnpj').addEventListener('input', function () {
    var d = nf.digitos($('fc-cnpj').value);
    nf.erroCampo('fc-cnpj', '');
    if (d.length === 14 && d !== st.cnpjConsultado) consultarCnpj();
    if (d.length < 14) { st.cnpjConsultado = ''; st.consulta = null; nf.aviso($('fc-aviso-1'), ''); }
  });
  $('fc-a1').addEventListener('change', function () { nf.erroCampo('fc-a1', ''); mostrarRetornoA1(respostaA1()); });
  $('fc-form-2').addEventListener('submit', enviarCodigo);
  $('fc-reenviar').addEventListener('click', function () {
    var d = nf.cadastro.ler();
    if (!d.email) { irPara(1); return; }
    pedirCodigo(d.email, $('fc-aviso-2')).then(function (ok) { if (ok) nf.aviso($('fc-aviso-2'), 'Mandamos um código novo.', 'info'); });
  });
  $('fc-trocar-email').addEventListener('click', function () { preencherEtapa1(nf.cadastro.ler()); irPara(1); });
  $('fc-form-3').addEventListener('submit', enviarPagamento);
  nf.ligarValidade($('fc-cc-validade'));
  $('fc-seguir-sem-teste').addEventListener('click', function () { irPara(4); });
  $('fc-faixas').addEventListener('change', trocarFaixa);
  $('fc-modulos').addEventListener('change', trocarModulos);
  $('fc-cupom-abrir').addEventListener('click', function () { abrirCampoCupom(); $('fc-cupom-codigo').focus(); });
  $('fc-cupom-aplicar').addEventListener('click', aplicarCupom);
  $('fc-cupom-codigo').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); aplicarCupom(); } });
  $('fc-cupom-remover').addEventListener('click', removerCupom);
  $('fc-form-4').addEventListener('submit', enviarCertificado);
  $('fc-continuar-4').addEventListener('click', function () { irPara(5); });
  $('fc-form-5').addEventListener('submit', enviarFiscal);
  $('fc-pdf').addEventListener('change', enviarPdfs);
  $('fc-mais-pdfs').addEventListener('click', function () { oferecerPdfs('Envie os PDFs das notas (DANFSe) de outros clientes, até 30 no total.'); });
  $('fc-salvar-clientes').addEventListener('click', salvarClientes);
  $('fc-pular').addEventListener('click', function () { irPara(7); });
  $('fc-continuar-6').addEventListener('click', function () { irPara(7); });

  /* ---------- início ---------- */
  aplicarModo();
  mostrarPlano();
  preencherEtapa1(nf.cadastro.ler());
  if (nf.sessao.ler()) retomar();
  else irPara(1);
})();
