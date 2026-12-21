-- 005_security_verification.sql
-- Run after 004_seed.sql. Adds separation-of-duties verification and safe record fetch.

begin;

-- Mayor-only full record fetch for editing (do not expose to other roles)
create or replace function public.get_resident_by_id(p_id bigint)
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
    raise exception 'Only Mayor can load full resident record.';
  end if;
  select to_jsonb(r) into v_row from public.residents r where r.id = p_id;
  if v_row is null then raise exception 'Resident not found.'; end if;
  -- include household members
  v_row := v_row || jsonb_build_object(
    'household_members',
    coalesce((select jsonb_agg(jsonb_build_object('full_name',h.full_name,'relation',h.relation,'date_of_birth',h.date_of_birth,'age',h.age,'sex',h.sex) order by h.id)
      from public.household_members h where h.resident_id = p_id), '[]'::jsonb)
  );
  return v_row;
end;
$$;

-- Verification-only update (MCR or Mayor). Does NOT allow editing personal/master data.
create or replace function public.verify_resident_record(
  p_resident_id bigint,
  p_verification_status public.verification_status,
  p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_old jsonb;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found then raise exception 'Not authorized.'; end if;
  if v_profile.role not in ('mayor','mcr') then
    raise exception 'Only Mayor or MCR can verify resident records.';
  end if;

  select to_jsonb(r) into v_old from public.residents r where id = p_resident_id;
  if v_old is null then raise exception 'Resident not found.'; end if;

  update public.residents
  set verification_status = p_verification_status,
      remarks = coalesce(nullif(p_remarks,''), remarks),
      verified_by_name = v_profile.full_name,
      verified_by_position = case when v_profile.role = 'mcr' then 'MCR' else 'Mayor''s Office' end,
      verification_date = current_date,
      updated_by = auth.uid()
  where id = p_resident_id;

  perform public.log_audit('VERIFY','residents', p_resident_id::text, v_old,
    (select to_jsonb(r) from public.residents r where id=p_resident_id),
    p_remarks);
end;
$$;

-- Mayor-only registration/final status update (approve/release) with audit
create or replace function public.update_resident_registration_status(
  p_resident_id bigint,
  p_registration_status public.registration_status,
  p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_old jsonb;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found or v_profile.role <> 'mayor' then
    raise exception 'Only Mayor can update registration status.';
  end if;
  select to_jsonb(r) into v_old from public.residents r where id = p_resident_id;
  if v_old is null then raise exception 'Resident not found.'; end if;
  update public.residents
  set registration_status = p_registration_status,
      remarks = coalesce(nullif(p_remarks,''), remarks),
      updated_by = auth.uid()
  where id = p_resident_id;
  perform public.log_audit('REGISTRATION_STATUS','residents', p_resident_id::text, v_old,
    (select to_jsonb(r) from public.residents r where id=p_resident_id), p_remarks);
end;
$$;

grant execute on function public.get_resident_by_id(bigint) to authenticated;
grant execute on function public.verify_resident_record(bigint, public.verification_status, text) to authenticated;
grant execute on function public.update_resident_registration_status(bigint, public.registration_status, text) to authenticated;

commit;
-- tighten direct table reads to reduce data exposure
-- Residents contain PII: block direct client SELECT. Use RPCs (get_residents_overview / get_resident_by_id).
drop policy if exists residents_select_staff on public.residents;
create policy residents_select_mayor_only on public.residents
for select to authenticated using (public.is_mayor());

-- household_members: mayor only (PII). MCR uses no direct household read.
drop policy if exists household_select_staff on public.household_members;
create policy household_select_mayor_only on public.household_members
for select to authenticated using (public.is_mayor());

-- service_declarations: restrict to mayor/mcr
drop policy if exists declarations_select_staff on public.service_declarations;
create policy declarations_select_staff on public.service_declarations
for select to authenticated using (public.is_mayor() or public.current_role() = 'mcr');

-- service_transactions: staff can read (needed for eligibility/history) - keep
-- profiles: already own or mayor
-- audit_log: mayor only - keep

-- Revoke default anon/authenticated broadness is handled by RLS; ensure no anon grants.
revoke all on public.residents from anon;
revoke all on public.household_members from anon;
revoke all on public.service_declarations from anon;
revoke all on public.service_transactions from anon;
revoke all on public.service_types from anon;
revoke all on public.audit_log from anon;
revoke all on public.profiles from anon;
