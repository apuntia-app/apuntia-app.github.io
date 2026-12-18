-- Baluki Studio · base de datos en Supabase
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
