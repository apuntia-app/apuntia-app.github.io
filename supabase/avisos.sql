-- Apuntia Studio · avisos con la app cerrada
-- Cómo usarlo: Supabase → SQL Editor → New query → pega todo esto → Run. Se puede ejecutar más de una vez.
-- Después hay que crear la función "push" (supabase/functions/push/index.ts). No hace falta copiar ninguna clave:
-- la función crea las suyas la primera vez y se guardan aquí, donde solo las ve el servidor.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1) Aparatos que han dicho «sí» a los avisos.
create table if not exists public.push_subs (
  endpoint text primary key,
  user_id  uuid not null references auth.users(id) on delete cascade,
  p256dh   text not null,
  auth     text not null,
  created  timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);

-- 2) Avisos pendientes. La app los calcula y los deja aquí; al enviarlos se borran.
create table if not exists public.push_jobs (
  user_id uuid not null references auth.users(id) on delete cascade,
  id      text not null,
  at      timestamptz not null,
  title   text not null,
  body    text not null default '',
  ir      text not null default '',
  primary key (user_id, id)
);
create index if not exists push_jobs_at on public.push_jobs (at);

-- Nadie toca estas tablas directamente: solo a través de las funciones de abajo.
alter table public.push_subs enable row level security;
alter table public.push_jobs enable row level security;
revoke all on public.push_subs, public.push_jobs from public, anon, authenticated;

-- 3) Claves del servidor de avisos, en un cajón aparte que la web no puede abrir.
create schema if not exists privado;
revoke all on schema privado from public, anon, authenticated;
create table if not exists privado.push_conf (
  uno     boolean primary key default true check (uno),
  url     text not null,
  secreto text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  vapid   jsonb  -- { pub, jwk }
);
revoke all on privado.push_conf from public, anon, authenticated;
insert into privado.push_conf (url) values ('https://hcktwrjszogogosfrhau.supabase.co/functions/v1/push') on conflict do nothing;

-- 4) Lo que puede pedir cada persona con su cuenta (y solo sobre lo suyo).
-- La clave pública de los avisos. Vacía = el servidor de avisos todavía no está en marcha.
create or replace function public.push_key()
returns text language sql stable security definer set search_path = '' as $$
  select vapid ->> 'pub' from privado.push_conf;
$$;

