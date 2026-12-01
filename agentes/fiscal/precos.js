/* nó.fiscal: tabela de preços dos planos, a mesma para a LP (fiscal.js) e o cadastro (comecar.js).
   Modelo por volume (Lucca, 23/11/2026): o Escritório vende documentos por mês, com empresas ilimitadas, e o cliente
   marca o que emite. O primeiro tipo de nota (NFS-e ou NF-e) vem no preço do plano; o outro tipo e o Guias são módulos:
   +R$ 197 cada, os dois juntos +R$ 297. Inicial e Pro emitem só NFS-e (a NF-e só existe no painel do Escritório).
   Como o servidor cobra (supabase/functions/assinatura-fiscal/core.ts):
   - o segundo tipo de nota entra no próprio plano da assinatura; no anual, leva o desconto da faixa junto;
   - o Guias é uma segunda assinatura, sempre mensal (assinatura-fiscal-guias): no anual ele fica fora do total do ano e
     aparece à parte, por mês.
   Desde 01/12/2026 (Lucca): preço cheio desta tabela e 7 dias grátis em todos os planos.
   Ciclos: mensal, semestral (6 meses de uma vez: Inicial 10% OFF, Pro 15%, Escritório 20%; `offSemestral`) e anual
   (12 meses de uma vez, com o `off` da faixa). No semestral e no anual o Guias fica à parte, por mês, como no anual.
   Códigos: os mesmos do servidor. As faixas de 500, 2.000 e 5.000 documentos guardam os códigos de quando a faixa era
   por empresas (escritorio_5/20/50); as de 1.000 e 10.000 nasceram com o volume no código. Os apelidos
   (escritorio_500/2000/5000) só existem para links: sempre viram o código do servidor. */
