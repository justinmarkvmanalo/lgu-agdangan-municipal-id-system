begin;

create table if not exists public.households (
  id bigint generated always as identity primary key,
  household_code text not null unique,
  head_resident_id bigint references public.residents(id) on delete set null,
  barangay text,
  address text,
  created_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists households_head_idx on public.households(head_resident_id);
create index if not exists households_code_idx on public.households(household_code);

alter table public.residents add column if not exists household_id bigint references public.households(id) on delete set null;
alter table public.residents add column if not exists relationship_to_head text;
alter table public.residents add column if not exists is_household_head boolean not null default false;
alter table public.residents add column if not exists photo_path text;
alter table public.residents add column if not exists proof_of_residency_path text;
alter table public.residents add column if not exists government_id_path text;

create index if not exists residents_household_idx on public.residents(household_id);

alter table public.household_members add column if not exists household_id bigint references public.households(id) on delete cascade;
alter table public.household_members alter column resident_id drop not null;
create index if not exists household_members_household_idx on public.household_members(household_id);

do $$
begin
  alter table public.household_members
  add constraint household_members_owner_check check (resident_id is not null or household_id is not null);
exception when duplicate_object then null;
end $$;

drop trigger if exists households_set_updated_at on public.households;
create trigger households_set_updated_at before update on public.households for each row execute function public.set_updated_at();

alter table public.households enable row level security;
drop policy if exists households_select_mayor on public.households;
create policy households_select_mayor on public.households for select to authenticated using (public.is_mayor());
drop policy if exists households_insert_mayor on public.households;
create policy households_insert_mayor on public.households for insert to authenticated with check (public.is_mayor());
drop policy if exists households_update_mayor on public.households;
create policy households_update_mayor on public.households for update to authenticated using (public.is_mayor()) with check (public.is_mayor());

drop policy if exists household_members_insert_mayor on public.household_members;
create policy household_members_insert_mayor on public.household_members for insert to authenticated with check (public.is_mayor());
drop policy if exists household_members_update_mayor on public.household_members;
create policy household_members_update_mayor on public.household_members for update to authenticated using (public.is_mayor()) with check (public.is_mayor());
drop policy if exists household_members_delete_mayor on public.household_members;
create policy household_members_delete_mayor on public.household_members for delete to authenticated using (public.is_mayor());

create or replace function public.create_or_get_household(
  p_household_id bigint default null,
  p_household_code text default null,
  p_head_resident_id bigint default null,
  p_address text default null,
  p_barangay text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
  v_id bigint;
  v_code text;
  v_i integer;
  v_row jsonb;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is distinct from 'mayor' then
    raise exception 'Only Mayor can manage household groups.';
  end if;

  if p_household_id is not null then
    select h.id into v_id from public.households h where h.id = p_household_id;
    if v_id is not null then
      return (select to_jsonb(h) from public.households h where h.id = v_id);
    end if;
  end if;

  v_code := upper(btrim(coalesce(p_household_code, '')));
  if v_code <> '' then
    select h.id into v_id from public.households h where h.household_code = v_code;
    if v_id is not null then
      return (select to_jsonb(h) from public.households h where h.id = v_id);
    end if;
  else
    for v_i in 1..100 loop
      v_code := 'HH-' || to_char(current_date, 'YYYY') || '-' || lpad(floor(random() * 1000000)::bigint::text, 6, '0');
      exit when not exists (select 1 from public.households h where h.household_code = v_code);
    end loop;
    if exists (select 1 from public.households h where h.household_code = v_code) then
      raise exception 'Could not generate a unique household code. Try again.';
    end if;
  end if;

  insert into public.households (household_code, head_resident_id, barangay, address, created_by, updated_by)
  values (v_code, p_head_resident_id, nullif(btrim(coalesce(p_barangay,'')), ''), nullif(btrim(coalesce(p_address,'')), ''), auth.uid(), auth.uid())
  returning id into v_id;

  select to_jsonb(h) into v_row from public.households h where h.id = v_id;
  return v_row;
end;
$$;

create or replace function public.search_households(p_query text default '')
returns table (id bigint, household_code text, head_name text, address text, member_count integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
  q text;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is distinct from 'mayor' then
    raise exception 'Only Mayor can search household groups.';
  end if;
  q := lower(btrim(coalesce(p_query, '')));

  return query
  select h.id,
         h.household_code,
         coalesce(nullif(trim(concat_ws(' ', head.first_name, head.middle_name, head.last_name)), ''), 'No head assigned'),
         coalesce(h.address, ''),
         ((select count(*) from public.residents r where r.household_id = h.id)
           + (select count(*) from public.household_members hm where hm.household_id = h.id and hm.resident_id is null))::integer
  from public.households h
  left join public.residents head on head.id = h.head_resident_id
  where q = ''
     or lower(h.household_code) like '%' || q || '%'
     or lower(coalesce(h.address,'')) like '%' || q || '%'
     or lower(coalesce(h.barangay,'')) like '%' || q || '%'
     or lower(coalesce(head.first_name,'')) like '%' || q || '%'
     or lower(coalesce(head.last_name,'')) like '%' || q || '%'
  order by h.created_at desc
  limit 30;
end;
$$;

create or replace function public.get_household_by_id(p_household_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
  v_row jsonb;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is distinct from 'mayor' then
    raise exception 'Only Mayor can view household groups.';
  end if;

  select jsonb_build_object(
    'id', h.id,
    'household_code', h.household_code,
    'head_resident_id', h.head_resident_id,
    'head_name', coalesce(nullif(trim(concat_ws(' ', head.first_name, head.middle_name, head.last_name)), ''), 'No head assigned'),
    'address', coalesce(h.address,''),
    'barangay', coalesce(h.barangay,''),
    'residents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'name', concat_ws(' ', r.last_name, r.first_name, r.middle_name),
        'relationship_to_head', r.relationship_to_head,
        'is_household_head', r.is_household_head
      ) order by r.is_household_head desc, r.last_name, r.first_name)
      from public.residents r where r.household_id = h.id
    ), '[]'::jsonb),
    'other_members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'full_name', hm.full_name,
        'relation', hm.relation,
        'date_of_birth', hm.date_of_birth,
        'age', hm.age,
        'sex', hm.sex
      ) order by hm.id)
      from public.household_members hm where hm.household_id = h.id and hm.resident_id is null
    ), '[]'::jsonb)
  ) into v_row
  from public.households h
  left join public.residents head on head.id = h.head_resident_id
  where h.id = p_household_id;

  if v_row is null then raise exception 'Household not found.'; end if;
  return v_row;
