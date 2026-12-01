/* Tabelas de notas do painel Minha conta (aba Relatórios = NFS-e, em conta.js; lista da aba NF-e, em nfe.js), sobre
   /v1/fiscal/relatorio (app/api/_lib/relatorio-notas.ts): busca, empresa, situação, período livre com atalhos,
   paginação, seleção por caixa e download em lote.
   O .zip vem do servidor EM PARTES (a função Vercel responde até 4,5 MB): este arquivo pede parte por parte, mostra o
   andamento e junta tudo num .zip só (juntarZips), sem biblioteca. Cada tela chama contaNotas.criar({...}) com o
   prefixo dos ids e a função que desenha a linha. */
(function () {
  'use strict';

  /* ---------- juntar as partes do .zip ----------
     Cada parte é um .zip completo (fflate, sem zip64 e sem "data descriptor"). O arquivo final reaproveita os bytes
     já comprimidos de cada entrada: regrava o cabeçalho local, soma os deslocamentos e escreve um diretório central
     novo. Nome repetido entre partes ganha "-2", "-3"… antes da extensão, para nada ser sobrescrito ao extrair.
     Devolve uma lista de Uint8Array (para new Blob(lista)), sem copiar os dados para um bloco só. */
  function juntarZips(partes) {
    var saida = [], central = [], usados = {}, posicao = 0, entradas = 0;
    var dec = new TextDecoder('utf-8'), enc = new TextEncoder();
    function por(bytes) { saida.push(bytes); posicao += bytes.length; }
    partes.forEach(function (zip) {
      var v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
      var fim = zip.length - 22;
      while (fim >= 0 && v.getUint32(fim, true) !== 0x06054b50) fim--;
      if (fim < 0) throw new Error('zip sem diretório');
      var quantas = v.getUint16(fim + 10, true), p = v.getUint32(fim + 16, true);
      for (var i = 0; i < quantas; i++) {
        if (v.getUint32(p, true) !== 0x02014b50) throw new Error('diretório do zip inválido');
        var flags = v.getUint16(p + 8, true) & ~8, comprimido = v.getUint32(p + 20, true);
        var nNome = v.getUint16(p + 28, true), nExtra = v.getUint16(p + 30, true), nComentario = v.getUint16(p + 32, true);
        var local = v.getUint32(p + 42, true);
        var nome = dec.decode(zip.subarray(p + 46, p + 46 + nNome));
        if (usados[nome]) {
          var m = /^(.*?)(\.[^./]*)?$/.exec(nome), k = 2;
          while (usados[m[1] + '-' + k + (m[2] || '')]) k++;
          nome = m[1] + '-' + k + (m[2] || '');
          flags |= 0x800; // nome em UTF-8
        }
        usados[nome] = true;
        var nomeBytes = enc.encode(nome);
        var dados = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        // Cabeçalho local novo: os mesmos campos do diretório central, sem extra.
        var cl = new Uint8Array(30 + nomeBytes.length), vl = new DataView(cl.buffer);
        vl.setUint32(0, 0x04034b50, true);
        vl.setUint16(4, v.getUint16(p + 6, true), true);
        vl.setUint16(6, flags, true);
        cl.set(zip.subarray(p + 10, p + 28), 8); // método, hora, data, crc e os dois tamanhos
        vl.setUint16(26, nomeBytes.length, true);
        cl.set(nomeBytes, 30);
        var cc = new Uint8Array(46 + nomeBytes.length), vc = new DataView(cc.buffer);
        cc.set(zip.subarray(p, p + 28), 0);
        vc.setUint16(8, flags, true);
        vc.setUint16(28, nomeBytes.length, true);
        cc.set(zip.subarray(p + 36, p + 42), 36); // atributos
        vc.setUint32(42, posicao, true);
        cc.set(nomeBytes, 46);
        central.push(cc);
        por(cl);
        por(zip.subarray(dados, dados + comprimido));
        entradas++;
        p += 46 + nNome + nExtra + nComentario;
      }
    });
    if (entradas > 65535 || posicao > 0xfffffffe) throw new Error('zip grande demais');
    var inicio = posicao, tamanho = 0;
    central.forEach(function (c) { tamanho += c.length; por(c); });
    var eocd = new Uint8Array(22), ve = new DataView(eocd.buffer);
    ve.setUint32(0, 0x06054b50, true);
    ve.setUint16(8, entradas, true);
    ve.setUint16(10, entradas, true);
    ve.setUint32(12, tamanho, true);
    ve.setUint32(16, inicio, true);
    por(eocd);
    return saida;
  }

  /* ---------- período (dias de São Paulo) ---------- */
  function hojeSP() {
    var p = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day;
  }
  function maisDias(dia, n) {
    var d = new Date(dia + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  var ATALHOS = [['hoje', 'Hoje'], ['7', 'Últimos 7 dias'], ['30', 'Últimos 30 dias'], ['mes', 'Este mês'], ['mes-passado', 'Mês passado']];
  function periodo(atalho, hoje) {
    hoje = hoje || hojeSP();
    if (atalho === 'hoje') return { de: hoje, ate: hoje };
    if (atalho === '7') return { de: maisDias(hoje, -6), ate: hoje };
    if (atalho === '30') return { de: maisDias(hoje, -29), ate: hoje };
    if (atalho === 'mes') return { de: hoje.slice(0, 8) + '01', ate: hoje };
    var fimPassado = maisDias(hoje.slice(0, 8) + '01', -1);
    return { de: fimPassado.slice(0, 8) + '01', ate: fimPassado };
  }
  function dataBR(dia) { return dia ? dia.slice(8, 10) + '/' + dia.slice(5, 7) + '/' + dia.slice(0, 4) : ''; }

  var ROTA = '/v1/fiscal/relatorio';
  var GENERICO = 'Não deu para concluir agora. Tente de novo em alguns minutos.';
  var IDS_POR_PEDIDO = 500;
  var PADRAO = '30';
  /* Notas por página: a escolha fica guardada no navegador e vale para as duas tabelas. */
  var POR_PAGINA = [10, 20, 50, 100], POR_PAGINA_PADRAO = 50, CHAVE_POR_PAGINA = 'nofiscal.notas.por_pagina';
  function porPaginaGuardado() {
    var n = POR_PAGINA_PADRAO;
    try { n = Number(window.localStorage.getItem(CHAVE_POR_PAGINA)) || n; } catch (e) { /* sem armazenamento: o padrão */ }
    return POR_PAGINA.indexOf(n) >= 0 ? n : POR_PAGINA_PADRAO;
  }

  function criar(o) {
    var nf = window.noFiscal;
    var P = o.prefixo;
    function $(sufixo) { return document.getElementById(P + '-' + sufixo); }
    var st = { carregado: false, pedido: 0, pagina: 1, dados: null, sel: {}, quantasSel: 0, baixando: false, atalho: PADRAO, espera: null, menu: null };
    var plural = function (n, um, muitos) { return n.toLocaleString('pt-BR') + ' ' + (n === 1 ? um : muitos); };

    /* ---------- barra de filtros, barra do lote e paginação ---------- */
    $('barra').innerHTML =
      '<form class="nf-filtros" id="' + P + '-form" novalidate>' +
      // Sempre à vista: a busca e dois botões. "Filtros" abre o período e os filtros; "Baixar tudo" baixa o que a
      // lista mostra, num clique (PDF e XML, só XML ou só PDF), sem precisar marcar nota nenhuma.
      '<div class="nf-filtros-topo">' +
      '<div class="nf-campo nf-filtro-busca"><label class="nf-so-leitor" for="' + P + '-busca">Buscar</label>' +
      '<input type="search" id="' + P + '-busca" maxlength="100" autocomplete="off" placeholder="' + nf.esc(o.placeholder) + '"></div>' +
      '<button type="button" class="nf-menu-btn" id="' + P + '-abrir-filtros" aria-expanded="false" aria-controls="' + P + '-painel-filtros">Filtros</button>' +
      '<button type="button" class="nf-menu-btn" id="' + P + '-abrir-lote" aria-expanded="false" aria-controls="' + P + '-lote">Baixar tudo</button>' +
      '</div>' +
      '<div class="nf-filtros-painel" id="' + P + '-painel-filtros" hidden>' +
      '<p class="nf-filtros-titulo">Período</p>' +
      '<div class="nf-atalhos" role="group" aria-label="Período">' +
      ATALHOS.map(function (a) { return '<button type="button" class="nf-chip" data-periodo="' + a[0] + '" aria-pressed="false">' + a[1] + '</button>'; }).join('') +
      '</div>' +
      '<div class="nf-campo nf-filtro-data"><label for="' + P + '-de">De</label><input type="date" id="' + P + '-de"></div>' +
      '<div class="nf-campo nf-filtro-data"><label for="' + P + '-ate">Até</label><input type="date" id="' + P + '-ate"></div>' +
      '<div class="nf-campo"><label for="' + P + '-empresa">Empresa</label><select id="' + P + '-empresa"><option value="">Todas as empresas</option></select></div>' +
      '<div class="nf-campo"><label for="' + P + '-situacao">Situação</label><select id="' + P + '-situacao"><option value="">Todas</option>' +
      o.situacoes.map(function (s) { return '<option value="' + s[0] + '">' + nf.esc(s[1]) + '</option>'; }).join('') + '</select></div>' +
      '</div>' +
      // O que a lista está mostrando, em uma linha (período, filtros ligados e quantas notas).
      '<div class="nf-filtros-linha"><p class="nf-filtros-resumo" id="' + P + '-resumo" aria-live="polite"></p>' +
      '<label class="nf-por-pagina">Exibir <select id="' + P + '-por-pagina" aria-label="Notas por página">' +
      POR_PAGINA.map(function (n) { return '<option value="' + n + '">' + n + ' por página</option>'; }).join('') + '</select></label></div>' +
      '<p class="nf-lote-progresso" id="' + P + '-progresso" role="status" hidden></p>' +
      '</form>';
    var FORMATOS = [['ambos', 'PDF e XML'], ['xml', 'Só XML'], ['pdf', 'Só PDF']];
    function botoesDeFormato(atributo) {
      return FORMATOS.map(function (f, i) {
        return '<button type="button" class="fi-btn ' + (i === 0 ? 'fi-btn--tinta' : 'fi-btn--borda') + ' nf-btn-mini" ' + atributo + '="' + f[0] + '">' + f[1] + '</button>';
      }).join('');
    }
    $('lote').innerHTML =
      '<p class="nf-lote-resumo" id="' + P + '-lote-texto"></p>' +
      '<div class="nf-lote-acoes">' + botoesDeFormato('data-baixar-tudo') + '</div>';
    // Só aparece com nota marcada na tabela: baixar as marcadas, logo acima das linhas.
    document.getElementById(o.rolagem).insertAdjacentHTML('beforebegin',
      '<div class="nf-selecao" id="' + P + '-selecao" hidden><span class="nf-selecao-texto" id="' + P + '-selecao-texto"></span>' +
      botoesDeFormato('data-baixar-sel') +
      '<button type="button" class="fi-link-btn" id="' + P + '-sel-limpar">Limpar</button></div>');
    $('paginas').innerHTML =
      '<button type="button" class="fi-btn fi-btn--borda nf-btn-mini" id="' + P + '-ant">Anterior</button>' +
      '<span id="' + P + '-pag-texto"></span>' +
      '<button type="button" class="fi-btn fi-btn--borda nf-btn-mini" id="' + P + '-prox">Próxima</button>';

    /* Os dois menus recolhidos: abrir um fecha o outro. */
    function abrirMenu(qual) {
      st.menu = st.menu === qual ? null : qual;
      desenharMenus();
    }
    function desenharMenus() {
      $('painel-filtros').hidden = st.menu !== 'filtros';
      $('lote').hidden = st.menu !== 'lote';
      $('abrir-filtros').setAttribute('aria-expanded', st.menu === 'filtros' ? 'true' : 'false');
      $('abrir-lote').setAttribute('aria-expanded', st.menu === 'lote' ? 'true' : 'false');
    }
    /* A linha de resumo diz o que a lista mostra, com os filtros fechados: período, filtros ligados e quantas notas. */
    function rotuloDosFiltros() {
      var de = $('de').value, ate = $('ate').value, nome = null;
      ATALHOS.forEach(function (a) { if (a[0] === st.atalho) nome = a[1]; });
      var partes = [nome || (de && ate ? (de === ate ? dataBR(de) : dataBR(de) + ' a ' + dataBR(ate)) : 'Período')];
      var emp = $('empresa'), sit = $('situacao');
      if (emp.value && emp.selectedIndex >= 0) partes.push(emp.options[emp.selectedIndex].textContent);
      if (sit.value && sit.selectedIndex >= 0) partes.push(sit.options[sit.selectedIndex].textContent);
      if (st.dados) partes.push(plural(st.dados.total, 'nota', 'notas'));
      $('resumo').textContent = partes.join(' · ');
    }
    function marcarAtalho() {
      Array.prototype.forEach.call($('form').querySelectorAll('[data-periodo]'), function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-periodo') === st.atalho ? 'true' : 'false');
      });
      rotuloDosFiltros();
    }
    function aplicarAtalho(a) {
      var p = periodo(a);
      st.atalho = a;
      $('de').value = p.de; $('ate').value = p.ate;
      marcarAtalho();
    }
    aplicarAtalho(PADRAO);
    $('por-pagina').value = String(porPaginaGuardado());

    function filtros() {
      var f = { tipo: o.tipo, de: $('de').value, ate: $('ate').value };
      var busca = $('busca').value.replace(/\s+/g, ' ').trim();
      if (busca) f.busca = busca;
      if ($('empresa').value) f.tenant_id = $('empresa').value;
      if ($('situacao').value) f.situacao = $('situacao').value;
      return f;
    }
    function aviso(texto, tipo) { nf.aviso(document.getElementById(o.aviso), texto, tipo); }
    function progresso(texto) { var p = $('progresso'); p.textContent = texto || ''; p.hidden = !texto; }

    /* ---------- seleção ---------- */
    function limparSelecao() { st.sel = {}; st.quantasSel = 0; }
    function marcar(id, sim) {
      if (sim && !st.sel[id]) { st.sel[id] = true; st.quantasSel++; }
      if (!sim && st.sel[id]) { delete st.sel[id]; st.quantasSel--; }
    }
    function caixasDaPagina() { return document.getElementById(o.corpo).querySelectorAll('input[data-sel]:not([disabled])'); }
    function desenharSelecao() {
      var d = st.dados || { total: 0, com_arquivo: 0 };
      var caixas = caixasDaPagina(), marcadas = 0;
      Array.prototype.forEach.call(caixas, function (c) { c.checked = !!st.sel[c.getAttribute('data-sel')]; if (c.checked) marcadas++; });
      var todas = $('todas');
      todas.disabled = caixas.length === 0;
      todas.checked = caixas.length > 0 && marcadas === caixas.length;
      todas.indeterminate = marcadas > 0 && marcadas < caixas.length;
      // "Baixar tudo": as notas que a lista mostra (todas as páginas), em um .zip.
      $('abrir-lote').disabled = d.com_arquivo === 0;
      $('lote-texto').textContent = d.com_arquivo
        ? 'Baixar ' + (d.com_arquivo === 1 ? 'a nota' : 'as ' + d.com_arquivo.toLocaleString('pt-BR') + ' notas') + ' desta lista em um .zip, com uma pasta por CNPJ:'
        : 'Nenhuma nota desta lista tem arquivo para baixar.';
      // Notas marcadas: a faixa aparece acima da tabela.
      $('selecao').hidden = st.quantasSel === 0;
      $('selecao-texto').textContent = plural(st.quantasSel, 'nota marcada', 'notas marcadas') + '. Baixar em .zip:';
      Array.prototype.forEach.call(document.querySelectorAll('#' + P + '-lote [data-baixar-tudo], #' + P + '-selecao [data-baixar-sel]'), function (b) {
        b.disabled = st.baixando || (b.hasAttribute('data-baixar-tudo') && d.com_arquivo === 0);
      });
    }
    /* A célula fixa da linha: caixa de seleção e os botões de baixar. */
    function celulaAcoes(id, temArquivo, rotulo, botoes) {
      return '<td class="nf-col-acoes"><div class="nf-col-acoes-dentro">' +
        '<input type="checkbox" data-sel="' + nf.esc(id) + '"' + (temArquivo ? '' : ' disabled') + (st.sel[id] ? ' checked' : '') +
        ' aria-label="' + nf.esc('Selecionar ' + rotulo) + '">' + (botoes || '<span class="nf-sem-arquivo">sem arquivo</span>') + '</div></td>';
    }

    /* ---------- lista ---------- */
    function desenhar(d) {
      st.dados = d;
      var notas = Array.isArray(d.notas) ? d.notas : [];
      var vazio = document.getElementById(o.vazio);
      var f = filtros();
      vazio.textContent = 'Nenhuma nota ' + (f.de === f.ate ? 'em ' + dataBR(f.de) : 'de ' + dataBR(f.de) + ' a ' + dataBR(f.ate)) +
        (f.busca || f.tenant_id || f.situacao ? ' com este filtro' : '');
      vazio.hidden = notas.length > 0;
      document.getElementById(o.rolagem).hidden = notas.length === 0;
      document.getElementById(o.corpo).innerHTML = notas.map(function (n) { return o.linha(n, celulaAcoes); }).join('');
      var paginas = Math.max(1, Math.ceil(d.total / d.por_pagina));
      $('paginas').hidden = paginas <= 1;
      $('pag-texto').textContent = d.total
        ? ((d.pagina - 1) * d.por_pagina + 1).toLocaleString('pt-BR') + '–' + ((d.pagina - 1) * d.por_pagina + notas.length).toLocaleString('pt-BR') + ' de ' + d.total.toLocaleString('pt-BR')
        : '';
      $('ant').disabled = d.pagina <= 1;
      $('prox').disabled = d.pagina >= paginas;
      rotuloDosFiltros();
      desenharSelecao();
      if (o.aoDesenhar) o.aoDesenhar(d);
    }
    /* `manter`: troca de página ou "Atualizar" (a seleção fica); filtro novo começa na página 1 sem seleção. */
    function carregar(manter) {
      st.carregado = true;
      if (!manter) { st.pagina = 1; limparSelecao(); }
      var f = filtros();
      if (!f.de || !f.ate) { aviso('Escolha a data inicial e a final do período.', 'erro'); return Promise.resolve(); }
      if (f.de > f.ate) { aviso('A data inicial é depois da final.', 'erro'); return Promise.resolve(); }
      f.acao = 'listar'; f.pagina = st.pagina; f.por_pagina = Number($('por-pagina').value) || POR_PAGINA_PADRAO;
      var pedido = ++st.pedido;
      aviso('');
      document.getElementById(o.rolagem).setAttribute('aria-busy', 'true');
      return nf.app(ROTA, f).then(function (r) {
        if (pedido !== st.pedido) return; // chegou depois de outro filtro
        document.getElementById(o.rolagem).removeAttribute('aria-busy');
        if (r.ok) { desenhar(r.dados); return; }
        if (r.status === 401) return;
        aviso(nf.esc(r.mensagem || GENERICO), 'erro');
      });
    }

    /* ---------- download em lote ---------- */
    function bytesDe(blob) {
      if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer().then(function (b) { return new Uint8Array(b); });
      return new Promise(function (ok, falha) {
        var l = new FileReader();
        l.onload = function () { ok(new Uint8Array(l.result)); };
        l.onerror = function () { falha(l.error); };
        l.readAsArrayBuffer(blob);
      });
    }
    function ocupar(sim) {
      st.baixando = sim;
      if (!sim) progresso('');
      desenharSelecao();
    }
    function idsDoFiltro() {
      var f = filtros();
      f.acao = 'ids';
      return nf.app(ROTA, f).then(function (r) {
        if (!r.ok) { if (r.status !== 401) aviso(nf.esc(r.mensagem || GENERICO), 'erro'); return null; }
        if (r.dados.acima_do_limite) {
          aviso('Este filtro tem mais de ' + Number(r.dados.limite).toLocaleString('pt-BR') + ' notas com arquivo. Diminua o período ou escolha uma empresa para baixar em lote.', 'erro');
          return null;
        }
        return r.dados.ids || [];
      });
    }
    function baixar(ids, conteudo) {
      if (st.baixando) return Promise.resolve();
      if (!ids.length) { aviso('Nenhuma nota com arquivo para baixar neste filtro.', 'erro'); return Promise.resolve(); }
      var f = filtros();
      var partes = [], feitas = 0, notas = 0, falhas = 0, total = ids.length;
      ocupar(true);
      aviso('');
      function terminar() {
        ocupar(false);
        if (!partes.length) { aviso('Nenhuma das notas escolhidas tem arquivo para baixar.', 'erro'); return; }
        var nome = 'notas-' + o.tipo + '-' + (f.de === f.ate ? f.de : f.de + '_a_' + f.ate) + '.zip';
        var blob;
        try { blob = new Blob(partes.length === 1 ? [partes[0]] : juntarZips(partes), { type: 'application/zip' }); }
        catch (e) { aviso('Não deu para montar o .zip. Tente com menos notas.', 'erro'); return; }
        nf.baixarArquivo(blob, nome);
        aviso(nf.esc(plural(notas, 'nota', 'notas') + ' em ' + nome + '.' +
          (falhas ? ' ' + plural(falhas, 'PDF não pôde ser gerado', 'PDFs não puderam ser gerados') + (conteudo === 'ambos' ? '; o XML dessas notas está no .zip.' : '.') : '')), 'ok');
      }
      function passo(resto) {
        if (!resto.length) return terminar();
        progresso('Preparando o .zip: ' + feitas.toLocaleString('pt-BR') + ' de ' + total.toLocaleString('pt-BR') + ' notas…');
        return nf.appArquivo(ROTA, null, { acao: 'lote', tipo: o.tipo, conteudo: conteudo, ids: resto.slice(0, IDS_POR_PEDIDO) }).then(function (r) {
          // 404 no fim (as notas que sobraram deixaram de existir): entrega o que já veio.
          if (!r.ok && r.status === 404 && partes.length) return terminar();
          if (!r.ok) {
            ocupar(false);
            if (r.status !== 401) aviso(r.status === 404 ? 'Nenhuma das notas escolhidas tem arquivo para baixar.' : nf.esc(r.mensagem || GENERICO), 'erro');
            return;
          }
          var consumidos = Number(r.cabecalho('x-lote-consumidos'));
          if (!(consumidos > 0)) { ocupar(false); aviso(GENERICO, 'erro'); return; }
          notas += Number(r.cabecalho('x-lote-notas')) || 0;
          falhas += Number(r.cabecalho('x-lote-falhas')) || 0;
          feitas += consumidos;
          var seguir = function () { return passo(resto.slice(consumidos)); };
          if (r.status === 204 || !r.blob || !r.blob.size) return seguir();
          return bytesDe(r.blob).then(function (b) { partes.push(b); return seguir(); });
        });
      }
      return passo(ids).catch(function () { ocupar(false); aviso(GENERICO, 'erro'); });
    }

    /* ---------- eventos ---------- */
    $('form').addEventListener('submit', function (ev) { ev.preventDefault(); clearTimeout(st.espera); carregar(); });
    $('busca').addEventListener('input', function () {
      clearTimeout(st.espera);
      st.espera = setTimeout(carregar, 350);
    });
    ['empresa', 'situacao'].forEach(function (c) { $(c).addEventListener('change', function () { rotuloDosFiltros(); carregar(); }); });
    // Outra quantidade por página: volta à primeira página, com a mesma seleção.
    $('por-pagina').addEventListener('change', function () {
      try { window.localStorage.setItem(CHAVE_POR_PAGINA, $('por-pagina').value); } catch (e) { /* sem armazenamento */ }
      st.pagina = 1;
      carregar(true);
    });
    $('abrir-filtros').addEventListener('click', function () { abrirMenu('filtros'); });
    $('abrir-lote').addEventListener('click', function () { abrirMenu('lote'); });
    ['de', 'ate'].forEach(function (c) {
      $(c).addEventListener('change', function () { st.atalho = null; marcarAtalho(); carregar(); });
    });
    $('form').addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-periodo]');
      if (!b) return;
      aplicarAtalho(b.getAttribute('data-periodo'));
      carregar();
    });
    $('ant').addEventListener('click', function () { if (st.pagina > 1) { st.pagina--; carregar(true); } });
    $('prox').addEventListener('click', function () { st.pagina++; carregar(true); });
    document.getElementById(o.corpo).addEventListener('change', function (ev) {
      var c = ev.target;
      if (!c || !c.getAttribute || !c.getAttribute('data-sel')) return;
      if (c.disabled) { c.checked = false; return; } // nota sem arquivo não entra na seleção
      marcar(c.getAttribute('data-sel'), c.checked);
      desenharSelecao();
    });
    $('todas').addEventListener('change', function () {
      var sim = $('todas').checked;
      Array.prototype.forEach.call(caixasDaPagina(), function (c) { marcar(c.getAttribute('data-sel'), sim); });
      desenharSelecao();
    });
    $('sel-limpar').addEventListener('click', function () { limparSelecao(); desenharSelecao(); });
    $('selecao').addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-baixar-sel]');
      if (b) baixar(Object.keys(st.sel), b.getAttribute('data-baixar-sel'));
    });
    $('lote').addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-baixar-tudo]');
      if (!b || st.baixando) return;
      var conteudo = b.getAttribute('data-baixar-tudo');
      st.menu = null; desenharMenus();
      progresso('Conferindo as notas da lista…');
      idsDoFiltro().then(function (ids) { progresso(''); if (ids) return baixar(ids, conteudo); });
    });

    return {
      carregado: function () { return st.carregado; },
      carregar: function () { return carregar(); },
      /* A mesma página e a mesma seleção (Atualizar, nota nova na fila). */
      atualizar: function () { return carregar(true); },
      /* Empresas do seletor: [{tenant_id, nome}]. Mantém a escolhida se ela ainda existir. */
      empresas: function (lista) {
        var sel = $('empresa'), antes = sel.value;
        sel.innerHTML = '<option value="">Todas as empresas</option>' + lista.map(function (e) {
          return '<option value="' + nf.esc(e.tenant_id) + '">' + nf.esc(e.nome) + '</option>';
        }).join('');
        sel.value = lista.some(function (e) { return e.tenant_id === antes; }) ? antes : '';
        rotuloDosFiltros();
      },
      /* Outra conta entrou: volta ao estado inicial, sem as notas de antes. */
      invalidar: function () {
        st.carregado = false; st.dados = null; st.pedido++; st.pagina = 1;
        limparSelecao();
        $('busca').value = ''; $('situacao').value = ''; $('empresa').innerHTML = '<option value="">Todas as empresas</option>';
        aplicarAtalho(PADRAO);
        document.getElementById(o.corpo).innerHTML = '';
        document.getElementById(o.rolagem).hidden = true;
        document.getElementById(o.vazio).hidden = true;
        $('paginas').hidden = true; st.menu = null; desenharMenus(); desenharSelecao();
        progresso('');
      }
    };
  }

  window.contaNotas = { criar: criar, juntarZips: juntarZips, periodo: periodo };
})();