create or replace function public.push_on(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
declare yo uuid := auth.uid();
begin
  if yo is null then raise exception 'sin sesion'; end if;
  -- Solo los servicios de avisos de Google, Apple, Mozilla y Microsoft.
  if length(p_endpoint) > 1000 or p_endpoint !~ '^https://(fcm\.googleapis\.com|[a-z0-9-]+\.google\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)/'
    or p_p256dh !~ '^[A-Za-z0-9_-]{80,100}$' or p_auth !~ '^[A-Za-z0-9_-]{16,40}$' then raise exception 'aparato no valido'; end if;
  insert into public.push_subs as s (endpoint, user_id, p256dh, auth) values (p_endpoint, yo, p_p256dh, p_auth)
    on conflict (endpoint) do update set user_id = yo, p256dh = excluded.p256dh, auth = excluded.auth, created = now();
  -- Como mucho 8 aparatos por persona: se van los más antiguos.
  delete from public.push_subs where user_id = yo and endpoint not in
    (select endpoint from public.push_subs where user_id = yo order by created desc limit 8);
end $$;

-- Quitar este aparato. Si era el último, se borran también los avisos pendientes.
create or replace function public.push_off(p_endpoint text)
returns void language plpgsql security definer set search_path = '' as $$
declare yo uuid := auth.uid();
begin
  if yo is null then raise exception 'sin sesion'; end if;
  delete from public.push_subs where endpoint = p_endpoint and user_id = yo;
  if not exists (select 1 from public.push_subs where user_id = yo) then delete from public.push_jobs where user_id = yo; end if;
end $$;

-- Cambia de golpe todos mis avisos pendientes por los de la lista: [{ id, at, title, body, ir }]
create or replace function public.push_set(p_jobs jsonb)
returns int language plpgsql security definer set search_path = '' as $$
declare yo uuid := auth.uid(); n int;
begin
  if yo is null then raise exception 'sin sesion'; end if;
  if jsonb_typeof(p_jobs) is distinct from 'array' or jsonb_array_length(p_jobs) > 120 then raise exception 'lista no valida'; end if;
  perform pg_advisory_xact_lock(hashtext('push' || yo::text));
  delete from public.push_jobs where user_id = yo;
  if not exists (select 1 from public.push_subs where user_id = yo) then return 0; end if;
  insert into public.push_jobs (user_id, id, at, title, body, ir)
    select distinct on (left(x ->> 'id', 80)) yo, left(x ->> 'id', 80), (x ->> 'at')::timestamptz, left(x ->> 'title', 90), left(coalesce(x ->> 'body', ''), 180), left(coalesce(x ->> 'ir', ''), 40)
    from jsonb_array_elements(p_jobs) x
    where x ->> 'id' <> '' and x ->> 'title' <> '' and (x ->> 'at')::timestamptz between now() and now() + interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;

-- 5) Lo que usa la función "push". Pide el secreto que solo conocen la base de datos y ella.
create or replace function public.push_vapid(p_secreto text, p_nuevo jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from privado.push_conf where secreto = p_secreto) then raise exception 'no'; end if;
  if p_nuevo is not null then update privado.push_conf set vapid = p_nuevo where vapid is null; end if;
  return (select vapid from privado.push_conf);
end $$;

-- Saca los avisos que ya tocan (los borra a la vez, para no enviarlos dos veces) con los aparatos de cada persona.
create or replace function public.push_claim(p_secreto text, p_max int default 200)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  if not exists (select 1 from privado.push_conf where secreto = p_secreto) then raise exception 'no'; end if;
  with toca as (
      select user_id, id from public.push_jobs where at <= now() order by at limit p_max for update skip locked
  ), fuera as (
      delete from public.push_jobs j using toca t where j.user_id = t.user_id and j.id = t.id returning j.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'body', f.body, 'ir', f.ir,
      'subs', (select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)) from public.push_subs s where s.user_id = f.user_id)) order by f.at), '[]'::jsonb)
  into r from fuera f;
  return r;
end $$;

-- Aparatos que ya no existen (app borrada o permiso quitado).
create or replace function public.push_gone(p_secreto text, p_endpoints text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from privado.push_conf where secreto = p_secreto) then raise exception 'no'; end if;
  delete from public.push_subs where endpoint = any(p_endpoints);
end $$;

-- 6) Cada minuto: mira si hay algo que enviar y, solo entonces, llama a la función.
create or replace function privado.push_tick()
returns void language plpgsql security definer set search_path = '' as $$
declare c privado.push_conf;
begin
  select * into c from privado.push_conf;
  delete from public.push_jobs where at < now() - interval '30 minutes'; -- llegaría demasiado tarde
  if c.vapid is null or exists (select 1 from public.push_jobs where at <= now()) then
    perform net.http_post(url := c.url, body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-apuntia', c.secreto), timeout_milliseconds := 20000);
  end if;
end $$;

revoke all on function public.push_key(), public.push_on(text, text, text), public.push_off(text), public.push_set(jsonb),
  public.push_vapid(text, jsonb), public.push_claim(text, int), public.push_gone(text, text[]), privado.push_tick() from public, anon, authenticated;
grant execute on function public.push_key(), public.push_on(text, text, text), public.push_off(text), public.push_set(jsonb) to authenticated;
grant execute on function public.push_vapid(text, jsonb), public.push_claim(text, int), public.push_gone(text, text[]) to service_role;

select cron.schedule('apuntia-avisos', '* * * * *', 'select privado.push_tick()');
