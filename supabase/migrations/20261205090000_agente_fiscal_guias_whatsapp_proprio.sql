-- nó.fiscal: módulo Guias pelo WhatsApp do próprio escritório (02/12/2026). A nó é Tech Provider aprovado (app
-- nó.agentes): o escritório clica em "Conectar meu WhatsApp" na aba Guias, faz o cadastro incorporado da Meta
-- (Embedded Signup) e as guias passam a sair do número dele. Sem número conectado, ou enquanto os modelos não são
-- aprovados no WABA do escritório, tudo continua pelo número do nó.fiscal.
--
-- Entra (schema nofiscal, só o papel nofiscal_service, RLS ligada com a mesma posse do módulo Guias):
--   guia_whatsapp              o número conectado por escritório (WABA, phone_number_id, coexistência, situação).
--                              O token de integração de negócio e o PIN do registro ficam no Supabase Vault; aqui
--                              só a referência (como o A1 em fiscal_certificates).
--   guia_whatsapp_modelos      os modelos guia_nova, guia_lembrete e honorario_aviso submetidos no WABA do escritório,
--                              com a situação da revisão da Meta.
--   guia_whatsapp_mensagens    a central de conversas do número do escritório: o que chega (respostas dos clientes)
--                              e o que sai por ele, por 90 dias. Nunca se mistura com a conversa do agente fiscal
--                              (nofiscal.fiscal_messages).
--   guia_envios.remetente_numero_id   de qual número a mensagem saiu (null = número do nó.fiscal). O teto diário de
--                              contatos únicos só conta o número do nó.fiscal.
--
-- Segredo: nofiscal.guias_whatsapp_gravar_segredo(conta, segredo_json) cria ou troca o segredo no Vault;
-- nofiscal.guias_whatsapp_segredo(conta) o lê (respeitando a posse do painel); nofiscal.guias_whatsapp_apagar_segredo(conta)
-- o remove ao desconectar. EXECUTE só para nofiscal_service.

-- ------------------------------------------------------------ Tabelas

create table nofiscal.guia_whatsapp (
  escritorio_tenant_id uuid primary key references nofiscal.fiscal_tenants(id) on delete cascade,
  status text not null check (status in ('conectado', 'erro', 'desconectado')),
  waba_id text check (waba_id is null or waba_id ~ '^[0-9]{5,30}$'),
  phone_number_id text check (phone_number_id is null or phone_number_id ~ '^[0-9]{5,30}$'),
  business_id text check (business_id is null or business_id ~ '^[0-9]{5,30}$'),
  numero_exibido text check (numero_exibido is null or length(numero_exibido) <= 40),
  nome_verificado text check (nome_verificado is null or length(nome_verificado) <= 200),
  -- Número que segue no app WhatsApp Business do celular (coexistência): não passa pelo /register.
  coexistencia boolean not null default false,
  segredo_vault_id uuid unique,
  erro text check (erro is null or length(erro) <= 500),
  conectado_em timestamptz,
  modelos_conferidos_em timestamptz,
  updated_at timestamptz not null default now()
);
-- Um número (e um WABA) conectado a um escritório só.
create unique index guia_whatsapp_numero_idx on nofiscal.guia_whatsapp (phone_number_id) where status = 'conectado';
create index guia_whatsapp_waba_idx on nofiscal.guia_whatsapp (waba_id);

create table nofiscal.guia_whatsapp_modelos (
  escritorio_tenant_id uuid not null references nofiscal.fiscal_tenants(id) on delete cascade,
  nome text not null check (nome in ('guia_nova', 'guia_lembrete', 'honorario_aviso')),
  idioma text not null default 'pt_BR' check (idioma = 'pt_BR'),
  status text not null check (status in ('enviando', 'pendente', 'aprovado', 'rejeitado', 'pausado', 'desativado', 'erro')),
  modelo_id text check (modelo_id is null or length(modelo_id) <= 40),
  motivo text check (motivo is null or length(motivo) <= 500),
  updated_at timestamptz not null default now(),
  primary key (escritorio_tenant_id, nome)
);

