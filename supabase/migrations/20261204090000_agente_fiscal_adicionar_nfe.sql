-- Adicionar NF-e à mensalidade (Lucca, 01/12/2026): o escritório põe o segundo tipo de nota na assinatura pelo
-- "Minha conta" (fiscal-conta, ação adicionar_nfe). O item da assinatura no Pagar.me passa ao preço com NFS-e e NF-e
-- (centavosDoCiclo(..., true): + R$ 197); com cupom, o desconto entra no item.
--
-- 1. Cupom de fundador da NF-e: FUNDADORNFE, R$ 50 por 12 cobranças (R$ 147/mês no 1º ano), só no produto 'nfe'.
-- 2. fiscal_subscriptions.nfe_na_mensalidade: marca da assinatura que já cobra a NF-e. A regra de leitura fica em
--    nofiscal.nfe_da_conta: verdade com a marca, ou com NF-e na conta e assinatura criada depois do modelo de módulos
--    (20261123210000, 23/11/2026 21h de Brasília), quando o checkout passou a cobrar o que libera. Antes disso, os
--    fundadores (Bragantina e Fácil) ganharam a NF-e para teste sem ela entrar na cobrança.
-- 3. public.fiscal_conta_nfe(tenant): o que o painel mostra. 4. public.fiscal_conta_registrar_nfe(tenant, cupom):
--    depois do Pagar.me, liga a NF-e na conta, marca a assinatura e registra o uso do cupom.

-- 1. Cupom ----------------------------------------------------------------------------------------------------------
alter table nofiscal.fiscal_cupons drop constraint fiscal_cupons_planos_check,
  add constraint fiscal_cupons_planos_check
    check (planos is null or planos <@ array['inicial', 'pro', 'escritorio_5', 'escritorio_20', 'escritorio_50',
                                             'escritorio_1000', 'escritorio_10000', 'guias', 'nfe']::text[]);

insert into nofiscal.fiscal_cupons (codigo, descricao, tipo, valor, ciclos, planos, max_usos)
values ('FUNDADORNFE', 'Fundador NF-e: R$ 147/mês no 1º ano', 'valor', 5000, 12, array['nfe'], 20)
on conflict (codigo) do nothing;

-- 2. Marca na assinatura ----------------------------------------------------------------------------------------------
alter table nofiscal.fiscal_subscriptions
  add column nfe_na_mensalidade boolean not null default false;

comment on column nofiscal.fiscal_subscriptions.nfe_na_mensalidade is
  'A assinatura cobra a NF-e (adicionar_nfe em fiscal-conta). Leitura em nofiscal.nfe_da_conta.';

create function nofiscal.nfe_da_conta(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'emite', 'nfe' = any (t.tipos_nota),
    'na_mensalidade', coalesce(s.nfe_na_mensalidade, false)
      or ('nfe' = any (t.tipos_nota) and s.created_at >= timestamptz '2026-11-24 00:00:00+00'))
    from nofiscal.fiscal_tenants t
    left join lateral (
      select x.nfe_na_mensalidade, x.created_at
        from nofiscal.fiscal_subscriptions x
       where x.tenant_id = t.id and x.status <> 'cancelada'
       order by x.created_at desc limit 1
    ) s on true
   where t.id = p_tenant_id and t.escritorio_tenant_id is null;
$$;

revoke all on function nofiscal.nfe_da_conta(uuid) from public;

-- 3. Leitura para o painel --------------------------------------------------------------------------------------------
create function public.fiscal_conta_nfe(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select nofiscal.nfe_da_conta(p_tenant_id);
$$;

revoke all on function public.fiscal_conta_nfe(uuid) from public, anon, authenticated;
grant execute on function public.fiscal_conta_nfe(uuid) to service_role;

-- 4. Registro depois do Pagar.me -------------------------------------------------------------------------------------
create function public.fiscal_conta_registrar_nfe(p_tenant_id uuid, p_cupom text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub uuid;
  v_tipos jsonb;
  v_cupom jsonb;
begin
  if p_tenant_id is null then
    raise exception 'fiscal_conta_registrar_nfe: parametro invalido' using errcode = '22023';
  end if;
  select x.id into v_sub
    from nofiscal.fiscal_subscriptions x
   where x.tenant_id = p_tenant_id and x.status <> 'cancelada'
   order by x.created_at desc limit 1
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'erro', 'SEM_ASSINATURA');
  end if;
  v_tipos := public.fiscal_definir_tipos_nota(p_tenant_id, array['nfse', 'nfe']);
  if not (v_tipos ->> 'ok')::boolean then
    return v_tipos;
  end if;
  update nofiscal.fiscal_subscriptions set nfe_na_mensalidade = true, updated_at = now() where id = v_sub;
  if p_cupom is not null and btrim(p_cupom) <> '' then
    v_cupom := nofiscal.cupom_avaliar(p_tenant_id, p_cupom, 'nfe');
    if (v_cupom ->> 'ok')::boolean then
      insert into nofiscal.fiscal_cupom_usos (cupom_id, tenant_id, subscription_id)
      values ((v_cupom ->> 'cupom_id')::uuid, p_tenant_id, v_sub);
      update nofiscal.fiscal_cupons set usos = usos + 1 where id = (v_cupom ->> 'cupom_id')::uuid;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'tipos_nota', v_tipos -> 'tipos_nota', 'cupom', v_cupom - 'cupom_id');
end;
$$;

revoke all on function public.fiscal_conta_registrar_nfe(uuid, text) from public, anon, authenticated;
grant execute on function public.fiscal_conta_registrar_nfe(uuid, text) to service_role;