(function () {
  'use strict';
  var FAIXAS = {
    escritorio_5: { notas: 500, centavos: 29700, off: 25, offSemestral: 20 },
    escritorio_1000: { notas: 1000, centavos: 49700, off: 25, offSemestral: 20 },
    escritorio_20: { notas: 2000, centavos: 79700, off: 30, offSemestral: 20 },
    escritorio_50: { notas: 5000, centavos: 149700, off: 45, offSemestral: 20 },
    escritorio_10000: { notas: 10000, centavos: 249700, off: 45, offSemestral: 20 }
  };
  var ORDEM = ['escritorio_5', 'escritorio_1000', 'escritorio_20', 'escritorio_50', 'escritorio_10000'];
  var APELIDOS = { escritorio_500: 'escritorio_5', escritorio_2000: 'escritorio_20', escritorio_5000: 'escritorio_50' };
  var INDIVIDUAIS = {
    inicial: { nome: 'Inicial', notas: 20, centavos: 4900, off: 20, offSemestral: 10 },
    pro: { nome: 'Pro', notas: 100, centavos: 12900, off: 20, offSemestral: 15 }
  };
  var MODULO = 19700;         // o segundo tipo de nota ou o Guias
  var MODULOS_JUNTOS = 29700; // os dois módulos juntos (R$ 97 a menos, descontados no Guias)
  var NOMES = { nfse: 'NFS-e', nfe: 'NF-e', guias: 'Guias' };
  /** Ciclos de cobrança: meses cobrados de uma vez e como a página fala deles. */
  var CICLOS = {
    mensal: { meses: 1, nome: 'mensal', periodo: 'mês' },
    semestral: { meses: 6, nome: 'semestral', periodo: 'semestre' },
    anual: { meses: 12, nome: 'anual', periodo: 'ano' }
  };
  function ciclo(valor) { return valor === 'semestral' || valor === 'anual' ? valor : 'mensal'; }

  /** Código do servidor da faixa (aceita os apelidos dos links), ou null fora do Escritório. */
  function faixa(codigo) {
    var c = APELIDOS[codigo] || codigo;
    return Object.prototype.hasOwnProperty.call(FAIXAS, c) ? c : null;
  }
  function ehEscritorio(codigo) { return !!faixa(codigo); }

  /** Normaliza a escolha: pelo menos um tipo de nota; NF-e e Guias só no Escritório. */
  function escolha(codigo, notas, guias) {
    if (!ehEscritorio(codigo)) return { notas: ['nfse'], guias: false };
    var n = ['nfse', 'nfe'].filter(function (t) { return (notas || []).indexOf(t) >= 0; });
    if (!n.length) n = ['nfse'];
    return { notas: n, guias: !!guias };
  }

  /**
   * Preço de um plano com a escolha de módulos.
   * mensal: o que sai por mês no ciclo mensal (plano + módulos − desconto dos dois juntos), sem cupom.
   * total: o que a assinatura principal cobra por ciclo. No mensal é `mensal`; no semestral e no anual são os 6 ou 12
   *   meses do plano com o segundo tipo de nota e o desconto do ciclo, SEM o Guias.
   * off: o desconto do ciclo escolhido (no mensal, o do anual, que a página mostra como chamada).
   * porMesNoAnual: no semestral e no anual, o total dividido pelos meses (null no mensal).
   * guiasAParte: no semestral e no anual, o Guias por mês, cobrado em outra assinatura (0 no mensal ou sem Guias).
   */
  function calcular(codigo, opcoes) {
    opcoes = opcoes || {};
    var esc = faixa(codigo);
    var p = esc ? FAIXAS[esc] : INDIVIDUAIS[codigo] || INDIVIDUAIS.inicial;
    var e = escolha(codigo, opcoes.notas, opcoes.guias);
    var cic = ciclo(opcoes.ciclo);
    var meses = CICLOS[cic].meses;
    var anual = cic !== 'mensal'; // semestral ou anual: período cobrado de uma vez, com desconto
    var off = cic === 'semestral' ? p.offSemestral : p.off;
    var base = p.centavos;
    var duasNotas = e.notas.length === 2;
    var juntos = duasNotas && e.guias;
    var guias = e.guias ? MODULO - (juntos ? 2 * MODULO - MODULOS_JUNTOS : 0) : 0; // R$ 197, ou R$ 100 com a NF-e
    var modulos = [];
    if (duasNotas) modulos.push({ tipo: 'nfe', nome: NOMES.nfe, centavos: MODULO });
    if (e.guias) modulos.push({ tipo: 'guias', nome: NOMES.guias, centavos: MODULO });
    var economia = juntos ? 2 * MODULO - MODULOS_JUNTOS : 0;
    var mensal = base + (duasNotas ? MODULO : 0) + guias;
    var planoComNota = p.centavos + (duasNotas ? MODULO : 0);
    var total = anual ? Math.round(planoComNota * meses * (100 - off) / 100) : mensal;
    return {
      faixa: esc, notasMes: p.notas, base: base, cheio: p.centavos, modulos: modulos, economia: economia,
      mensal: mensal, total: total, off: off, porMesNoAnual: anual ? Math.round(total / meses) : null,
      ciclo: cic, meses: meses,
      planoComNota: planoComNota, guiasAParte: anual ? guias : 0,
      incluida: e.notas[0], escolha: e
    };
  }

  function reais(centavos) {
    var n = Number(centavos) / 100;
    var t = n % 1 === 0 ? String(n) : n.toFixed(2).replace('.', ',');
    return 'R$ ' + t.replace(/^\d+/, function (i) { return i.replace(/\B(?=(\d{3})+$)/g, '.'); });
  }
  function milhar(n) { return String(n).replace(/\B(?=(\d{3})+$)/g, '.'); }

  window.noFiscalPrecos = {
    FAIXAS: FAIXAS, ORDEM: ORDEM, APELIDOS: APELIDOS, INDIVIDUAIS: INDIVIDUAIS, NOMES: NOMES,
    MODULO: MODULO, MODULOS_JUNTOS: MODULOS_JUNTOS, CICLOS: CICLOS, ciclo: ciclo,
    faixa: faixa, ehEscritorio: ehEscritorio, escolha: escolha, calcular: calcular, reais: reais, milhar: milhar
  };
})();
