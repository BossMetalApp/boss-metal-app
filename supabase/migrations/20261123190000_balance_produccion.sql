create table if not exists public.boss_produccion_equipos (
  id uuid primary key,
  equipo text not null check (equipo in ('equipo:d8r','equipo:hl770','equipo:jumbo')),
  fecha date not null,
  monto numeric(14,2) not null check (monto >= 0),
  concepto text not null check (length(concepto) <= 200)
);
alter table public.boss_produccion_equipos
  drop constraint if exists boss_produccion_equipos_monto_check,
  add constraint boss_produccion_equipos_monto_check check (monto >= 0);
create index if not exists boss_produccion_equipos_fecha on public.boss_produccion_equipos(fecha);
alter table public.boss_produccion_equipos enable row level security;
revoke all on public.boss_produccion_equipos from public, anon, authenticated;
grant select, insert on public.boss_produccion_equipos to service_role;
grant update (fecha,monto,concepto) on public.boss_produccion_equipos to service_role;

create or replace function public.boss_balance_produccion(p_desde date,p_hasta date)
returns jsonb language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'tarifa',1.50,
    'acarreo',coalesce((
      select jsonb_agg(unidad || jsonb_build_object('monto',round((unidad->>'toneladas')::numeric * 1.50,2))
                       order by unidad->>'unidad')
      from jsonb_array_elements(public.boss_resumen_operacion(p_desde,p_hasta)->'equipos') unidad
    ),'[]'::jsonb),
    'trabajos',coalesce((
      select jsonb_agg(to_jsonb(t) order by t.fecha,t.id)
      from public.boss_produccion_equipos t where t.fecha between p_desde and p_hasta
    ),'[]'::jsonb),
    'gastos',coalesce((
      select jsonb_agg(to_jsonb(g) order by g.fecha,g.id)
      from (
        select id,fecha,concepto,partida,destino,monto
        from public.boss_gastos where fecha between p_desde and p_hasta
      ) g
    ),'[]'::jsonb)
  );
$$;
revoke all on function public.boss_balance_produccion(date,date) from public, anon, authenticated;
grant execute on function public.boss_balance_produccion(date,date) to service_role;

create table if not exists public.boss_inversion_equipos (
  equipo text primary key check (equipo ~ '^acarreo:[A-Za-z0-9-]{1,12}$' or equipo in ('equipo:d8r','equipo:hl770','equipo:jumbo')),
  monto numeric(14,2) not null check (monto >= 0),
  revision integer not null default 1 check (revision >= 1)
);
alter table public.boss_inversion_equipos enable row level security;
revoke all on public.boss_inversion_equipos from public, anon, authenticated, service_role;
grant select, insert on public.boss_inversion_equipos to service_role;
grant update (monto, revision) on public.boss_inversion_equipos to service_role;

create or replace function public.boss_ganancias_resumen(p_actor text,p_mes date default null)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  mes_actual date:=date_trunc('month',now() at time zone 'America/Caracas')::date;
  primer_mes date;
  mes_final date;
  mes_inicial date;
  informe jsonb;
begin
  if p_actor is distinct from 'Admin' then raise insufficient_privilege; end if;
  select date_trunc('month',least(mes_actual,
    (select min(fecha) from public.boss_acarreos),
    (select min(fecha) from public.boss_gastos),
    (select min(fecha) from public.boss_produccion_equipos),
    (public.boss_cortes_acarreo_rpc(jsonb_build_object('accion','cortes_primer_buque'))->>'fecha')::date,
    (select min(fecha) from public.boss_nomina_asistencia),
    (select min(desde) from public.boss_nomina_personal)))::date into primer_mes;
  mes_final:=coalesce(p_mes,mes_actual);
  if mes_final>mes_actual or mes_final<primer_mes or extract(day from mes_final)<>1 then
    raise exception 'Revisa el mes solicitado.' using errcode='22023';
  end if;
  mes_inicial:=greatest(primer_mes,(mes_final-interval '5 months')::date);
  select jsonb_agg(jsonb_build_object(
    'mes',inicio,
    'produccion',public.boss_balance_produccion(inicio,fin),
    'empujes',public.boss_cortes_acarreo_rpc(jsonb_build_object('accion','cortes_produccion_buques','desde',inicio,'hasta',fin)),
    'nomina',jsonb_build_array(
      public.boss_nomina(p_actor,jsonb_build_object('accion','nomina_resumen','fecha',inicio)),
      public.boss_nomina(p_actor,jsonb_build_object('accion','nomina_resumen','fecha',inicio+15))
    )
  ) order by inicio desc) into informe
  from (
    select mes::date as inicio,(mes+interval '1 month - 1 day')::date as fin
    from generate_series(mes_inicial::timestamp,mes_final::timestamp,interval '1 month') mes
  ) periodos;
  return jsonb_build_object(
    'primero',primer_mes,'actual',mes_actual,
    'siguiente',case when mes_inicial>primer_mes then (mes_inicial-interval '1 month')::date end,
    'meses',informe,
    'inversiones',case when p_mes is null then coalesce(
      (select jsonb_agg(to_jsonb(i) order by i.equipo) from public.boss_inversion_equipos i),'[]'::jsonb) end
  );
end $$;
revoke all on function public.boss_ganancias_resumen(text,date) from public, anon, authenticated;
grant execute on function public.boss_ganancias_resumen(text,date) to service_role;

-- Los datos de verificación se revierten antes de publicar la función.
do $test$
declare
  trabajo uuid:=gen_random_uuid();
  prueba jsonb;
begin
  insert into public.boss_produccion_equipos values(trabajo,'equipo:hl770','1899-11-15',725.50,'Prueba de publicación');
  prueba:=public.boss_balance_produccion('1899-11-01','1899-11-15');
  if not exists (select 1 from jsonb_array_elements(prueba->'trabajos') t
    where t->>'id'=trabajo::text and (t->>'monto')::numeric=725.50)
    or exists (select 1 from jsonb_array_elements(public.boss_balance_produccion('1899-11-16','1899-11-30')->'trabajos') t
    where t->>'id'=trabajo::text)
    then raise exception 'El saldo de producción no respeta el período';
  end if;
  raise exception using errcode='ZX002',message='Retirar el trabajo de prueba';
exception when sqlstate 'ZX002' then null;
end $test$;
