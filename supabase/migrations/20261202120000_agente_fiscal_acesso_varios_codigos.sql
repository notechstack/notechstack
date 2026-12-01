-- nó.fiscal: várias pessoas do mesmo escritório entram na mesma conta ao mesmo tempo (01/12/2026).
-- Antes: um código por e-mail (public.fiscal_acesso_codigos, chave = e-mail). Cada pedido novo trocava o
-- código anterior, então quem pedia primeiro recebia "Código incorreto"; e o limite de 3 pedidos por e-mail
-- por hora barrava a 4ª máquina do escritório ("Muitos pedidos de código").
-- Agora: cada pedido tem o seu código (validade curta, uso único), e vários convivem para o mesmo e-mail.
-- As 5 tentativas erradas contam por e-mail, sobre todos os códigos em aberto. O limite sobe para 10 por
-- e-mail por hora (20 por IP e 300 no total continuam).
-- As funções antigas (registrar_codigo, conferir, consumir) ficam até a edge function nova estar no ar.

create table public.fiscal_acesso_codigos_pedidos (
  id bigint generated always as identity primary key,
  chave_email text not null check (chave_email ~ '^[0-9a-f]{64}$'),
  codigo_hash text not null check (codigo_hash ~ '^[0-9a-f]{64}$'),
  enviado_em timestamptz not null default now(),
  tentativas smallint not null default 0 check (tentativas between 0 and 5),
  esgotado_em timestamptz,
  usado_em timestamptz
);
create index fiscal_acesso_codigos_pedidos_email on public.fiscal_acesso_codigos_pedidos (chave_email, enviado_em);
alter table public.fiscal_acesso_codigos_pedidos enable row level security;
revoke all on public.fiscal_acesso_codigos_pedidos from public, anon, authenticated;

-- Um código a mais para o e-mail; os outros continuam valendo.
create function public.fiscal_acesso_novo_codigo(p_chave_email text, p_codigo_hash text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.fiscal_acesso_codigos_pedidos where enviado_em < now() - interval '1 day';
  insert into public.fiscal_acesso_codigos_pedidos (chave_email, codigo_hash) values (p_chave_email, p_codigo_hash);
$$;

-- Confere e reserva. status: correto (id; o código fica usado) | incorreto (restantes) | esgotou (esta foi a
-- 5ª errada) | esgotado | vencido (inclui código já usado).
create function public.fiscal_acesso_usar_codigo(p_chave_email text, p_codigo_hash text, p_validade_s integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_corte timestamptz := now() - make_interval(secs => p_validade_s);
  v public.fiscal_acesso_codigos_pedidos;
  v_restantes integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('fiscal_acesso_codigo:' || p_chave_email));

  -- Código certo e em aberto: reserva (uso único mesmo com duas conferências ao mesmo tempo).
  update public.fiscal_acesso_codigos_pedidos c
     set usado_em = now()
   where c.id = (
     select c2.id from public.fiscal_acesso_codigos_pedidos c2
      where c2.chave_email = p_chave_email and c2.codigo_hash = p_codigo_hash
        and c2.usado_em is null and c2.esgotado_em is null and c2.enviado_em >= v_corte
      order by c2.enviado_em desc limit 1)
  returning * into v;
  if found then
    return jsonb_build_object('status', 'correto', 'id', v.id);
  end if;

  -- Código certo, mas já usado, vencido ou esgotado: não conta como tentativa errada.
  select * into v from public.fiscal_acesso_codigos_pedidos c
   where c.chave_email = p_chave_email and c.codigo_hash = p_codigo_hash
   order by c.enviado_em desc limit 1;
  if found then
    if v.esgotado_em is not null and v.usado_em is null and v.enviado_em >= v_corte then
      return jsonb_build_object('status', 'esgotado');
    end if;
    return jsonb_build_object('status', 'vencido');
  end if;

  -- Código errado: sem nada em aberto, não há o que contar.
  if not exists (select 1 from public.fiscal_acesso_codigos_pedidos c
                  where c.chave_email = p_chave_email and c.usado_em is null and c.esgotado_em is null
                    and c.enviado_em >= v_corte) then
    if exists (select 1 from public.fiscal_acesso_codigos_pedidos c
                where c.chave_email = p_chave_email and c.usado_em is null and c.esgotado_em is not null
                  and c.enviado_em >= v_corte) then
      return jsonb_build_object('status', 'esgotado');
    end if;
    return jsonb_build_object('status', 'vencido');
  end if;

  update public.fiscal_acesso_codigos_pedidos c
     set tentativas = c.tentativas + 1,
         esgotado_em = case when c.tentativas + 1 >= 5 then now() end
   where c.chave_email = p_chave_email and c.usado_em is null and c.esgotado_em is null and c.enviado_em >= v_corte;

  select 5 - min(c.tentativas) into v_restantes from public.fiscal_acesso_codigos_pedidos c
   where c.chave_email = p_chave_email and c.usado_em is null and c.esgotado_em is null and c.enviado_em >= v_corte;
  if v_restantes is null then
    return jsonb_build_object('status', 'esgotou');
  end if;
  return jsonb_build_object('status', 'incorreto', 'restantes', v_restantes);
end;
$$;

-- O GoTrue falhou de forma passageira depois da reserva: o código volta a valer.
create function public.fiscal_acesso_devolver_codigo(p_id bigint)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.fiscal_acesso_codigos_pedidos set usado_em = null where id = p_id;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.fiscal_acesso_novo_codigo(text, text)',
    'public.fiscal_acesso_usar_codigo(text, text, integer)',
    'public.fiscal_acesso_devolver_codigo(bigint)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- 10 por e-mail (era 3), 20 por IP e 300 no total por hora. Só hashes; o pedido conta antes do envio.
create or replace function public.fiscal_acesso_preparar(p_email text, p_chave_email text, p_chave_ip text)
returns table (permitido boolean, user_id uuid, papel text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(p_email));
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('fiscal_acesso:' || p_chave_email));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('fiscal_acesso_ip:' || p_chave_ip));
  delete from public.fiscal_acesso_tentativas where em < now() - interval '1 day';
  if (select count(*) from public.fiscal_acesso_tentativas t where t.chave_email = p_chave_email and t.em > now() - interval '1 hour') >= 10
     or (select count(*) from public.fiscal_acesso_tentativas t where t.chave_ip = p_chave_ip and t.em > now() - interval '1 hour') >= 20
     or (select count(*) from public.fiscal_acesso_tentativas t where t.em > now() - interval '1 hour') >= 300 then
    return query select false, null::uuid, null::text;
    return;
  end if;
  insert into public.fiscal_acesso_tentativas (chave_email, chave_ip) values (p_chave_email, p_chave_ip);
  return query
    select true, u.id, u.raw_app_meta_data ->> 'role'
      from (select 1) x
      left join auth.users u on lower(u.email) = v_email;
end;
$$;
