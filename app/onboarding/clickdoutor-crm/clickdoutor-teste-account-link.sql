-- Liga a conta de TESTE clickdoutor@teste.com.br ao cliente Click Doutor, para o Lucca validar o painel
-- antes de a cliente ter conta. A conta é criada pelo Lucca no painel do Supabase (Authentication →
-- Add user, com e-mail confirmado); a senha não passa pelo agente. Mesmas regras do venexia-account-link.sql.
-- Também libera o acesso do projeto (sem membership isso não abre nada para ninguém).
-- Remover a conta de teste quando a conta real da cliente existir.
begin;
do $link$
declare uid uuid; cid uuid; r text; n int;
begin
  select count(*) into n from auth.users where lower(email) = 'clickdoutor@teste.com.br';
  if n <> 1 then raise exception 'Expected exactly one auth user, found %', n; end if;
  select id, raw_app_meta_data ->> 'role' into uid, r from auth.users where lower(email) = 'clickdoutor@teste.com.br';
  if r is not null and r <> 'CLIENT' then raise exception 'User already has role %; nothing changed', r; end if;
  if exists (select 1 from public.agency_members where user_id = uid) then raise exception 'User is an agency member; nothing changed'; end if;
  if exists (select 1 from public.memberships m join public.clients c on c.id = m.client_id where m.user_id = uid and c.slug <> 'click-doutor') then raise exception 'User already linked to another client'; end if;
  select id into cid from public.clients where slug = 'click-doutor' and name = 'Click Doutor';
  if cid is null then raise exception 'Client click-doutor not found'; end if;
  if r is null then
    update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', 'CLIENT'), updated_at = now() where id = uid;
  end if;
  insert into public.memberships (user_id, client_id, role) values (uid, cid, 'CLIENT') on conflict (user_id, client_id) do nothing;
  update public.projects set access_status = 'ATIVO_ATE_FIM_DO_PROJETO', access_released_at = coalesce(access_released_at, now())
   where id = 'bba28777-9499-4f2b-8035-dda70fe52ba0' and client_id = cid and access_status is distinct from 'ATIVO_ATE_FIM_DO_PROJETO';
end $link$;
commit;
select u.id user_id, u.email, u.raw_app_meta_data ->> 'role' app_role, m.role membership_role, p.access_status,
       (select count(*) from public.memberships where user_id = u.id) memberships_total
  from auth.users u join public.memberships m on m.user_id = u.id join public.projects p on p.client_id = m.client_id
 where lower(u.email) = 'clickdoutor@teste.com.br';
