-- Apuntia Studio · base de datos en Supabase
-- Cómo usarlo: Supabase → SQL Editor → New query → pega todo esto → Run.

-- 1) Tabla con los datos de cada usuario (apuntes, calendario, chat…)
create table if not exists public.docs (
  user_id    uuid not null references auth.users(id) on delete cascade,
  id         text not null,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Cada persona solo puede ver y cambiar SUS datos.
alter table public.docs enable row level security;

drop policy if exists "docs: leer los míos" on public.docs;
create policy "docs: leer los míos" on public.docs
  for select using (auth.uid() = user_id);

drop policy if exists "docs: crear los míos" on public.docs;
create policy "docs: crear los míos" on public.docs
  for insert with check (auth.uid() = user_id);

drop policy if exists "docs: cambiar los míos" on public.docs;
create policy "docs: cambiar los míos" on public.docs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "docs: borrar los míos" on public.docs;
create policy "docs: borrar los míos" on public.docs
  for delete using (auth.uid() = user_id);

-- Supabase ya no da permiso a las tablas nuevas por su cuenta: hay que decirlo aquí.
-- Solo quien ha entrado con su cuenta (y las reglas de arriba le dejan ver solo lo suyo).
revoke all on public.docs from anon;
grant select, insert, update, delete on public.docs to authenticated;

-- Para que los cambios lleguen al momento a tus otros aparatos.
alter table public.docs replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- 2) Archivos (fotos, PDFs, diapositivas): carpeta privada por usuario.
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', false, 26214400)  -- 25 MB por archivo
on conflict (id) do nothing;

drop policy if exists "files: leer los míos" on storage.objects;
create policy "files: leer los míos" on storage.objects
  for select using (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "files: subir los míos" on storage.objects;
create policy "files: subir los míos" on storage.objects
  for insert with check (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "files: borrar los míos" on storage.objects;
create policy "files: borrar los míos" on storage.objects
  for delete using (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text);

-- 3) Plan de cada persona: sin fila (o caducado) = gratis. Solo el servidor puede cambiarlo.
create table if not exists public.plans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan    text not null default 'pro' check (plan in ('gratis', 'pro')),
  until   timestamptz  -- vacío = no caduca
);
alter table public.plans enable row level security;
drop policy if exists "plans: ver el mío" on public.plans;
create policy "plans: ver el mío" on public.plans for select using (auth.uid() = user_id);
revoke all on public.plans from anon, authenticated;
grant select on public.plans to authenticated;

-- 4) Uso de la IA por persona y día (los límites están en functions/ai/limits.ts).
create table if not exists public.ai_usage (
  user_id  uuid not null references auth.users(id) on delete cascade,
  day      date not null,
  requests int not null default 0,
  tokens   bigint not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage add column if not exists used jsonb not null default '{}';    -- usos por tipo
alter table public.ai_usage add column if not exists cost numeric not null default 0;     -- gasto en $
alter table public.ai_usage enable row level security;
drop policy if exists "ai_usage: ver el mío" on public.ai_usage;
create policy "ai_usage: ver el mío" on public.ai_usage for select using (auth.uid() = user_id);
revoke all on public.ai_usage from anon, authenticated;
grant select on public.ai_usage to authenticated;
drop function if exists public.ai_add_usage(uuid, date, int, bigint); -- versión antigua

-- Plan, usos de hoy y gasto del mes.
create or replace function public.ai_state(p_user uuid, p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'plan', coalesce((select plan from plans where user_id = p_user and (until is null or until > now())), 'gratis'),
    'used', coalesce((select used from ai_usage where user_id = p_user and day = p_day), '{}'::jsonb),
    'points', coalesce((select tokens from ai_usage where user_id = p_user and day = p_day), 0),
    'month_cost', coalesce((select sum(cost) from ai_usage where user_id = p_user and day >= date_trunc('month', p_day)::date and day <= p_day), 0));
$$;

-- Cuenta un uso si todavía queda. La fila se bloquea: dos peticiones a la vez no se saltan el límite.
create or replace function public.ai_take(p_user uuid, p_day date, p_key text, p_max int, p_points bigint)
returns text language plpgsql security definer set search_path = public as $$
declare r ai_usage;
begin
  insert into ai_usage (user_id, day) values (p_user, p_day) on conflict do nothing;
  select * into r from ai_usage where user_id = p_user and day = p_day for update;
  if r.tokens >= p_points then return 'points'; end if;
  if coalesce((r.used ->> p_key)::int, 0) >= p_max then return 'kind'; end if;
  update ai_usage set requests = requests + 1,
    used = jsonb_set(used, array[p_key], to_jsonb(coalesce((used ->> p_key)::int, 0) + 1))
    where user_id = p_user and day = p_day;
  return 'ok';
end $$;

create or replace function public.ai_give_back(p_user uuid, p_day date, p_key text)
returns void language sql security definer set search_path = public as $$
  update ai_usage set used = jsonb_set(used, array[p_key], to_jsonb(greatest(0, coalesce((used ->> p_key)::int, 0) - 1)))
    where user_id = p_user and day = p_day;
$$;

create or replace function public.ai_spend(p_user uuid, p_day date, p_points bigint, p_cost numeric)
returns void language sql security definer set search_path = public as $$
  insert into ai_usage (user_id, day, tokens, cost) values (p_user, p_day, p_points, p_cost)
  on conflict (user_id, day) do update set tokens = ai_usage.tokens + excluded.tokens, cost = ai_usage.cost + excluded.cost;
$$;

-- Solo el servidor (service_role) puede usar estas funciones; los usuarios no.
revoke all on function public.ai_state(uuid, date), public.ai_take(uuid, date, text, int, bigint),
  public.ai_give_back(uuid, date, text), public.ai_spend(uuid, date, bigint, numeric) from public, anon, authenticated;
grant execute on function public.ai_state(uuid, date), public.ai_take(uuid, date, text, int, bigint),
  public.ai_give_back(uuid, date, text), public.ai_spend(uuid, date, bigint, numeric) to service_role;

-- 5) Botón «Borrar mi cuenta»: cada persona solo puede borrar la SUYA.
-- La app quita antes los archivos; al borrar la cuenta se van solos sus datos, su plan y su uso de la IA.
create or replace function public.delete_my_account(confirmar boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare yo uuid := auth.uid();
begin
  if yo is null then raise exception 'sin sesion'; end if;
  if not confirmar then return 'listo'; end if;
  if exists (select 1 from storage.objects where bucket_id = 'files' and split_part(name, '/', 1) = yo::text) then
    raise exception 'quedan archivos';
  end if;
  delete from auth.users where id = yo;
  return 'borrada';
end $$;
revoke all on function public.delete_my_account(boolean) from public, anon;
grant execute on function public.delete_my_account(boolean) to authenticated;