end;
$$;

create or replace function public.link_resident_to_household(
  p_resident_id bigint,
  p_household_id bigint,
  p_relationship_to_head text default null,
  p_is_household_head boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
  v_old jsonb;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is distinct from 'mayor' then
    raise exception 'Only Mayor can link residents to households.';
  end if;
  if not exists (select 1 from public.residents r where r.id = p_resident_id) then
    raise exception 'Resident not found.';
  end if;
  if not exists (select 1 from public.households h where h.id = p_household_id) then
    raise exception 'Household not found.';
  end if;

  select to_jsonb(r) into v_old from public.residents r where r.id = p_resident_id;

  update public.residents
  set household_id = p_household_id,
      relationship_to_head = nullif(btrim(coalesce(p_relationship_to_head,'')), ''),
      is_household_head = coalesce(p_is_household_head, false),
      updated_by = auth.uid()
  where id = p_resident_id;

  update public.household_members
  set household_id = p_household_id
  where resident_id = p_resident_id;

  if coalesce(p_is_household_head, false) then
    update public.households
    set head_resident_id = p_resident_id, updated_by = auth.uid()
    where id = p_household_id;
  end if;

  perform public.log_audit('LINK_HOUSEHOLD', 'residents', p_resident_id::text, v_old,
    (select to_jsonb(r) from public.residents r where r.id = p_resident_id), p_household_id::text);
end;
$$;

create or replace function public.add_household_member(
  p_household_id bigint,
  p_full_name text,
  p_relation text default null,
  p_date_of_birth date default null,
  p_age integer default null,
  p_sex text default null
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
  v_id bigint;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is distinct from 'mayor' then
    raise exception 'Only Mayor can add household members.';
  end if;
  if btrim(coalesce(p_full_name,'')) = '' then raise exception 'Full name is required.'; end if;
  if not exists (select 1 from public.households h where h.id = p_household_id) then
    raise exception 'Household not found.';
  end if;

  insert into public.household_members (household_id, full_name, relation, date_of_birth, age, sex)
  values (p_household_id, btrim(p_full_name), nullif(btrim(coalesce(p_relation,'')), ''), p_date_of_birth, p_age, nullif(btrim(coalesce(p_sex,'')), ''))
  returning id into v_id;

  perform public.log_audit('ADD_HOUSEHOLD_MEMBER', 'household_members', v_id::text, null,
    (select to_jsonb(hm) from public.household_members hm where hm.id = v_id), null);
  return v_id;
end;
$$;

create or replace function public.save_resident_document_paths(
  p_resident_id bigint,
  p_photo_path text default null,
  p_proof_path text default null,
  p_government_id_path text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
  v_old jsonb;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is distinct from 'mayor' then
    raise exception 'Only Mayor can save resident documents.';
  end if;

  select to_jsonb(r) into v_old from public.residents r where r.id = p_resident_id;
  if v_old is null then raise exception 'Resident not found.'; end if;

  update public.residents
  set photo_path = coalesce(nullif(btrim(coalesce(p_photo_path,'')), ''), photo_path),
      proof_of_residency_path = coalesce(nullif(btrim(coalesce(p_proof_path,'')), ''), proof_of_residency_path),
      government_id_path = coalesce(nullif(btrim(coalesce(p_government_id_path,'')), ''), government_id_path),
      updated_by = auth.uid()
  where id = p_resident_id;

  perform public.log_audit('DOCUMENTS', 'residents', p_resident_id::text, v_old,
    (select to_jsonb(r) from public.residents r where r.id = p_resident_id), null);
end;
$$;

grant execute on function public.create_or_get_household(bigint, text, bigint, text, text) to authenticated;
grant execute on function public.search_households(text) to authenticated;
grant execute on function public.get_household_by_id(bigint) to authenticated;
grant execute on function public.link_resident_to_household(bigint, bigint, text, boolean) to authenticated;
grant execute on function public.add_household_member(bigint, text, text, date, integer, text) to authenticated;
grant execute on function public.save_resident_document_paths(bigint, text, text, text) to authenticated;

revoke all on public.households from anon;

insert into storage.buckets (id, name, public)
values ('resident-documents', 'resident-documents', false)
on conflict (id) do nothing;
update storage.buckets set public = false where id = 'resident-documents';

drop policy if exists resident_documents_select_mayor on storage.objects;
create policy resident_documents_select_mayor on storage.objects
for select to authenticated using (bucket_id = 'resident-documents' and public.is_mayor());
drop policy if exists resident_documents_insert_mayor on storage.objects;
create policy resident_documents_insert_mayor on storage.objects
for insert to authenticated with check (bucket_id = 'resident-documents' and public.is_mayor());
drop policy if exists resident_documents_update_mayor on storage.objects;
create policy resident_documents_update_mayor on storage.objects
for update to authenticated using (bucket_id = 'resident-documents' and public.is_mayor()) with check (bucket_id = 'resident-documents' and public.is_mayor());
drop policy if exists resident_documents_delete_mayor on storage.objects;
create policy resident_documents_delete_mayor on storage.objects
for delete to authenticated using (bucket_id = 'resident-documents' and public.is_mayor());

commit;
