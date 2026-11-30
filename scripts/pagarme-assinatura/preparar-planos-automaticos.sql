-- Prepara no Pagar.me os planos que o checkout do Escritório acharia ou criaria na hora (30/11/2026, incidente da Omni:
-- dois planos com nome de mais de 64 caracteres deram HTTP 422 na frente do cliente). Rodar no SQL do projeto
-- sdeowbqmwkwseyktyemn depois de publicar assinatura-fiscal. Só cria/acha PLANOS: nenhuma assinatura, cliente ou cobrança.
-- O x-cron-secret sai do Vault (o mesmo de assinatura-fiscal-ciclo) direto para o pedido; ninguém precisa ver o valor.
--
-- Passo 1: dispara (todos os 35 planos; para um só, troque o body por
--   '{"acao":"preparar_planos","codigos":["escritorio_1000_teste30_duas_notas"]}').
select net.http_post(
  url := 'https://sdeowbqmwkwseyktyemn.supabase.co/functions/v1/assinatura-fiscal',
  body := '{"acao":"preparar_planos"}'::jsonb,
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'FISCAL_CICLO_CRON_SECRET')
  ),
  timeout_milliseconds := 120000
) as request_id;

-- Passo 2 (alguns segundos depois): a resposta, com o plan_id de cada código e a lista `falharam`.
-- select id, status_code, content::jsonb from net._http_response where id = <request_id>;
