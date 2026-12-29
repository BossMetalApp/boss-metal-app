do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.boss_acarreos'::regclass
      and conname = 'boss_acarreos_unidad_49_fecha_check'
  ) then
    alter table public.boss_acarreos
      add constraint boss_acarreos_unidad_49_fecha_check
      check (unidad <> '49' or fecha >= date '2026-12-29');
  end if;
end $$;

create or replace function public.boss_revisar_turnos() returns void language plpgsql set search_path=pg_catalog,public as $$
declare turno_pendiente record;
begin
  for turno_pendiente in delete from boss_turnos_por_revisar returning fecha,turno loop
    insert into boss_avisos(clave,titulo,mensaje)
    select 'turno:'||fecha||':'||turno,'Carga del turno completa',
      to_char(fecha,'DD/MM/YYYY')||' · '||turno||' · '||sum(viajes)||' viajes · '||
      replace(round(sum(viajes*capacidad_m3*densidad),2)::text,'.',',')||' toneladas'
    from boss_acarreos where fecha=turno_pendiente.fecha and turno=turno_pendiente.turno group by fecha,turno
    having count(distinct unidad) filter(where unidad in ('43','44','45','46'))=4
      and (fecha < date '2026-12-29' or bool_or(unidad='49'))
    on conflict do nothing;
  end loop;
end $$;
