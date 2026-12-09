create table if not exists public.boss_cortes_acarreo (
  id uuid primary key,
  desde date not null,
  hasta date not null check (hasta>=desde),
  toneladas_registradas numeric(14,2) not null check (toneladas_registradas>=0),
  toneladas_aprobadas numeric(14,2) not null check (toneladas_aprobadas>0),
  tarifa numeric(10,2) not null check (tarifa>0),
  importe numeric(16,2) generated always as (round(toneladas_aprobadas*tarifa,2)) stored check (importe>0),
  observacion text not null check (length(observacion)<=300),
  creado_en timestamptz not null default now(),
  check (toneladas_aprobadas=toneladas_registradas or observacion<>'')
);

alter table public.boss_cortes_acarreo
  add column if not exists equipo text,
  add column if not exists importe_equipo numeric(16,2),
  add column if not exists buque text,
  add column if not exists fecha_draft date check (buque is not null or fecha_draft is null),
  add column if not exists toneladas_buque numeric(14,2),
  add column if not exists reparto integer[],
  drop constraint if exists boss_cortes_reparto_check,
  add constraint boss_cortes_reparto_check check (
    reparto is null or (buque is not null and array_dims(reparto)='[1:3]'
      and coalesce(reparto[1] between 0 and 10000 and reparto[2] between 0 and 10000
        and reparto[3] between 0 and 10000 and reparto[1]+reparto[2]+reparto[3]=10000,false))
  ),
  alter column toneladas_registradas drop not null,
  alter column toneladas_aprobadas drop not null,
  alter column tarifa drop not null,
  drop constraint if exists boss_cortes_tipo_check,
  add constraint boss_cortes_tipo_check check (
    (equipo is null and buque is null and toneladas_buque is null and importe_equipo is null and toneladas_registradas is not null
      and toneladas_aprobadas is not null and tarifa is not null)
    or (equipo in ('equipo:d8r','equipo:hl770','equipo:jumbo') and equipo is not null and buque is null and toneladas_buque is null
      and importe_equipo is not null and importe_equipo>0
      and toneladas_registradas is null and toneladas_aprobadas is null and tarifa is null)
    or (buque is not null and length(btrim(buque)) between 1 and 120 and equipo is null
      and toneladas_buque is not null and toneladas_buque>0 and importe_equipo is not null and importe_equipo>0
      and toneladas_registradas is null and toneladas_aprobadas is null and tarifa is null)
  );

create table if not exists public.boss_abonos_acarreo (
  id uuid primary key,
  corte uuid not null references public.boss_cortes_acarreo(id),
  fecha date not null,
  monto numeric(16,2) not null check (monto>0),
  referencia text not null check (length(referencia)<=160),
  creado_en timestamptz not null default now()
);
create index if not exists boss_abonos_acarreo_corte on public.boss_abonos_acarreo(corte);
alter table public.boss_cortes_acarreo enable row level security;
alter table public.boss_abonos_acarreo enable row level security;
revoke all on public.boss_cortes_acarreo,public.boss_abonos_acarreo from public,anon,authenticated,service_role;

