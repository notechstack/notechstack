/* /agentes/fiscal/conta/: Minha conta (critérios 38–41 e 45 da tarefa agente-fiscal-v2). Sem sessão, entra com o
   código no e-mail (fiscal-acesso + /auth/v1/verify); com sessão, mostra o `estado` de fiscal-conta e as ações:
   trocar cartão, trocar plano, cancelar (com a data até a qual emite) e apagar conta e dados (só com APAGAR). */
(function () {
  'use strict';
  var nf = window.noFiscal;
  if (!nf || !document.getElementById('fa-painel')) return;
  var $ = nf.$;
  var GENERICO = 'Não deu para concluir agora. Tente de novo em alguns minutos.';
  var MSG_CNPJ_NAO_ENCONTRADO = 'Não encontramos este CNPJ na Receita Federal. Se os números estão certos, tente de novo em alguns minutos: a consulta pública às vezes demora a ter empresas novas.';
  var CERT = {
    CERT_SENHA_INVALIDA: 'Senha incorreta',
    CERT_VENCIDO: 'Certificado vencido',
    CERT_CNPJ_DIFERENTE: 'Este certificado é de outro CNPJ',
    VALIDATION_FAILED: 'Este arquivo não é um certificado A1 (.pfx ou .p12) que dê para usar.',
    RATE_LIMITED: 'Muitas tentativas. Tente de novo daqui a uma hora.'
  };
  var st = { estado: null, email: '', codigoNovo: false, seletor: null };

  function telaLogin(mensagem, tipo) {
    $('fa-carregando').hidden = true;
    $('fa-painel').hidden = true;
    $('fa-login').hidden = false;
    // Outra conta pode entrar em seguida: volta à largura padrão e esquece o filtro de Minhas empresas.
    $('conteudo').classList.remove('nf-main--escritorio');
    ec.filtro = '';
    $('fa-form-email').hidden = false;
    $('fa-form-codigo').hidden = true;
    nf.aviso($('fa-aviso-login'), mensagem || '', tipo);
  }

  /* ---------- entrar ---------- */
  function pedirCodigo(ev) {
    if (ev) ev.preventDefault();
    var email = nf.texto($('fa-email').value).toLowerCase();
    nf.erroCampo('fa-email', '');
    nf.aviso($('fa-aviso-login'), '');
    if (!nf.emailValido(email)) { nf.erroCampo('fa-email', 'Informe um e-mail válido.'); return; }
    var botao = $('fa-enviar-codigo');
    nf.ocupado(botao, true);
    nf.pedirCodigo(email).then(function (r) {
      if (r.ok) {
        st.email = email; st.codigoNovo = false;
        $('fa-email-mascarado').textContent = nf.mascararEmail(email);
        $('fa-form-email').hidden = true;
        $('fa-form-codigo').hidden = false;
        $('fa-codigo').value = '';
        nf.erroCampo('fa-codigo', '');
        return;
      }
      if (r.status === 429) nf.aviso($('fa-aviso-login'), 'Você pediu códigos demais nesta hora. Tente de novo daqui a pouco.', 'erro');
      else if (r.status === 400) nf.erroCampo('fa-email', 'Informe um e-mail válido.');
      else nf.aviso($('fa-aviso-login'), nf.esc(r.mensagem || GENERICO), 'erro');
    }).then(function () { nf.ocupado(botao, false); });
  }
  function entrar(ev) {
    ev.preventDefault();
    var codigo = nf.digitos($('fa-codigo').value);
    if (st.codigoNovo) { nf.erroCampo('fa-codigo', 'Peça um código novo'); return; }
    if (codigo.length !== 6) { nf.erroCampo('fa-codigo', 'O código tem 6 dígitos.'); return; }
    var botao = $('fa-entrar');
    nf.ocupado(botao, true, 'Conferindo…');
    nf.verificarCodigo(st.email, codigo).then(function (r) {
      if (r.ok) { nf.erroCampo('fa-codigo', ''); return carregar(); }
      var e = nf.erroDoCodigo(r);
      st.codigoNovo = e.novo;
      nf.erroCampo('fa-codigo', e.mensagem);
    }).then(function () { nf.ocupado(botao, false); });
  }

  /* ---------- estado ---------- */
  function carregar() {
    return nf.funcao('fiscal-conta', { acao: 'estado' }).then(function (r) {
      if (r.ok) { st.estado = r.dados; desenhar(); irParaAncora(); return; }
      if (r.codigo === 'CONTA_SEM_EMPRESA') { nf.navegar('/agentes/fiscal/comecar/'); return; }
      if (r.status === 401) { nf.sessao.limpar(); telaLogin(); return; }
      telaLogin(nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }
  /* Links do agente (…/conta/#certificado, …/conta/#assinatura): o painel abre depois do estado, então a rolagem
     até a seção é feita aqui, uma vez. */
  var ancoraFeita = false;
  function irParaAncora() {
    if (ancoraFeita) return;
    ancoraFeita = true;
    var alvo = /^#(certificado|assinatura)$/.test(location.hash) && document.getElementById(location.hash.slice(1));
    if (alvo && typeof alvo.scrollIntoView === 'function') alvo.scrollIntoView({ block: 'start' });
  }
  function emTeste(a) { return !!(a && a.trial_ends_at && new Date(a.trial_ends_at).getTime() > Date.now() && a.status !== 'cancelada'); }
  function statusAssinatura(a) {
    if (!a) return ['Sem assinatura', 'erro'];
    if (a.status === 'cancelada') return ['Cancelada', 'erro'];
    if (a.cancelamento_agendado_para) return ['Cancelamento agendado para ' + nf.diaMes(a.cancelamento_agendado_para), ''];
    if (a.status === 'recusada') return ['Pagamento recusado', 'erro'];
    if (emTeste(a)) return ['Teste até ' + nf.diaMes(a.trial_ends_at), 'ok'];
    if (a.status === 'paga') return ['Ativa', 'ok'];
    return ['Aguardando o pagamento', ''];
  }
  function linhas(pares) {
    return pares.filter(function (p) { return p[1] !== undefined; }).map(function (p) {
      return '<dt>' + nf.esc(p[0]) + '</dt><dd>' + nf.esc(p[1] == null || p[1] === '' ? '—' : p[1]) + '</dd>';
    }).join('');
  }
  /* NBS padrão: 9 dígitos, mostrada como 1.1502.10.00. A lista nacional (NBS 2.0) quem confere é a fiscal-conta. */
  function formatarNbs(n) { var d = String(n || '').replace(/\D/g, ''); return d.length === 9 ? d.slice(0, 1) + '.' + d.slice(1, 5) + '.' + d.slice(5, 7) + '.' + d.slice(7) : d; }
  /** '' quando em branco, os 9 dígitos quando no formato, null quando fora dele. */
  function lerNbs(texto) { var t = String(texto || '').replace(/[.\s]/g, ''); return t === '' ? '' : /^\d{9}$/.test(t) ? t : null; }
  var MSG_NBS = 'A NBS tem 9 números (ex.: 1.1502.10.00). Deixe em branco se não usar.';
  var SEMANA = ['', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];
  function textoResumo(r) {
    if (!r || !r.frequencia) return 'Não recebe';
    return r.frequencia === 'semanal' ? 'Semanal, toda ' + (SEMANA[r.dia] || r.dia) : 'Mensal, no dia ' + r.dia;
  }
  function desenhar() {
    var e = st.estado || {};
    var emp = e.empresa || {}, a = e.assinatura, c = e.certificado, f = e.fiscal || {};
    var pro = e.plano === 'pro';
    $('fa-carregando').hidden = true;
    $('fa-login').hidden = true;
    $('fa-painel').hidden = false;
    $('fa-retomar').hidden = e.onboarding_etapa === 'concluido';

    $('fa-empresa').innerHTML = linhas([
      ['Razão social', emp.razao_social], ['CNPJ', emp.cnpj ? nf.formatarCnpj(emp.cnpj) : ''],
      ['Município', emp.municipio ? emp.municipio + (emp.uf ? '/' + emp.uf : '') : ''],
      ['Responsável', emp.responsavel], ['E-mail', emp.email], ['WhatsApp', emp.telefone ? nf.mascararTelefone(emp.telefone) : '']
    ]);

    var plano = nf.PLANOS[e.plano] || nf.PLANOS.inicial;
    $('fa-plano-nome').textContent = plano.nome;
    $('fa-plano-notas').textContent = a && a.ciclo === 'anual'
      ? 'Até ' + plano.notas + ' · ' + nf.reais(plano.anual) + '/ano (anual)'
      : a && a.ciclo === 'semestral' ? 'Até ' + plano.notas + ' · ' + nf.reais(plano.semestral) + '/semestre (semestral)'
      : 'Até ' + plano.notas + ' · ' + nf.reais(plano.centavos) + '/mês';
    var s = statusAssinatura(a);
    var pill = $('fa-status');
    pill.textContent = s[0];
    pill.className = 'nf-status' + (s[1] ? ' nf-status--' + s[1] : '');
    var ativa = a && a.status !== 'cancelada';
    $('fa-trocar-plano').textContent = pro ? 'Mudar para o Inicial' : 'Mudar para o Pro';
    // No anual e no semestral a troca é com a equipe (fiscal-conta: TROCA_ANUAL_INDISPONIVEL).
    $('fa-trocar-plano').hidden = !ativa || a.ciclo === 'anual' || a.ciclo === 'semestral';
    $('fa-periodo-pago').textContent = a && a.ciclo === 'anual' ? 'do ano já pago' : a && a.ciclo === 'semestral' ? 'do semestre já pago' : 'do mês já pago';
    $('fa-abrir-cartao').hidden = !ativa;

    $('fa-cert-titular').textContent = c && c.subject ? nf.titular(c.subject) : 'Nenhum certificado enviado';
    $('fa-cert-validade').textContent = c && c.not_after ? nf.dataBR(c.not_after) : '—';

    $('fa-fiscal').innerHTML = linhas([
      ['Código de serviço', f.codigo_servico_nacional ? nf.formatarCodigo(f.codigo_servico_nacional) : ''],
      ['Tributos do Simples', ehMei() || ehNaoOptante() ? undefined : f.p_tot_trib_sn != null ? String(f.p_tot_trib_sn).replace('.', ',') + '%' : ''],
      ['Tributos aproximados', ehNaoOptante() ? textoTotTrib(f.p_tot_trib) : undefined],
      ['NBS padrão', f.nbs_padrao ? formatarNbs(f.nbs_padrao) : 'Não definida'],
      ['Contador', pro ? (f.contador_email || '') : undefined],
      ['Resumo das notas', pro ? textoResumo(f.resumo) : undefined]
    ]);
    $('fa-pro').hidden = !pro;

    $('fa-secao-cancelar').hidden = !ativa || !!(a && a.cancelamento_agendado_para);
    $('fa-confirmar-cancelar').hidden = true;
    desenharEscritorio();
  }

  /* ---------- cartão ---------- */
  var CAMPO_CARTAO = { numero: 'fa-cc-numero', nome: 'fa-cc-nome', validade: 'fa-cc-validade', cvv: 'fa-cc-cvv', cep: 'fa-en-cep', rua: 'fa-en-rua', end_numero: 'fa-en-numero', bairro: 'fa-en-bairro', cidade: 'fa-en-cidade', uf: 'fa-en-uf' };
  function lerCartao() {
    return {
      numero: $('fa-cc-numero').value, nome: $('fa-cc-nome').value, validade: $('fa-cc-validade').value, cvv: $('fa-cc-cvv').value,
      endereco: { cep: $('fa-en-cep').value, rua: $('fa-en-rua').value, numero: $('fa-en-numero').value, complemento: $('fa-en-complemento').value, bairro: $('fa-en-bairro').value, cidade: $('fa-en-cidade').value, uf: $('fa-en-uf').value }
    };
  }
  function abrirCartao() {
    var uf = $('fa-en-uf');
    if (uf.options.length <= 1) nf.UFS.forEach(function (u) { var o = document.createElement('option'); o.value = u; o.textContent = u; uf.appendChild(o); });
    $('fa-form-cartao').hidden = false;
  }
  function trocarCartao(ev) {
    ev.preventDefault();
    Object.keys(CAMPO_CARTAO).forEach(function (k) { nf.erroCampo(CAMPO_CARTAO[k], ''); });
    nf.aviso($('fa-aviso-cartao'), '');
    var c = lerCartao();
    var erros = nf.validarCartao(c);
    Object.keys(erros).forEach(function (k) { nf.erroCampo(CAMPO_CARTAO[k], erros[k]); });
    if (Object.keys(erros).length) return;
    var botao = $('fa-salvar-cartao');
    nf.ocupado(botao, true, 'Salvando…');
    nf.funcao('assinatura-fiscal', undefined, { metodo: 'GET', auth: false }).then(function (cfg) {
      if (!cfg.ok) throw new Error('CONFIG');
      return nf.tokenizarCartao(cfg.dados.public_key, c);
    }).then(function (token) {
      ['fa-cc-numero', 'fa-cc-nome', 'fa-cc-validade', 'fa-cc-cvv'].forEach(function (id) { $(id).value = ''; });
      return nf.funcao('fiscal-conta', { acao: 'trocar_cartao', card_token: token, endereco: nf.enderecoDoCartao(c.endereco) }).then(function (r) {
        if (r.ok) { $('fa-form-cartao').hidden = true; nf.aviso($('fa-aviso-plano'), 'Cartão atualizado', 'ok'); return carregar(); }
        if (r.status === 401) return;
        nf.aviso($('fa-aviso-cartao'), r.status === 402 ? 'Cartão recusado. Tente outro cartão' : nf.esc(r.mensagem || GENERICO), 'erro');
      });
    }, function () {
      nf.aviso($('fa-aviso-cartao'), 'Confira os dados do cartão.', 'erro');
    }).then(function () { nf.ocupado(botao, false); });
  }

  /* ---------- plano ---------- */
  function trocarPlano() {
    var novo = st.estado && st.estado.plano === 'pro' ? 'inicial' : 'pro';
    var botao = $('fa-trocar-plano');
    nf.ocupado(botao, true);
    nf.funcao('fiscal-conta', { acao: 'trocar_plano', plano: novo }).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok) {
        if (r.dados && r.dados.plano) st.estado = r.dados.tenant_id ? r.dados : Object.assign({}, st.estado, { plano: r.dados.plano });
        else st.estado.plano = novo;
        desenhar();
        nf.aviso($('fa-aviso-plano'), 'Plano alterado para o ' + nf.PLANOS[st.estado.plano].nome + '.', 'ok');
        return;
      }
      if (r.status === 401) return;
      nf.aviso($('fa-aviso-plano'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }

  /* ---------- certificado ---------- */
  function enviarCertificado(ev) {
    ev.preventDefault();
    nf.erroCampo('fa-pfx', ''); nf.erroCampo('fa-pfx-senha', ''); nf.aviso($('fa-aviso-cert'), '');
    var arquivo = $('fa-pfx').files && $('fa-pfx').files[0];
    var senha = $('fa-pfx-senha').value;
    if (!arquivo) { nf.erroCampo('fa-pfx', 'Escolha o arquivo do certificado.'); return; }
    if (!senha) { nf.erroCampo('fa-pfx-senha', 'Informe a senha do certificado.'); return; }
    var form = new FormData();
    form.append('tenant_id', st.estado.tenant_id);
    form.append('pfx', arquivo, arquivo.name || 'certificado.pfx');
    form.append('senha', senha);
    var botao = $('fa-enviar-a1');
    nf.ocupado(botao, true, 'Enviando…');
    nf.app('/v1/onboarding/certificate', form).then(function (r) {
      nf.ocupado(botao, false);
      $('fa-pfx-senha').value = '';
      if (r.ok) {
        st.estado.certificado = { subject: r.dados.subject, not_after: r.dados.not_after };
        desenhar();
        nf.aviso($('fa-aviso-cert'), nf.esc('Certificado de ' + nf.titular(r.dados.subject) + ' válido até ' + nf.dataBR(r.dados.not_after)), 'ok');
        return;
      }
      if (r.status === 401) return;
      nf.aviso($('fa-aviso-cert'), nf.esc(CERT[r.codigo] || r.mensagem || GENERICO), 'erro');
    });
  }

  /* ---------- procuração eletrônica ao escritório (migrações 20261111180000 e 20261111220000) ----------
     Só no plano Escritório: a empresa cliente dá procuração ao escritório, que assina as notas dela com o A1 do
     escritório. A nó não assina por ninguém. Montado no painel de cada empresa (Minhas empresas); fala com
     /v1/onboarding/procuracao. */
  var PROC_INDISPONIVEL = {
    ESCRITORIO_SEM_CERTIFICADO: 'Para receber procurações, o escritório precisa ter o próprio certificado A1 cadastrado. Envie na linha do escritório, em Minhas empresas.',
    PROCURADOR_CERT_VENCIDO: 'O certificado A1 do escritório venceu. Envie o novo na linha do escritório para as procurações voltarem a valer.',
    PROCURACAO_SO_NO_ESCRITORIO: 'A procuração vale só para as empresas clientes do escritório. Esta empresa emite com o próprio certificado A1.'
  };
  function hojeIso() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function htmlProcuracao(px) {
    return '<p class="nf-aviso" id="' + px + '-indisponivel" role="status" hidden></p>' +
      '<div id="' + px + '-passos">' +
      '<p class="nf-texto">Com a procuração, o escritório assina as notas desta empresa com o certificado A1 do escritório, sem precisar do A1 dela.</p>' +
      '<p class="nf-aviso nf-aviso--info nf-proc-ja-tem"><b>A empresa já deu procuração ao escritório com o serviço NFS-e?</b> Toque direto em “Já fiz a procuração”: conferimos na Receita na hora. Procuração antiga do e-CAC sem o serviço NFS-e não vale para emitir.</p>' +
      '<p class="nf-texto">Se ainda não deu, o responsável pela empresa faz no Portal de Serviços da Receita Federal, com a conta gov.br (nível prata ou ouro):</p>' +
      '<ol class="nf-proc-passos">' +
      '<li>Entre em <a href="https://servicos.receitafederal.gov.br/" target="_blank" rel="noopener">servicos.receitafederal.gov.br</a> e escolha o perfil da empresa.</li>' +
      '<li>Abra <b>Procurações</b> e toque em <b>Nova Autorização</b>.</li>' +
      '<li>Em procurador, informe o CNPJ do escritório, <b class="nf-proc-doc" id="' + px + '-doc">…</b><span id="' + px + '-nome-wrap" hidden> (<span id="' + px + '-nome"></span>)</span>.</li>' +
      '<li>Escolha a vigência (pelo menos 1 ano) e marque o serviço <b>NFS-e</b>.</li>' +
      '<li>Confirme e assine a autorização.</li></ol>' +
      '<form id="' + px + '-form" class="nf-form" novalidate>' +
      '<div class="nf-campo"><label for="' + px + '-validade">Válida até (opcional)</label><input id="' + px + '-validade" type="date">' +
      '<small class="nf-erro" id="' + px + '-validade-erro" hidden></small></div>' +
      '<p class="nf-aviso" id="' + px + '-aviso" role="status" hidden></p>' +
      '<div class="nf-acoes"><button type="submit" class="fi-btn fi-btn--borda" id="' + px + '-feito">Já fiz a procuração</button>' +
      '<button type="button" class="fi-btn fi-btn--borda" id="' + px + '-conferir" hidden>Conferir de novo</button></div>' +
      '</form></div>';
  }
  /* Um bloco de procuração. `tenantId()` diz de qual empresa; `aoMudar(dados)` redesenha o resto da página. */
  function montarProcuracao(px, tenantId, aoMudar) {
    $(px + '-bloco').innerHTML = htmlProcuracao(px);
    var dados = null;
    function status(proc) {
      var aviso = $(px + '-aviso');
      if (proc.valida_ate && !$(px + '-validade').value) $(px + '-validade').value = String(proc.valida_ate).slice(0, 10);
      $(px + '-conferir').hidden = proc.status === 'confirmada';
      if (proc.status === 'confirmada') { nf.aviso(aviso, 'Procuração conferida na Receita: as notas desta empresa saem assinadas pelo escritório.', 'ok'); return; }
      if (proc.status === 'invalida' || proc.ultimo_erro === 'E2245' || proc.ultimo_erro === 'E2243' || proc.ultimo_erro === 'E0718') {
        nf.aviso(aviso, 'A Receita ainda não mostra a procuração. Confira o procurador e o serviço NFS-e; conferimos de novo sozinhos e as notas saem assim que ela aparecer.', 'info');
        return;
      }
      nf.aviso(aviso, 'Procuração registrada. A conferência na Receita não respondeu agora; tentamos de novo sozinhos a cada 2 minutos.', 'info');
    }
    function desenhar(d) {
      dados = d;
      var jaTem = d.modo === 'procuracao' && !!d.procuracao;
      var indisponivel = !d.disponivel && !jaTem;
      nf.aviso($(px + '-indisponivel'), indisponivel ? nf.esc(PROC_INDISPONIVEL[d.motivo] || 'O cadastro por procuração está indisponível agora.') : '', 'info');
      $(px + '-passos').hidden = indisponivel;
      if (d.procurador) {
        $(px + '-doc').textContent = nf.formatarDocumento(nf.digitos(d.procurador.documento));
        $(px + '-nome').textContent = d.procurador.nome || '';
        $(px + '-nome-wrap').hidden = !d.procurador.nome;
      }
      if (jaTem) status(d.procuracao);
      if (aoMudar) aoMudar(d);
    }
    function chamar(corpo, botao, rotulo) {
      if (botao) nf.ocupado(botao, true, rotulo);
      corpo.tenant_id = tenantId();
      return nf.app('/v1/onboarding/procuracao', corpo).then(function (r) {
        if (botao) nf.ocupado(botao, false);
        if (r.ok && r.dados) { desenhar(r.dados); return r; }
        if (r.status === 401) return r;
        if (r.codigo === 'VALIDADE_PASSADA') nf.erroCampo(px + '-validade', 'Esta data já passou.');
        else if (corpo.acao !== 'consultar') nf.aviso($(px + '-aviso'), nf.esc(r.mensagem || GENERICO), 'erro');
        return r;
      });
    }
    $(px + '-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      nf.erroCampo(px + '-validade', '');
      nf.aviso($(px + '-aviso'), '');
      var validade = $(px + '-validade').value || null;
      if (validade && validade < hojeIso()) { nf.erroCampo(px + '-validade', 'Esta data já passou.'); return; }
      chamar({ acao: 'declarar', valida_ate: validade }, $(px + '-feito'), 'Conferindo na Receita…');
    });
    $(px + '-conferir').addEventListener('click', function () { chamar({ acao: 'conferir' }, $(px + '-conferir'), 'Conferindo…'); });
    return {
      carregar: function () {
        if (!tenantId()) return Promise.resolve(null);
        nf.aviso($(px + '-aviso'), '');
        $(px + '-validade').value = '';
        return chamar({ acao: 'consultar' });
      },
      dados: function () { return dados; }
    };
  }

  /* ---------- dados fiscais ---------- */
  /** MEI não informa o percentual do Simples na nota (a Sefin recusa, regra E0710). */
  function ehMei() { return !!(st.estado && st.estado.empresa && st.estado.empresa.regime === 'mei'); }
  /** Lucro Presumido e Real: pTotTrib federal e municipal no lugar do percentual do Simples (E0713). */
  function naoOptante(regime) { return regime === 'presumido' || regime === 'real'; }
  function ehNaoOptante() { return !!(st.estado && st.estado.empresa && naoOptante(st.estado.empresa.regime)); }
  var PCT_INVALIDO = 'Use um número de 0 a 100, com até 2 casas.';
  /** Lê os dois percentuais do Presumido (prefixo fa ou fa-emp); null se algum estiver errado (o erro já aparece). */
  function lerTotTrib(pref) {
    var fed = nf.percentual($(pref + '-pct-fed').value), mun = nf.percentual($(pref + '-pct-mun').value);
    nf.erroCampo(pref + '-pct-fed', fed === null ? PCT_INVALIDO : '');
    nf.erroCampo(pref + '-pct-mun', mun === null ? PCT_INVALIDO : '');
    return fed === null || mun === null ? null : { fed: fed, est: '0', mun: mun };
  }
  function preencherTotTrib(pref, t) {
    $(pref + '-pct-fed').value = t ? String(t.fed).replace('.', ',') : '';
    $(pref + '-pct-mun').value = t ? String(t.mun).replace('.', ',') : '';
  }
  function textoTotTrib(t) {
    return t ? 'federais ' + String(t.fed).replace('.', ',') + '%, municipais ' + String(t.mun).replace('.', ',') + '%' : '';
  }
  function abrirFiscal() {
    var e = st.estado || {}, f = e.fiscal || {};
    $('fa-form-fiscal').hidden = false;
    $('fa-campo-percentual').hidden = ehMei() || ehNaoOptante();
    $('fa-campo-tottrib').hidden = !ehNaoOptante();
    preencherTotTrib('fa', f.p_tot_trib);
    var dia = $('fa-resumo-dia-mes');
    if (dia.options.length === 0) for (var i = 1; i <= 28; i++) { var o = document.createElement('option'); o.value = String(i); o.textContent = String(i); dia.appendChild(o); }
    $('fa-percentual').value = f.p_tot_trib_sn != null ? String(f.p_tot_trib_sn).replace('.', ',') : '';
    $('fa-nbs').value = f.nbs_padrao ? formatarNbs(f.nbs_padrao) : '';
    $('fa-contador').value = f.contador_email || '';
    var freq = f.resumo && f.resumo.frequencia ? f.resumo.frequencia : '';
    var radios = document.getElementsByName('fa-resumo');
    for (var j = 0; j < radios.length; j++) radios[j].checked = radios[j].value === freq;
    if (freq) $(freq === 'semanal' ? 'fa-resumo-dia-semana' : 'fa-resumo-dia-mes').value = String(f.resumo.dia);
    if (!st.seletor) st.seletor = nf.seletorCodigo($('fa-seletor'), { cnae: (e.empresa || {}).cnae, atual: f.codigo_servico_nacional });
  }
  var CAMPO_FISCAL = { codigo_servico_nacional: 'fa-codigo-servico', p_tot_trib_sn: 'fa-percentual', nbs_padrao: 'fa-nbs', contador_email: 'fa-contador' };
  function salvarFiscal(ev) {
    ev.preventDefault();
    Object.keys(CAMPO_FISCAL).forEach(function (k) { nf.erroCampo(CAMPO_FISCAL[k], ''); });
    nf.aviso($('fa-aviso-fiscal'), '');
    var codigo = st.seletor ? st.seletor.valor() : '';
    var mei = ehMei(), normal = ehNaoOptante();
    var pct = mei || normal ? null : nf.percentual($('fa-percentual').value);
    var tot = normal ? lerTotTrib('fa') : null;
    var falhou = normal && !tot;
    if (!/^\d{6}$/.test(codigo)) { nf.erroCampo('fa-codigo-servico', 'Escolha o código de serviço.'); falhou = true; }
    if (!mei && !normal && pct === null) { nf.erroCampo('fa-percentual', PCT_INVALIDO); falhou = true; }
    var nbs = lerNbs($('fa-nbs').value);
    if (nbs === null) { nf.erroCampo('fa-nbs', MSG_NBS); falhou = true; }
    var corpo = { acao: 'configurar', codigo_servico_nacional: codigo, nbs_padrao: nbs || null };
    if (normal) corpo.p_tot_trib = tot;
    else if (!mei) corpo.p_tot_trib_sn = pct;
    if (st.estado.plano === 'pro') {
      var contador = nf.texto($('fa-contador').value);
      if (contador && !nf.emailValido(contador)) { nf.erroCampo('fa-contador', 'Informe um e-mail válido ou deixe em branco.'); falhou = true; }
      corpo.contador_email = contador || null;
      var radios = document.getElementsByName('fa-resumo'), resumo = null;
      for (var i = 0; i < radios.length; i++) if (radios[i].checked && radios[i].value) {
        resumo = { frequencia: radios[i].value, dia: Number($(radios[i].value === 'semanal' ? 'fa-resumo-dia-semana' : 'fa-resumo-dia-mes').value) };
      }
      corpo.resumo = resumo;
    }
    if (falhou) return;
    var botao = $('fa-salvar-fiscal');
    nf.ocupado(botao, true, 'Salvando…');
    nf.funcao('fiscal-conta', corpo).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok) {
        if (r.dados && r.dados.tenant_id) st.estado = r.dados;
        else st.estado.fiscal = { codigo_servico_nacional: codigo, p_tot_trib_sn: pct, p_tot_trib: tot, nbs_padrao: nbs || null, contador_email: corpo.contador_email || null, resumo: corpo.resumo || null };
        $('fa-form-fiscal').hidden = true;
        desenhar();
        nf.aviso($('fa-aviso'), 'Dados fiscais salvos.', 'ok');
        return;
      }
      if (r.status === 401) return;
      if (r.codigo === 'DADOS_FISCAIS_INVALIDOS' && CAMPO_FISCAL[r.dados.campo]) { nf.erroCampo(CAMPO_FISCAL[r.dados.campo], r.mensagem || 'Confira este campo.'); return; }
      nf.aviso($('fa-aviso-fiscal'), nf.esc(r.codigo === 'PLANO_SEM_RESUMO' ? 'O resumo das notas é do plano Pro.' : (r.mensagem || GENERICO)), 'erro');
    });
  }

  /* ---------- cancelar ---------- */
  function perguntarCancelamento() {
    var a = (st.estado && st.estado.assinatura) || {};
    $('fa-cancelar-pergunta').textContent = emTeste(a)
      ? 'Cancelar o teste? A assinatura termina agora e nada é cobrado.'
      : 'Cancelar a assinatura? Você emite até ' + nf.dataBR(a.periodo_fim || a.cancelamento_agendado_para);
    $('fa-confirmar-cancelar').hidden = false;
    $('fa-cancelar').hidden = true;
  }
  function cancelar() {
    var botao = $('fa-cancelar-sim');
    nf.ocupado(botao, true, 'Cancelando…');
    nf.funcao('fiscal-conta', { acao: 'cancelar' }).then(function (r) {
      nf.ocupado(botao, false);
      $('fa-confirmar-cancelar').hidden = true;
      $('fa-cancelar').hidden = false;
      if (r.ok) {
        var msg = r.dados.cancelada_agora ? 'Assinatura cancelada. Nada foi cobrado.'
          : 'Cancelamento agendado. Você emite até ' + nf.dataBR(r.dados.cancelamento_agendado_para) + '.';
        return carregar().then(function () { nf.aviso($('fa-aviso'), msg, 'ok'); });
      }
      if (r.status === 401) return;
      nf.aviso($('fa-aviso-cancelar'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }

  /* ---------- apagar ---------- */
  function apagar() {
    if ($('fa-apagar-texto').value !== 'APAGAR') return;
    var botao = $('fa-apagar-sim');
    nf.ocupado(botao, true, 'Apagando…');
    nf.funcao('fiscal-conta', { acao: 'apagar_conta', confirmacao: 'APAGAR' }).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok) {
        nf.sessao.limpar();
        nf.cadastro.limpar();
        st.estado = null;
        telaLogin('Conta apagada. A assinatura foi cancelada e o certificado, os modelos e os números saíram do sistema.', 'ok');
        return;
      }
      botao.disabled = $('fa-apagar-texto').value !== 'APAGAR';
      if (r.status === 401) return;
      nf.aviso($('fa-aviso-apagar'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }

  /* ---------- conta Escritório: abas, Minhas empresas e Relatórios ----------
     Só quando `estado.escritorio` existe (fiscal-conta, plano escritorio_5|20|50). Meus dados reaproveita as
     seções de cima (escritório, plano e assinatura, cartão, cancelamento); o certificado e os dados fiscais de cada
     empresa, inclusive a do escritório, ficam numa linha de Minhas empresas. Contas Inicial/Pro não passam daqui. */
  // 'guias' só aparece com o módulo Guias ligado (guias.js mostra o botão quando a API diz que está ligado).
  var ABAS = ['dados', 'empresas', 'emitir', 'relatorios', 'nfe', 'api', 'guias'];
  var SITUACAO = {
    pronta: ['Pronta', 'ok'],
    falta_certificado: ['Falta certificado A1', ''],
    falta_dados_fiscais: ['Faltam dados fiscais', ''],
    municipio_sem_presumido: ['Cidade sem Presumido (lista de espera)', 'erro'],
    certificado_vencido: ['Certificado vencido', 'erro'],
    procuracao_pendente: ['Procuração pendente', ''],
    desativada: ['Desativada', 'off']
  };
  var SITUACAO_NOTA = {
    issued: ['Emitida', 'ok'], rejected: ['Recusada', 'erro'], queued: ['Na fila', ''], signing: ['Na fila', ''], sent: ['Na fila', ''],
    cancel_requested: ['Cancelamento pedido', ''], cancelled: ['Cancelada', 'off'], skipped: ['Não emitida', 'off']
  };
  var BOTAO_FAIXA = ' <button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-ir-faixa>Trocar faixa</button>';
  var ec = { aba: null, acao: null, seletor: null, relCarregado: false, faixa: null, filtro: '' };
  var moldeSeletor = $('fa-emp-seletor').cloneNode(true);

  function escritorio() { return st.estado && st.estado.escritorio ? st.estado.escritorio : null; }
  function pill(s) { return '<span class="nf-status' + (s[1] ? ' nf-status--' + s[1] : '') + '">' + nf.esc(s[0]) + '</span>'; }
  function situacaoEmpresa(emp) {
    if (emp.situacao === 'certificado_vencendo') {
      var fim = emp.certificado && emp.certificado.not_after ? new Date(emp.certificado.not_after).getTime() : NaN;
      if (isNaN(fim)) return ['Certificado vence em breve', ''];
      var n = Math.max(0, Math.ceil((fim - Date.now()) / 86400000));
      return [n === 0 ? 'Certificado vence hoje' : 'Certificado vence em ' + n + (n === 1 ? ' dia' : ' dias'), ''];
    }
    // Empresa cliente resolve com o A1 dela ou com procuração ao escritório; a do escritório só com o A1.
    if (emp.situacao === 'falta_certificado' && !emp.principal) return ['Falta A1 ou procuração', ''];
    return SITUACAO[emp.situacao] || [emp.situacao || '—', ''];
  }
  function nomeEmpresa(emp) { return emp.razao_social || nf.formatarCnpj(emp.cnpj); }
  function empresaPorId(id) {
    var x = escritorio();
    if (!x) return null;
    for (var i = 0; i < x.empresas.length; i++) if (x.empresas[i].tenant_id === id) return x.empresas[i];
    return null;
  }

  /* ---------- abas ---------- */
  function abaDoHash() {
    var h = location.hash.replace(/^#/, '');
    if (h === 'assinatura') return 'dados';
    if (h === 'certificado') return 'empresas';
    return ABAS.indexOf(h) >= 0 && abaDisponivel(h) ? h : null;
  }
  function abaDisponivel(a) { var b = $('fa-aba-' + a); return !!b && !b.hidden; }
  function mostrarAba(aba, opcoes) {
    opcoes = opcoes || {};
    if (!abaDisponivel(aba)) aba = 'dados';
    ec.aba = aba;
    ABAS.forEach(function (a) {
      var tab = $('fa-aba-' + a), ativa = a === aba;
      tab.setAttribute('aria-selected', ativa ? 'true' : 'false');
      tab.tabIndex = ativa ? 0 : -1;
      $('fa-painel-' + a).hidden = !ativa;
    });
    // A aba fica no endereço (sem pular a página): o recarregar abre nela.
    if (opcoes.hash !== false && location.hash !== '#' + aba) {
      try { history.replaceState(null, '', '#' + aba); } catch (e) { /* sem history */ }
    }
    if (opcoes.foco) $('fa-aba-' + aba).focus();
    if (aba === 'relatorios' && !ec.relCarregado) carregarRelatorio();
    if (aba === 'emitir' && !em.carregado) carregarEmissao();
    // A aba NF-e mora em nfe.js (carregado depois deste arquivo).
    if (aba === 'nfe' && window.contaNfe) window.contaNfe.abrir();
    // A aba API mora em integracao.js.
    if (aba === 'api' && window.contaApi) window.contaApi.abrir();
    // A aba Guias mora em guias.js (só com o módulo ligado).
    if (aba === 'guias' && window.contaGuias) window.contaGuias.abrir();
  }
  window.contaAbas = { mostrar: mostrarAba, atual: function () { return ec.aba; } };

  function proximaCobranca(a) {
    if (!a || a.status === 'cancelada') return 'Sem cobrança';
    if (a.cortesia) return 'Cortesia, sem cobrança';
    if (a.cancelamento_agendado_para) return 'Sem cobrança (cancelamento agendado)';
    if (emTeste(a)) return nf.dataBR(a.trial_ends_at) + ' (fim do teste)';
    return a.periodo_fim ? nf.dataBR(a.periodo_fim) : '—';
  }

  function desenharEscritorio() {
    var x = escritorio();
    // Empresas, bloqueios e franquia da aba Emitir vêm de novo na próxima vez que ela abrir.
    em.carregado = false;
    // O mesmo para a aba NF-e (nfe.js).
    if (window.contaNfe) window.contaNfe.desatualizar();
    if (window.contaApi) window.contaApi.desatualizar();
    ABAS.forEach(function (a) {
      var p = $('fa-painel-' + a);
      if (x) { p.setAttribute('role', 'tabpanel'); p.setAttribute('aria-labelledby', 'fa-aba-' + a); }
      else { p.removeAttribute('role'); p.removeAttribute('aria-labelledby'); }
    });
    $('fa-abas').hidden = !x;
    // Escritório tem tabelas largas (empresas, notas, guias): a página passa de 820px para 1240px (estilo em index.html).
    $('conteudo').classList.toggle('nf-main--escritorio', !!x);
    // O módulo Guias pergunta à API se está ligado e só então mostra a aba (e as duas mensalidades em Meus dados).
    if (x) {
      var fx = nf.FAIXAS[x.plano] || { centavos: null };
      window.contaPlano = { valor: fx.centavos ? nf.reais(fx.centavos) + '/mês' : '', proxima: proximaCobranca(st.estado && st.estado.assinatura) };
    }
    if (window.contaGuias) window.contaGuias.verificar(!!x);
    $('certificado').hidden = !!x;
    $('fa-secao-fiscal').hidden = !!x;
    $('fa-secao-apagar').hidden = !!x;
    $('fa-plano-uso').hidden = !x;
    $('fa-abrir-faixas').hidden = true;
    if (!x) {
      $('fa-painel-dados').hidden = false;
      $('fa-painel-empresas').hidden = true;
      $('fa-painel-emitir').hidden = true;
      $('fa-painel-relatorios').hidden = true;
      $('fa-painel-nfe').hidden = true;
      $('fa-painel-guias').hidden = true;
      $('fa-faixas').hidden = true;
      $('fa-nfe-mensal').hidden = true;
      return;
    }
    var e = st.estado, a = e.assinatura, emp = e.empresa || {};
    var faixa = nf.FAIXAS[x.plano] || { nome: x.notas_limite + ' documentos', centavos: null };
    // A configuração que falta ao escritório é só pagamento e ativação; A1 e dados fiscais são por empresa.
    $('fa-retomar').hidden = !(e.onboarding_etapa === 'pagamento' || e.onboarding_etapa === 'ativacao');

    $('fa-empresa-passo').textContent = 'Escritório';
    $('fa-empresa-titulo').textContent = 'Escritório';
    $('fa-empresa').innerHTML = linhas([
      ['Razão social', emp.razao_social], ['CNPJ', emp.cnpj ? nf.formatarCnpj(emp.cnpj) : ''],
      ['Responsável', emp.responsavel], ['E-mail', emp.email], ['WhatsApp', emp.telefone ? nf.mascararTelefone(emp.telefone) : '']
    ]);
    $('fa-plano-nome').textContent = 'Escritório';
    $('fa-plano-notas-rotulo').textContent = 'Faixa';
    $('fa-plano-notas').textContent = faixa.nome + (faixa.centavos ? ' · ' + nf.reais(faixa.centavos) + '/mês' : '');
    var excedente = Number(x.notas_mes) - Number(x.notas_limite);
    $('fa-plano-uso').innerHTML = linhas([
      ['Empresas ativas', semLimiteDeEmpresas(x) ? String(x.empresas_ativas) : x.empresas_ativas + ' de ' + x.max_empresas],
      ['Notas do mês', x.notas_mes + ' de ' + x.notas_limite + (excedente > 0 ? ' (' + excedente + ' acima da franquia)' : '')],
      ['Próxima cobrança', proximaCobranca(a)]
    ]);
    var ativa = a && a.status !== 'cancelada';
    $('fa-trocar-plano').hidden = true;
    $('fa-abrir-faixas').hidden = !ativa || !!a.cancelamento_agendado_para || a.ciclo === 'anual' || a.ciclo === 'semestral';
    if ($('fa-abrir-faixas').hidden) $('fa-faixas').hidden = true;
    desenharNfeMensal(e, ativa);
    desenharFaixas(x);
    desenharEmpresas(x);
    preencherFiltros(x);
    mostrarAba(ec.aba || abaDoHash() || 'dados', { hash: false });
  }

  /* Sem limite de empresas (23/11/2026): o banco devolve 100000 quando a conta não tem pacote (max_empresas_override). */
  function semLimiteDeEmpresas(x) { return !x.max_empresas_override && Number(x.max_empresas) >= 100000; }

  /* ---------- trocar faixa ---------- */
  function desenharFaixas(x) {
    $('fa-faixas-lista').innerHTML = Object.keys(nf.FAIXAS).map(function (c) {
      var f = nf.FAIXAS[c], atual = c === x.plano, pequena = Number(x.empresas_ativas) > (Number(x.max_empresas_override) || f.empresas);
      return '<button type="button" class="nf-faixa' + (atual ? ' nf-faixa--atual' : '') + '" data-faixa="' + c + '"' +
        (atual ? ' disabled aria-current="true"' : '') + '><b>' + nf.esc(f.nome) + '</b><span>' + nf.esc(nf.reais(f.centavos)) +
        '/mês · empresas ilimitadas</span>' +
        (atual ? '<small>Faixa atual</small>' : pequena ? '<small>Você tem ' + x.empresas_ativas + ' empresas ativas</small>' : '') + '</button>';
    }).join('');
    $('fa-confirmar-faixa').hidden = true;
  }
  function abrirFaixas() {
    var aberto = $('fa-faixas').hidden;
    $('fa-faixas').hidden = !aberto;
    $('fa-abrir-faixas').setAttribute('aria-expanded', aberto ? 'true' : 'false');
    $('fa-confirmar-faixa').hidden = true;
  }
  function irParaFaixas() {
    mostrarAba('dados');
    if (!$('fa-abrir-faixas').hidden) {
      $('fa-faixas').hidden = false;
      $('fa-abrir-faixas').setAttribute('aria-expanded', 'true');
    }
    var alvo = $('assinatura');
    if (alvo && typeof alvo.scrollIntoView === 'function') alvo.scrollIntoView({ block: 'start' });
    var primeiro = $('fa-faixas-lista').querySelector('button:not([disabled])');
    if (primeiro && !$('fa-faixas').hidden) primeiro.focus();
  }
  function perguntarFaixa(codigo) {
    var f = nf.FAIXAS[codigo];
    if (!f) return;
    ec.faixa = codigo;
    $('fa-faixa-pergunta').textContent = 'Trocar para a faixa ' + f.nome + ', ' + nf.reais(f.centavos) + '/mês? O valor novo vale a partir da próxima cobrança.';
    $('fa-confirmar-faixa').hidden = false;
    $('fa-faixa-sim').focus();
  }
  function trocarFaixa() {
    var codigo = ec.faixa;
    if (!codigo) return;
    var botao = $('fa-faixa-sim');
    nf.ocupado(botao, true, 'Trocando…');
    nf.aviso($('fa-aviso-plano'), '');
    nf.funcao('fiscal-conta', { acao: 'trocar_plano', plano: codigo }).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok && r.dados && r.dados.tenant_id) {
        st.estado = r.dados;
        $('fa-faixas').hidden = true;
        $('fa-abrir-faixas').setAttribute('aria-expanded', 'false');
        desenhar();
        nf.aviso($('fa-aviso-plano'), nf.esc('Faixa alterada para ' + nf.FAIXAS[codigo].nome + '.'), 'ok');
        return;
      }
      if (r.ok) return carregar();
      if (r.status === 401) return;
      $('fa-confirmar-faixa').hidden = true;
      nf.aviso($('fa-aviso-plano'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }

  /* ---------- NF-e na mensalidade (fiscal-conta `adicionar_nfe`, 01/12/2026) ----------
     Só no Escritório mensal, com assinatura ativa e sem cancelamento agendado, quando a mensalidade ainda não cobra a
     NF-e (`nfe.na_mensalidade`). Quem já emite NF-e em teste (fundadores) vê o texto de continuar emitindo. */
  function desenharNfeMensal(e, ativa) {
    var n = e && e.nfe, a = e && e.assinatura;
    var mostra = !!(n && !n.na_mensalidade && n.preco_centavos && ativa && !a.cancelamento_agendado_para && !a.cortesia &&
      (a.ciclo || 'mensal') === 'mensal');
    $('fa-nfe-mensal').hidden = !mostra;
    $('fa-nfe-confirmar').hidden = true;
    if (!mostra) return;
    var preco = nf.reais(n.preco_centavos);
    $('fa-nfe-mensal-texto').textContent = n.emite
      ? 'Sua conta emite NF-e em teste. Para continuar emitindo, inclua a NF-e na mensalidade: + ' + preco + '/mês.'
      : 'Emita também NF-e (nota de produto) pelo painel e pelo WhatsApp: + ' + preco + '/mês na mensalidade.';
  }
  function perguntarNfe() {
    var n = st.estado && st.estado.nfe;
    if (!n) return;
    var cupom = $('fa-nfe-cupom').value.trim().toUpperCase();
    $('fa-nfe-pergunta').textContent = 'Incluir a NF-e na mensalidade, + ' + nf.reais(n.preco_centavos) + '/mês' +
      (cupom ? ' (com o cupom ' + cupom + ' aplicado)' : '') + '? O valor novo vale a partir da próxima cobrança.';
    $('fa-nfe-confirmar').hidden = false;
    $('fa-nfe-sim').focus();
  }
  function adicionarNfe() {
    var botao = $('fa-nfe-sim');
    var cupom = $('fa-nfe-cupom').value.trim();
    nf.ocupado(botao, true, 'Incluindo…');
    nf.aviso($('fa-aviso-plano'), '');
    nf.funcao('fiscal-conta', { acao: 'adicionar_nfe', confirmar: true, cupom: cupom || undefined }).then(function (r) {
      nf.ocupado(botao, false);
      $('fa-nfe-confirmar').hidden = true;
      if (r.ok && r.dados && r.dados.tenant_id) {
        st.estado = r.dados;
        $('fa-nfe-cupom').value = '';
        desenhar();
        nf.aviso($('fa-aviso-plano'), 'NF-e incluída na mensalidade. Ela já aparece no painel e no WhatsApp.', 'ok');
        return;
      }
      if (r.ok) return carregar();
      if (r.status === 401) return;
      nf.aviso($('fa-aviso-plano'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }

  /* ---------- Retenção de ISS e INSS (16/11/2026) ----------
     As mesmas caixas em Adicionar empresa, em Dados fiscais (o padrão da empresa, gravado por /v1/fiscal/emissao
     `empresa_retencao`) e na aba Emitir (só para a nota). Marcar abre o campo; MEI não tem retenção e não vê as caixas.
     O servidor confere de novo (retencao.ts): aqui é só para o erro aparecer no campo. */
  function numeroBR(t) {
    t = String(t == null ? '' : t).replace(/%\s*$/, '').replace(/\s/g, '').replace(',', '.');
    return /^\d{1,3}(\.\d{1,2})?$/.test(t) ? Number(t) : null;
  }
  function comVirgula(v) { return String(Number(v)).replace('.', ','); }
  function formRetencao(pre, opcoes) {
    opcoes = opcoes || {};
    var iss = $(pre + '-retem-iss'), inss = $(pre + '-retem-inss');
    function sync() {
      $(pre + '-campo-iss').hidden = !iss.checked;
      $(pre + '-campo-inss').hidden = !inss.checked;
      iss.setAttribute('aria-expanded', iss.checked ? 'true' : 'false');
      inss.setAttribute('aria-expanded', inss.checked ? 'true' : 'false');
    }
    function mudou(caixa, campo) {
      sync();
      if (caixa.checked) $(campo).focus(); else nf.erroCampo(campo, '');
      if (opcoes.aoMudar) opcoes.aoMudar();
    }
    iss.addEventListener('change', function () { mudou(iss, pre + '-aliquota-iss'); });
    inss.addEventListener('change', function () { mudou(inss, pre + '-inss'); });
    if (opcoes.aoMudar) {
      $(pre + '-aliquota-iss').addEventListener('input', opcoes.aoMudar);
      $(pre + '-inss').addEventListener('input', opcoes.aoMudar);
    }
    var inicial = null;
    var api = {
      /* `padrao` = { retem_iss, aliquota_iss, retem_inss, inss_percentual } (ou null); `mei` esconde tudo. */
      preencher: function (padrao, mei) {
        padrao = padrao || {};
        $(pre + '-retencao').hidden = !!mei;
        iss.checked = !mei && !!padrao.retem_iss;
        inss.checked = !mei && !!padrao.retem_inss;
        $(pre + '-aliquota-iss').value = padrao.aliquota_iss ? comVirgula(padrao.aliquota_iss) : '';
        $(pre + '-inss').value = padrao.inss_percentual ? comVirgula(padrao.inss_percentual) + (opcoes.inssLivre ? '%' : '') : '';
        sync();
        api.limpar();
        inicial = JSON.stringify(api.ler());
      },
      /* As caixas ou os campos mudaram desde o último `preencher`. */
      mudou: function () { return JSON.stringify(api.ler()) !== inicial; },
      limpar: function () { nf.erroCampo(pre + '-aliquota-iss', ''); nf.erroCampo(pre + '-inss', ''); },
      visivel: function () { return !$(pre + '-retencao').hidden; },
      marcada: function () { return api.visivel() && (iss.checked || inss.checked); },
      ler: function () {
        return { retem_iss: api.visivel() && iss.checked, aliquota_iss: $(pre + '-aliquota-iss').value, retem_inss: api.visivel() && inss.checked, inss: $(pre + '-inss').value };
      },
      /* Devolve o id do primeiro campo com erro, ou null. */
      validar: function () {
        api.limpar();
        if (!api.visivel()) return null;
        var falhou = null;
        if (iss.checked) {
          var a = numeroBR($(pre + '-aliquota-iss').value);
          if (a === null || a < 2 || a > 5) { nf.erroCampo(pre + '-aliquota-iss', 'Informe a alíquota do ISS retido, de 2% a 5% (por exemplo 2,5).'); falhou = pre + '-aliquota-iss'; }
        }
        if (inss.checked) {
          var t = nf.texto($(pre + '-inss').value);
          var ok = opcoes.inssLivre ? !!t : (function (n) { return n !== null && n > 0 && n < 100; })(numeroBR(t));
          if (!ok) {
            nf.erroCampo(pre + '-inss', opcoes.inssLivre ? 'Informe o INSS retido: o percentual (11%) ou o valor (165,00).' : 'Informe o percentual do INSS retido, por exemplo 11.');
            if (!falhou) falhou = pre + '-inss';
          }
        }
        return falhou;
      }
    };
    return api;
  }
  /* Corpo de `empresa_retencao` a partir das caixas de uma empresa. */
  function corpoRetencaoEmpresa(tenantId, r) {
    return {
      acao: 'empresa_retencao', tenant_id: tenantId,
      retem_iss: r.retem_iss, aliquota_iss: r.retem_iss ? r.aliquota_iss : null,
      retem_inss: r.retem_inss, inss_percentual: r.retem_inss ? r.inss : null
    };
  }
  var retAdd = formRetencao('fa-add');
  var retEmp = formRetencao('fa-emp');

  /* ---------- Minhas empresas ---------- */
  function botaoLinha(acao, emp, rotulo) {
    return '<button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-acao="' + acao + '" data-tenant="' + nf.esc(emp.tenant_id) +
      '" aria-label="' + nf.esc(rotulo + ': ' + nomeEmpresa(emp)) + '">' + nf.esc(rotulo) + '</button>';
  }
  /* Situação da NF-e na linha da empresa (`nfe.bloqueio` de fiscal_escritorio_estado = nfe_emission_block). */
  var SITUACAO_NFE = {
    NFE_SEM_IE: 'falta IE', NFE_SEM_ENDERECO: 'falta endereço', NFE_SEM_SERIE: 'falta numeração',
    NFE_CERT_MISSING: 'falta A1 próprio para NF-e', CERT_EXPIRED: 'A1 vencido', CERT_DE_OUTRO_CNPJ: 'A1 de outro CNPJ',
    NFE_NAO_CONFERIDA: 'falta conferir na Sefaz', NFE_CONFERIR_DE_NOVO: 'conferir de novo na Sefaz',
    NFE_NAO_CREDENCIADA: 'falta credenciamento NF-e', NFE_IE_NAO_E_DO_CNPJ: 'IE não é do CNPJ', NFE_IE_NAO_HABILITADA: 'IE não habilitada',
    NFE_IE_INVALIDA: 'IE recusada pela Sefaz', SEFAZ_INDISPONIVEL: 'Sefaz não respondeu; confira de novo',
    NFE_REGIME_NAO_SUPORTADO: 'regime ainda não suportado'
  };
  var BLOQUEIOS_DA_CONTA = ['NO_SUBSCRIPTION', 'SUBSCRIPTION_CANCELLED', 'PAYMENT_NOT_APPROVED', 'TENANT_INACTIVE'];
  function situacaoNfe(emp) {
    if (!emp.nfe || emp.ativa === false) return '';
    var b = emp.nfe.bloqueio;
    // Bloqueio da conta inteira (assinatura) já aparece no aviso de cima.
    if (b && BLOQUEIOS_DA_CONTA.indexOf(b) >= 0) return '';
    var texto = b ? 'NF-e: ' + (SITUACAO_NFE[b] || 'não emite (' + b + ')') : 'NF-e: pronta';
    return '<small class="nf-dica nf-situacao-nfe' + (b ? '' : ' nf-situacao-nfe--ok') + '">' + nf.esc(texto) + '</small>';
  }
  function linhaEmpresa(emp) {
    var ativa = emp.ativa !== false, acoes = [];
    var porProcuracao = emp.modo_autenticacao === 'procuracao';
    if (ativa) {
      acoes.push(botaoLinha('cert', emp, emp.certificado && !porProcuracao ? 'Trocar A1' : 'Enviar A1'));
      // A empresa do escritório é a procuradora das outras: ela assina com o A1 dela.
      if (!emp.principal) acoes.push(botaoLinha('proc', emp, 'Procuração'));
      acoes.push(botaoLinha('fiscal', emp, 'Dados fiscais'));
      acoes.push('<button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-ir-aba="nfe" data-nfe-empresa="' + nf.esc(emp.tenant_id) + '">NF-e</button>');
      // Empresa que mudou na Receita (razão social, endereço, CNAE, regime): reconsulta sem recadastrar.
      acoes.push(botaoLinha('receita', emp, 'Atualizar dados da Receita'));
    }
    if (!emp.principal) acoes.push(botaoLinha(ativa ? 'desativar' : 'reativar', emp, ativa ? 'Desativar' : 'Reativar'));
    return '<tr' + (ativa ? '' : ' class="nf-linha-off"') + '><th scope="row">' + nf.esc(nomeEmpresa(emp)) +
      (emp.principal ? ' <span class="nf-selo">Escritório</span>' : '') + '</th>' +
      '<td class="nf-nowrap">' + nf.esc(nf.formatarCnpj(emp.cnpj)) + '</td>' +
      '<td>' + pill(situacaoEmpresa(emp)) + (porProcuracao ? '<small class="nf-dica nf-por-procuracao">por procuração ao escritório</small>' : '') + situacaoNfe(emp) + '</td>' +
      '<td class="nf-num">' + nf.esc(String(emp.notas_mes || 0)) + '</td>' +
      '<td><div class="nf-acoes-linha">' + acoes.join('') + '</div></td></tr>';
  }
  /* Filtro de Minhas empresas: razão social (sem maiúsculas nem acentos) ou CNPJ, com ou sem máscara. O termo fica em
     `ec.filtro` e vale de novo a cada redesenho (depois de Enviar A1, Dados fiscais, Atualizar dados, Desativar...). */
  function semAcento(v) { return String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); }
  function empresaNoFiltro(emp, termo) {
    var t = semAcento(termo).replace(/\s+/g, ' ').trim();
    if (!t) return true;
    if (semAcento(emp.razao_social).indexOf(t) >= 0) return true;
    // Só dígitos e pontuação de CNPJ ("49.607.608", "49607608", "49.607.608/0001-78"): compara pelos dígitos.
    var d = t.replace(/\D/g, '');
    return !!d && /^[\d.\/\-\s]+$/.test(t) && nf.digitos(emp.cnpj).indexOf(d) >= 0;
  }
  function desenharLinhasEmpresas(x) {
    var todas = x.empresas, termo = ec.filtro.trim();
    var vistas = todas.filter(function (emp) { return empresaNoFiltro(emp, termo); });
    // Com uma empresa só (a do escritório) não há o que filtrar.
    $('fa-filtro-empresas').hidden = todas.length < 2;
    if ($('fa-filtro-empresa').value !== ec.filtro) $('fa-filtro-empresa').value = ec.filtro;
    $('fa-filtro-contador').textContent = termo ? vistas.length + ' de ' + todas.length + (todas.length === 1 ? ' empresa' : ' empresas') : '';
    $('fa-empresas-linhas').innerHTML = vistas.length || !termo ? vistas.map(linhaEmpresa).join('')
      : '<tr class="nf-linha-vazia"><td colspan="5">Nenhuma empresa encontrada para “' + nf.esc(termo) + '”.</td></tr>';
  }
  function desenharEmpresas(x) {
    var f = nf.FAIXAS[x.plano];
    $('fa-empresas-resumo').textContent = (semLimiteDeEmpresas(x)
      ? x.empresas_ativas + (Number(x.empresas_ativas) === 1 ? ' empresa ativa' : ' empresas ativas') + ', sem limite de empresas no seu plano'
      : x.empresas_ativas + ' de ' + x.max_empresas + ' empresas ativas' + (x.max_empresas_override ? ' no seu pacote' : f ? ' na faixa ' + f.nome : '')) + '. Cada empresa emite com o próprio certificado A1 ou por procuração ao escritório, com os próprios dados fiscais.';
    var a = st.estado.assinatura, motivo = '';
    if (!a) motivo = 'Sem assinatura ativa: nenhuma empresa emite.';
    else if (a.status === 'recusada') motivo = 'Pagamento recusado: nenhuma empresa emite até o cartão ser trocado em Meus dados.';
    else if (a.status === 'cancelada') motivo = 'Assinatura cancelada: nenhuma empresa emite.';
    nf.aviso($('fa-aviso-emissao'), nf.esc(motivo), 'erro');
    desenharLinhasEmpresas(x);
    // A linha da ação aberta pode ter mudado (ex.: desativada): o painel fecha se a empresa sumiu ou desativou.
    if (ec.acao) {
      var atual = empresaPorId(ec.acao.tenantId);
      if (!atual || atual.ativa === false) fecharAcao(); else ec.acao.empresa = atual;
    }
  }
  function fecharAcao() {
    ec.acao = null;
    $('fa-empresa-acao').hidden = true;
  }
  function abrirAcao(tipo, id, botao) {
    var emp = empresaPorId(id);
    if (!emp) return;
    if (tipo === 'reativar') { ativarEmpresa(emp, true, botao); return; }
    if (tipo === 'receita') { atualizarReceita(emp, botao); return; }
    ec.acao = { tipo: tipo, tenantId: id, empresa: emp };
    $('fa-empresa-acao').hidden = false;
    $('fa-form-emp-cert').hidden = tipo !== 'cert';
    $('fa-emp-proc').hidden = tipo !== 'proc';
    $('fa-form-emp-fiscal').hidden = tipo !== 'fiscal';
    $('fa-confirmar-desativar').hidden = tipo !== 'desativar';
    $('fa-empresa-acao-titulo').textContent = { cert: 'Certificado A1 de ', proc: 'Procuração de ', fiscal: 'Dados fiscais de ', desativar: 'Desativar ' }[tipo] + nomeEmpresa(emp);
    if (tipo === 'proc') procEmpresa.carregar();
    ['fa-aviso-emp-cert', 'fa-aviso-emp-fiscal'].forEach(function (i) { nf.aviso($(i), ''); });
    ['fa-emp-pfx', 'fa-emp-pfx-senha', 'fa-emp-codigo-servico', 'fa-emp-percentual', 'fa-emp-nbs'].forEach(function (i) { nf.erroCampo(i, ''); });
    if (tipo === 'cert') { $('fa-emp-pfx').value = ''; $('fa-emp-pfx-senha').value = ''; }
    if (tipo === 'fiscal') prepararFiscalEmpresa(emp);
    if (tipo === 'desativar') {
      $('fa-desativar-pergunta').textContent = 'Desativar ' + nomeEmpresa(emp) + '? Ela para de emitir e deixa de contar no limite do plano. As notas e o certificado continuam guardados, e dá para reativar depois.';
    }
    var titulo = $('fa-empresa-acao-titulo');
    if (typeof titulo.scrollIntoView === 'function') titulo.scrollIntoView({ block: 'nearest' });
    titulo.focus();
  }

  // Procuração da empresa ao escritório: o mesmo bloco, com o tenant_id da linha; a tabela recarrega quando muda.
  var procEmpresa = montarProcuracao('fa-emp-proc', function () { return ec.acao && ec.acao.tenantId; }, function (d) {
    var emp = ec.acao && ec.acao.empresa;
    if (emp && d.procuracao && (emp.modo_autenticacao !== d.modo || !emp.procuracao || emp.procuracao.status !== d.procuracao.status)) carregar();
  });

  /* A1 da empresa: o mesmo envio de /v1/onboarding/certificate, com o tenant_id da linha. */
  function enviarCertEmpresa(ev) {
    ev.preventDefault();
    var ac = ec.acao;
    if (!ac) return;
    nf.erroCampo('fa-emp-pfx', ''); nf.erroCampo('fa-emp-pfx-senha', ''); nf.aviso($('fa-aviso-emp-cert'), '');
    var arquivo = $('fa-emp-pfx').files && $('fa-emp-pfx').files[0];
    var senha = $('fa-emp-pfx-senha').value;
    if (!arquivo) { nf.erroCampo('fa-emp-pfx', 'Escolha o arquivo do certificado.'); return; }
    if (!senha) { nf.erroCampo('fa-emp-pfx-senha', 'Informe a senha do certificado.'); return; }
    var form = new FormData();
    form.append('tenant_id', ac.tenantId);
    form.append('pfx', arquivo, arquivo.name || 'certificado.pfx');
    form.append('senha', senha);
    var botao = $('fa-emp-enviar-a1');
    nf.ocupado(botao, true, 'Enviando…');
    nf.app('/v1/onboarding/certificate', form).then(function (r) {
      nf.ocupado(botao, false);
      $('fa-emp-pfx-senha').value = '';
      if (r.ok) {
        var msg = 'Certificado de ' + nf.titular(r.dados.subject) + ' válido até ' + nf.dataBR(r.dados.not_after);
        fecharAcao();
        return carregar().then(function () { nf.aviso($('fa-aviso-empresas'), nf.esc(msg), 'ok'); });
      }
      if (r.status === 401) return;
      nf.aviso($('fa-aviso-emp-cert'), nf.esc(CERT[r.codigo] || r.mensagem || GENERICO), 'erro');
    });
  }

  /* Dados fiscais da empresa: o mesmo seletor de código da página (um novo a cada empresa) e o % do Simples. */
  function prepararFiscalEmpresa(emp) {
    var velho = $('fa-emp-seletor'), novo = moldeSeletor.cloneNode(true);
    velho.parentNode.replaceChild(novo, velho);
    var cnae = emp.cnae || (emp.principal ? (st.estado.empresa || {}).cnae : null);
    ec.seletor = nf.seletorCodigo(novo, { cnae: cnae, atual: emp.codigo_servico_nacional });
    var mei = emp.regime === 'mei';
    $('fa-emp-campo-percentual').hidden = mei || naoOptante(emp.regime);
    $('fa-emp-campo-tottrib').hidden = !naoOptante(emp.regime);
    preencherTotTrib('fa-emp', emp.p_tot_trib);
    $('fa-emp-percentual').value = !mei && emp.p_tot_trib_sn != null ? String(emp.p_tot_trib_sn).replace('.', ',') : '';
    $('fa-emp-nbs').value = emp.nbs_padrao ? formatarNbs(emp.nbs_padrao) : '';
    // O padrão de retenção vem da API do painel (a mesma da aba Emitir); até chegar, as caixas ficam desmarcadas.
    retEmp.preencher(null, mei);
    if (mei) return;
    var id = emp.tenant_id;
    nf.app(EMISSAO, { acao: 'contexto' }).then(function (r) {
      if (!r.ok || !ec.acao || ec.acao.tenantId !== id) return;
      (r.dados.empresas || []).forEach(function (e) { if (e.tenant_id === id) retEmp.preencher(e.retencao, e.regime === 'mei'); });
    });
  }
  var CAMPO_EMP_FISCAL = { codigo_servico_nacional: 'fa-emp-codigo-servico', p_tot_trib_sn: 'fa-emp-percentual', nbs_padrao: 'fa-emp-nbs' };
  function salvarFiscalEmpresa(ev) {
    ev.preventDefault();
    var ac = ec.acao;
    if (!ac) return;
    Object.keys(CAMPO_EMP_FISCAL).forEach(function (k) { nf.erroCampo(CAMPO_EMP_FISCAL[k], ''); });
    nf.aviso($('fa-aviso-emp-fiscal'), '');
    var codigo = ec.seletor ? ec.seletor.valor() : '';
    var mei = ac.empresa.regime === 'mei', normal = naoOptante(ac.empresa.regime);
    var pct = mei || normal ? null : nf.percentual($('fa-emp-percentual').value);
    var tot = normal ? lerTotTrib('fa-emp') : null;
    var falhou = normal && !tot;
    if (!/^\d{6}$/.test(codigo)) { nf.erroCampo('fa-emp-codigo-servico', 'Escolha o código de serviço.'); falhou = true; }
    if (!mei && !normal && pct === null) { nf.erroCampo('fa-emp-percentual', PCT_INVALIDO); falhou = true; }
    var nbs = lerNbs($('fa-emp-nbs').value);
    if (nbs === null) { nf.erroCampo('fa-emp-nbs', MSG_NBS); falhou = true; }
    var erroRet = retEmp.validar();
    if (falhou || erroRet) { if (erroRet && !falhou) $(erroRet).focus(); return; }
    var corpo = { acao: 'empresa_configurar', tenant_id: ac.tenantId, codigo_servico_nacional: codigo, nbs_padrao: nbs || null };
    if (normal) corpo.p_tot_trib = tot;
    else if (!mei) corpo.p_tot_trib_sn = pct;
    var botao = $('fa-emp-salvar-fiscal');
    var nome = nomeEmpresa(ac.empresa);
    nf.ocupado(botao, true, 'Salvando…');
    // Primeiro a retenção (API do painel), depois o código e o percentual (fiscal-conta).
    var retencao = mei || !retEmp.mudou() ? Promise.resolve({ ok: true }) : nf.app(EMISSAO, corpoRetencaoEmpresa(ac.tenantId, retEmp.ler()));
    retencao.then(function (rr) {
      if (!rr.ok) {
        nf.ocupado(botao, false);
        if (rr.status === 401) return;
        var campoRet = rr.dados && { aliquota_iss: 'fa-emp-aliquota-iss', inss_percentual: 'fa-emp-inss' }[rr.dados.campo];
        if (campoRet) { nf.erroCampo(campoRet, rr.mensagem || 'Confira este campo.'); return; }
        nf.aviso($('fa-aviso-emp-fiscal'), nf.esc(rr.mensagem || GENERICO), 'erro');
        return null;
      }
      em.carregado = false; // a aba Emitir relê o padrão da empresa
      return nf.funcao('fiscal-conta', corpo);
    }).then(function (r) {
      if (!r) return;
      nf.ocupado(botao, false);
      if (r.ok) {
        fecharAcao();
        var depois = function () { nf.aviso($('fa-aviso-empresas'), nf.esc('Dados fiscais de ' + nome + ' salvos.'), 'ok'); };
        if (r.dados && r.dados.tenant_id) { st.estado = r.dados; desenhar(); depois(); return; }
        return carregar().then(depois);
      }
      if (r.status === 401) return;
      if (r.codigo === 'DADOS_FISCAIS_INVALIDOS' && CAMPO_EMP_FISCAL[r.dados.campo]) { nf.erroCampo(CAMPO_EMP_FISCAL[r.dados.campo], r.mensagem || 'Confira este campo.'); return; }
      nf.aviso($('fa-aviso-emp-fiscal'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }

  function ativarEmpresa(emp, ativa, botao) {
    var nome = nomeEmpresa(emp);
    nf.ocupado(botao, true, ativa ? 'Reativando…' : 'Desativando…');
    nf.aviso($('fa-aviso-empresas'), '');
    nf.funcao('fiscal-conta', { acao: 'empresa_ativar', tenant_id: emp.tenant_id, ativa: ativa }).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok) {
        fecharAcao();
        var depois = function () { nf.aviso($('fa-aviso-empresas'), nf.esc((ativa ? 'Empresa reativada: ' : 'Empresa desativada: ') + nome + '.'), 'ok'); };
        if (r.dados && r.dados.tenant_id) { st.estado = r.dados; desenhar(); depois(); return; }
        return carregar().then(depois);
      }
      if (r.status === 401) return;
      nf.aviso($('fa-aviso-empresas'), nf.esc(r.mensagem || GENERICO) + (r.codigo === 'EMPRESAS_ACIMA_DO_LIMITE' ? BOTAO_FAIXA : ''), 'erro');
    });
  }

  /* Atualizar dados da Receita: reconsulta o CNPJ e regrava razão social, município, CNAE e regime. */
  var ROTULO_REGIME = { mei: 'MEI', simples: 'Simples Nacional' };
  function atualizarReceita(emp, botao) {
    var nome = nomeEmpresa(emp);
    nf.ocupado(botao, true, 'Consultando a Receita…');
    nf.aviso($('fa-aviso-empresas'), '');
    nf.funcao('fiscal-conta', { acao: 'empresa_atualizar_receita', tenant_id: emp.tenant_id }).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok) {
        var at = r.dados.atualizada || {}, mudou = at.mudou || [], depois = at.depois || {};
        var msg;
        if (!mudou.length) msg = nf.esc('Os dados de ' + nome + ' já estão iguais aos da Receita Federal.');
        else {
          var partes = [];
          if (mudou.indexOf('razao_social') >= 0) partes.push('razão social agora é ' + depois.razao_social);
          if (mudou.indexOf('regime') >= 0) partes.push('regime agora é ' + (ROTULO_REGIME[depois.regime] || depois.regime));
          if (mudou.indexOf('codigo_municipio_ibge') >= 0) partes.push('município atualizado');
          if (mudou.indexOf('cnae') >= 0) partes.push('CNAE atualizado');
          msg = nf.esc('Dados atualizados pela Receita Federal: ' + partes.join('; ') + '.');
          // Virou Simples: falta o percentual do Simples nos dados fiscais.
          if (mudou.indexOf('regime') >= 0 && depois.regime === 'simples') {
            msg += ' Informe o percentual do Simples nos dados fiscais. <span class="nf-acoes-linha"><button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-acao="fiscal" data-tenant="' +
              nf.esc(emp.tenant_id) + '">Dados fiscais</button></span>';
          }
        }
        var aviso = function () { nf.aviso($('fa-aviso-empresas'), msg, 'ok'); };
        if (r.dados.tenant_id) { st.estado = r.dados; desenhar(); aviso(); return; }
        return carregar().then(aviso);
      }
      if (r.status === 401) return;
      // Fora do Simples/MEI, inativa ou não encontrada: o mesmo texto do cadastro, e nada muda.
      var texto = r.mensagem || GENERICO;
      if (r.codigo === 'CNPJ_FORA_DO_SIMPLES' || r.codigo === 'CNPJ_INATIVO' || r.codigo === 'CNPJ_NAO_ENCONTRADO') {
        texto = 'Não atualizamos ' + nome + '. ' + texto.replace(/\.?$/, '.');
      }
      nf.aviso($('fa-aviso-empresas'), nf.esc(texto), 'erro');
    });
  }

  function abrirAdicionar() {
    var abrir = $('fa-form-adicionar').hidden;
    $('fa-form-adicionar').hidden = !abrir;
    $('fa-abrir-adicionar').setAttribute('aria-expanded', abrir ? 'true' : 'false');
    nf.erroCampo('fa-add-cnpj', '');
    nf.aviso($('fa-aviso-adicionar'), '');
    mostrarRegimeAdd(false);
    if (abrir) { retAdd.preencher(null, false); $('fa-add-cnpj').focus(); }
  }
  /** Fora do Simples numa cidade de emissor nacional pleno: fiscal-conta responde REGIME_A_DECLARAR e a pessoa escolhe. */
  function mostrarRegimeAdd(mostrar) {
    $('fa-add-regime').hidden = !mostrar;
    nf.erroCampo('fa-add-regime', '');
    if (!mostrar) { var r = document.querySelector('input[name="fa-add-regime"]:checked'); if (r) r.checked = false; }
  }
  function regimeAdd() {
    var r = document.querySelector('input[name="fa-add-regime"]:checked');
    return r ? r.value : '';
  }
  function adicionarEmpresa(ev) {
    ev.preventDefault();
    var cnpj = nf.digitos($('fa-add-cnpj').value);
    nf.erroCampo('fa-add-cnpj', '');
    nf.aviso($('fa-aviso-adicionar'), '');
    var erroCnpj = nf.erroCnpj(cnpj);
    if (erroCnpj) { nf.erroCampo('fa-add-cnpj', erroCnpj); return; }
    if (!$('fa-add-regime').hidden && !regimeAdd()) { nf.erroCampo('fa-add-regime', 'Escolha Lucro Presumido ou Lucro Real.'); return; }
    var erroRet = retAdd.validar();
    if (erroRet) { $(erroRet).focus(); return; }
    var retencao = retAdd.marcada() ? retAdd.ler() : null;
    var botao = $('fa-adicionar');
    nf.ocupado(botao, true, 'Consultando a Receita…');
    nf.funcao('fiscal-conta', { acao: 'empresa_adicionar', cnpj: cnpj, regime: regimeAdd() || undefined }).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok) {
        var reativada = !!(r.dados.adicionada && r.dados.adicionada.reativada);
        $('fa-add-cnpj').value = '';
        $('fa-form-adicionar').hidden = true;
        $('fa-abrir-adicionar').setAttribute('aria-expanded', 'false');
        var nova = r.dados.adicionada && r.dados.adicionada.tenant_id;
        var avisoRetencao = '';
        var depois = function () {
          var escolha = nova
            ? ' <span class="nf-acoes-linha"><button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-acao="cert" data-tenant="' + nf.esc(nova) +
              '">Enviar o A1 da empresa</button><button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-acao="proc" data-tenant="' + nf.esc(nova) +
              '">Usar procuração ao escritório</button></span>'
            : '';
          nf.aviso($('fa-aviso-empresas'), (reativada ? 'Empresa reativada.' : 'Empresa adicionada.') + avisoRetencao +
            ' Agora escolha como ela vai assinar as notas: com o certificado A1 dela ou com procuração ao escritório. Depois, os dados fiscais.' + escolha, 'ok');
        };
        // As caixas de retenção marcadas viram o padrão da empresa nova (API do painel).
        var salvarRetencao = retencao && nova
          ? nf.app(EMISSAO, corpoRetencaoEmpresa(nova, retencao)).then(function (rr) {
            em.carregado = false;
            avisoRetencao = rr.ok ? ' Retenção salva.' : ' A retenção não foi salva: ' + nf.esc(rr.mensagem || GENERICO) + ' Ajuste em Dados fiscais.';
          })
          : Promise.resolve();
        return salvarRetencao.then(function () {
          if (r.dados.tenant_id) { st.estado = r.dados; desenhar(); depois(); return; }
          return carregar().then(depois);
        });
      }
      if (r.status === 401) return;
      if (r.codigo === 'EMPRESAS_ACIMA_DO_LIMITE') {
        var x = escritorio();
        var msg = r.mensagem || ('Seu plano permite até ' + (x ? x.max_empresas : '') + ' empresas.');
        nf.aviso($('fa-aviso-adicionar'), nf.esc(msg) + BOTAO_FAIXA, 'erro');
        return;
      }
      if (r.codigo === 'REGIME_A_DECLARAR') { mostrarRegimeAdd(true); nf.erroCampo('fa-add-regime', r.mensagem || 'Escolha o regime.'); return; }
      // O CNPJ é válido, mas a consulta à Receita não o achou: não é erro de digitação garantido, pode ser a base pública.
      if (r.codigo === 'CNPJ_NAO_ENCONTRADO') { nf.erroCampo('fa-add-cnpj', MSG_CNPJ_NAO_ENCONTRADO); return; }
      if (r.dados && r.dados.campo === 'cnpj') { nf.erroCampo('fa-add-cnpj', r.mensagem || 'Confira o CNPJ.'); return; }
      nf.aviso($('fa-aviso-adicionar'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }

  /* ---------- Relatórios (NFS-e) ----------
     Busca, período, paginação, seleção e .zip em lote ficam em notas-lista.js (/v1/fiscal/relatorio); aqui só a linha
     da tabela, os totais e os botões PDF/XML de cada nota. */
  var rel = window.contaNotas.criar({
    tipo: 'nfse', prefixo: 'fa-rel', aviso: 'fa-aviso-rel', vazio: 'fa-rel-vazio', rolagem: 'fa-rel-rolagem', corpo: 'fa-notas-linhas',
    placeholder: 'Tomador, descrição, CNPJ/CPF ou número da nota',
    situacoes: [['emitida', 'Emitidas'], ['cancelada', 'Canceladas'], ['recusada', 'Recusadas'], ['na_fila', 'Na fila'], ['nao_emitida', 'Não emitidas']],
    linha: linhaNota, aoDesenhar: desenharTotais
  });
  function preencherFiltros(x) {
    rel.empresas(x.empresas.map(function (e) { return { tenant_id: e.tenant_id, nome: nomeEmpresa(e) }; }));
  }
  function valorTexto(v) {
    var n = Number(v);
    if (v === null || v === undefined || v === '' || !isFinite(n)) return '—';
    return n.toFixed(2).replace('.', ',').replace(/^\d+/, function (i) { return i.replace(/\B(?=(\d{3})+$)/g, '.'); });
  }
  function linhaEntrega(e) {
    var ok = e.status === 'enviado';
    var destino = e.canal === 'whatsapp' ? nf.formatarTelefone(e.destino) : e.destino;
    return '<li class="nf-entrega nf-entrega--' + (ok ? 'ok' : 'falhou') + '"><span aria-hidden="true">' + (ok ? '✓' : '✗') + '</span> ' +
      nf.esc(destino) + ' <small>' + (e.canal === 'whatsapp' ? 'WhatsApp' : 'e-mail') + ' · ' + (ok ? 'enviado' : 'falhou') + '</small></li>';
  }
  function linhaNota(n, celulaAcoes) {
    var emp = n.empresa || {}, tom = n.tomador || {};
    var entregas = n.entregas && n.entregas.length ? '<ul class="nf-entregas">' + n.entregas.map(linhaEntrega).join('') + '</ul>' : '—';
    var qual = 'a nota' + (n.numero ? ' ' + n.numero : '') + (tom.nome ? ' de ' + tom.nome : '');
    var botoes = n.tem_pdf
      ? '<button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-pdf="' + nf.esc(n.invoice_id) + '" aria-label="' + nf.esc('Baixar o PDF d' + qual) + '">PDF</button>' +
        '<button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-xml="' + nf.esc(n.invoice_id) + '" aria-label="' + nf.esc('Baixar o XML d' + qual) + '">XML</button>'
      : '';
    return '<tr>' + celulaAcoes(n.invoice_id, !!n.tem_pdf, qual, botoes) +
      '<td class="nf-nowrap">' + nf.esc(nf.dataBR(n.emitida_em || n.criada_em)) + '</td>' +
      '<td class="nf-nowrap">' + nf.esc(n.numero ? String(n.numero) : '—') + '</td>' +
      '<td>' + nf.esc(emp.razao_social || '') + (emp.cnpj ? '<small class="nf-sub">' + nf.esc(nf.formatarCnpj(emp.cnpj)) + '</small>' : '') + '</td>' +
      '<td>' + nf.esc(tom.nome || '—') + (tom.documento ? '<small class="nf-sub">' + nf.esc(nf.formatarDocumento(tom.documento)) + '</small>' : '') + '</td>' +
      '<td class="nf-desc">' + nf.esc(n.descricao || '—') + '</td>' +
      '<td class="nf-nowrap">' + nf.esc(n.codigo_tributacao ? nf.formatarCodigo(n.codigo_tributacao) : '—') + '</td>' +
      '<td class="nf-num nf-nowrap">' + nf.esc(valorTexto(n.valor)) + '</td>' +
      '<td>' + pill(SITUACAO_NOTA[n.situacao] || [n.situacao || '—', '']) + (n.motivo ? '<small class="nf-sub">' + nf.esc(n.motivo) + '</small>' : '') + botaoDeCorrigir(n) + '</td>' +
      '<td>' + entregas + '</td></tr>';
  }
  /* Recusa E0240 (CEP do cliente): *Corrigir endereço* abre o formulário acima da tabela, já preenchido. */
  var notasParaCorrigir = {};
  function botaoDeCorrigir(n) {
    if (!n.corrigir_endereco) return '';
    notasParaCorrigir[n.invoice_id] = n;
    return ' <button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-corrigir-nota="' + nf.esc(n.invoice_id) + '">Corrigir endereço</button>';
  }
  var rc = { nota: null, confirmarCep: false };
  function abrirCorrecaoDaNota(id) {
    var n = notasParaCorrigir[id];
    if (!n) return;
    rc.nota = n; rc.confirmarCep = false;
    var e = (n.corrigir_endereco && n.corrigir_endereco.formulario) || {};
    CAMPOS_DO_ENDERECO.forEach(function (k) { $('fa-rc-' + k).value = e[k] || ''; });
    var tom = n.tomador || {}, emp = n.empresa || {};
    $('fa-rc-sobre').textContent = 'Nota recusada pela Sefin para ' + (tom.nome || 'o cliente') + ' (R$ ' + valorTexto(n.valor) + '), de ' + (emp.razao_social || 'sua empresa') +
      '. O CEP que foi na nota não existe nos Correios ou não é da cidade do cliente (quase sempre o CEP antigo da Receita). Corrija e reemita: a nota vai de novo para a Sefin, e o endereço fica no cliente salvo para as próximas.';
    $('fa-rc-reemitir').textContent = 'Reemitir a nota';
    nf.aviso($('fa-aviso-rc'), '');
    $('fa-rc').hidden = false;
    $('fa-rc-cep').focus();
  }
  function fecharCorrecaoDaNota() {
    $('fa-rc').hidden = true;
    rc.nota = null; rc.confirmarCep = false;
  }
  function reemitirComEndereco() {
    if (!rc.nota) return;
    var corpo = { acao: 'nota_corrigir_endereco', invoice_id: rc.nota.invoice_id, confirmar_cep: rc.confirmarCep };
    CAMPOS_DO_ENDERECO.forEach(function (k) { corpo['tomador_' + k] = $('fa-rc-' + k).value; });
    var botao = $('fa-rc-reemitir');
    nf.ocupado(botao, true, 'Reemitindo…');
    nf.aviso($('fa-aviso-rc'), '');
    nf.app(EMISSAO, corpo).then(function (r) {
      nf.ocupado(botao, false);
      if (r.status === 401) return;
      if (r.ok && r.dados && r.dados.conferir_cep) {
        // Os Correios dizem que o CEP não serve: mostra e deixa reemitir assim mesmo.
        rc.confirmarCep = true;
        botao.textContent = 'Reemitir assim mesmo';
        nf.aviso($('fa-aviso-rc'), nf.esc(r.dados.conferir_cep), 'erro');
        return;
      }
      if (r.ok) {
        var nome = (rc.nota.tomador && rc.nota.tomador.nome) || 'o cliente';
        var salvos = (r.dados && r.dados.clientes_atualizados) || [];
        delete notasParaCorrigir[rc.nota.invoice_id];
        fecharCorrecaoDaNota();
        var texto = 'Nota de ' + nome + ' reenviada para a Sefin com o endereço corrigido. Em instantes ela aparece aqui.' +
          (salvos.length ? ' O endereço novo ficou no cliente salvo ' + salvos.join(', ') + '.' : '');
        // A lista é buscada de novo (a recusada perde o botão); o aviso vem depois, porque a busca limpa os avisos.
        Promise.resolve(carregarRelatorio()).then(function () { nf.aviso($('fa-aviso-rel'), nf.esc(texto), 'ok'); });
        return;
      }
      nf.aviso($('fa-aviso-rc'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }
  /* Totais do período e do filtro (a situação escolhida não muda os totais). */
  function desenharTotais(d) {
    var t = d.totais || {};
    $('fa-rel-emitidas').textContent = String(t.emitidas || 0);
    $('fa-rel-valor').textContent = nf.reais(Math.round(Number(t.valor_emitido || 0) * 100));
    $('fa-rel-recusadas').textContent = String(t.recusadas || 0);
    $('fa-rel-fila').textContent = String(t.na_fila || 0);
  }
  function carregarRelatorio() {
    ec.relCarregado = true;
    return rel.carregar();
  }
  /* PDF (DANFSe, /v1/fiscal/nota-pdf) ou XML (/v1/fiscal/relatorio?baixar=xml) de uma nota. */
  function baixarDaNota(botao) {
    var xml = botao.hasAttribute('data-xml');
    var id = botao.getAttribute(xml ? 'data-xml' : 'data-pdf');
    nf.ocupado(botao, true, '…');
    nf.aviso($('fa-aviso-rel'), '');
    var pedido = xml ? nf.appArquivo('/v1/fiscal/relatorio', { baixar: 'xml', invoice_id: id }) : nf.appArquivo('/v1/fiscal/nota-pdf', { invoice_id: id });
    pedido.then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok && r.blob) { nf.baixarArquivo(r.blob, r.nome || 'nfse-' + id + (xml ? '.xml' : '.pdf')); return; }
      if (r.status === 401) return;
      nf.aviso($('fa-aviso-rel'), r.status === 404 ? 'O ' + (xml ? 'XML' : 'PDF') + ' desta nota não está disponível.' : nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }

  /* ---------- Emitir: nota avulsa e lote por planilha (/v1/fiscal/emissao) ----------
     O mesmo motor do WhatsApp: o servidor confere (emission_block, franquia, nota igual no mês) e só emite no segundo
     clique. Cada resumo conferido ganha uma chave nova, que torna o "Emitir nota" idempotente (clique duplo, rede
     caindo no meio). A planilha é a mesma do WhatsApp, com a mesma leitura e o mesmo "confirmar". */
  var EMISSAO = '/v1/fiscal/emissao';
  var em = { carregado: false, empresas: [], modelos: {}, pedidoModelos: 0, seletor: null, pedido: null, chave: null, lote: null };
  var moldeSeletorAvulsa = $('fa-av-seletor').cloneNode(true);
  var CAMPO_AVULSA = { tenant_id: 'fa-av-empresa', documento: 'fa-av-documento', nome: 'fa-av-nome', email: 'fa-av-email', valor: 'fa-av-valor', codigo: 'fa-av-codigo', descricao: 'fa-av-descricao', informacoes_complementares: 'fa-av-info', competencia: 'fa-av-competencia', municipio_prestacao: 'fa-av-local', obra: 'fa-av-obra', endereco: 'fa-av-end', locacao: 'fa-av-loc', aliquota_iss: 'fa-av-aliquota-iss', inss: 'fa-av-inss', retencao: 'fa-av-retem-iss', exterior: 'fa-av-ext', exportacao: 'fa-av-exp', nbs: 'fa-av-exp-nbs', cliente_nome: 'fa-av-salvar-nome' };
  var retAv = formRetencao('fa-av', { inssLivre: true, aoMudar: function () { if (!$('fa-av-resumo').hidden) fecharResumoAvulsa(); } });
  var BOTAO_RELATORIOS = ' <button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-ir-aba="relatorios">Ver em Relatórios</button>';

  function novaChave() {
    var c = window.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    var b = new Uint8Array(16);
    c.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  /* Construção civil (E0370, obra.ts): nestes códigos a Sefin exige o endereço da obra ou o CNO. */
  var CODIGOS_COM_OBRA = ['070201', '070202', '070401', '070501', '070502', '070601', '070602', '070701', '070801', '071701', '071901', '141403', '141404'];
  var CAMPOS_DA_OBRA = ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cno'];
  /* Endereço do cliente (endereco-tomador.ts): opcional; prevalece sobre o da Receita. */
  var CAMPOS_DO_ENDERECO = ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'municipio'];
  function codigoDaAvulsa() {
    var c = em.seletor ? em.seletor.valor() : '';
    if (c) return String(c).replace(/\D/g, '');
    var emp = empresaDaEmissao($('fa-av-empresa').value);
    return emp && emp.codigo_servico_nacional ? String(emp.codigo_servico_nacional) : '';
  }
  function atualizarObraAvulsa(forcar) {
    var mostrar = forcar === true || CODIGOS_COM_OBRA.indexOf(codigoDaAvulsa()) >= 0;
    $('fa-av-obra').hidden = !mostrar;
    atualizarLocacaoAvulsa();
  }
  /* Locação (locacao.ts): 99.03.01 pede o imóvel; 99.04.01, o bem móvel. A nota sai sem ISS. */
  var CAMPOS_DO_IMOVEL = { cidade: 'cidade', cep: 'cep', logradouro: 'logradouro', numero: 'numero', complemento: 'complemento', bairro: 'bairro', residencial: 'residencial', inscricao: 'inscricao', copropriedade: 'copropriedade', valor_total: 'valor-total', vencimento: 'vencimento' };
  var CAMPOS_DO_BEM = { bem_ncm: 'ncm', bem_descricao: 'bem', bem_quantidade: 'quantidade' };
  function atualizarLocacaoAvulsa() {
    var c = codigoDaAvulsa();
    $('fa-av-loc').hidden = c !== '990301' && c !== '990401';
    $('fa-av-loc-imovel').hidden = c !== '990301';
    $('fa-av-loc-bem').hidden = c !== '990401';
  }
  function comQuebras(t) { return nf.esc(t || '').replace(/\n/g, '<br>'); }
  function centavosDoTexto(v) { return Math.round(Number(v || 0) * 100); }
  function empresaDaEmissao(id) {
    for (var i = 0; i < em.empresas.length; i++) if (em.empresas[i].tenant_id === id) return em.empresas[i];
    return null;
  }

  function carregarEmissao() {
    em.carregado = true;
    return nf.app(EMISSAO, { acao: 'contexto' }).then(function (r) {
      if (r.ok) { em.empresas = r.dados.empresas || []; desenharEmpresasDaEmissao(); return; }
      em.carregado = false;
      if (r.status === 401) return;
      nf.aviso($('fa-aviso-emitir'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }
  function desenharEmpresasDaEmissao() {
    var sel = $('fa-av-empresa'), antes = sel.value;
    sel.innerHTML = em.empresas.map(function (e) {
      return '<option value="' + nf.esc(e.tenant_id) + '">' + nf.esc(e.razao_social + (e.principal ? ' (escritório)' : '') + ' · ' + nf.formatarCnpj(e.cnpj)) + '</option>';
    }).join('');
    if (antes && empresaDaEmissao(antes)) sel.value = antes;
    // A mesma empresa continua escolhida: o que já foi digitado fica; só o aviso de bloqueio é refeito.
    if (sel.value && sel.value === antes) desenharBloqueioDaEmissao(); else trocarEmpresaDaEmissao();
  }
  function desenharBloqueioDaEmissao() {
    var emp = empresaDaEmissao($('fa-av-empresa').value);
    nf.aviso($('fa-av-bloqueio'), emp && emp.bloqueio
      ? nf.esc('Esta empresa não emite agora: ' + emp.bloqueio.motivo + '.') + ' <button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-ir-aba="empresas">Resolver em Minhas empresas</button>'
      : '', 'erro');
  }
  function trocarEmpresaDaEmissao() {
    var emp = empresaDaEmissao($('fa-av-empresa').value);
    fecharResumoAvulsa();
    desenharBloqueioDaEmissao();
    retAv.preencher(emp && emp.retencao, !emp || emp.regime === 'mei');
    prepararSeletorAvulsa(emp ? emp.codigo_servico_nacional : '', emp && emp.tenant_id);
    carregarModelos(emp);
  }
  /* Um seletor de código novo a cada empresa ou modelo, com as sugestões pelo CNAE da empresa. */
  function prepararSeletorAvulsa(codigo, tenantId) {
    var velho = $('fa-av-seletor'), novo = moldeSeletorAvulsa.cloneNode(true);
    velho.parentNode.replaceChild(novo, velho);
    var emp = empresaPorId(tenantId) || {};
    var cnae = emp.cnae || (emp.principal ? (st.estado.empresa || {}).cnae : null);
    em.seletor = nf.seletorCodigo(novo, { cnae: cnae, atual: codigo || '' });
    atualizarObraAvulsa();
  }
  function carregarModelos(emp) {
    var sel = $('fa-av-modelo');
    sel.innerHTML = '<option value="">Cliente novo</option>';
    atualizarSalvarCliente();
    if (!emp) return;
    var pedido = ++em.pedidoModelos;
    var lista = em.modelos[emp.tenant_id]
      ? Promise.resolve(em.modelos[emp.tenant_id])
      : nf.app(EMISSAO, { acao: 'modelos', tenant_id: emp.tenant_id }).then(function (r) {
        if (!r.ok) return [];
        em.modelos[emp.tenant_id] = r.dados.modelos || [];
        return em.modelos[emp.tenant_id];
      });
    lista.then(function (modelos) {
      if (pedido !== em.pedidoModelos) return; // trocou de empresa no meio
      sel.innerHTML = '<option value="">Cliente novo</option>' + modelos.map(function (m, i) {
        return '<option value="' + i + '">' + nf.esc(m.nome + ' · ' + nf.formatarDocumento(m.documento)) + '</option>';
      }).join('');
    });
  }
  /* Tomador não informado (consumidor não identificado): some com os dados do cliente, o endereço e a retenção. */
  var CAMPOS_DO_CLIENTE = ['fa-av-documento', 'fa-av-nome', 'fa-av-email'];
  function semTomadorAvulsa() { return $('fa-av-sem-tomador').checked; }
  /* Cliente no exterior (exportação de serviço): troca o CPF/CNPJ e o endereço no Brasil pelos campos do exterior. */
  var CAMPOS_DO_EXTERIOR = ['codigo_postal', 'cidade', 'estado', 'logradouro', 'numero', 'complemento', 'bairro'];
  var CAMPOS_DA_EXPORTACAO = ['modo_prestacao', 'moeda', 'valor_moeda', 'vinculo', 'pais_prestacao', 'numero_fatura', 'contrato_cambio'];
  function exteriorAvulsa() { return $('fa-av-exterior').checked; }
  function atualizarExterior() {
    var ext = exteriorAvulsa();
    if (ext && semTomadorAvulsa()) { $('fa-av-sem-tomador').checked = false; atualizarSemTomador(); }
    $('fa-av-ext').hidden = !ext;
    $('fa-av-exterior').setAttribute('aria-expanded', ext ? 'true' : 'false');
    $('fa-av-documento').closest('.nf-campo').style.display = ext ? 'none' : '';
    if (ext) $('fa-av-documento').value = '';
    if (!semTomadorAvulsa()) {
      $('fa-av-end').style.display = ext ? 'none' : '';
      $('fa-av-retencao').style.display = ext ? 'none' : '';
    }
    if (ext) CAMPOS_DO_ENDERECO.forEach(function (k) { $('fa-av-end-' + k).value = ''; });
    atualizarSalvarCliente();
  }
  function atualizarSemTomador() {
    var sem = semTomadorAvulsa();
    if (sem && exteriorAvulsa()) { $('fa-av-exterior').checked = false; atualizarExterior(); }
    CAMPOS_DO_CLIENTE.forEach(function (id) { $(id).closest('.nf-campo').style.display = sem ? 'none' : ''; if (sem) $(id).value = ''; });
    // display, não hidden: o hidden da retenção é do regime (MEI), e preencher() o refaz ao trocar de empresa.
    $('fa-av-end').style.display = sem ? 'none' : '';
    $('fa-av-retencao').style.display = sem ? 'none' : '';
    if (sem) {
      CAMPOS_DO_ENDERECO.forEach(function (k) { $('fa-av-end-' + k).value = ''; });
      $('fa-av-modelo').value = '';
    }
    $('fa-av-modelo').disabled = sem;
    atualizarSalvarCliente();
  }
  /*
   * "Salvar este cliente" (01/12/2026): só com "Cliente novo" e CPF/CNPJ (sem tomador e exterior nunca viram cliente
   * salvo). Marcada por padrão; o nome segue o do cliente até a pessoa mexer nele.
   */
  var nomeSalvoEditado = false;
  function salvarClienteVisivel() { return $('fa-av-modelo').value === '' && !semTomadorAvulsa() && !exteriorAvulsa(); }
  function atualizarSalvarCliente() {
    var vis = salvarClienteVisivel();
    $('fa-av-salvar-caixa').style.display = vis ? '' : 'none';
    $('fa-av-salvar-campo').style.display = vis && $('fa-av-salvar').checked ? '' : 'none';
    $('fa-av-salvar').setAttribute('aria-expanded', vis && $('fa-av-salvar').checked ? 'true' : 'false');
  }
  function sugerirNomeSalvo() {
    if (!nomeSalvoEditado) $('fa-av-salvar-nome').value = nf.texto($('fa-av-nome').value).slice(0, 60).trim();
  }
  function reiniciarSalvarCliente() {
    $('fa-av-salvar').checked = true;
    $('fa-av-salvar-nome').value = '';
    nomeSalvoEditado = false;
    atualizarSalvarCliente();
  }
  function escolherModelo() {
    var emp = empresaDaEmissao($('fa-av-empresa').value);
    var m = emp && $('fa-av-modelo').value !== '' ? (em.modelos[emp.tenant_id] || [])[Number($('fa-av-modelo').value)] : null;
    fecharResumoAvulsa();
    $('fa-av-documento').value = m ? nf.formatarDocumento(m.documento) : '';
    $('fa-av-nome').value = m ? m.nome_tomador : '';
    $('fa-av-email').value = m ? (m.email || '') : '';
    $('fa-av-valor').value = m && m.valor_padrao ? valorTexto(m.valor_padrao) : '';
    $('fa-av-descricao').value = m ? (m.descricao || '') : '';
    $('fa-av-info').value = '';
    $('fa-av-local').value = '';
    CAMPOS_DA_OBRA.forEach(function (k) { $('fa-av-obra-' + k).value = ''; });
    Object.keys(CAMPOS_DO_IMOVEL).forEach(function (k) { $('fa-av-loc-' + CAMPOS_DO_IMOVEL[k]).value = ''; });
    Object.keys(CAMPOS_DO_BEM).forEach(function (k) { $('fa-av-loc-' + CAMPOS_DO_BEM[k]).value = ''; });
    // Endereço salvo no cliente (escrito no painel ou importado): volta nos campos; sem ele, em branco.
    CAMPOS_DO_ENDERECO.forEach(function (k) { $('fa-av-end-' + k).value = m && m.endereco ? (m.endereco[k] || '') : ''; });
    reiniciarSalvarCliente();
    contarInfoAvulsa();
    prepararSeletorAvulsa(m ? m.codigo : (emp ? emp.codigo_servico_nacional : ''), emp && emp.tenant_id);
  }

  /* Local da prestação (cLocPrestacao): a lista do IBGE ("Campinas/SP") só é baixada quando o campo ganha foco. */
  var municipiosCarregados = false;
  function carregarMunicipios() {
    if (municipiosCarregados) return;
    municipiosCarregados = true;
    fetch('/agentes/fiscal/dados/municipios.json', { method: 'GET' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !Array.isArray(d.municipios)) { municipiosCarregados = false; return; }
        var lista = $('fa-av-local-lista'), frag = document.createDocumentFragment();
        d.municipios.forEach(function (m) { var o = document.createElement('option'); o.value = m; frag.appendChild(o); });
        lista.appendChild(frag);
      })
      .catch(function () { municipiosCarregados = false; });
  }

  /* Informações complementares: até 2.000 caracteres (xInfComp do leiaute nacional). */
  function contarInfoAvulsa() {
    var n = $('fa-av-info').value.length;
    $('fa-av-info-contador').textContent = n.toLocaleString('pt-BR') + '/2.000';
  }
  function lerAvulsa() {
    var corpo = {
      tenant_id: $('fa-av-empresa').value, documento: $('fa-av-documento').value, nome: $('fa-av-nome').value,
      email: $('fa-av-email').value, valor: $('fa-av-valor').value, codigo: em.seletor ? em.seletor.valor() : '',
      descricao: $('fa-av-descricao').value, informacoes_complementares: $('fa-av-info').value,
      competencia: $('fa-av-competencia').value,
      municipio_prestacao: $('fa-av-local').value
    };
    if (!$('fa-av-obra').hidden) CAMPOS_DA_OBRA.forEach(function (k) { corpo['obra_' + k] = $('fa-av-obra-' + k).value; });
    if (!$('fa-av-loc-imovel').hidden) Object.keys(CAMPOS_DO_IMOVEL).forEach(function (k) { corpo['locacao_' + k] = $('fa-av-loc-' + CAMPOS_DO_IMOVEL[k]).value; });
    if (!$('fa-av-loc-bem').hidden) Object.keys(CAMPOS_DO_BEM).forEach(function (k) { corpo[k] = $('fa-av-loc-' + CAMPOS_DO_BEM[k]).value; });
    CAMPOS_DO_ENDERECO.forEach(function (k) { corpo['tomador_' + k] = $('fa-av-end-' + k).value; });
    // Salvar este cliente: só com a caixa à vista e marcada (cliente novo, com CPF/CNPJ).
    if (salvarClienteVisivel() && $('fa-av-salvar').checked) {
      corpo.salvar_cliente = true;
      corpo.cliente_nome = $('fa-av-salvar-nome').value;
    }
    // Cliente no exterior: NIF (ou motivo), endereço no exterior e os dados de comércio exterior; sem CPF/CNPJ, endereço
    // no Brasil nem retenção.
    if (exteriorAvulsa()) {
      corpo.tomador_exterior = true;
      delete corpo.documento;
      CAMPOS_DO_ENDERECO.forEach(function (k) { delete corpo['tomador_' + k]; });
      corpo.ext_nif = $('fa-av-ext-nif').value;
      corpo.ext_motivo_sem_nif = $('fa-av-ext-motivo').value;
      corpo.ext_pais = String($('fa-av-ext-pais').value || '').trim().toUpperCase();
      CAMPOS_DO_EXTERIOR.forEach(function (k) { corpo['ext_' + k] = $('fa-av-ext-' + k).value; });
      CAMPOS_DA_EXPORTACAO.forEach(function (k) { corpo['exp_' + k] = $('fa-av-exp-' + k).value; });
      corpo.exp_enviar_mdic = $('fa-av-exp-enviar_mdic').checked;
      corpo.nbs = $('fa-av-exp-nbs').value;
      return corpo;
    }
    // Sem tomador: só a marca; nada de documento, nome, e-mail, endereço nem retenção.
    if (semTomadorAvulsa()) {
      corpo.tomador_nao_informado = true;
      delete corpo.documento; delete corpo.nome; delete corpo.email;
      CAMPOS_DO_ENDERECO.forEach(function (k) { delete corpo['tomador_' + k]; });
      return corpo;
    }
    // As caixas valem para esta nota (vêm marcadas com o padrão da empresa). MEI: sem caixas, sem retenção.
    // Tomador CPF com as caixas intocadas: não manda nada, e a API aplica a regra (pessoa física não herda a
    // retenção padrão da empresa; Bragantina, 26/11/2026).
    var cpf = String(corpo.documento).replace(/\D/g, '').length === 11;
    if (retAv.visivel() && !(cpf && !retAv.mudou())) {
      var r = retAv.ler();
      corpo.retem_iss = r.retem_iss; corpo.retem_inss = r.retem_inss;
      if (r.retem_iss) corpo.aliquota_iss = r.aliquota_iss;
      if (r.retem_inss) corpo.inss = r.inss;
    }
    return corpo;
  }
  function limparErrosAvulsa() {
    Object.keys(CAMPO_AVULSA).forEach(function (k) { nf.erroCampo(CAMPO_AVULSA[k], ''); });
    nf.aviso($('fa-aviso-emitir'), '');
  }
  function conferirAvulsa(ev) {
    ev.preventDefault();
    limparErrosAvulsa();
    atualizarObraAvulsa();
    var corpo = lerAvulsa(), falhou = null;
    function erro(campo, msg) { nf.erroCampo(CAMPO_AVULSA[campo], msg); if (!falhou) falhou = campo; }
    if (!corpo.tenant_id) erro('tenant_id', 'Escolha a empresa que emite a nota.');
    if (corpo.tomador_exterior) {
      if (!nf.texto(corpo.nome)) erro('nome', 'Informe o nome do cliente.');
      if (!nf.texto(corpo.ext_nif) && !corpo.ext_motivo_sem_nif) erro('exterior', 'Informe o NIF do cliente ou escolha o motivo de não ter NIF.');
      else if (!/^[A-Z]{2}$/.test(corpo.ext_pais) || corpo.ext_pais === 'BR') erro('exterior', 'Informe o país do cliente pelo código de 2 letras (por exemplo US), diferente de BR.');
      if (nf.texto(corpo.email) && !nf.emailValido(nf.texto(corpo.email))) erro('email', 'E-mail inválido. Confira ou deixe em branco.');
    } else if (!corpo.tomador_nao_informado) {
      if (!nf.documentoValido(corpo.documento)) erro('documento', nf.erroDocumento(corpo.documento) + ' Para consumidor que não se identifica, marque "Tomador não informado".');
      if (!nf.texto(corpo.nome)) erro('nome', 'Informe o nome do cliente.');
      if (nf.texto(corpo.email) && !nf.emailValido(nf.texto(corpo.email))) erro('email', 'E-mail inválido. Confira ou deixe em branco.');
    }
    if (!nf.texto(corpo.valor)) erro('valor', 'Informe o valor.');
    var erroRet = corpo.tomador_nao_informado || corpo.tomador_exterior ? null : retAv.validar();
    if (falhou || erroRet) { var f = $(falhou ? CAMPO_AVULSA[falhou] : erroRet); if (f) f.focus(); return; }
    corpo.acao = 'avulsa_conferir';
    var botao = $('fa-av-conferir');
    nf.ocupado(botao, true, 'Conferindo…');
    nf.app(EMISSAO, corpo).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok) { em.pedido = corpo; em.chave = novaChave(); desenharResumoAvulsa(r.dados); return; }
      if (r.status === 401) return;
      if (r.dados && (r.dados.campo === 'exterior' || r.dados.campo === 'exportacao')) { erro(r.dados.campo, r.mensagem || 'Confira os dados do exterior.'); $(r.dados.campo === 'exterior' ? 'fa-av-ext-nif' : 'fa-av-exp-modo_prestacao').focus(); return; }
      if (r.dados && r.dados.campo === 'endereco') { erro('endereco', r.mensagem || 'Confira o endereço do cliente.'); $('fa-av-end-cep').focus(); return; }
      if (r.dados && r.dados.campo === 'obra') { atualizarObraAvulsa(true); erro('obra', r.mensagem || 'Confira os dados da obra.'); $('fa-av-obra-cep').focus(); return; }
      if (r.dados && r.dados.campo === 'locacao') { atualizarLocacaoAvulsa(); erro('locacao', r.mensagem || 'Confira os dados da locação.'); var l = $(codigoDaAvulsa() === '990401' ? 'fa-av-loc-ncm' : 'fa-av-loc-cep'); if (l) l.focus(); return; }
      if (r.dados && CAMPO_AVULSA[r.dados.campo]) { erro(r.dados.campo, r.mensagem || 'Confira este campo.'); var c = $(CAMPO_AVULSA[r.dados.campo]); if (c) c.focus(); return; }
      nf.aviso($('fa-aviso-emitir'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }
  function desenharResumoAvulsa(d) {
    var s = d.resumo || {}, t = s.tomador || {}, sv = s.servico || {}, emp = s.empresa || {};
    var ee = s.endereco_exterior;
    var cliente = s.tomador_nao_informado
      ? [['Tomador', 'Não informado (consumidor não identificado)']]
      : t.tipo === 'exterior'
      ? [
        ['Cliente', t.nome],
        ['Endereço no exterior', ee ? ee.logradouro + ', ' + ee.numero + (ee.complemento ? ', ' + ee.complemento : '') + ' · ' + ee.bairro + ' · ' + ee.cidade + ', ' + ee.estado + ' · ' + ee.codigo_postal : ''],
        ['E-mail', t.email || 'Sem e-mail']
      ].concat((s.exportacao || []).map(function (l) { var i = l.indexOf(': '); return i > 0 ? [l.slice(0, i), l.slice(i + 2)] : ['Exportação', l]; }))
      : [
        ['Cliente', t.nome],
        [t.tipo === 'cnpj' ? 'CNPJ' : 'CPF', nf.formatarDocumento(t.documento || '')],
        ['Endereço' + (s.endereco_origem === 'receita' ? ' (Receita)' : ''), s.endereco_tomador ? textoDoEndereco(s.endereco_tomador) : (t.tipo === 'cnpj' ? 'Não achei na Receita agora; a nota sai sem endereço' : 'Sem endereço')],
        ['E-mail', t.email || 'Sem e-mail']
      ];
    // Corrigir endereço (E0240): volta ao formulário com o endereço do resumo nos campos, para trocar o CEP.
    em.enderecoDoResumo = s.endereco_formulario || null;
    $('fa-av-corrigir-end').hidden = !em.enderecoDoResumo;
    $('fa-av-resumo-dados').innerHTML = linhas([
      ['Empresa', (emp.razao_social || '') + ' · ' + nf.formatarCnpj(emp.cnpj || '')]
    ].concat(cliente).concat([
      ['Serviço', nf.formatarCodigo(sv.codigo || '') + (sv.nome ? ' ' + sv.nome : '')],
      ['Descrição na nota', sv.descricao]
    ]).concat(s.local_prestacao ? [['Local da prestação', s.local_prestacao.nome + (s.local_prestacao.iss_no_local ? ' (o ISS deste serviço é devido nessa cidade)' : '')]] : [])
      .concat(s.obra ? [['Obra', s.obra]] : [])
      // Locação: "Tipo: locação de imóvel residencial (99.03.01), sem ISS", "Imóvel: …", "Bem: …".
      .concat((s.locacao || []).map(function (l) { var i = l.indexOf(': '); return i > 0 ? [l.slice(0, i), l.slice(i + 2)] : ['Locação', l]; }))
      .concat([['Valor', s.valor_texto]])
      // Competência: só quando não é o mês da emissão.
      .concat(s.competencia ? [['Competência', s.competencia.texto + ' (diferente do mês da emissão)']] : [])
      .concat(linhasRetencaoDoResumo(s)).concat(s.informacoes_complementares ? [['Informações complementares', s.informacoes_complementares]] : []));
    var avisos = (d.bloqueio ? ['<p class="nf-aviso nf-aviso--erro" role="status">' + nf.esc('Não dá para emitir: ' + d.bloqueio.motivo + '.') + '</p>'] : [])
      .concat((d.avisos || []).map(function (a) { return '<p class="nf-aviso nf-aviso--info">' + nf.esc(a) + '</p>'; }));
    $('fa-av-avisos').innerHTML = avisos.join('');
    $('fa-av-emitir').disabled = !!d.bloqueio;
    $('fa-form-avulsa').hidden = true;
    $('fa-av-resumo').hidden = false;
    $('fa-av-resumo-titulo').focus();
  }
  /* Retenção no resumo: ISS (alíquota e valor), INSS e valor líquido. O endereço do cliente fica no topo do resumo. */
  function linhasRetencaoDoResumo(s) {
    var r = s.retencao;
    if (!r) return [];
    var out = [];
    if (r.iss) out.push(['ISS retido pelo tomador', comVirgula(r.iss.aliquota) + '% (R$ ' + valorTexto(r.iss.valor) + ')']);
    if (r.inss) out.push(['INSS retido', 'R$ ' + valorTexto(r.inss.valor)]);
    out.push(['Valor líquido', 'R$ ' + valorTexto(r.liquido)]);
    return out;
  }
  function textoDoEndereco(e) {
    return e.logradouro + ', ' + e.numero + (e.complemento ? ', ' + e.complemento : '') + ' · ' + e.bairro + ' · CEP ' + String(e.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2');
  }
  function fecharResumoAvulsa() {
    $('fa-av-resumo').hidden = true;
    $('fa-form-avulsa').hidden = false;
    em.pedido = null; em.chave = null;
  }
  function textoDoClienteSalvo(pedido, d) {
    if (!pedido.salvar_cliente) return '';
    var c = d && d.cliente_salvo;
    if (!c) return ' O cliente não foi salvo agora; salve pelo WhatsApp ou tente de novo na próxima nota.';
    if (c.acao === 'atualizado') return ' O cliente salvo ' + c.nome + ' foi atualizado com os dados desta nota.';
    return ' Cliente salvo como ' + c.nome + (c.nome_pedido ? ' (já havia outro ' + c.nome_pedido + ')' : '') + '.';
  }
  function emitirAvulsa() {
    if (!em.pedido || !em.chave) return;
    var pedido = em.pedido, corpo = {};
    Object.keys(pedido).forEach(function (k) { corpo[k] = pedido[k]; });
    corpo.acao = 'avulsa_emitir';
    corpo.chave = em.chave;
    var botao = $('fa-av-emitir');
    nf.ocupado(botao, true, 'Emitindo…');
    nf.app(EMISSAO, corpo).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok) {
        fecharResumoAvulsa();
        // Cliente salvo: a lista da empresa é buscada de novo, e o select já mostra o novo cliente.
        var salvo = r.dados && r.dados.cliente_salvo;
        if (salvo) { delete em.modelos[pedido.tenant_id]; carregarModelos(empresaDaEmissao(pedido.tenant_id)); }
        $('fa-av-modelo').value = '';
        escolherModelo();
        var empAtual = empresaDaEmissao($('fa-av-empresa').value);
        retAv.preencher(empAtual && empAtual.retencao, !empAtual || empAtual.regime === 'mei');
        ec.relCarregado = false; // Relatórios busca de novo na próxima visita
        // Sem tomador, a caixa fica marcada para a próxima (a clínica emite várias seguidas).
        if (pedido.tomador_exterior) {
          CAMPOS_DO_EXTERIOR.forEach(function (k) { $('fa-av-ext-' + k).value = ''; });
          ['fa-av-ext-nif', 'fa-av-ext-pais', 'fa-av-exp-valor_moeda', 'fa-av-exp-pais_prestacao', 'fa-av-exp-numero_fatura', 'fa-av-exp-contrato_cambio', 'fa-av-exp-nbs'].forEach(function (id) { $(id).value = ''; });
          $('fa-av-ext-motivo').value = '';
        }
        nf.aviso($('fa-aviso-emitir'), nf.esc(pedido.tomador_nao_informado
          ? 'Nota sem tomador na fila da Sefin. Em instantes ela é autorizada.'
          : 'Nota de ' + nf.texto(pedido.nome) + ' na fila da Sefin. Em instantes ela é autorizada, e o cliente com e-mail recebe a nota.' + textoDoClienteSalvo(pedido, r.dados)) + BOTAO_RELATORIOS, 'ok');
        var aviso = $('fa-aviso-emitir');
        if (typeof aviso.scrollIntoView === 'function') aviso.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (r.status === 401) return;
      if (r.codigo === 'EMISSAO_BLOQUEADA') {
        $('fa-av-emitir').disabled = true;
        $('fa-av-avisos').innerHTML = '<p class="nf-aviso nf-aviso--erro" role="status">' + nf.esc(r.mensagem) + '</p>';
        return;
      }
      $('fa-av-avisos').innerHTML = '<p class="nf-aviso nf-aviso--erro" role="status">' + nf.esc(r.mensagem || GENERICO) + '</p>';
    });
  }

  /* Lote por planilha: ler → resumo com os problemas por linha → confirmar ou descartar. */
  function lerLote(ev) {
    ev.preventDefault();
    nf.erroCampo('fa-lote-arquivo', '');
    nf.aviso($('fa-aviso-lote'), '');
    var arquivo = $('fa-lote-arquivo').files && $('fa-lote-arquivo').files[0];
    if (!arquivo) { nf.erroCampo('fa-lote-arquivo', 'Escolha a planilha (.xlsx ou .csv).'); return; }
    if (!/\.(xlsx|csv)$/i.test(arquivo.name || '')) { nf.erroCampo('fa-lote-arquivo', 'Envie a planilha em .xlsx ou .csv.'); return; }
    if (arquivo.size > 4 * 1024 * 1024) { nf.erroCampo('fa-lote-arquivo', 'A planilha passou de 4 MB. Divida em duas e envie uma de cada vez.'); return; }
    var form = new FormData();
    form.append('arquivo', arquivo, arquivo.name);
    var botao = $('fa-lote-ler');
    nf.ocupado(botao, true, 'Lendo a planilha…');
    $('fa-lote-resumo').hidden = true;
    em.lote = null;
    nf.app(EMISSAO, form).then(function (r) {
      nf.ocupado(botao, false);
      if (r.ok) { em.lote = r.dados; desenharLote(r.dados); return; }
      if (r.status === 401) return;
      var extra = r.dados && r.dados.motivo === 'repetida' && r.dados.lote_id
        ? ' <button type="button" class="fi-btn fi-btn--borda nf-btn-mini" data-descartar-lote="' + nf.esc(r.dados.lote_id) + '">Descartar a anterior</button>'
        : '';
      nf.aviso($('fa-aviso-lote'), comQuebras(r.mensagem || GENERICO) + extra, 'erro');
    });
  }
  function plural(n, um, varios) { return n.toLocaleString('pt-BR') + ' ' + (n === 1 ? um : varios); }
  function desenharLote(d) {
    $('fa-lote-resumo-titulo').textContent = 'Planilha' + (d.arquivo ? ' ' + d.arquivo : '') + ': ' + plural(d.linhas, 'linha', 'linhas');
    $('fa-lote-linhas').textContent = String(d.linhas);
    $('fa-lote-prontas').textContent = String(d.prontas);
    $('fa-lote-total').textContent = nf.reais(centavosDoTexto(d.total));
    $('fa-lote-problemas-n').textContent = String((d.problemas || []).length);
    $('fa-lote-empresas').innerHTML = (d.por_empresa || []).map(function (p) {
      return '<li>' + nf.esc(p.razao_social + ': ' + plural(p.notas, 'nota', 'notas') + ', ' + nf.reais(centavosDoTexto(p.total))) + '</li>';
    }).join('');
    var f = d.franquia || {};
    var semEnd = d.sem_endereco || [];
    var avisosLote = [];
    if (f.acima > 0) avisosLote.push('Franquia: com estas notas, o mês chega a ' + plural(f.no_mes + d.prontas, 'nota', 'notas') + ', ' + f.acima.toLocaleString('pt-BR') + ' acima das ' + f.limite.toLocaleString('pt-BR') + ' do seu plano. As notas saem normalmente.');
    if (d.competencias) avisosLote.push(d.competencias);
    if (semEnd.length) avisosLote.push('Sem endereço do cliente: ' + plural(semEnd.length, 'nota sai', 'notas saem') + ' sem o endereço' + (semEnd.length <= 10 ? ' (' + (semEnd.length === 1 ? 'linha ' : 'linhas ') + semEnd.join(', ') + ')' : '') + ', porque não achei o CNPJ na Receita agora. Para pôr o endereço, preencha as colunas tomador_* e envie de novo.');
    // CEP do cliente conferido nos Correios (E0240): ajustado pela rua, ou a conferir.
    (d.avisos_cep || []).forEach(function (a) { avisosLote.push(a); });
    nf.aviso($('fa-lote-franquia'), avisosLote.map(nf.esc).join('<br>'), 'info');
    var problemas = d.problemas || [];
    $('fa-lote-rolagem').hidden = problemas.length === 0;
    $('fa-lote-problemas').innerHTML = problemas.map(function (p) {
      return '<tr><td class="nf-num">' + nf.esc(String(p.linha)) + '</td><td>' + nf.esc(p.motivo) + '</td></tr>';
    }).join('');
    var aguardando = d.status === 'aguardando_confirmacao';
    $('fa-lote-acoes').hidden = !aguardando;
    $('fa-lote-confirmar').textContent = aguardando ? (d.prontas === 1 ? 'Emitir a nota pronta' : 'Emitir as ' + d.prontas.toLocaleString('pt-BR') + ' notas prontas') : '';
    $('fa-lote-validade').textContent = aguardando
      ? 'As linhas com problema ficam de fora. Esta leitura vale até ' + nf.dataBR(d.expira_em) + ' às ' + nf.horaBR(d.expira_em) + '.'
      : 'Nenhuma linha está pronta para emitir. Corrija a planilha e envie de novo.';
    $('fa-lote-resumo').hidden = false;
    $('fa-lote-resumo-titulo').focus();
  }
  function confirmarLote() {
    var lote = em.lote;
    if (!lote) return;
    var botao = $('fa-lote-confirmar');
    nf.ocupado(botao, true, 'Confirmando…');
    nf.app(EMISSAO, { acao: 'lote_confirmar', lote_id: lote.lote_id }).then(function (r) {
      nf.ocupado(botao, false);
      if (r.status === 401) return;
      $('fa-lote-resumo').hidden = true;
      em.lote = null;
      if (!r.ok) { nf.aviso($('fa-aviso-lote'), nf.esc(r.mensagem || GENERICO), 'erro'); return; }
      $('fa-lote-arquivo').value = '';
      ec.relCarregado = false;
      var d = r.dados, barradas = d.barradas || [];
      var partes = [];
      if (d.emitindo) partes.push('Confirmado: ' + plural(d.emitindo, 'nota', 'notas') + ' na fila da Sefin.');
      if (barradas.length) partes.push(plural(barradas.length, 'linha ficou', 'linhas ficaram') + ' de fora desde a leitura: ' + barradas.map(function (b) { return 'linha ' + b.linha + ' (' + b.motivo + ')'; }).join('; ') + '.');
      partes.push(d.emitindo
        ? 'Cada cliente com e-mail recebe a nota. Quando todas fecharem, o retorno de cada linha vai para o e-mail da conta.'
        : 'Nenhuma nota foi emitida. Corrija e envie a planilha de novo.');
      nf.aviso($('fa-aviso-lote'), nf.esc(partes.join(' ')) + (d.emitindo ? BOTAO_RELATORIOS : ''), d.emitindo ? 'ok' : 'erro');
    });
  }
  function descartarLote(id, botao, depois) {
    nf.ocupado(botao, true, 'Descartando…');
    nf.app(EMISSAO, { acao: 'lote_descartar', lote_id: id }).then(function (r) {
      nf.ocupado(botao, false);
      if (r.status === 401) return;
      if (r.ok) { depois(); return; }
      nf.aviso($('fa-aviso-lote'), nf.esc(r.mensagem || GENERICO), 'erro');
    });
  }

  $('fa-av-empresa').addEventListener('change', trocarEmpresaDaEmissao);
  $('fa-av-modelo').addEventListener('change', escolherModelo);
  $('fa-av-nome').addEventListener('input', sugerirNomeSalvo);
  $('fa-av-salvar-nome').addEventListener('input', function () { nomeSalvoEditado = true; });
  $('fa-av-salvar').addEventListener('change', atualizarSalvarCliente);
  $('fa-form-avulsa').addEventListener('submit', conferirAvulsa);
  $('fa-av-sem-tomador').addEventListener('change', function () { fecharResumoAvulsa(); atualizarSemTomador(); });
  $('fa-av-exterior').addEventListener('change', function () { fecharResumoAvulsa(); atualizarExterior(); });
  $('fa-av-info').addEventListener('input', contarInfoAvulsa);
  // Competência: nunca depois do mês de hoje (a Sefin recusa, E0015).
  (function () { var d = new Date(); $('fa-av-competencia').max = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();
  $('fa-av-local').addEventListener('focus', carregarMunicipios);
  $('fa-av-end-municipio').addEventListener('focus', carregarMunicipios);
  // O seletor de código é recriado a cada empresa ou modelo: a escuta fica no formulário.
  ['click', 'change', 'input'].forEach(function (tipo) {
    $('fa-form-avulsa').addEventListener(tipo, function (ev) { if (!ev.target.closest || !ev.target.closest('#fa-av-obra')) atualizarObraAvulsa(); });
  });
  $('fa-av-local').addEventListener('input', function () { if (!$('fa-av-resumo').hidden) fecharResumoAvulsa(); });
  $('fa-av-emitir').addEventListener('click', emitirAvulsa);
  $('fa-av-corrigir').addEventListener('click', function () { fecharResumoAvulsa(); $('fa-av-documento').focus(); });
  $('fa-av-corrigir-end').addEventListener('click', function () {
    var e = em.enderecoDoResumo || {};
    CAMPOS_DO_ENDERECO.forEach(function (k) { $('fa-av-end-' + k).value = e[k] || ''; });
    fecharResumoAvulsa();
    $('fa-av-end-cep').focus();
  });
  $('fa-rc-reemitir').addEventListener('click', reemitirComEndereco);
  $('fa-rc-fechar').addEventListener('click', fecharCorrecaoDaNota);
  $('fa-rc-municipio').addEventListener('focus', carregarMunicipios);
  $('fa-form-lote').addEventListener('submit', lerLote);
  $('fa-lote-confirmar').addEventListener('click', confirmarLote);
  $('fa-lote-descartar').addEventListener('click', function () {
    if (!em.lote) return;
    descartarLote(em.lote.lote_id, $('fa-lote-descartar'), function () {
      $('fa-lote-resumo').hidden = true;
      em.lote = null;
      nf.aviso($('fa-aviso-lote'), 'Planilha descartada. Nenhuma nota foi emitida.', 'ok');
    });
  });
  $('fa-aviso-lote').addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('button[data-descartar-lote]');
    if (!b) return;
    descartarLote(b.getAttribute('data-descartar-lote'), b, function () {
      nf.aviso($('fa-aviso-lote'), 'A planilha anterior foi descartada. Toque em “Ler a planilha” de novo.', 'ok');
    });
  });

  $('fa-abas').addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[role=tab]');
    if (b) mostrarAba(b.getAttribute('data-aba'));
  });
  $('fa-abas').addEventListener('keydown', function (ev) {
    var vis = ABAS.filter(abaDisponivel), i = vis.indexOf(ec.aba), n = null;
    if (ev.key === 'ArrowRight') n = vis[(i + 1) % vis.length];
    else if (ev.key === 'ArrowLeft') n = vis[(i + vis.length - 1) % vis.length];
    else if (ev.key === 'Home') n = vis[0];
    else if (ev.key === 'End') n = vis[vis.length - 1];
    if (n) { ev.preventDefault(); mostrarAba(n, { foco: true }); }
  });
  window.addEventListener('hashchange', function () {
    var a = abaDoHash();
    if (a && escritorio() && a !== ec.aba) mostrarAba(a, { hash: false });
  });
  $('fa-abrir-faixas').addEventListener('click', abrirFaixas);
  $('fa-faixas-lista').addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('button[data-faixa]');
    if (b && !b.disabled) perguntarFaixa(b.getAttribute('data-faixa'));
  });
  $('fa-faixa-nao').addEventListener('click', function () { $('fa-confirmar-faixa').hidden = true; ec.faixa = null; });
  $('fa-faixa-sim').addEventListener('click', trocarFaixa);
  $('fa-nfe-abrir').addEventListener('click', perguntarNfe);
  $('fa-nfe-nao').addEventListener('click', function () { $('fa-nfe-confirmar').hidden = true; });
  $('fa-nfe-sim').addEventListener('click', adicionarNfe);
  $('fa-painel').addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-ir-faixa]');
    if (b) irParaFaixas();
    var aba = ev.target.closest && ev.target.closest('[data-ir-aba]');
    if (aba && escritorio()) mostrarAba(aba.getAttribute('data-ir-aba'), { foco: true });
  });
  $('fa-abrir-adicionar').addEventListener('click', abrirAdicionar);
  $('fa-adicionar-cancelar').addEventListener('click', abrirAdicionar);
  $('fa-form-adicionar').addEventListener('submit', adicionarEmpresa);
  // Máscara de CNPJ e de CPF/CNPJ: digitado ou colado em qualquer formato (com espaço, tab, NBSP ou caractere invisível).
  nf.ligarDocumento($('fa-add-cnpj'), 'cnpj');
  nf.ligarDocumento($('fa-av-documento'), 'documento');
  $('fa-filtro-empresa').addEventListener('input', function () {
    ec.filtro = this.value;
    var x = escritorio();
    if (x) desenharLinhasEmpresas(x);
  });
  $('fa-empresas-linhas').addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('button[data-acao]');
    if (b) abrirAcao(b.getAttribute('data-acao'), b.getAttribute('data-tenant'), b);
  });
  // Botões da escolha que aparecem no aviso logo depois de adicionar uma empresa.
  $('fa-aviso-empresas').addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('button[data-acao]');
    if (b) abrirAcao(b.getAttribute('data-acao'), b.getAttribute('data-tenant'), b);
  });
  $('fa-empresa-acao').addEventListener('click', function (ev) {
    if (ev.target.closest && ev.target.closest('[data-fechar-acao]')) fecharAcao();
  });
  $('fa-form-emp-cert').addEventListener('submit', enviarCertEmpresa);
  $('fa-form-emp-fiscal').addEventListener('submit', salvarFiscalEmpresa);
  $('fa-desativar-sim').addEventListener('click', function () { if (ec.acao) ativarEmpresa(ec.acao.empresa, false, $('fa-desativar-sim')); });
  $('fa-notas-linhas').addEventListener('click', function (ev) {
    var c = ev.target.closest && ev.target.closest('button[data-corrigir-nota]');
    if (c) { abrirCorrecaoDaNota(c.getAttribute('data-corrigir-nota')); return; }
    var b = ev.target.closest && ev.target.closest('button[data-pdf],button[data-xml]');
    if (b) baixarDaNota(b);
  });

  /* ---------- ligações ---------- */
  $('fa-form-email').addEventListener('submit', pedirCodigo);
  $('fa-form-codigo').addEventListener('submit', entrar);
  $('fa-reenviar').addEventListener('click', function () { $('fa-email').value = st.email; pedirCodigo(); });
  $('fa-trocar-email').addEventListener('click', function () { telaLogin(); });
  $('fa-abrir-cartao').addEventListener('click', abrirCartao);
  $('fa-form-cartao').addEventListener('submit', trocarCartao);
  nf.ligarValidade($('fa-cc-validade'));
  $('fa-trocar-plano').addEventListener('click', trocarPlano);
  $('fa-form-cert').addEventListener('submit', enviarCertificado);
  $('fa-abrir-fiscal').addEventListener('click', abrirFiscal);
  $('fa-form-fiscal').addEventListener('submit', salvarFiscal);
  $('fa-cancelar').addEventListener('click', perguntarCancelamento);
  $('fa-cancelar-nao').addEventListener('click', function () { $('fa-confirmar-cancelar').hidden = true; $('fa-cancelar').hidden = false; });
  $('fa-cancelar-sim').addEventListener('click', cancelar);
  $('fa-apagar').addEventListener('click', function () { $('fa-confirmar-apagar').hidden = false; $('fa-apagar').hidden = true; $('fa-apagar-texto').value = ''; $('fa-apagar-sim').disabled = true; });
  $('fa-apagar-nao').addEventListener('click', function () { $('fa-confirmar-apagar').hidden = true; $('fa-apagar').hidden = false; });
  $('fa-apagar-texto').addEventListener('input', function () { $('fa-apagar-sim').disabled = $('fa-apagar-texto').value !== 'APAGAR'; });
  $('fa-apagar-sim').addEventListener('click', apagar);
  /* Outra conta pode entrar em seguida: as notas da anterior saem da tela. */
  function esquecerRelatorio() { ec.relCarregado = false; rel.invalidar(); }
  $('fa-sair').addEventListener('click', function () { nf.sessao.sair(); st.estado = null; esquecerRelatorio(); telaLogin(); });
  window.addEventListener('nofiscal:sessao-vencida', function () { esquecerRelatorio(); telaLogin('Sua sessão venceu. Entre de novo com o código no e-mail.', 'info'); });

  if (nf.sessao.ler()) carregar(); else telaLogin();
})();
