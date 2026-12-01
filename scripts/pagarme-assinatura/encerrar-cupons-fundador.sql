-- Encerra os cupons de fundador da Black Friday do nó.fiscal (condição válida até 30/11/2026; Lucca, 01/12/2026: preço
-- cheio da tabela e 7 dias grátis em todos os planos).
-- NÃO roda sozinho: produção (projeto sdeowbqmwkwseyktyemn), só com o ok do Lucca. Não apaga nada: só põe validade nos
-- cupons, que passam a responder CUPOM_VENCIDO ("Este cupom venceu.") no cadastro e no checkout. Com isso o checkout
-- volta ao plano base do Pagar.me (7 dias de teste) e nenhum cupom de fundador gera o plano `_teste30`.
-- Os cupons ficam no banco (nofiscal.fiscal_cupons), não no Pagar.me. As assinaturas já criadas com eles não mudam: o
-- desconto delas está no Pagar.me (discounts, 12 ciclos).
--
-- Estado lido em 01/12/2026 (ativos, sem validade): FUNDADOR5 (2 usos), FUNDADOR20 (1), FUNDADOR50 (0),
-- FUNDADOR1000 (1), FUNDADOR10000 (0), FUNDADORGUIAS (1). Os cupons combinados à parte (OMNIFUNDADOR etc.) não entram.

begin;

update nofiscal.fiscal_cupons
   set valido_ate = '2026-12-01 00:00:00-03'
 where codigo in ('FUNDADOR5', 'FUNDADOR20', 'FUNDADOR50', 'FUNDADOR1000', 'FUNDADOR10000', 'FUNDADORGUIAS')
   and (valido_ate is null or valido_ate > '2026-12-01 00:00:00-03');

-- Conferência: as seis linhas com valido_ate em 01/12/2026 00:00 (BRT).
select codigo, ativo, usos, max_usos, valido_ate, dias_de_teste
  from nofiscal.fiscal_cupons
 where codigo like 'FUNDADOR%'
 order by codigo;

commit;
