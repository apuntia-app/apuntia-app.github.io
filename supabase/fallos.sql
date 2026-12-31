-- Apuntia Studio · avisos de «Algo ha fallado»
-- Cómo usarlo: Supabase → SQL Editor → New query → pega todo esto → Run. Se puede ejecutar más de una vez.
-- Para leerlos: Supabase → Table Editor → tabla «fallos». Solo los ve quien administra el proyecto.
-- No se guarda quién lo manda: ni nombre, ni correo, ni cuenta.

create table if not exists public.fallos (
  id       bigint generated always as identity primary key,
  cuando   timestamptz not null default now(),
  tipo     text not null default '',
  texto    text not null default '',   -- lo que escribe la persona
  aparato  text not null default '',
  pantalla text not null default '',
  estilo   text not null default '',
  sitio    text not null default '',
  errores  jsonb not null default '[]'
);
create index if not exists fallos_cuando on public.fallos (cuando);

-- Nadie puede leer ni tocar la tabla desde la web: solo se puede añadir con la función de abajo.
alter table public.fallos enable row level security;
revoke all on public.fallos from public, anon, authenticated;

create or replace function public.fallo_nuevo(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 6000 then raise exception 'aviso no valido'; end if;
  -- De uno en uno, para que el tope de abajo cuente bien.
  perform pg_advisory_xact_lock(hashtext('apuntia.fallos'));
  -- A los 90 días se borran solos.
  delete from public.fallos where cuando < now() - interval '90 days';
  -- Tope contra abusos: 60 por hora y 5000 guardados.
  if (select count(*) from public.fallos where cuando > now() - interval '1 hour') >= 60
    or (select count(*) from public.fallos) >= 5000 then raise exception 'demasiados avisos'; end if;
  insert into public.fallos (tipo, texto, aparato, pantalla, estilo, sitio, errores) values (
    left(coalesce(p ->> 't', ''), 20), left(coalesce(p ->> 'x', ''), 600), left(coalesce(p ->> 'ap', ''), 40),
    left(coalesce(p ->> 'pa', ''), 20), left(coalesce(p ->> 'es', ''), 40), left(coalesce(p ->> 'si', ''), 40),
    case when jsonb_typeof(p -> 'er') = 'array' then p -> 'er' else '[]'::jsonb end);
end $$;
revoke all on function public.fallo_nuevo(jsonb) from public;
grant execute on function public.fallo_nuevo(jsonb) to anon, authenticated;
