-- 002_rls_policies.sql
-- Strict RLS for government use. Run after 001_schema.sql.

begin;

alter table public.profiles enable row level security;
alter table public.residents enable row level security;
alter table public.household_members enable row level security;
alter table public.service_declarations enable row level security;
alter table public.service_types enable row level security;
alter table public.service_transactions enable row level security;
alter table public.audit_log enable row level security;

-- Force RLS for table owners too (defense in depth)
alter table public.profiles force row level security;
alter table public.residents force row level security;
alter table public.household_members force row level security;
alter table public.service_declarations force row level security;
alter table public.service_types force row level security;
alter table public.service_transactions force row level security;
alter table public.audit_log force row level security;

-- Helper: current user's role
create or replace function public.current_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and is_active = true;
$$;

create or replace function public.is_mayor()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'mayor' and is_active = true);
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active = true);
$$;

-- PROFILES
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
for select to authenticated
using (id = auth.uid() or public.is_mayor());

drop policy if exists profiles_update_mayor on public.profiles;
create policy profiles_update_mayor on public.profiles
for update to authenticated
using (public.is_mayor())
with check (public.is_mayor());

-- No direct insert/delete of profiles by clients (use SQL/Admin API)

-- RESIDENTS (master record)
drop policy if exists residents_select_staff on public.residents;
create policy residents_select_staff on public.residents
for select to authenticated
using (public.is_staff());

drop policy if exists residents_insert_mayor on public.residents;
create policy residents_insert_mayor on public.residents
for insert to authenticated
with check (public.is_mayor());

drop policy if exists residents_update_mayor on public.residents;
create policy residents_update_mayor on public.residents
for update to authenticated
using (public.is_mayor())
with check (public.is_mayor());

drop policy if exists residents_delete_mayor on public.residents;
create policy residents_delete_mayor on public.residents
for delete to authenticated
using (public.is_mayor());

-- HOUSEHOLD MEMBERS
drop policy if exists household_select_staff on public.household_members;
create policy household_select_staff on public.household_members
for select to authenticated using (public.is_staff());

drop policy if exists household_insert_mayor on public.household_members;
create policy household_insert_mayor on public.household_members
for insert to authenticated with check (public.is_mayor());

drop policy if exists household_update_mayor on public.household_members;
create policy household_update_mayor on public.household_members
for update to authenticated using (public.is_mayor()) with check (public.is_mayor());

drop policy if exists household_delete_mayor on public.household_members;
create policy household_delete_mayor on public.household_members
for delete to authenticated using (public.is_mayor());

-- SERVICE DECLARATIONS (21-A, encoded as part of resident record by Mayor)
drop policy if exists declarations_select_staff on public.service_declarations;
create policy declarations_select_staff on public.service_declarations
for select to authenticated using (public.is_staff());

drop policy if exists declarations_insert_mayor on public.service_declarations;
create policy declarations_insert_mayor on public.service_declarations
for insert to authenticated with check (public.is_mayor());

drop policy if exists declarations_update_mayor on public.service_declarations;
create policy declarations_update_mayor on public.service_declarations
for update to authenticated using (public.is_mayor()) with check (public.is_mayor());

drop policy if exists declarations_delete_mayor on public.service_declarations;
create policy declarations_delete_mayor on public.service_declarations
for delete to authenticated using (public.is_mayor());

-- SERVICE TYPES (settings)
drop policy if exists service_types_select_staff on public.service_types;
create policy service_types_select_staff on public.service_types
for select to authenticated using (public.is_staff());

drop policy if exists service_types_insert_mayor on public.service_types;
create policy service_types_insert_mayor on public.service_types
for insert to authenticated with check (public.is_mayor());

drop policy if exists service_types_update_mayor on public.service_types;
create policy service_types_update_mayor on public.service_types
for update to authenticated using (public.is_mayor()) with check (public.is_mayor());

-- SERVICE TRANSACTIONS
-- All staff can read (needed for eligibility/history). 
drop policy if exists service_tx_select_staff on public.service_transactions;
create policy service_tx_select_staff on public.service_transactions
for select to authenticated using (public.is_staff());

-- Mayor can insert any; departments can insert only for their own office.
drop policy if exists service_tx_insert_scoped on public.service_transactions;
create policy service_tx_insert_scoped on public.service_transactions
for insert to authenticated
with check (
  public.is_mayor()
  or (
    public.is_staff()
    and office = public.current_role()
    and office in ('mswdo','mho','agriculture','mdrrmo','mcr')
  )
);

-- Mayor can update any; departments can update only their own office transactions (for status marking)
drop policy if exists service_tx_update_scoped on public.service_transactions;
create policy service_tx_update_scoped on public.service_transactions
for update to authenticated
using (
  public.is_mayor()
  or (public.is_staff() and office = public.current_role() and office in ('mswdo','mho','agriculture','mdrrmo','mcr'))
)
with check (
  public.is_mayor()
  or (public.is_staff() and office = public.current_role() and office in ('mswdo','mho','agriculture','mdrrmo','mcr'))
);

-- No delete by clients (audit integrity). Mayor can delete via SQL only if needed.

-- AUDIT LOG
drop policy if exists audit_select_mayor on public.audit_log;
create policy audit_select_mayor on public.audit_log
for select to authenticated using (public.is_mayor());

-- No direct insert/update/delete by clients. Functions (SECURITY DEFINER) write audit rows.

commit;
