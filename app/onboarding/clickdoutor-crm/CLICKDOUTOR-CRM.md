# Click Doutor CRM no painel da nó

Estado em 04/12/2026: **cadastro gravado em produção; protótipo publicado só depois do merge desta
branch; login da cliente não liberado.**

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
- `access_status` nulo e nenhuma membership: o Lucca escolheu cadastrar sem login por agora.
- Pacotes e valores da decisão `click-doutor-crm-tres-pacotes` (vault): R$ 3.000 · R$ 5.000
  (de R$ 6.000, em `price_note`, porque o card não tem preço riscado) · R$ 9.000; prazos 15/25/30 dias
  úteis e suporte opcional de 3 meses por R$ 1.000 no último item de cada card.
- Botões "Quero o Pacote X" abrem o WhatsApp oficial da nó (+55 11 93928-9413) com o pacote na mensagem.
- `hide_project_navigation=true` (projeto único).

## Arquivos

- `make-json.mjs` → `clickdoutor-crm.json` — snapshot do cadastro.
- `build-sql.mjs` → `clickdoutor-crm-production.sql` — padrão da Venexia sem `agency_projects`;
  rodar de novo não regride status, módulos, acesso nem tarefas, mas regrava o roadmap.
- Protótipo: `app/public/prototipos/clickdoutor-crm/` (108 KB, Pacote 2). Conferido sem estouro
  horizontal em ~1000 px e 375 px, as larguras das molduras do painel.

## Para liberar o login depois

Seção "Acesso do cliente" da skill `no-criar-cliente`: marcar `access_status='ATIVO_ATE_FIM_DO_PROJETO'`
e `access_released_at=now()` no projeto, criar a conta com `app/scripts/create-client-user.mjs`
(`CLIENT_SLUG=click-doutor`) e validar com a sessão da cliente.

## Pendências

1. Merge desta branch para publicar o protótipo; até lá a aba Protótipo mostra 404 em produção.
2. E-mail e login da cliente.
3. Custo por mensagem no protótipo (R$ 0,34, marcado como estimativa) ainda não confirmado na tabela
   oficial da Meta em reais.