create or replace function public.boss_cortes_acarreo_rpc(p jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  accion text:=p->>'accion';
  id_solicitado uuid:=(p->>'id')::uuid;
  inicio date:=(p->>'desde')::date;
  fin date:=(p->>'hasta')::date;
  dia date:=(p->>'fecha')::date;
  corte_id uuid:=(p->>'corte')::uuid;
  registradas numeric;
  tipo_corte text:=coalesce(p->>'tipo','acarreo');
  fecha_draft_buque date:=(p->>'fecha_draft')::date;
  nombre_buque text:=btrim(coalesce(p->>'buque',''));
  toneladas_empuje numeric:=(p->>'toneladas_buque')::numeric;
  monto_empuje numeric:=(p->>'importe')::numeric;
  equipo_corte text:=nullif(p->>'equipo','');
  vista numeric:=(p->>'registradas')::numeric;
  aprobadas numeric:=(p->>'aprobadas')::numeric;
  precio numeric:=(p->>'tarifa')::numeric;
  importe_abono numeric:=(p->>'monto')::numeric;
  nota text:=btrim(coalesce(p->>'observacion',''));
  ref text:=btrim(coalesce(p->>'referencia',''));
  corte public.boss_cortes_acarreo%rowtype;
  abono public.boss_abonos_acarreo%rowtype;
  total_abonos numeric;
  reparto_nuevo integer[];
begin
  if equipo_corte is not null and equipo_corte not in ('equipo:d8r','equipo:hl770','equipo:jumbo') then
    raise exception 'Selecciona un equipo válido.' using errcode='22023';
  end if;
  if ((accion='cortes_cerrar' and tipo_corte='buques' or accion='cortes_editar_buque') and p ? 'reparto')
     or accion='cortes_reparto_buque' then
    if jsonb_typeof(p->'reparto') is distinct from 'array' then
      raise exception 'Los porcentajes deben sumar 100 %%.' using errcode='22023';
    end if;
    if jsonb_array_length(p->'reparto')<>3 or exists(
      select 1 from jsonb_array_elements(p->'reparto') item
      where jsonb_typeof(item)<>'number' or item::text !~ '^(0|[1-9][0-9]{0,3}|10000)$'
    ) then
      raise exception 'Revisa los porcentajes de los tres equipos.' using errcode='22023';
    end if;
    reparto_nuevo:=array(select value::integer from jsonb_array_elements_text(p->'reparto') with ordinality as share(value, position) order by position);
    if reparto_nuevo[1]+reparto_nuevo[2]+reparto_nuevo[3]<>10000 then
      raise exception 'Los porcentajes deben sumar 100 %%.' using errcode='22023';
    end if;
  end if;
  if accion='cortes_primer_buque' then
    return jsonb_build_object('fecha',(select min(c.desde) from public.boss_cortes_acarreo c where c.buque is not null));
  elsif accion='cortes_produccion_buques' then
    if inicio is null or fin is null or inicio>fin then raise exception 'Revisa las fechas.' using errcode='22023'; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('buque',c.buque,'fecha',c.desde,'monto',c.importe_equipo,
      'toneladas',c.toneladas_buque,'reparto',c.reparto) order by c.desde,c.id)
      from public.boss_cortes_acarreo c where c.buque is not null and c.desde between inicio and fin),'[]'::jsonb);
  elsif accion='cortes_listar' then
    return coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('abonos',a.detalle,'abonado',a.total,'importe',coalesce(c.importe,c.importe_equipo),'pendiente',coalesce(c.importe,c.importe_equipo)-a.total)
                                      order by c.hasta desc,c.desde desc)
      from public.boss_cortes_acarreo c
      cross join lateral (
        select coalesce(jsonb_agg(jsonb_build_object('fecha',b.fecha,'monto',b.monto,'referencia',b.referencia)
                          order by b.fecha desc,b.creado_en desc,b.id),'[]'::jsonb) as detalle,
               coalesce(sum(b.monto),0) as total
        from public.boss_abonos_acarreo b where b.corte=c.id
      ) a
      where case when c.buque is not null then 'buques' when c.equipo is not null then 'equipos' else 'acarreo' end=tipo_corte),'[]'::jsonb);
  elsif accion='cortes_reparto_buque' then
    select * into corte from public.boss_cortes_acarreo c where c.id=corte_id and c.buque is not null for update;
    if not found then
      raise exception 'El empuje del buque ya no está disponible.' using errcode='22023';
    end if;
    if corte.reparto is not distinct from reparto_nuevo then return '{}'::jsonb; end if;
    if coalesce(to_jsonb(corte.reparto),'null'::jsonb) is distinct from p->'reparto_anterior' then
      raise exception 'El reparto cambió. Actualiza la app y vuelve a editarlo.' using errcode='22023';
    end if;
    update public.boss_cortes_acarreo set reparto=reparto_nuevo where id=corte_id;
    return '{}'::jsonb;
  elsif (accion='cortes_cerrar' and tipo_corte='buques') or accion='cortes_editar_buque' then
    if inicio is null or fin is distinct from inicio or length(nombre_buque) not between 1 and 120
       or toneladas_empuje is null or toneladas_empuje<=0 or toneladas_empuje>=1e12 or toneladas_empuje<>round(toneladas_empuje,2)
       or monto_empuje is null or monto_empuje<=0 or monto_empuje>=1e12 or monto_empuje<>round(monto_empuje,2)
       or length(nota)>300 then
      raise exception 'Revisa la fecha, el nombre del buque, las toneladas y el importe.' using errcode='22023';
    end if;
    if accion='cortes_editar_buque' then
      select * into corte from public.boss_cortes_acarreo c where c.id=corte_id and c.buque is not null for update;
      if not found then raise exception 'Selecciona un corte de buque válido.' using errcode='22023'; end if;
      if not (p ? 'reparto') then reparto_nuevo:=corte.reparto; end if;
      if not (p ? 'fecha_draft') then fecha_draft_buque:=corte.fecha_draft; end if;
      if (corte.desde,corte.buque,corte.toneladas_buque,corte.importe_equipo,corte.observacion,corte.reparto,corte.fecha_draft)
         is not distinct from (inicio,nombre_buque,toneladas_empuje,monto_empuje,nota,reparto_nuevo,fecha_draft_buque) then
        return '{}'::jsonb;
      end if;
      if jsonb_build_object('desde',corte.desde,'buque',corte.buque,'toneladas_buque',corte.toneladas_buque,
                            'importe',corte.importe_equipo,'observacion',corte.observacion,'reparto',corte.reparto,
                            'fecha_draft',corte.fecha_draft)
         is distinct from ((p->'anterior') || case when p ? 'fecha_draft' then '{}'::jsonb
                                     else jsonb_build_object('fecha_draft',corte.fecha_draft) end) then
        raise exception 'El corte cambió. Actualiza la app y vuelve a editarlo.' using errcode='22023';
      end if;
      select coalesce(sum(b.monto),0) into total_abonos from public.boss_abonos_acarreo b where b.corte=corte_id;
      if monto_empuje<total_abonos then
        raise exception 'El importe del corte debe cubrir los abonos ya registrados.' using errcode='22023';
      end if;
      update public.boss_cortes_acarreo set desde=inicio,hasta=inicio,buque=nombre_buque,
        toneladas_buque=toneladas_empuje,importe_equipo=monto_empuje,observacion=nota,reparto=reparto_nuevo,
        fecha_draft=fecha_draft_buque where id=corte_id;
      return '{}'::jsonb;
    end if;
    if id_solicitado is null then raise exception 'Identificador de corte inválido.' using errcode='22023'; end if;
    insert into public.boss_cortes_acarreo(id,desde,hasta,buque,toneladas_buque,importe_equipo,observacion,reparto,fecha_draft)
      values(id_solicitado,inicio,inicio,nombre_buque,toneladas_empuje,monto_empuje,nota,reparto_nuevo,fecha_draft_buque) on conflict (id) do nothing;
    if not found and not exists(select 1 from public.boss_cortes_acarreo c where c.id=id_solicitado
       and (c.desde,c.buque,c.toneladas_buque,c.importe_equipo,c.observacion)=(inicio,nombre_buque,toneladas_empuje,monto_empuje,nota)
       and c.reparto is not distinct from reparto_nuevo
       and (not (p ? 'fecha_draft') or c.fecha_draft is not distinct from fecha_draft_buque)) then
      raise exception 'Este corte ya se guardó con otros datos.' using errcode='22023';
    end if;
    return '{}'::jsonb;
  elsif accion in ('cortes_consultar','cortes_cerrar') then
    if inicio is null or fin is null or inicio>fin then
      raise exception 'Revisa las fechas del corte.' using errcode='22023';
    end if;
    if accion='cortes_cerrar' then
      if equipo_corte is not null then
        if id_solicitado is null or vista is null or vista<=0 or vista>=1e12
           or vista<>round(vista,2) or length(nota)>300 then
          raise exception 'Consulta la producción del equipo antes de cerrar el corte.' using errcode='22023';
        end if;
      elsif id_solicitado is null or vista is null or aprobadas is null or precio is null
         or aprobadas<=0 or aprobadas>=1e12 or precio<=0 or precio>=1e8 or round(aprobadas*precio,2) not between 0.01 and 99999999999.99
         or aprobadas<>round(aprobadas,2) or precio<>round(precio,2) or length(nota)>300 then
        raise exception 'Revisa las toneladas aprobadas, la tarifa y la observación.' using errcode='22023';
      end if;
      -- Serializa cierres para que dos períodos no puedan incluir los mismos viajes.
      perform pg_advisory_xact_lock(73101,1);
      select * into corte from public.boss_cortes_acarreo c where c.id=id_solicitado;
      if found then
        if (corte.desde,corte.hasta,corte.equipo,coalesce(corte.toneladas_registradas,corte.importe_equipo),corte.toneladas_aprobadas,corte.tarifa,corte.observacion)
           is distinct from (inicio,fin,equipo_corte,vista,aprobadas,precio,nota) then
          raise exception 'Este corte ya se guardó con otros datos.' using errcode='22023';
        end if;
        return '{}'::jsonb;
      end if;
      if exists(select 1 from public.boss_cortes_acarreo c where c.buque is null and c.equipo is not distinct from equipo_corte and c.desde<=fin and c.hasta>=inicio) then
        raise exception 'El período coincide con otro corte. Ajusta las fechas.' using errcode='22023';
      end if;
    end if;
    if equipo_corte is not null then
      select coalesce(sum(t.monto),0) into registradas
      from public.boss_produccion_equipos t where t.equipo=equipo_corte and t.fecha between inicio and fin;
      if accion='cortes_consultar' then return jsonb_build_object('importe',registradas); end if;
      if vista<>registradas then
        raise exception 'Cambió la producción del período. Consulta los trabajos nuevamente.' using errcode='22023';
      end if;
      insert into public.boss_cortes_acarreo(id,desde,hasta,equipo,importe_equipo,observacion)
        values(id_solicitado,inicio,fin,equipo_corte,registradas,nota);
      return '{}'::jsonb;
    end if;
    registradas:=round((public.boss_resumen_operacion(inicio,fin)->>'toneladas')::numeric,2);
    if accion='cortes_consultar' then
      return jsonb_build_object('toneladas',registradas,'tarifa',1.50);
    end if;
    if vista<>registradas then
      raise exception 'Cambió la producción del período. Consulta las toneladas nuevamente.' using errcode='22023';
    end if;
    if aprobadas<>registradas and nota='' then
      raise exception 'Explica el ajuste de las toneladas aprobadas en la observación.' using errcode='22023';
    end if;
    insert into public.boss_cortes_acarreo(id,desde,hasta,toneladas_registradas,toneladas_aprobadas,tarifa,observacion)
      values(id_solicitado,inicio,fin,registradas,aprobadas,precio,nota);
  elsif accion='cortes_abonar' then
    if id_solicitado is null or dia is null or importe_abono is null or importe_abono<=0 or importe_abono>=1e12
       or importe_abono<>round(importe_abono,2) or length(ref)>160 then
      raise exception 'Revisa la fecha, el monto y la referencia del abono.' using errcode='22023';
    end if;
    select * into corte from public.boss_cortes_acarreo c where c.id=corte_id for update;
    if not found then raise exception 'Selecciona un corte válido.' using errcode='22023'; end if;
    select * into abono from public.boss_abonos_acarreo b where b.id=id_solicitado;
    if found then
      if (abono.corte,abono.fecha,abono.monto,abono.referencia) is distinct from (corte_id,dia,importe_abono,ref) then
        raise exception 'Este abono ya se guardó con otros datos.' using errcode='22023';
      end if;
      return '{}'::jsonb;
    end if;
    select coalesce(sum(b.monto),0) into total_abonos from public.boss_abonos_acarreo b where b.corte=corte_id;
    if importe_abono>coalesce(corte.importe,corte.importe_equipo)-total_abonos then
      raise exception 'El abono supera el saldo pendiente del corte.' using errcode='22023';
    end if;
    insert into public.boss_abonos_acarreo(id,corte,fecha,monto,referencia) values(id_solicitado,corte_id,dia,importe_abono,ref);
  else
    raise exception 'Acción de cortes desconocida.' using errcode='22023';
  end if;
  return '{}'::jsonb;