create table nofiscal.guia_whatsapp_mensagens (
  id uuid primary key default gen_random_uuid(),
  escritorio_tenant_id uuid not null references nofiscal.fiscal_tenants(id) on delete cascade,
  phone_number_id text not null check (phone_number_id ~ '^[0-9]{5,30}$'),
  contato_e164 text not null check (contato_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  direcao text not null check (direcao in ('entrada', 'saida')),
  tipo text not null check (length(tipo) <= 40),
  texto text check (texto is null or length(texto) <= 8000),
  arquivo text check (arquivo is null or length(arquivo) <= 300),
  wamid text unique check (wamid is null or length(wamid) <= 200),
  status text check (status is null or status in ('enviada', 'entregue', 'lida', 'falhou')),
  erro text check (erro is null or length(erro) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index guia_whatsapp_mensagens_conta_idx on nofiscal.guia_whatsapp_mensagens (escritorio_tenant_id, created_at desc);
create index guia_whatsapp_mensagens_retencao_idx on nofiscal.guia_whatsapp_mensagens (created_at);

alter table nofiscal.guia_envios
  add column remetente_numero_id text check (remetente_numero_id is null or remetente_numero_id ~ '^[0-9]{5,30}$');

-- ------------------------------------------------------------ Segredo no Vault

create function nofiscal.guias_whatsapp_gravar_segredo(p_tenant_id uuid, p_segredo text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  if coalesce(p_segredo, '') = '' then
    raise exception 'NOFISCAL_WHATSAPP_SEGREDO_INVALIDO' using errcode = '22023';
  end if;
  if not nofiscal.guias_acesso(p_tenant_id) then
    raise exception 'GUIAS_DESLIGADO' using errcode = '42501';
  end if;

  select segredo_vault_id into v_secret_id
    from nofiscal.guia_whatsapp
   where escritorio_tenant_id = p_tenant_id
   for update;

  if v_secret_id is null then
    v_secret_id := vault.create_secret(p_segredo, 'nofiscal_guias_whatsapp_' || p_tenant_id::text || '_' || gen_random_uuid()::text,
      'WhatsApp do escritório ' || p_tenant_id::text);
  else
    perform vault.update_secret(v_secret_id, p_segredo);
  end if;

  insert into nofiscal.guia_whatsapp (escritorio_tenant_id, status, segredo_vault_id)
  values (p_tenant_id, 'desconectado', v_secret_id)
  on conflict (escritorio_tenant_id) do update set segredo_vault_id = excluded.segredo_vault_id, updated_at = now();
  return v_secret_id;
end;
$$;

create function nofiscal.guias_whatsapp_segredo(p_tenant_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.decrypted_secret
    from nofiscal.guia_whatsapp w
    join vault.decrypted_secrets s on s.id = w.segredo_vault_id
   where w.escritorio_tenant_id = p_tenant_id
     and nofiscal.guias_acesso(p_tenant_id);
$$;

create function nofiscal.guias_whatsapp_apagar_segredo(p_tenant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  if not nofiscal.guias_acesso(p_tenant_id) then
    raise exception 'GUIAS_DESLIGADO' using errcode = '42501';
  end if;
  select segredo_vault_id into v_secret_id
    from nofiscal.guia_whatsapp
   where escritorio_tenant_id = p_tenant_id
   for update;
  update nofiscal.guia_whatsapp set segredo_vault_id = null, updated_at = now() where escritorio_tenant_id = p_tenant_id;
  if v_secret_id is not null then
    delete from vault.secrets where id = v_secret_id;
  end if;
end;
$$;

-- ------------------------------------------------------------ Acesso

alter table nofiscal.guia_whatsapp enable row level security;
alter table nofiscal.guia_whatsapp_modelos enable row level security;
alter table nofiscal.guia_whatsapp_mensagens enable row level security;

revoke all on nofiscal.guia_whatsapp, nofiscal.guia_whatsapp_modelos, nofiscal.guia_whatsapp_mensagens
  from public, anon, authenticated, service_role;
grant select, insert, update, delete on nofiscal.guia_whatsapp, nofiscal.guia_whatsapp_modelos, nofiscal.guia_whatsapp_mensagens
  to nofiscal_service;

create policy nofiscal_service_posse on nofiscal.guia_whatsapp
  for all to nofiscal_service using (nofiscal.guias_acesso(escritorio_tenant_id)) with check (nofiscal.guias_acesso(escritorio_tenant_id));
create policy nofiscal_service_posse on nofiscal.guia_whatsapp_modelos
  for all to nofiscal_service using (nofiscal.guias_acesso(escritorio_tenant_id)) with check (nofiscal.guias_acesso(escritorio_tenant_id));
create policy nofiscal_service_posse on nofiscal.guia_whatsapp_mensagens
  for all to nofiscal_service using (nofiscal.guias_acesso(escritorio_tenant_id)) with check (nofiscal.guias_acesso(escritorio_tenant_id));

revoke all on function nofiscal.guias_whatsapp_gravar_segredo(uuid, text), nofiscal.guias_whatsapp_segredo(uuid),
  nofiscal.guias_whatsapp_apagar_segredo(uuid)
  from public, anon, authenticated, service_role;
grant execute on function nofiscal.guias_whatsapp_gravar_segredo(uuid, text), nofiscal.guias_whatsapp_segredo(uuid),
  nofiscal.guias_whatsapp_apagar_segredo(uuid)
  to nofiscal_service;
