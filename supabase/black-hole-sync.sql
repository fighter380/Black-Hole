begin;

insert into storage.buckets (id, name, public, file_size_limit)
values ('black-hole-backups', 'black-hole-backups', false, 8388608)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "Black Hole upload own backups" on storage.objects;
drop policy if exists "Black Hole read own backups" on storage.objects;
create policy "Black Hole upload own backups"
on storage.objects for insert to authenticated
with check (bucket_id = 'black-hole-backups' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Black Hole read own backups"
on storage.objects for select to authenticated
using (bucket_id = 'black-hole-backups' and (storage.foldername(name))[1] = (select auth.uid())::text);

create table if not exists public.black_hole_sync_files (
  owner_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  path text not null check (octet_length(path) between 1 and 768),
  hash text check (hash ~ '^[0-9a-f]{64}$'),
  revision uuid not null,
  primary key (owner_id, path)
);

alter table public.black_hole_sync_files enable row level security;
revoke all on public.black_hole_sync_files from public, anon, authenticated;
grant select, insert, update on public.black_hole_sync_files to authenticated;
drop policy if exists "Black Hole own file revisions" on public.black_hole_sync_files;
create policy "Black Hole own file revisions"
on public.black_hole_sync_files for all to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

create table if not exists public.black_hole_sync_revisions (
  owner_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  revision uuid not null,
  path text not null check (octet_length(path) between 1 and 768),
  hash text check (hash ~ '^[0-9a-f]{64}$'),
  saved_at timestamptz not null default now(),
  primary key (owner_id, revision)
);

alter table public.black_hole_sync_revisions enable row level security;
revoke all on public.black_hole_sync_revisions from public, anon, authenticated;
grant select, insert on public.black_hole_sync_revisions to authenticated;
drop policy if exists "Black Hole own revision history" on public.black_hole_sync_revisions;
create policy "Black Hole own revision history"
on public.black_hole_sync_revisions for all to authenticated
using (owner_id = (select auth.uid()))
with check (owner_id = (select auth.uid()));

create or replace function public.black_hole_sync_commit(
  p_path text, p_hash text, p_previous uuid, p_revision uuid
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_previous is null then
    insert into public.black_hole_sync_files (path, hash, revision)
    values (p_path, p_hash, p_revision)
    on conflict (owner_id, path) do nothing;
  else
    update public.black_hole_sync_files
      set hash = p_hash, revision = p_revision
      where owner_id = (select auth.uid()) and path = p_path and revision = p_previous;
  end if;
  if not found then
    return false;
  end if;
  insert into public.black_hole_sync_revisions (path, hash, revision)
  values (p_path, p_hash, p_revision);
  return true;
end;
$$;

revoke all on function public.black_hole_sync_commit(text, text, uuid, uuid) from public, anon;
grant execute on function public.black_hole_sync_commit(text, text, uuid, uuid) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'black_hole_sync_files'
  ) then
    alter publication supabase_realtime add table public.black_hole_sync_files;
  end if;
end;
$$;

commit;
