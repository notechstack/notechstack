-- Agente fiscal: ciclo semestral da assinatura (Lucca, 01/12/2026). O semestral cobra 6 mensalidades de uma vez, com
-- desconto (Inicial 10%, Pro 15%, Escritório 20%), em planos do Pagar.me com interval month e interval_count 6; a
-- franquia de notas continua mensal.
-- 1. nofiscal.fiscal_subscriptions.ciclo passa a aceitar 'semestral'.
-- 2. fiscal_registrar_assinatura aceita p_ciclo = 'semestral'.
-- 3. fim_do_ciclo_derivado anda de 6 em 6 meses no semestral (cancelamento agendado e "Minha conta").
-- Corpos copiados do banco de produção em 01/12/2026 (pg_get_functiondef); só as linhas do ciclo mudam.

alter table nofiscal.fiscal_subscriptions drop constraint fiscal_subscriptions_ciclo_check;
alter table nofiscal.fiscal_subscriptions
  add constraint fiscal_subscriptions_ciclo_check check (ciclo in ('mensal', 'semestral', 'anual'));

CREATE OR REPLACE FUNCTION public.fiscal_registrar_assinatura(p_tenant_id uuid, p_plano text, p_com_teste boolean, p_trial_ends_at timestamp with time zone, p_customer_id text, p_subscription_id text, p_status text, p_aceite_texto text, p_ciclo text DEFAULT 'mensal'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$

declare

  v_id uuid;

  v_status text;

  v_evento record;

  v_gateway_em timestamptz;

  v_reconciliada boolean := false;

begin

  if p_subscription_id is null or p_tenant_id is null or p_com_teste is null then

    raise exception 'fiscal_registrar_assinatura: parametro obrigatorio ausente' using errcode = '22023';

  end if;

  if p_plano is null or p_plano not in ('inicial', 'pro', 'escritorio_5', 'escritorio_20', 'escritorio_50', 'escritorio_1000', 'escritorio_10000') then

    raise exception 'fiscal_registrar_assinatura: plano invalido' using errcode = '22023';

  end if;

  if p_ciclo is null or p_ciclo not in ('mensal', 'semestral', 'anual') then

    raise exception 'fiscal_registrar_assinatura: ciclo invalido' using errcode = '22023';

  end if;

  if p_status is null or p_status not in ('pendente', 'recusada') then

    raise exception 'fiscal_registrar_assinatura: status invalido' using errcode = '22023';

  end if;

  if p_aceite_texto is null or btrim(p_aceite_texto) = '' then

    raise exception 'fiscal_registrar_assinatura: aceite obrigatorio' using errcode = '22023';

  end if;

  if p_com_teste and p_trial_ends_at is null then

    raise exception 'fiscal_registrar_assinatura: fim do teste obrigatorio' using errcode = '22023';

  end if;

  perform pg_advisory_xact_lock(hashtextextended('fiscal_assinatura:' || p_subscription_id, 0));



  insert into nofiscal.fiscal_subscriptions

    (tenant_id, plano, ciclo, com_teste, pagarme_customer_id, pagarme_subscription_id, status, aceite_em, aceite_texto)

  values

    (p_tenant_id, p_plano, p_ciclo, p_com_teste, p_customer_id, p_subscription_id, p_status, now(), p_aceite_texto)

  returning id, status into v_id, v_status;



  update nofiscal.fiscal_tenants

     set plan = p_plano,

         monthly_note_limit = nofiscal.limite_do_plano(p_plano),

         trial_ends_at = case when p_com_teste then p_trial_ends_at else trial_ends_at end,

         updated_at = now()

   where id = p_tenant_id;



  select e.tipo, e.status_aplicado, e.recebido_em

    into v_evento

    from nofiscal.fiscal_subscription_events e

   where e.pagarme_subscription_id = p_subscription_id

     and e.status_aplicado is not null

   order by (e.status_aplicado = 'cancelada') desc,

            coalesce(e.evento_em, e.recebido_em) desc,

            e.recebido_em desc

   limit 1;



  if found then

    select max(coalesce(e.evento_em, e.recebido_em))

      into v_gateway_em

      from nofiscal.fiscal_subscription_events e

     where e.pagarme_subscription_id = p_subscription_id

       and e.status_aplicado is not null;



    update nofiscal.fiscal_subscriptions

       set status = v_evento.status_aplicado,

           ultimo_evento_tipo = v_evento.tipo,

           ultimo_evento_em = v_evento.recebido_em,

           ultimo_evento_gateway_em = v_gateway_em,

           updated_at = now()

     where id = v_id

    returning status into v_status;

    v_reconciliada := true;

  end if;



  return jsonb_build_object('id', v_id, 'status', v_status, 'reconciliada', v_reconciliada);

end;

$function$;

CREATE OR REPLACE FUNCTION nofiscal.fim_do_ciclo_derivado(p_subscription_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ancora timestamp;
  v_fim timestamptz;
  v_passo integer := 1;
  v_meses integer;
begin
  select date_trunc('day',
           case when s.com_teste and t.trial_ends_at is not null then t.trial_ends_at else s.created_at end
           at time zone 'UTC'),
         case s.ciclo when 'anual' then 12 when 'semestral' then 6 else 1 end
    into v_ancora, v_passo
    from nofiscal.fiscal_subscriptions s
    join nofiscal.fiscal_tenants t on t.id = s.tenant_id
   where s.id = p_subscription_id;
  if v_ancora is null then
    return null;
  end if;

  v_meses := v_passo;
  loop
    -- make_interval a partir da âncora (não somas sucessivas): dia 31 não escorrega para 28.
    v_fim := ((v_ancora + make_interval(months => v_meses)) at time zone 'UTC') - interval '1 second';
    exit when v_fim > now() or v_meses >= 1200;
    v_meses := v_meses + v_passo;
  end loop;
  return v_fim;
end;
$function$;