end $$;
revoke all on function public.boss_cortes_acarreo_rpc(jsonb) from public,anon,authenticated;
grant execute on function public.boss_cortes_acarreo_rpc(jsonb) to service_role;

do $test$
declare
  corte_id uuid:=gen_random_uuid();
  corte_equipo_id uuid:=gen_random_uuid();
  corte_buque_id uuid:=gen_random_uuid();
  orden jsonb;
  abono jsonb;
  resumen jsonb;
begin
  insert into public.boss_acarreos(id,registrado_por,fecha,turno,unidad,viajes,capacidad_m3,densidad,equipo)
  values(gen_random_uuid()::text,'Prueba','1898-11-01','Diurno','43',2,20,0.83,'Prueba');
  resumen:=public.boss_cortes_acarreo_rpc('{"accion":"cortes_consultar","desde":"1898-11-01","hasta":"1898-11-15"}');
  if (resumen->>'toneladas')::numeric is distinct from 33.20 then raise exception 'Toneladas incorrectas'; end if;
  orden:=jsonb_build_object('accion','cortes_cerrar','id',corte_id,'desde','1898-11-01','hasta','1898-11-15',
                            'registradas',33.20,'aprobadas',32,'tarifa',1.50,'observacion','Ajuste de prueba');
  perform public.boss_cortes_acarreo_rpc(orden);
  perform public.boss_cortes_acarreo_rpc(orden);
  begin
    perform public.boss_cortes_acarreo_rpc(orden||jsonb_build_object('id',gen_random_uuid(),'desde','1898-11-15','hasta','1898-11-25'));
    raise exception 'Se permitió solapar un corte';
  exception when invalid_parameter_value then null;
  end;
  abono:=jsonb_build_object('accion','cortes_abonar','corte',corte_id,'id',gen_random_uuid(),'fecha','1898-11-20','monto',20);
  perform public.boss_cortes_acarreo_rpc(abono);
  perform public.boss_cortes_acarreo_rpc(abono);
  select value into strict resumen from jsonb_array_elements(public.boss_cortes_acarreo_rpc('{"accion":"cortes_listar"}'))
    where value->>'id'=corte_id::text;
  if (resumen->>'importe')::numeric<>48 or (resumen->>'abonado')::numeric<>20 or (resumen->>'pendiente')::numeric<>28 then
    raise exception 'Saldo inicial incorrecto';
  end if;
  abono:=abono||jsonb_build_object('id',gen_random_uuid());
  begin
    perform public.boss_cortes_acarreo_rpc(abono||'{"monto":29}');
    raise exception 'Se permitió abonar por encima del saldo';
  exception when invalid_parameter_value then null;
  end;
  perform public.boss_cortes_acarreo_rpc(abono||'{"monto":28}');
  if not exists(select 1 from jsonb_array_elements(public.boss_cortes_acarreo_rpc('{"accion":"cortes_listar"}'))
    where value->>'id'=corte_id::text and (value->>'pendiente')::numeric=0 and jsonb_array_length(value->'abonos')=2) then
    raise exception 'Corte liquidado incorrectamente';
  end if;
  insert into public.boss_produccion_equipos(id,equipo,fecha,monto,concepto)
    values(gen_random_uuid(),'equipo:d8r','1898-11-10',100,'Prueba'),
          (gen_random_uuid(),'equipo:d8r','1898-11-11',25.50,'Prueba'),
          (gen_random_uuid(),'equipo:jumbo','1898-11-10',20,'Prueba');
  orden:=jsonb_build_object('accion','cortes_cerrar','id',corte_equipo_id,'desde','1898-11-01','hasta','1898-11-15',
    'equipo','equipo:d8r','registradas',125.50);
  perform public.boss_cortes_acarreo_rpc(orden);
  perform public.boss_cortes_acarreo_rpc(orden);
  perform public.boss_cortes_acarreo_rpc(orden||jsonb_build_object('id',gen_random_uuid(),'equipo','equipo:jumbo','registradas',20));
  begin
    perform public.boss_cortes_acarreo_rpc(orden||jsonb_build_object('id',gen_random_uuid()));
    raise exception 'Se permitió duplicar el período del mismo equipo';
  exception when invalid_parameter_value then null;
  end;
  perform public.boss_cortes_acarreo_rpc(jsonb_build_object('accion','cortes_abonar','corte',corte_equipo_id,'id',gen_random_uuid(),
    'fecha','1898-11-20','monto',100));
  if not exists(select 1 from jsonb_array_elements(public.boss_cortes_acarreo_rpc('{"accion":"cortes_listar","tipo":"equipos"}'))
    where value->>'id'=corte_equipo_id::text and (value->>'pendiente')::numeric=25.50)
    or exists(select 1 from jsonb_array_elements(public.boss_cortes_acarreo_rpc('{"accion":"cortes_listar"}'))
    where value->>'id'=corte_equipo_id::text)
  then raise exception 'Los cortes de equipos no conservaron su saldo o separación'; end if;
  orden:=jsonb_build_object('accion','cortes_cerrar','id',corte_buque_id,'tipo','buques','desde','1898-11-10','hasta','1898-11-10',
    'buque','Buque de prueba','toneladas_buque',250.25,'importe',600,'fecha_draft','1898-11-12');
  perform public.boss_cortes_acarreo_rpc(orden);
  perform public.boss_cortes_acarreo_rpc(orden);
  perform public.boss_cortes_acarreo_rpc(jsonb_build_object('accion','cortes_abonar','corte',corte_buque_id,'id',gen_random_uuid(),
    'fecha','1898-11-20','monto',600));
  orden:=jsonb_build_object('accion','cortes_reparto_buque','corte',corte_buque_id,'reparto_anterior',null,
                            'reparto',jsonb_build_array(5000,3000,2000));
  begin
    perform public.boss_cortes_acarreo_rpc(orden||'{"reparto":[5000,3000,3000]}');
    raise exception 'Se permitió un reparto superior al 100 por ciento';
  exception when invalid_parameter_value then null;
  end;
  perform public.boss_cortes_acarreo_rpc(orden);
  perform public.boss_cortes_acarreo_rpc(orden);
  if not exists(select 1 from jsonb_array_elements(public.boss_cortes_acarreo_rpc('{"accion":"cortes_listar","tipo":"buques"}'))
    where value->>'id'=corte_buque_id::text and (value->>'pendiente')::numeric=0 and value->'reparto'='[5000,3000,2000]'
      and value->>'fecha_draft'='1898-11-12')
    or public.boss_cortes_acarreo_rpc('{"accion":"cortes_produccion_buques","desde":"1898-11-10","hasta":"1898-11-10"}')
       is distinct from jsonb_build_array(jsonb_build_object('buque','Buque de prueba','fecha','1898-11-10',
                            'toneladas',250.25,'monto',600,'reparto',jsonb_build_array(5000,3000,2000)))
    then raise exception 'El corte del buque no conservó su cobro y reparto'; end if;
  raise exception using errcode='ZX002',message='Revertir datos de prueba de cortes';
exception when sqlstate 'ZX002' then null;
end $test$;
