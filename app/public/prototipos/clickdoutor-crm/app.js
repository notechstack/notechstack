/* Click Doutor CRM · protótipo navegável (Pacote 2). Dados fictícios; nada é enviado. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var mil = function (v) { return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
  var brl = function (v) { var p = v.toFixed(2).split('.'); return 'R$ ' + mil(p[0]) + ',' + p[1]; };
  var iniciais = function (n) { var p = n.split(' '); return (p[0][0] + p[p.length - 1][0]).toUpperCase(); };

  /* ---------- dados de exemplo ---------- */
  var PRECO = 0.34; /* estimativa por mensagem de WhatsApp */
  var DEGRAUS = [50, 100, 200, 400, 800, 1600, 2000];
  var ESTAGIOS = ['Novo', 'Contatado', 'Respondeu', 'Em negociação', 'Matriculado', 'Perdido'];
  var COR = { 'Novo': '#39BFF2', 'Contatado': '#2A86D1', 'Respondeu': '#56D6CF', 'Em negociação': '#F2B33D', 'Matriculado': '#17A377', 'Perdido': '#B4C1CC' };
  var NUMEROS = [
    { id: 'A', fone: '(11) 95550-0141', uso: 'Graduação', cor: '#062A48', estado: 'aquecido', qualidade: 'Alta', dia: 21, etapa: 7, hoje: 0, mes: 800, prox: 'No teto da conta' },
    { id: 'B', fone: '(11) 95550-0162', uso: 'Pós e EAD', cor: '#39BFF2', estado: 'aquecendo', qualidade: 'Alta', dia: 9, etapa: 3, hoje: 200, mes: 600, prox: 'Sobe para 400 amanhã' },
    { id: 'C', fone: '(11) 95550-0187', uso: 'Vestibular', cor: '#D99B96', estado: 'pausado', qualidade: 'Baixa', dia: 6, etapa: 2, hoje: 0, mes: 100, prox: 'Volta quando a qualidade subir' },
    { id: 'D', fone: '(11) 95550-0193', uso: 'Bolsas', cor: '#56D6CF', estado: 'aquecendo', qualidade: 'Alta', dia: 2, etapa: 1, hoje: 0, mes: 50, prox: 'Sobe para 100 em 2 dias' }
  ];
  var RODIZIO = [
    { d: 'Seg', n: 'A' }, { d: 'Ter', n: 'B' }, { d: 'Qua', n: 'C', sub: 'A' }, { d: 'Qui', n: 'A' },
    { d: 'Sex', n: 'B', hoje: true }, { d: 'Sáb', n: 'A' }, { d: 'Dom', n: 'D' }
  ];
  var SEMANA = [['Sáb', 320, 'A'], ['Dom', 50, 'D'], ['Seg', 400, 'A'], ['Ter', 100, 'C'], ['Qua', 300, 'A'], ['Qui', 230, 'A'], ['Hoje', 200, 'B']];
  var CONTATOS = [
    ['Ana Beatriz Ramos', '(11) 98811-0204', 'Novo', 'Feira de Profissões', 'Enfermagem', 'A'],
    ['Bruno Teixeira', '(11) 97722-0318', 'Novo', 'Feira de Profissões', 'Direito', 'A'],
    ['Camila Duarte', '(19) 99633-0127', 'Contatado', 'Vestibular 2027', 'Psicologia', 'A'],
    ['Diego Nascimento', '(11) 96544-0455', 'Contatado', 'Vestibular 2027', 'Administração', 'B'],
    ['Eduarda Lima', '(11) 95455-0582', 'Respondeu', 'Vestibular 2027', 'Medicina Veterinária', 'B'],
    ['Felipe Andrade', '(13) 99366-0691', 'Respondeu', 'Indicação', 'Engenharia Civil', 'A'],
    ['Gabriela Moura', '(11) 98277-0733', 'Em negociação', 'Ex-alunos', 'Pós em Gestão Hospitalar', 'A'],
    ['Henrique Sales', '(11) 97188-0846', 'Em negociação', 'Indicação', 'Direito', 'B'],
    ['Isabela Freitas', '(15) 99699-0957', 'Matriculado', 'Vestibular 2027', 'Nutrição', 'C'],
    ['João Pedro Alves', '(11) 96511-0168', 'Matriculado', 'Feira de Profissões', 'Fisioterapia', 'D'],
    ['Karina Souza', '(11) 95422-0279', 'Perdido', 'Ex-alunos', 'Pós em Gestão Hospitalar', 'C'],
    ['Lucas Martins', '(12) 99333-0381', 'Novo', 'Bolsas 2027', 'Ciência da Computação', 'D']
  ].map(function (c, i) { return { id: i, nome: c[0], fone: c[1], estagio: c[2], origem: c[3], curso: c[4], n: c[5] }; });
  var TOTAIS = { 'Novo': 312, 'Contatado': 486, 'Respondeu': 143, 'Em negociação': 58, 'Matriculado': 27, 'Perdido': 91 };
  var CONVERSAS = [
    { id: 1, lead: 4, hora: '10:42', nova: true, aberta: true, falas: [
      ['eu', 'Oi, Eduarda! Aqui é a Marina, da central de matrículas. As inscrições do Vestibular 2027 vão até 15/12. Quer que eu te mande os detalhes de Medicina Veterinária?', '09:15'],
      ['ela', 'Oi! Quero sim. Tem bolsa pra quem fez o Enem?', '10:40'],
      ['ela', 'E as aulas são de manhã ou à noite?', '10:42']] },
    { id: 2, lead: 5, hora: '09:58', nova: true, aberta: true, falas: [
      ['eu', 'Oi, Felipe! Você pediu informações sobre Engenharia Civil. Posso te enviar a grade e os valores?', 'Ontem 16:20'],
      ['ele', 'Pode mandar. Consigo visitar o campus antes?', '09:58']] },
    { id: 5, lead: 2, hora: 'Qui', nova: false, aberta: true, falas: [
      ['eu', 'Oi, Camila! Abrimos o programa de bolsas 2027 para Psicologia. Quer saber como participar?', 'Qui 14:02'],
      ['ela', 'Quero! Como funciona?', 'Qui 15:10']] },
    { id: 3, lead: 6, hora: 'Ter', nova: false, aberta: false, falas: [
      ['eu', 'Oi, Gabriela! Segue o resumo da Pós em Gestão Hospitalar que conversamos.', 'Ter 14:02'],
      ['ela', 'Recebi, obrigada. Vou ver com meu gestor e te retorno.', 'Ter 14:31']] },
    { id: 4, lead: 7, hora: 'Seg', nova: false, aberta: false, falas: [
      ['ele', 'Qual o valor da mensalidade de Direito no noturno?', 'Seg 11:07'],
      ['eu', 'Te mandei a tabela por e-mail, Henrique. Qualquer dúvida é só chamar.', 'Seg 11:25']] }
  ];
  var CAMPANHAS = [
    { nome: 'Vestibular 2027 · últimos dias', canal: 'WhatsApp + e-mail', n: 'B', publico: 340, enviados: 200, respostas: 37, estado: 'fila', quando: 'Hoje, 09:00' },
    { nome: 'Bolsas 2027 · Psicologia', canal: 'WhatsApp', n: 'A', publico: 50, enviados: 50, respostas: 11, estado: 'ok', quando: 'Quinta, 14:00' },
    { nome: 'Feira de Profissões · agradecimento', canal: 'E-mail', n: null, publico: 612, enviados: 612, respostas: 48, estado: 'ok', quando: 'Quinta, 15:30' },
    { nome: 'Pós em Gestão Hospitalar · ex-alunos', canal: 'WhatsApp + e-mail', n: 'A', publico: 180, enviados: 180, respostas: 29, estado: 'ok', quando: 'Quinta, 09:00' },
    { nome: 'Vestibular 2027 · lembrete da prova', canal: 'WhatsApp', n: 'A', publico: 260, enviados: 0, respostas: 0, estado: 'agendado', quando: 'Sábado, 10:00' }
  ];
  var FILA = [
    ['Sábado, 05/12 · 09:00', 'A', 'Vestibular 2027 · últimos dias', 'restante de hoje', 140],
    ['Sábado, 05/12 · 10:00', 'A', 'Vestibular 2027 · lembrete da prova', 'agendado', 260]
  ];
  var MODELOS_WA = [
    { nome: 'vestibular_ultimos_dias', estado: 'ok', texto: 'Oi, {{nome}}! Aqui é a {{atendente}}, da central de matrículas. As inscrições do Vestibular 2027 vão até {{data}}. Quer que eu te mande os detalhes de {{curso}}?' },
    { nome: 'bolsas_2027', estado: 'ok', texto: 'Oi, {{nome}}! Abrimos o programa de bolsas 2027 para {{curso}}. Quer saber como participar?' },
    { nome: 'retomar_conversa', estado: 'ok', texto: 'Oi, {{nome}}! Ficou alguma dúvida sobre {{curso}}? Posso continuar te ajudando por aqui.' },
    { nome: 'convite_visita_campus', estado: 'analise', texto: 'Oi, {{nome}}! Que tal conhecer o campus? Temos visitas guiadas às {{horario}}. Posso reservar um horário para você?' },
    { nome: 'desconto_relampago', estado: 'erro', motivo: 'Reprovado pela Meta: linguagem de urgência e promessa de desconto sem condições claras. Reescreva sem “só hoje” e informe as regras.', texto: 'ÚLTIMA CHANCE!!! Só hoje: 70% de desconto na matrícula. Corre!' }
  ];
  var MODELOS_EMAIL = [
    { nome: 'Vestibular 2027 · detalhes do curso', assunto: '{{nome}}, tudo sobre {{curso}} no Vestibular 2027', texto: 'Grade do curso, turnos, valores, bolsas e o passo a passo da inscrição.' },
    { nome: 'Feira de Profissões · agradecimento', assunto: 'Foi bom te ver na Feira de Profissões', texto: 'Agradecimento pela visita, com link para falar com a central pelo WhatsApp.' },
    { nome: 'Pós-graduação · apresentação', assunto: 'Sua próxima etapa: {{curso}}', texto: 'Resumo da pós, corpo docente, duração e condições para ex-alunos.' }
  ];
  var SAIDAS = [
    ['(11) 94410-0522', 'Respondeu “SAIR” no WhatsApp', '02/12/2026'],
    ['(19) 98821-0340', 'Respondeu “parar” no WhatsApp', '30/11/2026'],
    ['marcos.v@exemplo.com', 'Clicou em “descadastrar” no e-mail', '27/11/2026'],
    ['(11) 97733-0915', 'Incluído manualmente', '21/11/2026']
  ];

  var estado = { tela: 'inicio', semNumeros: false, conversa: 1, filtroN: 'todos', visao: 'conversas', abaModelos: 'wa', clickY: 0, chatAberto: false };
  var ativos = function () { return estado.semNumeros ? [] : NUMEROS; };
  var num = function (id) { return NUMEROS.filter(function (n) { return n.id === id; })[0]; };
  var teto = function (n) { return n.estado === 'pausado' ? 0 : DEGRAUS[n.etapa - 1]; };
  var conv = function (id) { return CONVERSAS.filter(function (x) { return x.id === id; })[0]; };
  var convDoLead = function (id) { return CONVERSAS.filter(function (x) { return x.lead === id; })[0]; };

  /* ---------- peças ---------- */
  var IC = {
    inicio: 'M3 11l9-8 9 8M5 10v10h14V10', caixa: 'M4 5h16v11H9l-5 4z', contatos: 'M16 19v-1a4 4 0 00-8 0v1M12 11a3 3 0 100-6 3 3 0 000 6M20 19v-1a3 3 0 00-2-2.8M4 19v-1a3 3 0 012-2.8',
    disparos: 'M4 12l16-8-6 16-3-7z', numeros: 'M7 3h10v18H7zM11 18h2', modelos: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
    config: 'M12 15a3 3 0 100-6 3 3 0 000 6M4 12h2M18 12h2M12 4v2M12 18v2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4'
  };
  var MENU = [['inicio', 'Início'], ['caixa', 'Caixa de entrada'], ['contatos', 'Contatos'], ['disparos', 'Disparos'], ['numeros', 'Números'], ['modelos', 'Modelos'], ['config', 'Ajustes']];
  var icone = function (k) { return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + IC[k] + '"/></svg>'; };
  var chip = function (t, c) { return '<span class="chip ' + (c || '') + '">' + esc(t) + '</span>'; };
  var chipEstagio = function (e) { return '<span class="chip" style="background:' + COR[e] + '2E;color:var(--tinta);--pt:' + COR[e] + '">' + e + '</span>'; };
  var chipNumero = function (n) { return n.estado === 'pausado' ? chip('Pausado', 'erro') : n.estado === 'aquecendo' ? chip('Aquecendo', 'info') : chip('Aquecido', 'ok'); };
  var rampa = function (n, mini) {
    var s = ''; for (var i = 1; i <= 7; i++) s += '<i class="' + (i < n.etapa ? 'feito' : i === n.etapa ? (n.estado === 'aquecido' ? 'feito' : 'agora') : '') + '"></i>';
    return '<div class="rampa ' + (mini ? 'mini ' : '') + (n.estado === 'pausado' ? 'parada' : '') + '" aria-hidden="true">' + s + '</div>';
  };
  var pg = function (titulo, sub, acoes) { return '<div class="pg"><div><h1>' + titulo + '</h1>' + (sub ? '<p>' + sub + '</p>' : '') + '</div><div class="acoes">' + (acoes || '') + '</div></div>'; };
  var card = function (titulo, nota, acao, corpo, cls) {
    return '<section class="card ' + (cls || '') + '"><div class="card-cab"><div><h2>' + titulo + '</h2>' + (nota ? '<p>' + nota + '</p>' : '') + '</div>' + (acao || '') + '</div>' + corpo + '</section>';
  };
  var dados = function (l) {
    return '<div class="grade g4 par">' + l.map(function (d) { return '<div class="card dado ' + (d[4] || '') + '"><span class="rot"><i style="background:' + (d[3] || 'var(--azul)') + '"></i>' + d[0] + '</span><b>' + d[1] + '</b><span>' + d[2] + '</span></div>'; }).join('') + '</div>';
  };
  var semNumero = function () { return '<div class="recado"><div><strong>Nenhum número de WhatsApp conectado</strong>O CRM guarda contatos e Kanban, mas não envia nem recebe mensagens enquanto não houver um número.</div><button class="btn mini" data-ir="numeros">Conectar número</button></div>'; };

  /* ---------- telas: cada uma devolve [cabeçalho, corpo] ---------- */
  var T = {};

  T.inicio = function () {
    var ns = ativos(), on = ns.length > 0;
    var heroi = '<section class="card heroi"><span class="rot">Enviadas hoje · sexta, 4 de dezembro</span>' +
      '<div class="grande nf">' + (on ? '200' : '0') + ' <small>de ' + (on ? '200' : '0') + '</small></div><div class="trilho"><i style="width:' + (on ? 100 : 0) + '%"></i></div>' +
      '<span class="frase">' + (on ? 'Teto do dia atingido no (11) 95550-0162. 140 mensagens saem amanhã.' : 'Conecte um número de WhatsApp para começar a enviar.') + '</span>' +
      '<div class="trio"><div><b>' + (on ? 37 : 0) + '</b><span>respostas hoje</span></div><div><b>' + (on ? '19%' : '0%') + '</b><span>responderam</span></div><div><b>27</b><span>matrículas no mês</span></div></div></section>';
    var espera = card('Esperando você', on ? '2 conversas sem resposta' : 'Sem conversas', '<button class="btn mini" data-ir="caixa">Abrir caixa</button>', on ? CONVERSAS.filter(function (c) { return c.nova; }).map(function (c) {
      var l = CONTATOS[c.lead], u = c.falas[c.falas.length - 1];
      return '<div class="linha" data-conv="' + c.id + '" style="cursor:pointer"><i class="av" style="font-style:normal">' + iniciais(l.nome) + '</i><div><strong>' + esc(l.nome) + '</strong><span class="p suave" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(u[1]) + '</span></div><span class="p suave nf">' + c.hora + '</span></div>';
    }).join('') + '<div class="linha"><div><strong>(11) 95550-0187 está pausado</strong><span class="p suave">Saiu do rodízio por queda de qualidade.</span></div><button class="btn mini" data-ir="numeros">Ver</button></div>'
      : '<div class="card-corpo suave">As conversas aparecem aqui quando houver um número conectado.</div>');
    var total = 1117;
    var funil = card('Leads por estágio', '1.117 contatos na base', '<button class="btn mini" data-kanban>Abrir Kanban</button>', '<div class="card-corpo"><div class="funilbar">' + ESTAGIOS.map(function (e) { return '<i style="flex:' + TOTAIS[e] + ';background:' + COR[e] + '"></i>'; }).join('') + '</div>' +
      ESTAGIOS.map(function (e) { return '<div class="estagio"><i style="background:' + COR[e] + '"></i><span>' + e + '</span><b class="nf">' + TOTAIS[e] + '</b><small>' + Math.round(TOTAIS[e] / total * 100) + '%</small></div>'; }).join('') + '</div>');
    var max = 400;
    var semana = card('Envios dos últimos 7 dias', 'Cada dia um número diferente faz os disparos', '', '<div class="card-corpo">' + (on ? '<div class="barras">' + SEMANA.map(function (s) {
      return '<div><b class="nf">' + s[1] + '</b><i style="height:' + Math.round(s[1] / max * 100) + '%;background:' + num(s[2]).cor + '"></i><small>' + s[0] + '</small></div>';
    }).join('') + '</div><div class="legenda">' + NUMEROS.map(function (n) { return '<span class="nf"><i style="background:' + n.cor + '"></i>' + n.fone + '</span>'; }).join('') + '</div>' : '<p class="suave">Sem envios ainda.</p>') + '</div>');
    var nums = card('Números hoje', 'Teto e uso de cada número', '<button class="btn mini" data-ir="numeros">Ver números</button>', on ? ns.map(function (n) {
      return '<div class="linha"><div><strong class="nf">' + n.fone + '</strong><span class="p suave">' + (n.estado === 'pausado' ? 'Fora do rodízio' : n.hoje + ' de ' + mil(teto(n)) + ' hoje · ' + n.uso) + '</span></div>' + rampa(n, true) + chipNumero(n) + '</div>';
    }).join('') : '<div class="card-corpo suave">Nenhum número conectado.</div>');
    return [pg('Bom dia, Marina', 'O resumo da sua captação hoje.', '<button class="btn cor" data-ir="disparos">Novo disparo</button>'),
      (on ? '' : semNumero()) + '<div class="grade g21">' + heroi + espera + '</div><div class="grade g2">' + funil + semana + '</div><div class="bloco">' + nums + '</div>'];
  };

  /* Caixa de entrada: conversas e Kanban na mesma tela, com filtro por número */
  T.caixa = function () {
    var cabeca = pg('Caixa de entrada', 'Atenda e avance o lead de estágio no mesmo lugar.', '<button class="btn" data-janela="importar">Importar planilha</button>');
    if (!ativos().length) return [cabeca, '<section class="card vazio"><img src="icone.png" width="60" height="58" alt=""><h2>Nenhuma conversa ainda</h2><p>As conversas aparecem aqui assim que você conectar o primeiro número de WhatsApp.</p><button class="btn pri" data-ir="numeros">Conectar número</button></section>'];
    var f = estado.filtroN, k = estado.visao === 'kanban';
    var filtro = '<div class="card barra-filtro"><div class="pilulas"><button class="pilula ' + (f === 'todos' ? 'ativo' : '') + '" data-filtro="todos">Todos os números</button>' +
      NUMEROS.map(function (n) { return '<button class="pilula nf ' + (f === n.id ? 'ativo' : '') + '" data-filtro="' + n.id + '"><i class="' + (n.estado === 'pausado' ? 'erro' : n.estado === 'aquecendo' ? 'info' : '') + '"></i>' + n.fone + '</button>'; }).join('') + '</div>' +
      '<div class="seg"><button class="' + (k ? '' : 'ativo') + '" data-visao="conversas">Conversas<b>' + CONVERSAS.filter(function (c) { return f === 'todos' || CONTATOS[c.lead].n === f; }).length + '</b></button><button class="' + (k ? 'ativo' : '') + '" data-visao="kanban">Kanban</button></div></div>';
    return [cabeca, filtro + (k ? kanban() : conversas())];
  };
  function conversas() {
    var f = estado.filtroN;
    var lista = CONVERSAS.filter(function (c) { return f === 'todos' || CONTATOS[c.lead].n === f; });
    var atual = lista.filter(function (c) { return c.id === estado.conversa; })[0] || lista[0];
    var chat = '<p class="suave" style="padding:22px">Nenhuma conversa neste número.</p>';
    if (atual) {
      var l = CONTATOS[atual.lead];
      chat = '<div class="chat-topo"><button class="btn mini voltar" data-voltar>← Voltar</button><i class="av" style="font-style:normal">' + iniciais(l.nome) + '</i><div><strong>' + esc(l.nome) + '</strong><span class="p suave">' + esc(l.curso) + ' · pelo <span class="nf">' + num(l.n).fone + '</span></span></div>' + chip(atual.aberta ? 'Janela aberta' : 'Janela de 24 h vencida', atual.aberta ? 'ok' : 'alerta') + '</div>' +
        '<div class="etapas"><span class="rot">Estágio do lead · clique para mudar</span><div>' + ESTAGIOS.map(function (e) { return '<button class="' + (l.estagio === e ? 'ativo' : '') + '" data-estagio-lead="' + l.id + '" data-para="' + e + '">' + e + '</button>'; }).join('') + '</div></div>' +
        '<div class="falas">' + atual.falas.map(function (x) { return '<div class="fala ' + (x[0] === 'eu' ? 'eu' : '') + '">' + esc(x[1]) + '<time>' + x[2] + '</time></div>'; }).join('') + '</div>' +
        (atual.aberta
          ? '<form class="escrever" id="escrever"><input placeholder="Escreva sua resposta" aria-label="Mensagem"><button class="btn" type="button" data-janela="modelos">Modelos</button><button class="btn pri">Enviar</button></form>'
          : '<div class="travado"><div><strong>Janela de 24 h vencida.</strong> Faz mais de 24 horas que ' + esc(l.nome.split(' ')[0]) + ' escreveu. O WhatsApp só permite retomar a conversa com um modelo aprovado.</div><button class="btn pri" data-janela="modelos">Escolher modelo</button></div>');
    }
    return '<section class="card caixa ' + (estado.chatAberto ? 'aberta' : '') + '"><div class="lista">' + (lista.length ? lista.map(function (c) {
      var l = CONTATOS[c.lead], u = c.falas[c.falas.length - 1];
      return '<div class="conv ' + (c.nova ? 'nova ' : '') + (atual && c.id === atual.id ? 'ativo' : '') + '" data-conv="' + c.id + '"><i class="av" style="font-style:normal">' + iniciais(l.nome) + '</i><div><strong>' + esc(l.nome) + '<time>' + c.hora + '</time></strong><p>' + esc(u[1]) + '</p><small><span class="tag nf">' + num(l.n).fone + '</span><span class="tag">' + l.estagio + '</span>' + (c.aberta ? '' : '<span class="tag alerta">24 h vencida</span>') + '</small></div></div>';
    }).join('') : '<p class="suave" style="padding:18px">Nenhuma conversa neste número.</p>') + '</div><div class="chat">' + chat + '</div></section>';
  }
  function kanban() {
    var f = estado.filtroN;
    return '<div class="kanban">' + ESTAGIOS.map(function (e) {
      var l = CONTATOS.filter(function (c) { return c.estagio === e && (f === 'todos' || c.n === f); });
      return '<section class="coluna" data-estagio="' + e + '"><header><i style="background:' + COR[e] + '"></i><b>' + e + '</b><span class="nf">' + (f === 'todos' ? TOTAIS[e] : l.length) + '</span></header>' + l.map(function (c) {
        var cv = convDoLead(c.id);
        return '<article class="lead" draggable="true" data-id="' + c.id + '"><strong>' + esc(c.nome) + '</strong><span class="suave">' + esc(c.curso) + '</span><br><span class="fone nf">' + num(c.n).fone + '</span>' +
          '<footer><select aria-label="Mover ' + esc(c.nome) + ' para"><option value="">Mover para…</option>' + ESTAGIOS.filter(function (x) { return x !== e; }).map(function (x) { return '<option>' + x + '</option>'; }).join('') + '</select>' + (cv ? '<button data-conv="' + cv.id + '">Conversa</button>' : '') + '</footer></article>';
      }).join('') + '</section>';
    }).join('') + '</div><p class="p suave" style="margin-top:10px">Arraste o cartão para mudar o estágio, ou use “Mover para”. “Conversa” abre o atendimento do lead.</p>';
  }
  function mover(id, para) {
    var c = CONTATOS[id]; if (!c || c.estagio === para) return;
    TOTAIS[c.estagio]--; TOTAIS[para]++; c.estagio = para; desenhar();
    aviso(c.nome + ' agora está em “' + para + '”.');
  }

  T.contatos = function () {
    return [pg('Contatos', '1.117 contatos na base. Aqui aparecem 12 de exemplo.', '<button class="btn" data-janela="importar">Importar planilha</button><button class="btn pri" data-aviso="No sistema final, abre o cadastro de um contato.">Novo contato</button>'),
      card('Todos os contatos', '', '<div class="ferr"><input class="busca" id="busca" placeholder="Buscar por nome, telefone ou curso" aria-label="Buscar contato"><select class="filtro" id="filtroEstagio" aria-label="Estágio"><option value="">Todos os estágios</option>' + ESTAGIOS.map(function (e) { return '<option>' + e + '</option>'; }).join('') + '</select></div>',
        '<table><thead><tr><th>Contato</th><th class="esconde-m">Curso de interesse</th><th class="esconde-m">Origem</th><th class="esconde-m">Atendido pelo</th><th>Estágio</th></tr></thead><tbody id="linhas"></tbody></table>')];
  };
  function linhasContatos() {
    var q = ($('#busca').value || '').toLowerCase(), f = $('#filtroEstagio').value;
    var l = CONTATOS.filter(function (c) { return (!f || c.estagio === f) && (c.nome + c.fone + c.curso).toLowerCase().indexOf(q) > -1; });
    $('#linhas').innerHTML = l.length ? l.map(function (c) {
      return '<tr><td><strong>' + esc(c.nome) + '</strong><span class="p nf">' + c.fone + '</span></td><td class="esconde-m">' + esc(c.curso) + '</td><td class="esconde-m suave">' + esc(c.origem) + '</td><td class="esconde-m nf suave">' + num(c.n).fone + '</td><td>' + chipEstagio(c.estagio) + '</td></tr>';
    }).join('') : '<tr><td colspan="5" class="suave">Nenhum contato com esse filtro.</td></tr>';
  }

  T.disparos = function () {
    var on = ativos().length > 0;
    var cabeca = pg('Disparos', 'WhatsApp, e-mail ou os dois juntos, sempre dentro do teto de cada número.', '<button class="btn cor" ' + (on ? 'data-janela="disparo"' : 'disabled title="Conecte um número de WhatsApp primeiro"') + '>Novo disparo</button>');
    if (!on) return [cabeca, semNumero()];
    var resumo = dados([
      ['Enviadas hoje', '200 <small>de 200</small>', 'Teto do dia atingido', '#F6C66B', 'forte'],
      ['Na fila', '400', '140 de hoje + 260 agendadas', '#F2B33D'],
      ['Custo de hoje', brl(200 * PRECO), brl(PRECO) + ' por mensagem (estimativa)', '#56D6CF'],
      ['Custo em 30 dias', brl(1550 * PRECO), '1.550 mensagens', '#39BFF2']
    ]);
    var campanhas = card('Campanhas', 'Tudo que foi enviado e o que está agendado', '', '<table><thead><tr><th>Disparo</th><th class="esconde-m">Canal</th><th class="esconde-m">Enviado pelo</th><th>Enviadas</th><th class="esconde-m dir">Respostas</th><th class="esconde-m dir">Custo</th><th>Situação</th></tr></thead><tbody>' +
      CAMPANHAS.map(function (k) {
        var wa = k.canal !== 'E-mail';
        var s = k.estado === 'fila' ? chip('Na fila', 'alerta') : k.estado === 'agendado' ? chip('Agendado', 'info') : chip('Concluído', 'ok');
        return '<tr><td><strong>' + esc(k.nome) + '</strong><span class="p">' + k.quando + '</span></td><td class="esconde-m">' + k.canal + '</td><td class="esconde-m nf">' + (k.n ? num(k.n).fone : '—') + '</td>' +
          '<td class="nf"><strong>' + k.enviados + ' de ' + k.publico + '</strong>' + (k.estado === 'fila' ? '<span class="p">140 para amanhã</span>' : '') + '</td><td class="esconde-m dir nf">' + k.respostas + '</td><td class="esconde-m dir nf">' + (wa ? brl((k.enviados || k.publico) * PRECO) + (k.enviados ? '' : '<span class="p">previsto</span>') : '—') + '</td><td>' + s + '</td></tr>';
      }).join('') + '</tbody></table>');
    var fila = card('Fila dos próximos dias', 'O que não coube no teto de hoje sai sozinho, sem repetir quem já recebeu', chip('400 mensagens', 'alerta'), '<table><thead><tr><th>Quando</th><th>Sai pelo</th><th class="esconde-m">Disparo</th><th class="dir">Mensagens</th><th class="esconde-m dir">Custo previsto</th></tr></thead><tbody>' +
      FILA.map(function (x) { return '<tr><td><strong>' + x[0] + '</strong></td><td class="nf">' + num(x[1]).fone + '</td><td class="esconde-m"><strong>' + esc(x[2]) + '</strong><span class="p">' + x[3] + '</span></td><td class="dir nf"><strong>' + x[4] + '</strong></td><td class="esconde-m dir nf">' + brl(x[4] * PRECO) + '</td></tr>'; }).join('') + '</tbody></table>');
    return [cabeca, '<div class="recado"><div><strong>Teto do dia atingido: 140 ficam para amanhã</strong>“Vestibular 2027 · últimos dias” enviou 200 de 340 pelo (11) 95550-0162. O restante sai sábado às 09:00 pelo (11) 95550-0141.</div></div>' +
      resumo + '<div class="bloco">' + campanhas + '</div><div class="bloco">' + fila + '</div><div class="bloco">' + aquecimento(true) + '</div>'];
  };

  /* aquecimento: usado em Disparos (com explicação) e em Números */
  function aquecimento(comExplicacao) {
    var como = '<div class="como"><div><b>1</b><strong>Começa com 50 por dia</strong><p>Número novo só fala com 50 pessoas por dia nos três primeiros dias.</p></div>' +
      '<div><b>2</b><strong>Dobra a cada 3 dias</strong><p>50, 100, 200, 400, 800, 1.600 e 2.000. São 7 etapas em 21 dias, enquanto a qualidade estiver alta.</p></div>' +
      '<div><b>3</b><strong>Pausa antes do bloqueio</strong><p>Se a qualidade cair, o número sai do rodízio na hora e a etapa fica guardada até ele se recuperar.</p></div></div>';
    var tabela = '<table><thead><tr><th>Número</th><th>Etapa</th><th class="esconde-m">Dia</th><th class="dir">Teto de hoje</th><th class="esconde-m dir">Usado hoje</th><th class="esconde-m">Próximo passo</th><th class="esconde-m">Situação</th></tr></thead><tbody>' +
      NUMEROS.map(function (n) {
        return '<tr><td><strong class="nf">' + n.fone + '</strong><span class="p">' + n.uso + '</span></td><td>' + rampa(n, true) + '<span class="p" style="margin-top:5px">' + n.etapa + ' de 7' + (n.estado === 'pausado' ? ' · pausado' : '') + '</span></td><td class="esconde-m nf">' + n.dia + ' de 21</td>' +
          '<td class="dir nf"><strong>' + mil(teto(n)) + '</strong>' + (n.estado === 'pausado' ? '<span class="p">era ' + DEGRAUS[n.etapa - 1] + '</span>' : '') + '</td><td class="esconde-m dir nf">' + n.hoje + '</td><td class="esconde-m suave">' + n.prox + '</td><td class="esconde-m">' + chipNumero(n) + '</td></tr>';
      }).join('') + '</tbody></table>';
    return card('Aquecimento dos números', 'Cada número tem um teto diário que sobe por etapas. A fila de disparos respeita esse teto', '', (comExplicacao ? como : '') + tabela);
  }

  T.numeros = function () {
    var ns = ativos();
    var cabeca = pg('Números', 'O aquecimento de cada número, o custo e o rodízio da semana.', '<button class="btn cor" data-janela="numero">Cadastrar número</button>');
    if (!ns.length) return [cabeca, '<section class="card vazio"><img src="icone.png" width="60" height="58" alt=""><h2>Nenhum número conectado</h2><p>Conecte o primeiro número pela API oficial do WhatsApp. Ele começa com 50 mensagens por dia e o teto sobe sozinho enquanto a qualidade se mantém alta.</p><button class="btn pri" data-janela="numero">Conectar primeiro número</button></section>'];
    var total = ns.reduce(function (s, n) { return s + n.mes; }, 0);
    var resumo = dados([
      ['Conectados', ns.length + ' <small>de 5</small>', '1 pausado', '#39BFF2'],
      ['Limite da conta', '2.000', 'Pessoas por dia, entre todos', '#56D6CF'],
      ['Custo em 30 dias', brl(total * PRECO), mil(total) + ' mensagens', '#F6C66B', 'forte'],
      ['Por mensagem', brl(PRECO), 'Estimativa da tabela da Meta', '#F2B33D']
    ]);
    var cartoes = '<div class="grade g2">' + ns.map(function (n) {
      var p = n.estado === 'pausado';
      return '<article class="card numero ' + (p ? 'pausado' : '') + '"><header><div><span class="rot">' + n.uso + '</span><strong class="nf">' + n.fone + '</strong><p class="etapa">' + (n.estado === 'aquecido' ? 'Aquecimento concluído' : 'Etapa ' + n.etapa + ' de 7 · dia ' + n.dia + ' de 21' + (p ? ' · parado' : '')) + '</p></div>' + chipNumero(n) + '</header>' +
        '<div class="caixa-rampa">' + rampa(n) + '<div class="degraus">' + DEGRAUS.map(function (d, i) { return '<span class="' + (i + 1 === n.etapa ? 'agora' : '') + '">' + mil(d) + '</span>'; }).join('') + '</div></div>' +
        '<dl><div><dt>Teto de hoje</dt><dd>' + mil(teto(n)) + '<small>' + n.prox + '</small></dd></div><div><dt>Enviadas hoje</dt><dd>' + n.hoje + '<small>' + (teto(n) && n.hoje >= teto(n) ? 'Teto atingido' : 'de ' + mil(teto(n))) + '</small></dd></div><div><dt>Qualidade</dt><dd>' + n.qualidade + '<small>Segundo o WhatsApp</small></dd></div></dl>' +
        '<div class="custo"><span>Custo em 30 dias<br>' + mil(n.mes) + ' mensagens</span><b>' + brl(n.mes * PRECO) + '</b></div></article>';
    }).join('') + '<article class="card novo-numero" data-janela="numero"><div>+ Cadastrar número<br><span class="p">Resta 1 vaga de 5</span></div></article></div>';
    var rod = card('Rodízio da semana', 'Cada dia um número faz os disparos, para nenhum disparar vários dias seguidos', '<button class="btn mini" data-aviso="No sistema final, você escolhe o número de cada dia.">Editar rodízio</button>', '<div class="card-corpo"><div class="rodizio">' + RODIZIO.map(function (r) {
      var n = num(r.n), miolo = r.sub
        ? '<strong class="nf"><s>' + n.fone.slice(5) + '</s></strong><small>Pausado. Entra o</small><strong class="nf" style="margin-top:2px">' + num(r.sub).fone.slice(5) + '</strong>'
        : '<strong class="nf">' + n.fone.slice(5) + '</strong><small>' + n.uso + '<br>teto ' + mil(teto(n)) + '</small>';
      return '<div class="dia ' + (r.hoje ? 'hoje' : '') + '"><span class="rot">' + r.d + (r.hoje ? ' · hoje' : '') + '</span>' + miolo + '</div>';
    }).join('') + '</div></div>');
    return [cabeca, '<div class="recado erro"><div><strong>(11) 95550-0187 pausado por queda de qualidade</strong>O WhatsApp baixou a qualidade deste número depois de denúncias no disparo de terça. Ele saiu do rodízio e o (11) 95550-0141 assumiu a quarta-feira. A caixa de entrada dele continua funcionando.</div><button class="btn mini" data-aviso="No sistema final, mostra o que causou a queda e libera a volta quando a qualidade subir.">Ver motivo</button></div>' +
      resumo + cartoes + '<div class="bloco">' + rod + '</div><div class="bloco">' + aquecimento(false) + '</div>'];
  };

  T.modelos = function () {
    var wa = estado.abaModelos === 'wa';
    return [pg('Modelos', 'No WhatsApp, cada modelo precisa ser aprovado pela Meta antes de entrar em disparo.', '<button class="btn pri" data-aviso="No sistema final, abre o editor e envia o modelo para aprovação.">Novo modelo</button>'),
      '<div class="bloco"><div class="seg"><button class="' + (wa ? 'ativo' : '') + '" data-aba="wa">WhatsApp<b>' + MODELOS_WA.length + '</b></button><button class="' + (wa ? '' : 'ativo') + '" data-aba="email">E-mail<b>' + MODELOS_EMAIL.length + '</b></button></div></div>' +
      '<div class="grade g2">' + (wa ? MODELOS_WA.map(function (m) {
        var s = m.estado === 'ok' ? chip('Aprovado', 'ok') : m.estado === 'analise' ? chip('Em análise', 'alerta') : chip('Reprovado', 'erro');
        return card(m.nome, '', s, '<div class="card-corpo"><div class="bolha">' + esc(m.texto) + '</div>' + (m.motivo ? '<p class="motivo">' + esc(m.motivo) + '</p>' : '') + '</div>', 'modelo');
      }) : MODELOS_EMAIL.map(function (m) {
        return card(esc(m.nome), '', chip('Pronto', 'ok'), '<div class="card-corpo"><div class="bolha email"><strong>Assunto: ' + esc(m.assunto) + '</strong>\n' + esc(m.texto) + '</div></div>', 'modelo');
      })).join('') + '</div>'];
  };

  T.config = function () {
    var on = ativos().length;
    var conta = card('Conta', 'Seus dados de acesso', '', '<div class="card-corpo form"><label class="campo">Nome<input value="Marina Costa"></label><label class="campo">E-mail de acesso<input value="marina@exemplo.com"></label><label class="campo">Assinatura das mensagens<input value="Marina, da central de matrículas"></label><div><button class="btn pri" data-aviso="Alterações salvas (exemplo).">Salvar</button></div></div>');
    var integ = card('Integrações', 'Serviços ligados ao CRM', '', [
      ['WA', 'WhatsApp · API oficial', on ? '4 números na conta verificada' : 'Nenhum número conectado', on],
      ['@', 'Resend · e-mail', 'Envia pelo seu domínio', true],
      ['BD', 'Supabase · banco de dados', 'Contatos e conversas guardados na sua conta', true]
    ].map(function (i) { return '<div class="linha"><i class="av" style="font-style:normal">' + i[0] + '</i><div><strong>' + i[1] + '</strong><span class="p suave">' + i[2] + '</span></div>' + (i[3] ? chip('Conectado', 'ok') : chip('Pendente', 'alerta')) + '</div>'; }).join(''));
    var saidas = card('Quem pediu para sair', 'Nunca mais recebem disparo, nem por WhatsApp nem por e-mail. A lista é conferida antes de cada envio', '<button class="btn mini" data-aviso="No sistema final, você inclui um telefone ou e-mail na lista.">Incluir contato</button>',
      '<table><thead><tr><th>Contato</th><th class="esconde-m">Como saiu</th><th class="dir">Desde</th></tr></thead><tbody>' + SAIDAS.map(function (s) { return '<tr><td class="nf"><strong>' + s[0] + '</strong></td><td class="esconde-m suave">' + s[1] + '</td><td class="dir nf">' + s[2] + '</td></tr>'; }).join('') + '</tbody></table>');
    return [pg('Ajustes', 'Sua conta, as integrações e quem pediu para sair.'), '<div class="grade g2">' + conta + integ + '</div><div class="bloco">' + saidas + '</div>'];
  };

  /* ---------- janelas ---------- */
  var J = {};
  var passos = function (a, t) { var s = ''; for (var i = 1; i <= t; i++) s += '<i class="' + (i <= a ? 'feito' : '') + '"></i>'; return '<div class="passos">' + s + '</div>'; };
  var rodape = function (p, t, fim) { return '<footer><button class="btn" data-fechar>' + (p === 1 ? 'Cancelar' : 'Fechar') + '</button><span class="acoes">' + (p > 1 ? '<button class="btn" data-passo="' + (p - 1) + '">Voltar</button>' : '') + (p < t ? '<button class="btn pri" data-passo="' + (p + 1) + '">Continuar</button>' : '<button class="btn pri" data-fim="' + fim + '">Concluir</button>') + '</span></footer>'; };
  var janela = function (rot, titulo, p, t, corpo, fim) { return '<span class="rot">' + rot + '</span><h2>' + titulo + '</h2>' + (t ? passos(p, t) : '') + '<div class="corpo">' + corpo + '</div>' + fim; };

  J.importar = function () {
    return janela('Contatos', 'Importar planilha', 0, 0, '<div class="soltar"><strong>Arraste a planilha aqui</strong><br>.xlsx ou .csv com nome, telefone e, se tiver, e-mail e curso</div>' +
      '<label class="campo">Estágio inicial<select><option>Novo</option><option>Contatado</option></select></label><label class="campo">Origem<input value="Vestibular 2027"></label>' +
      '<div class="recado info"><div>Contato repetido não duplica: o CRM une pelo telefone. Quem pediu para sair continua fora dos disparos.</div></div>',
      '<footer><button class="btn" data-fechar>Cancelar</button><button class="btn pri" data-fim="Planilha importada (exemplo): 238 novos, 14 já existiam.">Importar</button></footer>');
  };
  J.modelos = function () {
    return janela('Caixa de entrada', 'Escolher modelo', 0, 0, MODELOS_WA.filter(function (m) { return m.estado === 'ok'; }).map(function (m, i) {
      return '<label class="opcao"><input type="radio" name="m" ' + (i === 2 ? 'checked' : '') + '><span><strong>' + m.nome + '</strong><span class="p suave">' + esc(m.texto) + '</span></span></label>';
    }).join(''), '<footer><button class="btn" data-fechar>Cancelar</button><button class="btn pri" data-fim="Modelo enviado (exemplo). A conversa reabre quando o contato responder.">Enviar modelo</button></footer>');
  };
  J.numero = function (p) {
    p = p || 1;
    var corpo = [
      '<label class="campo">Telefone com DDD<input value="(11) 95550-0210"></label><label class="campo">Para que você usa este número<input value="Ex-alunos"></label><div class="recado info"><div>O número precisa estar na sua conta empresarial da Meta e não pode estar em uso no aplicativo comum do WhatsApp.</div></div>',
      '<p>Enviamos um código de 6 dígitos por SMS para <strong>(11) 95550-0210</strong>.</p><label class="campo">Código de confirmação<input value="4 8 2 1 9 5"></label>',
      '<div class="resumo"><span>Dias 1 a 3</span><b>50 por dia</b><span>Dias 4 a 6</span><b>100 por dia</b><span>Dias 7 a 9</span><b>200 por dia</b><span>Dias 10 a 21</span><b>dobra a cada 3 dias, até 2.000</b></div><label class="opcao"><input type="checkbox" checked><span><strong>Pausar sozinho se a qualidade cair</strong><span class="p suave">Recomendado. Evita o bloqueio do número.</span></span></label>',
      '<label class="campo">Dia no rodízio<select><option>Sábado, dividindo com o (11) 95550-0141</option><option>Entrar como substituto, sem dia fixo</option></select></label><div class="recado info"><div>Enquanto aquece, o número só dispara até o teto do dia dele. O que passar disso vai para a fila.</div></div>'
    ][p - 1];
    return janela('Cadastrar número · ' + p + ' de 4', ['Qual é o número?', 'Confirme o código', 'Plano de aquecimento', 'Lugar no rodízio'][p - 1], p, 4, corpo, rodape(p, 4, 'Número cadastrado (exemplo). O aquecimento começa amanhã.'));
  };
  J.disparo = function (p) {
    p = p || 1;
    var corpo = [
      '<label class="campo">Nome do disparo<input value="Vestibular 2027 · segunda chamada"></label><label class="campo">Quem recebe<select><option>Origem: Vestibular 2027 (340)</option><option>Estágio: Contatado (486)</option><option>Estágio: Novo (312)</option></select></label><div class="recado info"><div>340 contatos. 6 foram retirados porque pediram para sair.</div></div>',
      '<label class="opcao"><input type="radio" name="c"><span><strong>Só WhatsApp</strong></span></label><label class="opcao"><input type="radio" name="c"><span><strong>Só e-mail</strong></span></label><label class="opcao"><input type="radio" name="c" checked><span><strong>WhatsApp e e-mail juntos</strong><span class="p suave">O e-mail sai junto com a mensagem, para quem tem e-mail cadastrado (291 de 340).</span></span></label>',
      '<label class="campo">Modelo de WhatsApp<select><option>vestibular_ultimos_dias</option><option>bolsas_2027</option><option>retomar_conversa</option></select></label><label class="campo">Modelo de e-mail<select><option>Vestibular 2027 · detalhes do curso</option><option>Pós-graduação · apresentação</option></select></label><p class="p suave">Só aparecem modelos aprovados.</p>',
      '<div class="recado"><div><strong>Teto do dia atingido</strong>Hoje é sexta e o rodízio usa o (11) 95550-0162, que já enviou as 200 de hoje. Nenhuma mensagem de WhatsApp sai agora.</div></div>' +
      '<div class="resumo"><span>E-mails, agora</span><b>291</b><span>WhatsApp, sábado pelo (11) 95550-0141</span><b>340</b><span>Custo previsto do WhatsApp</span><b>' + brl(340 * PRECO) + '</b></div>' +
      '<label class="opcao"><input type="checkbox" checked><span><strong>Colocar na fila e enviar amanhã</strong><span class="p suave">Ninguém recebe duas vezes.</span></span></label>'
    ][p - 1];
    return janela('Novo disparo · ' + p + ' de 4', ['Quem recebe?', 'Por onde enviar?', 'Qual mensagem?', 'Número e envio'][p - 1], p, 4, corpo, rodape(p, 4, 'Disparo colocado na fila (exemplo).'));
  };

  var janelaAtual = null;
  function abrir(nome, p) {
    janelaAtual = nome;
    var app = $('#app'), d = $('#dialogo');
    d.innerHTML = J[nome](p);
    $('#veu').hidden = false;
    if (!p) {
      var y = Math.max(0, estado.clickY - (app.getBoundingClientRect().top + window.scrollY) - 180);
      d.style.marginTop = Math.min(y, Math.max(0, app.offsetHeight - d.offsetHeight - 60)) + 'px';
    }
    if (d.scrollIntoView) d.scrollIntoView({ block: 'nearest' });
  }
  function fechar() { $('#veu').hidden = true; janelaAtual = null; }
  var relogio;
  function aviso(t) {
    var a = $('#aviso'); a.textContent = t; a.hidden = false;
    a.style.top = Math.max(70, estado.clickY - 70) + 'px';
    clearTimeout(relogio); relogio = setTimeout(function () { a.hidden = true; }, 3200);
  }

  /* ---------- desenho e eventos ---------- */
  function desenhar() {
    var on = ativos().length > 0;
    $('#menu').innerHTML = MENU.map(function (m) {
      return '<a href="#' + m[0] + '" data-ir="' + m[0] + '" class="' + (estado.tela === m[0] ? 'ativo' : '') + '">' + icone(m[0]) + '<span>' + m[1] + '</span>' + (m[0] === 'caixa' && on ? '<b>2</b>' : '') + '</a>';
    }).join('');
    $('#tetoMini').innerHTML = '<span class="rot">Teto de hoje</span><strong class="nf">' + (on ? '200' : '0') + ' <small>de ' + (on ? '200' : '0') + '</small></strong><div class="trilho" style="height:6px;border-radius:99px;background:rgba(255,255,255,.14);overflow:hidden"><i style="display:block;height:100%;width:' + (on ? 100 : 0) + '%;background:linear-gradient(90deg,#39BFF2,#56D6CF)"></i></div><span>' + (on ? '140 ficam para amanhã' : 'Nenhum número conectado') + '</span>';
    var t = T[estado.tela]();
    $('#cab').innerHTML = t[0];
    $('#conteudo').innerHTML = t[1].replace(/<table>/g, '<div class="rola"><table>').replace(/<\/table>/g, '</table></div>');
    if (estado.tela === 'contatos') linhasContatos();
  }
  function ir(t) {
    if (t === 'kanban') { t = 'caixa'; estado.visao = 'kanban'; }
    if (!T[t]) t = 'inicio';
    estado.tela = t; estado.chatAberto = false;
    $('#lat').classList.remove('aberto'); $('#hamb').setAttribute('aria-expanded', 'false');
    if (location.hash !== '#' + t) history.replaceState(null, '', '#' + t);
    fechar(); desenhar();
  }

  document.addEventListener('click', function (e) {
    estado.clickY = e.pageY;
    if (e.target === $('#veu')) return fechar();
    var a = e.target.closest('[data-ir],[data-janela],[data-aviso],[data-fechar],[data-passo],[data-fim],[data-filtro],[data-conv],[data-voltar],[data-aba],[data-visao],[data-kanban],[data-estagio-lead]');
    if (!a || a.disabled) return;
    var d = a.dataset;
    if (d.ir) { e.preventDefault(); if (d.ir === 'caixa') estado.visao = 'conversas'; ir(d.ir); window.scrollTo(0, 0); }
    else if (d.janela) abrir(d.janela);
    else if (d.aviso) aviso(d.aviso);
    else if ('fechar' in d) fechar();
    else if (d.passo) abrir(janelaAtual, +d.passo);
    else if (d.fim) { fechar(); aviso(d.fim); }
    else if (d.filtro) { estado.filtroN = d.filtro; estado.chatAberto = false; desenhar(); }
    else if (d.conv) { estado.conversa = +d.conv; estado.chatAberto = true; estado.visao = 'conversas'; estado.filtroN = 'todos'; conv(estado.conversa).nova = false; if (estado.tela !== 'caixa') { ir('caixa'); window.scrollTo(0, 0); } else desenhar(); }
    else if ('voltar' in d) { estado.chatAberto = false; desenhar(); }
    else if (d.aba) { estado.abaModelos = d.aba; desenhar(); }
    else if (d.visao) { estado.visao = d.visao; estado.chatAberto = false; desenhar(); }
    else if ('kanban' in d) { ir('kanban'); window.scrollTo(0, 0); }
    else if (d.estagioLead) mover(+d.estagioLead, d.para);
  });
  document.addEventListener('input', function (e) { if (e.target.id === 'busca') linhasContatos(); });
  document.addEventListener('change', function (e) {
    if (e.target.id === 'filtroEstagio') linhasContatos();
    else if (e.target.id === 'demo') { estado.semNumeros = e.target.value === 'sem'; desenhar(); }
    else if (e.target.closest('.lead') && e.target.value) mover(+e.target.closest('.lead').dataset.id, e.target.value);
  });
  document.addEventListener('submit', function (e) {
    if (e.target.id !== 'escrever') return;
    e.preventDefault();
    var t = $('input', e.target).value.trim(); if (!t) return;
    conv(estado.conversa).falas.push(['eu', t, 'agora']); desenhar();
  });
  document.addEventListener('dragstart', function (e) { var l = e.target.closest && e.target.closest('.lead'); if (l) e.dataTransfer.setData('text/plain', l.dataset.id); });
  document.addEventListener('dragover', function (e) { var c = e.target.closest && e.target.closest('.coluna'); if (c) { e.preventDefault(); $$('.coluna.sobre').forEach(function (x) { if (x !== c) x.classList.remove('sobre'); }); c.classList.add('sobre'); } });
  document.addEventListener('drop', function (e) { var c = e.target.closest && e.target.closest('.coluna'); if (c) { e.preventDefault(); mover(+e.dataTransfer.getData('text/plain'), c.dataset.estagio); } });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') fechar(); });
  $('#hamb').addEventListener('click', function () { this.setAttribute('aria-expanded', $('#lat').classList.toggle('aberto')); });
  window.addEventListener('hashchange', function () { ir(location.hash.slice(1)); });

  ir(location.hash.slice(1) || 'inicio');
})();
