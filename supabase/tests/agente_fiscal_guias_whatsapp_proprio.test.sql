-- WhatsApp do próprio escritório no módulo Guias (20261205090000_agente_fiscal_guias_whatsapp_proprio.sql): o token
-- fica no Vault e só volta para quem tem a posse da conta (ou para o worker/webhook, sem posse); um escritório não vê
-- número, modelos nem conversas de outro; o mesmo número não conecta em dois escritórios; papéis comuns não chegam
-- nas tabelas nem nas funções. Tudo numa transação desfeita no fim.
begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

grant nofiscal_service to postgres;
grant usage on schema extensions to nofiscal_service, service_role, authenticated;

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('f9100000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'wa-a@example.test', '{}', '{}', now(), now()),
  ('f9100000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'wa-b@example.test', '{}', '{}', now(), now());
insert into public.clients (id, name, slug) values
  ('fa100000-0000-4000-8000-000000000001', 'WA A', 'wa-teste-a'),
  ('fa100000-0000-4000-8000-000000000002', 'WA B', 'wa-teste-b');
insert into public.memberships (user_id, client_id, role) values
  ('f9100000-0000-4000-8000-000000000001', 'fa100000-0000-4000-8000-000000000001', 'CLIENT'),
  ('f9100000-0000-4000-8000-000000000002', 'fa100000-0000-4000-8000-000000000002', 'CLIENT');
insert into nofiscal.fiscal_tenants (
  id, cnpj, razao_social, codigo_municipio_ibge, api_key_hash, plan, monthly_note_limit, client_id,
  codigo_servico_nacional, p_tot_trib_sn, onboarding_etapa
) values
  ('fb100000-0000-4000-8000-000000000001', '81444777000161', 'Contabilidade WA A', '3507605', repeat('5', 64), 'escritorio_5', 500,
   'fa100000-0000-4000-8000-000000000001', '170201', 6, 'concluido'),
  ('fb100000-0000-4000-8000-000000000002', '82444777000161', 'Contabilidade WA B', '3507605', repeat('6', 64), 'escritorio_5', 500,
   'fa100000-0000-4000-8000-000000000002', '170201', 6, 'concluido');
insert into nofiscal.fiscal_accounts (user_id, email, phone_e164, email_verified_at, client_id) values
  ('f9100000-0000-4000-8000-000000000001', 'wa-a@example.test', '+5511900000401', now(), 'fa100000-0000-4000-8000-000000000001'),
  ('f9100000-0000-4000-8000-000000000002', 'wa-b@example.test', '+5511900000402', now(), 'fa100000-0000-4000-8000-000000000002');
select public.fiscal_definir_modulo_guias('fb100000-0000-4000-8000-000000000001', true, 500);
select public.fiscal_definir_modulo_guias('fb100000-0000-4000-8000-000000000002', true, 500);

-- ------------------------------------------------------------ Papéis comuns não chegam

set local role authenticated;
select throws_ok($$ select * from nofiscal.guia_whatsapp $$, '42501', null, 'authenticated não lê guia_whatsapp');
select throws_ok($$ select nofiscal.guias_whatsapp_segredo('fb100000-0000-4000-8000-000000000001') $$, '42501', null,
  'authenticated não lê o segredo');
reset role;
set local role service_role;
select throws_ok($$ select * from nofiscal.guia_whatsapp_mensagens $$, '42501', null, 'nem service_role lê a central do escritório');
reset role;

-- ------------------------------------------------------------ Segredo no Vault, com a posse do painel

set local role nofiscal_service;
select set_config('nofiscal.guias_usuario', 'f9100000-0000-4000-8000-000000000001', true);
select ok(nofiscal.guias_whatsapp_gravar_segredo('fb100000-0000-4000-8000-000000000001', '{"token":"T-A","pin":"123456"}') is not null,
  'A grava o próprio segredo');
select is(nofiscal.guias_whatsapp_segredo('fb100000-0000-4000-8000-000000000001'), '{"token":"T-A","pin":"123456"}',
  'A lê o próprio segredo');
select throws_ok($$ select nofiscal.guias_whatsapp_gravar_segredo('fb100000-0000-4000-8000-000000000002', '{"token":"X"}') $$,
  '42501', 'GUIAS_DESLIGADO', 'A não grava segredo na conta de B');
select is(nofiscal.guias_whatsapp_segredo('fb100000-0000-4000-8000-000000000002'), null, 'A não lê segredo de B');
update nofiscal.guia_whatsapp set status = 'conectado', waba_id = '223344', phone_number_id = '7777777777777', coexistencia = true
 where escritorio_tenant_id = 'fb100000-0000-4000-8000-000000000001';
insert into nofiscal.guia_whatsapp_modelos (escritorio_tenant_id, nome, status) values
  ('fb100000-0000-4000-8000-000000000001', 'guia_nova', 'aprovado');
insert into nofiscal.guia_whatsapp_mensagens (escritorio_tenant_id, phone_number_id, contato_e164, direcao, tipo, texto, wamid) values
  ('fb100000-0000-4000-8000-000000000001', '7777777777777', '+5511988887777', 'entrada', 'text', 'paguei', 'wamid.A1');
select throws_ok($$ insert into nofiscal.guia_whatsapp_mensagens (escritorio_tenant_id, phone_number_id, contato_e164, direcao, tipo)
  values ('fb100000-0000-4000-8000-000000000002', '7777777777777', '+5511988887777', 'entrada', 'text') $$,
  '42501', null, 'A não grava na central de B');
select throws_ok($$ insert into nofiscal.guia_whatsapp_modelos (escritorio_tenant_id, nome, status)
  values ('fb100000-0000-4000-8000-000000000001', 'outro_modelo', 'aprovado') $$, '23514', null, 'só os três modelos das guias');

-- B não vê nada de A.
select set_config('nofiscal.guias_usuario', 'f9100000-0000-4000-8000-000000000002', true);
select is((select count(*)::int from nofiscal.guia_whatsapp), 0, 'B não vê o número de A');
select is((select count(*)::int from nofiscal.guia_whatsapp_modelos), 0, 'B não vê os modelos de A');
select is((select count(*)::int from nofiscal.guia_whatsapp_mensagens), 0, 'B não vê as conversas de A');
select is(nofiscal.guias_whatsapp_segredo('fb100000-0000-4000-8000-000000000001'), null, 'B não lê o segredo de A');
select throws_ok($$ select nofiscal.guias_whatsapp_apagar_segredo('fb100000-0000-4000-8000-000000000001') $$,
  '42501', 'GUIAS_DESLIGADO', 'B não apaga o segredo de A');

-- O mesmo número não conecta em B enquanto está conectado em A.
select lives_ok($$ select nofiscal.guias_whatsapp_gravar_segredo('fb100000-0000-4000-8000-000000000002', '{"token":"T-B"}') $$, 'B grava o seu');
select throws_ok($$ update nofiscal.guia_whatsapp set status = 'conectado', phone_number_id = '7777777777777'
  where escritorio_tenant_id = 'fb100000-0000-4000-8000-000000000002' $$, '23505', null, 'número já conectado em A');

-- ------------------------------------------------------------ Worker e webhook (sem posse): veem tudo

select set_config('nofiscal.guias_usuario', '', true);
select is(nofiscal.guias_whatsapp_segredo('fb100000-0000-4000-8000-000000000001'), '{"token":"T-A","pin":"123456"}',
  'o worker lê o segredo de A para enviar');
select is((select escritorio_tenant_id from nofiscal.guia_whatsapp where phone_number_id = '7777777777777' and status = 'conectado'),
  'fb100000-0000-4000-8000-000000000001'::uuid, 'o webhook acha o escritório pelo phone_number_id');

-- Desconectar apaga o segredo do Vault.
select set_config('nofiscal.guias_usuario', 'f9100000-0000-4000-8000-000000000001', true);
select lives_ok($$ select nofiscal.guias_whatsapp_apagar_segredo('fb100000-0000-4000-8000-000000000001') $$, 'A desconecta');
select is(nofiscal.guias_whatsapp_segredo('fb100000-0000-4000-8000-000000000001'), null, 'sem segredo depois de desconectar');
select is((select segredo_vault_id from nofiscal.guia_whatsapp where escritorio_tenant_id = 'fb100000-0000-4000-8000-000000000001'),
  null, 'a referência ao Vault sai');
reset role;
select is((select count(*)::int from vault.secrets where name like 'nofiscal_guias_whatsapp_fb100000-0000-4000-8000-000000000001%'), 0,
  'o segredo saiu do Vault');

-- O envio pelo número do escritório não entra no teto do nó.fiscal: a coluna existe e aceita só o id numérico.
select has_column('nofiscal', 'guia_envios', 'remetente_numero_id', 'guia_envios guarda o remetente');

select * from finish();
rollback;
