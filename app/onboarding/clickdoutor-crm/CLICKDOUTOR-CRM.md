# Click Doutor CRM no painel da nó

Estado em 04/12/2026: **cadastro gravado em produção, protótipo publicado pela PR #163, acesso
liberado só para uma conta de teste.** A cliente ainda não tem login: falta o e-mail real dela.

Cliente direto da nó (sem agência): o painel mostra a marca nó no topo. É o segundo projeto da
Jaque com a nó; a telemed Click Doutor fica no Roteador e não está neste banco.
Supabase de produção (`sdeowbqmwkwseyktyemn`), `clickdoutor-crm-production.sql` aplicado em 04/12/2026
(rodado duas vezes para conferir que não duplica):

| Registro | UUID |
|---|---|
| Cliente `click-doutor` | `0890b113-fb31-4b36-83f3-59aff48c52a0` |
| Projeto "Click Doutor CRM" | `bba28777-9499-4f2b-8035-dda70fe52ba0` |

Rota do cliente: `/p/bba28777-9499-4f2b-8035-dda70fe52ba0/como-funciona`.
18 tarefas em 4 fases (Proposta · Conta Meta e números · Construção do CRM · Ativação), 4 concluídas.

## Decisões de cadastro

- `lead_status=JANELA_DE_DECISAO`, `project_status=EM_REVISAO_CLIENTE`: proposta apresentada,
  nenhum pacote `selected`.
- Módulos: como_funciona, protótipo e etapas ativos; editor, versões e marca bloqueados.
- Acesso `ATIVO_ATE_FIM_DO_PROJETO` desde 04/12/2026, liberado junto com a conta de teste.
- Pacotes e valores da decisão `click-doutor-crm-tres-pacotes` (vault): R$ 3.000 · R$ 5.000 · R$ 9.000;
  prazos 15/25/30 dias úteis e suporte opcional de 3 meses por R$ 1.000 no último item de cada card.
- Pacote 2 com `price_from: 'R$ 6.000'`: campo novo do card (PR #163) que mostra o preço antigo menor,
  com risco vermelho na diagonal, acima de "por R$ 5.000". Vale para qualquer cliente.
- Botões dos pacotes em verde (`#2A8459`) para todos os clientes desde a PR #163, pedido do Lucca.
- Subtítulo do Pacote 3: "Para caso você queira dar um upgrade na sua operação atual."
- No protótipo, a usuária se chama Jaki.
- Botões "Quero o Pacote X" abrem o WhatsApp oficial da nó (+55 11 93928-9413) com o pacote na mensagem.
- `hide_project_navigation=true` (projeto único).

## Arquivos

- `make-json.mjs` → `clickdoutor-crm.json` — snapshot do cadastro.
- `build-sql.mjs` → `clickdoutor-crm-production.sql` — padrão da Venexia sem `agency_projects`;
  rodar de novo não regride status, módulos, acesso nem tarefas, mas regrava o roadmap.
- `clickdoutor-teste-account-link.sql` e `clickdoutor-verify.sql` — conta de teste e validação.
- Protótipo: `app/public/prototipos/clickdoutor-crm/` (108 KB, Pacote 2). Conferido sem estouro
  horizontal em ~1000 px e 375 px, as larguras das molduras do painel.

## Conta de teste

`clickdoutor@teste.com.br` (`ca79e31d-e1ba-4031-a9e9-fb2af696513e`), criada pelo Lucca no painel do
Supabase e ligada por `clickdoutor-teste-account-link.sql` (papel CLIENT + membership + acesso do
projeto). `clickdoutor-verify.sql` simula a sessão pelo RLS: vê só este projeto, 18 tarefas, Protótipo
e Etapas abertos, Editor bloqueado, nada da Venexia. Login real feito pelo Lucca no app local.

## Para liberar o login da cliente

Quando o e-mail real chegar: criar a conta dela no painel do Supabase (projeto `sdeowbqmwkwseyktyemn`,
Auto Confirm), ligar com uma cópia do `clickdoutor-teste-account-link.sql` trocando o e-mail, validar
com `clickdoutor-verify.sql` (trocar o `sub`) e depois apagar a conta de teste e a membership dela.

## Para liberar o login depois (referência da skill)

Seção "Acesso do cliente" da skill `no-criar-cliente`: marcar `access_status='ATIVO_ATE_FIM_DO_PROJETO'`
e `access_released_at=now()` no projeto, criar a conta com `app/scripts/create-client-user.mjs`
(`CLIENT_SLUG=click-doutor`) e validar com a sessão da cliente.

## Pendências

1. E-mail real da cliente, conta dela e remoção da conta de teste.
2. Custo por mensagem no protótipo (R$ 0,34, marcado como estimativa) ainda não confirmado na tabela
   oficial da Meta em reais.
