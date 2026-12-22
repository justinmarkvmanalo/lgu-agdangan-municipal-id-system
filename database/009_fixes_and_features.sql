-- 009_fixes_and_features.sql
-- Turok sa Alaga is pet anti-rabies vaccination managed by Agriculture.
update public.service_types
set name = 'Turok sa Alaga (Pet Anti-Rabies Vaccination)',
    office = 'agriculture',
    notes = 'Pet vaccination service handled by Agriculture; once every 12 months per animal.'
where code = 'turok_alaga';

insert into public.service_types (code, name, office, interval_type, interval_months, requires_same_medicine_check, blocks_same_medicine_code, notes)
values ('scholarship', 'Scholarship / Educational Assistance', 'mswdo', 'none', null, false, null,
        'Record actual scholarship or educational assistance distributions.')
on conflict (code) do update set
  name = excluded.name,
  office = excluded.office,
  interval_type = excluded.interval_type,
  interval_months = excluded.interval_months,
  requires_same_medicine_check = excluded.requires_same_medicine_check,
  blocks_same_medicine_code = excluded.blocks_same_medicine_code,
  notes = excluded.notes,
  is_active = true;

-- Normalize name order and punctuation so an encoded resident replaces the
-- same person previously entered as an unencoded household member.
create or replace function public.household_name_key(p_name text)
returns text
language sql
immutable
as $$
  select coalesce(string_agg(word, ' ' order by word), '')
  from regexp_split_to_table(
    lower(regexp_replace(coalesce(p_name, ''), '[^[:alnum:]]+', ' ', 'g')),
    '\s+'
  ) as words(word)
  where word <> '';
$$;

-- Match normalized names even when one entry uses a middle initial and the
-- other has the full middle name (for example, "Adreian U. Chavenia").
create or replace function public.household_names_match(p_left text, p_right text)
returns boolean
language sql
immutable
as $$
  with names as (
    select string_to_array(public.household_name_key(p_left), ' ') as left_words,
           string_to_array(public.household_name_key(p_right), ' ') as right_words
  )
  select cardinality(left_words) > 0
     and cardinality(left_words) = cardinality(right_words)
     and not exists (
       select 1
       from generate_subscripts(left_words, 1) as indexes(i)
       where left_words[i] <> right_words[i]
         and not (
           (length(left_words[i]) = 1 and left(right_words[i], 1) = left_words[i])
           or (length(right_words[i]) = 1 and left(left_words[i], 1) = right_words[i])
         )
     )
  from names;
$$;

-- Keep household_no as the shared household size (minimum 1), including
-- encoded residents and distinct unencoded household members.
create or replace function public.sync_household_member_count(p_household_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_household_id is null then return; end if;

  select greatest(1,
    (select count(*)::integer from public.residents r where r.household_id = p_household_id) +
    (select count(distinct public.household_name_key(hm.full_name))::integer
     from public.household_members hm
     where (hm.household_id = p_household_id or hm.resident_id in (
         select r.id from public.residents r where r.household_id = p_household_id
       ))
       and btrim(coalesce(hm.full_name, '')) <> ''
       and not exists (
         select 1 from public.residents r
         where r.household_id = p_household_id
           and public.household_names_match(
             concat_ws(' ', r.first_name, r.middle_name, r.last_name, r.suffix), hm.full_name
           )
       )
    )
  ) into v_count;

  update public.residents
  set household_no = v_count
  where household_id = p_household_id
    and household_no is distinct from v_count;
end;
$$;

create or replace function public.sync_household_count_from_resident()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and old.household_id is distinct from new.household_id then
    perform public.sync_household_member_count(old.household_id);
  end if;
  perform public.sync_household_member_count(new.household_id);
  return new;
end;
$$;

drop trigger if exists residents_sync_household_count on public.residents;
create trigger residents_sync_household_count
after insert or update of household_id on public.residents
for each row execute function public.sync_household_count_from_resident();

create or replace function public.sync_household_count_from_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_household_id bigint;
  v_new_household_id bigint;
begin
  if tg_op = 'DELETE' then
    select coalesce(old.household_id, r.household_id) into v_old_household_id
    from (select 1) x left join public.residents r on r.id = old.resident_id;
    perform public.sync_household_member_count(v_old_household_id);
    return old;
  end if;
  select coalesce(new.household_id, r.household_id) into v_new_household_id
  from (select 1) x left join public.residents r on r.id = new.resident_id;
  if tg_op = 'UPDATE' then
    select coalesce(old.household_id, r.household_id) into v_old_household_id
    from (select 1) x left join public.residents r on r.id = old.resident_id;
    if v_old_household_id is distinct from v_new_household_id then
      perform public.sync_household_member_count(v_old_household_id);
    end if;
  end if;
  perform public.sync_household_member_count(v_new_household_id);
  return new;
end;
$$;

drop trigger if exists household_members_sync_household_count on public.household_members;
create trigger household_members_sync_household_count
after insert or update of household_id, full_name or delete on public.household_members
for each row execute function public.sync_household_count_from_member();

do $$
declare
  hh record;
begin
  for hh in select id from public.households loop
    perform public.sync_household_member_count(hh.id);
  end loop;
end;
$$;
-- Comprehensive update (safe/idempotent after 007_id_cards.sql or 008_separation_of_duties.sql).
-- Fixes & features:
--   1. Mayor is Super Admin (full encode/edit/verify/approve/release/override/settings/audit power)
--   2. MCR is Verifier (full civil-registry, residency, household, docs, and duplicate-flag read access + verify/approve)
--   3. Health (MHO), MSWDO, Agriculture, MDRRMO get ALL data related to their office and ONLY data related to their office
--   4. Duplicate entry detection & flagging (exact name+DOB, gov ID, PhilHealth, same name, contact)
--   5. Accurate barangay column + smart fallback parser (prevents "Agdangan" appearing as barangay)
--   6. Correct household / family grouping including solo (1-member) households & deduplicated member counts
--   7. Server-side age & gender sanitization (prevents misplaced data)
--   8. Admin settings RPC (service_types) + Audit log RPC + Verified ID card support

begin;

-- =========================
-- 1) Ensure columns exist on public.residents
-- =========================
alter table public.residents add column if not exists barangay text;
alter table public.residents add column if not exists signature_path text;
alter table public.residents add column if not exists encoded_by_name text;
alter table public.residents add column if not exists encoded_at timestamptz;
alter table public.residents add column if not exists verified_by uuid references public.profiles(id);
alter table public.residents add column if not exists approved_by uuid references public.profiles(id);
alter table public.residents add column if not exists approved_by_name text;
alter table public.residents add column if not exists approved_at timestamptz;
alter table public.residents add column if not exists released_by uuid references public.profiles(id);
alter table public.residents add column if not exists released_by_name text;
alter table public.residents add column if not exists released_at timestamptz;
alter table public.residents add column if not exists possible_duplicate boolean not null default false;
alter table public.residents add column if not exists duplicate_flag_reason text;
alter table public.residents add column if not exists duplicate_of_id bigint references public.residents(id) on delete set null;

create index if not exists residents_duplicate_idx on public.residents(possible_duplicate) where possible_duplicate = true;
create index if not exists residents_dob_idx on public.residents(date_of_birth);
create index if not exists residents_gov_id_idx on public.residents(lower(gov_id_number)) where gov_id_number is not null;
create index if not exists residents_philhealth_idx on public.residents(lower(philhealth_no)) where philhealth_no is not null;
create index if not exists residents_barangay_col_idx on public.residents(lower(barangay));

-- Backfill encoded_by_name/encoded_at where missing
update public.residents r
set encoded_by_name = coalesce(r.encoded_by_name, p.full_name),
    encoded_at = coalesce(r.encoded_at, r.created_at)
from public.profiles p
where r.encoded_by = p.id
  and (r.encoded_by_name is null or r.encoded_at is null);

-- =========================
-- 2) Helper: extract real barangay from address string
-- =========================
create or replace function public.extract_agdangan_barangay(p_address text)
returns text
language plpgsql
immutable
as $$
declare
  v_addr text := coalesce(trim(p_address), '');
  v_known text[] := array[
    'Ibabang Kinagunan','Ilayang Kinagunan',
    'Kanlurang Calutan','Kanlurang Maligaya',
    'Silangang Calutan','Silangang Maligaya',
    'Poblacion II','Poblacion I',
    'Binagbag','Dayap','Salvacion','Sildora'
  ];
  v_b text;
  v_p1 text;
  v_p2 text;
begin
  if v_addr = '' then return null; end if;
  foreach v_b in array v_known loop
    if lower(v_addr) like '%' || lower(v_b) || '%' then
      return v_b;
    end if;
  end loop;
  v_p1 := trim(split_part(v_addr, ',', 1));
  v_p2 := trim(split_part(v_addr, ',', 2));
  if v_p2 <> '' and lower(v_p2) not in ('agdangan', 'quezon') then
    return v_p2;
  end if;
  if v_p1 <> '' and lower(v_p1) not in ('agdangan', 'quezon') then
    return v_p1;
  end if;
  return null;
end;
$$;

-- Backfill barangay column where missing
update public.residents
set barangay = public.extract_agdangan_barangay(current_address)
where barangay is null and current_address is not null;

-- Helper: normalized digits for phone matching
create or replace function public.normalize_phone_digits(p_phone text)
returns text
language sql
immutable
as $$
  select nullif(right(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 10), '');
$$;

-- Helper: is_verifier (Mayor OR MCR)
create or replace function public.is_verifier()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and is_active = true and role in ('mayor','mcr')
  );
$$;

-- =========================
-- 3) RLS policies: account-scoped access
-- =========================
alter table public.households enable row level security;
drop policy if exists households_select_mayor on public.households;
drop policy if exists households_select_verifiers on public.households;
create policy households_select_verifiers on public.households
for select to authenticated using (public.is_verifier());

drop policy if exists households_insert_mayor on public.households;
create policy households_insert_mayor on public.households
for insert to authenticated with check (public.is_mayor());

drop policy if exists households_update_mayor on public.households;
create policy households_update_mayor on public.households
for update to authenticated using (public.is_mayor()) with check (public.is_mayor());

-- Service transactions: Mayor sees all; each dept sees own office; MHO also reads aics_medical (same-medicine rule); MCR reads none directly
drop policy if exists service_tx_select_staff on public.service_transactions;
drop policy if exists service_tx_select_scoped on public.service_transactions;
create policy service_tx_select_scoped on public.service_transactions
for select to authenticated
using (
  public.is_mayor()
  or (public.is_staff() and office = public.current_role())
  or (public.current_role() = 'mho' and service_code = 'aics_medical')
);

-- Storage: MCR can view uploaded docs read-only for verification; Mayor has full CRUD
drop policy if exists resident_documents_select_mayor on storage.objects;
drop policy if exists resident_documents_select_verifiers on storage.objects;
create policy resident_documents_select_verifiers on storage.objects
for select to authenticated using (bucket_id = 'resident-documents' and public.is_verifier());

-- Service declarations: Mayor & MCR direct select (depts get scoped declarations via get_role_residents RPC)
drop policy if exists declarations_select_staff on public.service_declarations;
create policy declarations_select_staff on public.service_declarations
for select to authenticated using (public.is_verifier());

-- Residents direct select: Mayor only (MCR and depts use role-scoped RPCs)
drop policy if exists residents_select_staff on public.residents;
drop policy if exists residents_select_mayor_only on public.residents;
create policy residents_select_mayor_only on public.residents
for select to authenticated using (public.is_mayor());

-- Household members direct select: Mayor only (MCR uses get_household_by_id / get_resident_by_id)
drop policy if exists household_select_staff on public.household_members;
drop policy if exists household_select_mayor_only on public.household_members;
create policy household_select_mayor_only on public.household_members
for select to authenticated using (public.is_mayor());

-- =========================
-- 4) Duplicate entry detection RPC (Mayor & MCR)
-- =========================
create or replace function public.check_duplicate_residents(
  p_first_name text,
  p_middle_name text default null,
  p_last_name text default null,
  p_date_of_birth date default null,
  p_exclude_id bigint default null,
  p_contact_no text default null,
  p_gov_id_number text default null,
  p_philhealth_no text default null
)
returns table (
  id bigint,
  municipal_id_no text,
  full_name text,
  date_of_birth date,
  barangay text,
  verification_status text,
  registration_status text,
  match_reasons text[],
  severity text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_fn text := lower(regexp_replace(trim(coalesce(p_first_name,'')), '\s+', ' ', 'g'));
  v_mn text := lower(regexp_replace(trim(coalesce(p_middle_name,'')), '\s+', ' ', 'g'));
  v_ln text := lower(regexp_replace(trim(coalesce(p_last_name,'')), '\s+', ' ', 'g'));
  v_gov text := lower(regexp_replace(trim(coalesce(p_gov_id_number,'')), '[\s\-]+', '', 'g'));
  v_ph text := lower(regexp_replace(trim(coalesce(p_philhealth_no,'')), '[\s\-]+', '', 'g'));
  v_phone text := public.normalize_phone_digits(p_contact_no);
begin
  if not public.is_verifier() then
    raise exception 'Only Mayor or MCR can check duplicate resident entries.';
  end if;

  if v_fn = '' and v_ln = '' and v_gov = '' and v_ph = '' then
    return;
  end if;

  return query
  with matches as (
    select
      r.id,
      r.municipal_id_no,
      trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)) as full_name,
      r.date_of_birth,
      coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address), '-') as barangay,
      r.verification_status::text as verification_status,
      r.registration_status::text as registration_status,
      array_remove(array[
        case when v_fn <> '' and v_ln <> '' and p_date_of_birth is not null
                  and lower(regexp_replace(trim(r.first_name), '\s+', ' ', 'g')) = v_fn
                  and lower(regexp_replace(trim(r.last_name), '\s+', ' ', 'g')) = v_ln
                  and r.date_of_birth = p_date_of_birth
             then 'Exact Name & Date of Birth' end,
        case when v_fn <> '' and v_ln <> ''
                  and lower(regexp_replace(trim(r.first_name), '\s+', ' ', 'g')) = v_fn
                  and lower(regexp_replace(trim(r.last_name), '\s+', ' ', 'g')) = v_ln
                  and (p_date_of_birth is null or r.date_of_birth is distinct from p_date_of_birth)
             then case when v_mn <> '' and lower(regexp_replace(trim(coalesce(r.middle_name,'')), '\s+', ' ', 'g')) = v_mn
                       then 'Same Full Name (different/missing DOB)'
                       else 'Same First & Last Name' end end,
        case when v_gov <> '' and length(v_gov) >= 4
                  and lower(regexp_replace(trim(coalesce(r.gov_id_number,'')), '[\s\-]+', '', 'g')) = v_gov
             then 'Same Government ID Number' end,
        case when v_ph <> '' and length(v_ph) >= 4
                  and lower(regexp_replace(trim(coalesce(r.philhealth_no,'')), '[\s\-]+', '', 'g')) = v_ph
             then 'Same PhilHealth Number' end,
        case when v_phone is not null and length(v_phone) >= 7
                  and public.normalize_phone_digits(r.contact_no) = v_phone
             then 'Same Contact Number' end
      ], null) as reasons
    from public.residents r
    where (p_exclude_id is null or r.id <> p_exclude_id)
  )
  select
    m.id, m.municipal_id_no, m.full_name, m.date_of_birth, m.barangay,
    m.verification_status, m.registration_status, m.reasons,
    case
      when 'Exact Name & Date of Birth' = any(m.reasons)
        or 'Same Government ID Number' = any(m.reasons)
        or 'Same PhilHealth Number' = any(m.reasons)
      then 'high'
      when 'Same Full Name (different/missing DOB)' = any(m.reasons)
        or 'Same First & Last Name' = any(m.reasons)
      then 'medium'
      else 'low'
    end as severity
  from matches m
  where array_length(m.reasons, 1) > 0
    -- Avoid flagging unrelated people solely on a shared family contact number
    and not (m.reasons = array['Same Contact Number']::text[] and v_fn <> '' and v_ln <> '')
  order by
    case
      when 'Exact Name & Date of Birth' = any(m.reasons)
        or 'Same Government ID Number' = any(m.reasons)
        or 'Same PhilHealth Number' = any(m.reasons) then 1
      when 'Same Full Name (different/missing DOB)' = any(m.reasons)
        or 'Same First & Last Name' = any(m.reasons) then 2
      else 3
    end,
    m.id desc
  limit 10;
end;
$$;

-- =========================
-- 5) Save document paths (Mayor only, supports signature)
-- =========================
drop function if exists public.save_resident_document_paths(bigint, text, text, text);
drop function if exists public.save_resident_document_paths(bigint, text, text, text, text);
create or replace function public.save_resident_document_paths(
  p_resident_id bigint,
  p_photo_path text default null,
  p_proof_path text default null,
  p_government_id_path text default null,
  p_signature_path text default null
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
      signature_path = coalesce(nullif(btrim(coalesce(p_signature_path,'')), ''), signature_path),
      updated_by = auth.uid()
  where id = p_resident_id;

  perform public.log_audit('DOCUMENTS', 'residents', p_resident_id::text, v_old,
    (select to_jsonb(r) from public.residents r where r.id = p_resident_id), null);
end;
$$;

-- =========================
-- 6) Mayor (Super Admin) upsert with sanitization + duplicate flagging + household_id preservation
-- =========================
create or replace function public.upsert_resident_record(p_payload jsonb)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_id bigint;
  v_old public.residents%rowtype;
  v_old_json jsonb;
  v_payload jsonb := p_payload;
  v_sex text;
  v_dob date;
  v_age int;
  v_preg_age int;
  v_barangay text;
  v_yr text := to_char(current_date, 'YYYY');
  v_mun_id text;
  v_ref_no text;
  v_reg_date date;
  v_dup_rec record;
  v_dup_flag boolean := false;
  v_dup_reason text := null;
  v_dup_of bigint := null;
  v_allow_dup boolean := coalesce((v_payload->>'allow_duplicate')::boolean, false);
  v_req_reg_status public.registration_status;
  v_req_ver_status public.verification_status;
  v_resubmit boolean := false;
  v_hh_id bigint := null;
  v_hh_no int;
  v_has_maternal boolean;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found or v_profile.role is distinct from 'mayor' then
    raise exception 'Only Mayor account can encode/update resident records.';
  end if;

  -- Compute age accurately from DOB on the server
  v_sex := nullif(trim(coalesce(v_payload->>'sex','')), '');
  v_dob := nullif(trim(coalesce(v_payload->>'date_of_birth','')), '')::date;
  if v_dob is not null then
    v_age := date_part('year', age(current_date, v_dob))::int;
    if v_age < 0 then
      raise exception 'Date of Birth cannot be in the future.';
    end if;
  else
    v_age := nullif(v_payload->>'age','')::int;
  end if;

  -- Household number (min 1 = solo household)
  v_hh_no := greatest(1, coalesce(nullif(v_payload->>'household_no','')::int, 1));

  -- Barangay extraction
  v_barangay := coalesce(
    nullif(trim(coalesce(v_payload->>'barangay','')), ''),
    public.extract_agdangan_barangay(v_payload->>'current_address')
  );

  -- Server-side gender & age sanitization (no misplaced data!)
  if v_age is not null and v_age < 15 then
    v_payload := v_payload || jsonb_build_object(
      'civil_status', coalesce(nullif(v_payload->>'civil_status',''), 'Single'),
      'solo_parent', '', 'solo_parent_registered', '', 'solo_parent_id_no', '',
      'employment_status', '', 'occupation', '', 'workplace', '', 'monthly_income', '',
      'financial_support_source', '[]'::jsonb
    );
  end if;
  if v_age is not null and v_age < 18 then
    v_payload := v_payload || jsonb_build_object('registered_voter', '', 'voter_precinct', '');
  end if;
  if v_age is null or v_age < 60 then
    v_payload := v_payload || jsonb_build_object(
      'senior_citizen', '', 'senior_id_no', '', 'senior_pension_source', '[]'::jsonb
    );
  end if;
  if v_sex = 'Male' then
    v_payload := v_payload || jsonb_build_object('sector_membership',
      case when (v_payload->>'sector_membership') = 'Women''s Sector' then '' else v_payload->>'sector_membership' end);
  end if;

  v_has_maternal := (
    (v_sex = 'Female' and v_age is not null and v_age between 10 and 49)
    or (v_sex = 'LGBTQIA+' and coalesce((v_payload->>'maternal_applicable')::boolean, false) and (v_age is null or v_age between 10 and 49))
  );
  if not v_has_maternal then
    v_payload := v_payload || jsonb_build_object(
      'pregnancy_status', '', 'pregnancy_age', '', 'pregnancy_category', '',
      'lactating_status', '', 'lmp', '', 'edc', '', 'prenatal_checkups', ''
    );
  else
    v_preg_age := coalesce(v_age, nullif(v_payload->>'pregnancy_age','')::int);
    if (v_payload->>'pregnancy_status') = 'Pregnant' and v_preg_age is not null then
      v_payload := jsonb_set(v_payload, '{pregnancy_age}', to_jsonb(v_preg_age));
      if v_preg_age < 20 then
        v_payload := jsonb_set(v_payload, '{pregnancy_category}', to_jsonb('Teenage Pregnancy'::text));
      elsif coalesce(v_payload->>'pregnancy_category','') = '' then
        v_payload := jsonb_set(v_payload, '{pregnancy_category}', to_jsonb('Normal / Low-Risk Pregnancy'::text));
      end if;
    elsif (v_payload->>'pregnancy_status') <> 'Pregnant' then
      -- Note: keep lactating_status intact (postpartum mothers can be Not Pregnant + Lactating)
      v_payload := v_payload || jsonb_build_object(
        'pregnancy_age', '', 'pregnancy_category', '', 'lmp', '', 'edc', '', 'prenatal_checkups', ''
      );
    end if;
  end if;

  -- Duplicate check (flagging!)
  select d.id, d.municipal_id_no, d.full_name, d.match_reasons, d.severity
  into v_dup_rec
  from public.check_duplicate_residents(
    v_payload->>'first_name',
    v_payload->>'middle_name',
    v_payload->>'last_name',
    v_dob,
    nullif(v_payload->>'id','')::bigint,
    v_payload->>'contact_no',
    v_payload->>'gov_id_number',
    v_payload->>'philhealth_no'
  ) d
  limit 1;

  if v_dup_rec.id is not null then
    v_dup_flag := true;
    v_dup_of := v_dup_rec.id;
    v_dup_reason := array_to_string(v_dup_rec.match_reasons, ', ')
      || ' — matches ' || v_dup_rec.full_name
      || ' (' || coalesce(v_dup_rec.municipal_id_no, '#' || v_dup_rec.id::text) || ')';
    if v_dup_rec.severity = 'high' and not v_allow_dup then
      raise exception 'Possible duplicate entry detected: %. Review existing record or confirm save with duplicate flag.', v_dup_reason;
    end if;
  end if;

  if nullif(v_payload->>'id','') is not null then
    select * into v_old from public.residents where id = (v_payload->>'id')::bigint;
    if not found then raise exception 'Resident not found.'; end if;
    v_old_json := to_jsonb(v_old);
    v_hh_id := coalesce(nullif(v_payload->>'household_id','')::bigint, v_old.household_id);

    v_mun_id := coalesce(v_old.municipal_id_no, nullif(v_payload->>'municipal_id_no',''),
      'AGD-' || v_yr || '-' || lpad((floor(random() * 1000000))::bigint::text, 6, '0'));
    v_ref_no := coalesce(v_old.registration_reference_no, nullif(v_payload->>'registration_reference_no',''),
      'MUNREG-' || v_yr || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)));
    v_reg_date := coalesce(v_old.registration_date, nullif(v_payload->>'registration_date','')::date, current_date);

    v_resubmit := (v_old.verification_status = 'For Correction');
    v_req_reg_status := nullif(v_payload->>'registration_status','')::public.registration_status;
    v_req_ver_status := nullif(v_payload->>'verification_status','')::public.verification_status;

    update public.residents set
      municipal_id_no = v_mun_id,
      registration_reference_no = v_ref_no,
      registration_date = v_reg_date,
      -- Mayor is Super Admin: can update status explicitly; resubmitting For Correction resets to Pending Verification
      registration_status = case
        when v_req_reg_status is not null and v_req_reg_status is distinct from v_old.registration_status then v_req_reg_status
        when v_resubmit then 'Pending Verification'::public.registration_status
        else v_old.registration_status
      end,
      verification_status = case
        when v_req_ver_status is not null and v_req_ver_status is distinct from v_old.verification_status then v_req_ver_status
        when v_resubmit then 'Pending Verification'::public.verification_status
        else v_old.verification_status
      end,
      encoded_by = coalesce(v_old.encoded_by, auth.uid()),
      encoded_by_name = coalesce(v_old.encoded_by_name, v_profile.full_name),
      encoded_at = coalesce(v_old.encoded_at, v_old.created_at),
      possible_duplicate = v_dup_flag,
      duplicate_flag_reason = v_dup_reason,
      duplicate_of_id = v_dup_of,
      remarks = nullif(v_payload->>'remarks',''),
      first_name = coalesce(nullif(v_payload->>'first_name',''), first_name),
      middle_name = nullif(v_payload->>'middle_name',''),
      last_name = coalesce(nullif(v_payload->>'last_name',''), last_name),
      suffix = nullif(v_payload->>'suffix',''),
      sex = v_sex,
      date_of_birth = v_dob,
      age = v_age,
      place_of_birth = nullif(v_payload->>'place_of_birth',''),
      citizenship = coalesce(nullif(v_payload->>'citizenship',''), citizenship),
      religion = nullif(v_payload->>'religion',''),
      civil_status = nullif(v_payload->>'civil_status',''),
      household_no = v_hh_no,
      sector_membership = nullif(v_payload->>'sector_membership',''),
      organization_name = nullif(v_payload->>'organization_name',''),
      organization_type = nullif(v_payload->>'organization_type',''),
      barangay = v_barangay,
      current_address = nullif(v_payload->>'current_address',''),
      permanent_address = nullif(v_payload->>'permanent_address',''),
      years_residing = nullif(v_payload->>'years_residing','')::int,
      months_residing = nullif(v_payload->>'months_residing','')::int,
      date_started_residing = nullif(v_payload->>'date_started_residing','')::date,
      previous_address = nullif(v_payload->>'previous_address',''),
      residency_status = nullif(v_payload->>'residency_status',''),
      housing_ownership = nullif(v_payload->>'housing_ownership',''),
      residency_classification = nullif(v_payload->>'residency_classification',''),
      proof_of_residency = nullif(v_payload->>'proof_of_residency',''),
      registered_voter = nullif(v_payload->>'registered_voter',''),
      voter_precinct = nullif(v_payload->>'voter_precinct',''),
      contact_no = nullif(v_payload->>'contact_no',''),
      email = nullif(v_payload->>'email',''),
      philhealth_no = nullif(v_payload->>'philhealth_no',''),
      philhealth_category = nullif(v_payload->>'philhealth_category',''),
      pwd = nullif(v_payload->>'pwd',''),
      pwd_id_no = nullif(v_payload->>'pwd_id_no',''),
      pwd_member_name = nullif(v_payload->>'pwd_member_name',''),
      pwd_registration = nullif(v_payload->>'pwd_registration',''),
      disability_types = coalesce(array(select jsonb_array_elements_text(v_payload->'disability_types')), '{}'),
      senior_citizen = nullif(v_payload->>'senior_citizen',''),
      senior_id_no = nullif(v_payload->>'senior_id_no',''),
      senior_pension_source = coalesce(array(select jsonb_array_elements_text(v_payload->'senior_pension_source')), '{}'),
      solo_parent = nullif(v_payload->>'solo_parent',''),
      solo_parent_registered = nullif(v_payload->>'solo_parent_registered',''),
      solo_parent_id_no = nullif(v_payload->>'solo_parent_id_no',''),
      assistance_programs = coalesce(array(select jsonb_array_elements_text(v_payload->'assistance_programs')), '{}'),
      educational_attainment = nullif(v_payload->>'educational_attainment',''),
      enrolled = nullif(v_payload->>'enrolled',''),
      grade_year_level = nullif(v_payload->>'grade_year_level',''),
      school_name = nullif(v_payload->>'school_name',''),
      school_location = nullif(v_payload->>'school_location',''),
      school_type = nullif(v_payload->>'school_type',''),
      employment_status = nullif(v_payload->>'employment_status',''),
      occupation = nullif(v_payload->>'occupation',''),
      workplace = nullif(v_payload->>'workplace',''),
      monthly_income = nullif(v_payload->>'monthly_income',''),
      financial_support_source = coalesce(array(select jsonb_array_elements_text(v_payload->'financial_support_source')), '{}'),
      blood_type = nullif(v_payload->>'blood_type',''),
      functional_difficulty = nullif(v_payload->>'functional_difficulty',''),
      pregnancy_status = nullif(v_payload->>'pregnancy_status',''),
      pregnancy_age = nullif(v_payload->>'pregnancy_age','')::int,
      pregnancy_category = nullif(v_payload->>'pregnancy_category',''),
      lactating_status = nullif(v_payload->>'lactating_status',''),
      lmp = nullif(v_payload->>'lmp','')::date,
      edc = nullif(v_payload->>'edc','')::date,
      prenatal_checkups = nullif(v_payload->>'prenatal_checkups',''),
      nutrition_status = nullif(v_payload->>'nutrition_status',''),
      height_cm = nullif(v_payload->>'height_cm','')::numeric,
      weight_kg = nullif(v_payload->>'weight_kg','')::numeric,
      bmi = nullif(v_payload->>'bmi','')::numeric,
      disaster_assistance_needed = nullif(v_payload->>'disaster_assistance_needed',''),
      evacuation_accessible = nullif(v_payload->>'evacuation_accessible',''),
      disaster_assistance = coalesce(array(select jsonb_array_elements_text(v_payload->'disaster_assistance')), '{}'),
      special_evacuation = coalesce(array(select jsonb_array_elements_text(v_payload->'special_evacuation')), '{}'),
      emergency_contact_name = nullif(v_payload->>'emergency_contact_name',''),
      emergency_contact_relation = nullif(v_payload->>'emergency_contact_relation',''),
      emergency_contact_no = nullif(v_payload->>'emergency_contact_no',''),
      wall_material = nullif(v_payload->>'wall_material',''),
      roof_material = nullif(v_payload->>'roof_material',''),
      floor_material = nullif(v_payload->>'floor_material',''),
      cooking_fuel = nullif(v_payload->>'cooking_fuel',''),
      water_source = nullif(v_payload->>'water_source',''),
      gov_id_type = nullif(v_payload->>'gov_id_type',''),
      gov_id_number = nullif(v_payload->>'gov_id_number',''),
      updated_by = auth.uid()
    where id = (v_payload->>'id')::bigint
    returning id into v_id;

    perform public.log_audit(
      case when v_dup_flag then 'UPDATE_FLAGGED_DUPLICATE' when v_resubmit then 'RESUBMIT' else 'UPDATE' end,
      'residents', v_id::text, v_old_json,
      (select to_jsonb(r) from public.residents r where r.id = v_id),
      v_dup_reason
    );
  else
    v_hh_id := nullif(v_payload->>'household_id','')::bigint;
    v_mun_id := coalesce(nullif(v_payload->>'municipal_id_no',''),
      'AGD-' || v_yr || '-' || lpad((floor(random() * 1000000))::bigint::text, 6, '0'));
    v_ref_no := coalesce(nullif(v_payload->>'registration_reference_no',''),
      'MUNREG-' || v_yr || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)));
    v_reg_date := coalesce(nullif(v_payload->>'registration_date','')::date, current_date);
    v_req_reg_status := coalesce(nullif(v_payload->>'registration_status','')::public.registration_status, 'Pending Verification');
    v_req_ver_status := case
      when v_req_reg_status in ('Verified','Approved','Released') then 'Verified'::public.verification_status
      else coalesce(nullif(v_payload->>'verification_status','')::public.verification_status, 'Pending Verification'::public.verification_status)
    end;

    insert into public.residents (
      municipal_id_no, registration_reference_no, registration_date,
      registration_status, verification_status, remarks,
      possible_duplicate, duplicate_flag_reason, duplicate_of_id,
      first_name, middle_name, last_name, suffix, sex, date_of_birth, age, place_of_birth, citizenship, religion, civil_status, household_no,
      sector_membership, organization_name, organization_type,
      barangay, current_address, permanent_address, years_residing, months_residing, date_started_residing, previous_address, residency_status,
      housing_ownership, residency_classification, proof_of_residency, registered_voter, voter_precinct, contact_no, email,
      philhealth_no, philhealth_category, pwd, pwd_id_no, pwd_member_name, pwd_registration, disability_types,
      senior_citizen, senior_id_no, senior_pension_source, solo_parent, solo_parent_registered, solo_parent_id_no, assistance_programs,
      educational_attainment, enrolled, grade_year_level, school_name, school_location, school_type,
      employment_status, occupation, workplace, monthly_income, financial_support_source,
      blood_type, functional_difficulty, pregnancy_status, pregnancy_age, pregnancy_category, lactating_status, lmp, edc, prenatal_checkups,
      nutrition_status, height_cm, weight_kg, bmi,
      disaster_assistance_needed, evacuation_accessible, disaster_assistance, special_evacuation, emergency_contact_name, emergency_contact_relation, emergency_contact_no,
      wall_material, roof_material, floor_material, cooking_fuel, water_source, gov_id_type, gov_id_number,
      encoded_by, encoded_by_name, encoded_at, updated_by
    ) values (
      v_mun_id, v_ref_no, v_reg_date,
      v_req_reg_status, v_req_ver_status, nullif(v_payload->>'remarks',''),
      v_dup_flag, v_dup_reason, v_dup_of,
      v_payload->>'first_name', nullif(v_payload->>'middle_name',''), v_payload->>'last_name', nullif(v_payload->>'suffix',''),
      v_sex, v_dob, v_age,
      nullif(v_payload->>'place_of_birth',''), coalesce(nullif(v_payload->>'citizenship',''),'Filipino'), nullif(v_payload->>'religion',''),
      nullif(v_payload->>'civil_status',''), v_hh_no,
      nullif(v_payload->>'sector_membership',''), nullif(v_payload->>'organization_name',''), nullif(v_payload->>'organization_type',''),
      v_barangay, nullif(v_payload->>'current_address',''), nullif(v_payload->>'permanent_address',''), nullif(v_payload->>'years_residing','')::int, nullif(v_payload->>'months_residing','')::int,
      nullif(v_payload->>'date_started_residing','')::date, nullif(v_payload->>'previous_address',''), nullif(v_payload->>'residency_status',''),
      nullif(v_payload->>'housing_ownership',''), nullif(v_payload->>'residency_classification',''), nullif(v_payload->>'proof_of_residency',''),
      nullif(v_payload->>'registered_voter',''), nullif(v_payload->>'voter_precinct',''), nullif(v_payload->>'contact_no',''), nullif(v_payload->>'email',''),
      nullif(v_payload->>'philhealth_no',''), nullif(v_payload->>'philhealth_category',''), nullif(v_payload->>'pwd',''), nullif(v_payload->>'pwd_id_no',''),
      nullif(v_payload->>'pwd_member_name',''), nullif(v_payload->>'pwd_registration',''), coalesce(array(select jsonb_array_elements_text(v_payload->'disability_types')), '{}'),
      nullif(v_payload->>'senior_citizen',''), nullif(v_payload->>'senior_id_no',''), coalesce(array(select jsonb_array_elements_text(v_payload->'senior_pension_source')), '{}'),
      nullif(v_payload->>'solo_parent',''), nullif(v_payload->>'solo_parent_registered',''), nullif(v_payload->>'solo_parent_id_no',''), coalesce(array(select jsonb_array_elements_text(v_payload->'assistance_programs')), '{}'),
      nullif(v_payload->>'educational_attainment',''), nullif(v_payload->>'enrolled',''), nullif(v_payload->>'grade_year_level',''), nullif(v_payload->>'school_name',''), nullif(v_payload->>'school_location',''), nullif(v_payload->>'school_type',''),
      nullif(v_payload->>'employment_status',''), nullif(v_payload->>'occupation',''), nullif(v_payload->>'workplace',''), nullif(v_payload->>'monthly_income',''), coalesce(array(select jsonb_array_elements_text(v_payload->'financial_support_source')), '{}'),
      nullif(v_payload->>'blood_type',''), nullif(v_payload->>'functional_difficulty',''), nullif(v_payload->>'pregnancy_status',''), nullif(v_payload->>'pregnancy_age','')::int,
      nullif(v_payload->>'pregnancy_category',''), nullif(v_payload->>'lactating_status',''), nullif(v_payload->>'lmp','')::date, nullif(v_payload->>'edc','')::date, nullif(v_payload->>'prenatal_checkups',''),
      nullif(v_payload->>'nutrition_status',''), nullif(v_payload->>'height_cm','')::numeric, nullif(v_payload->>'weight_kg','')::numeric, nullif(v_payload->>'bmi','')::numeric,
      nullif(v_payload->>'disaster_assistance_needed',''), nullif(v_payload->>'evacuation_accessible',''), coalesce(array(select jsonb_array_elements_text(v_payload->'disaster_assistance')), '{}'),
      coalesce(array(select jsonb_array_elements_text(v_payload->'special_evacuation')), '{}'), nullif(v_payload->>'emergency_contact_name',''), nullif(v_payload->>'emergency_contact_relation',''), nullif(v_payload->>'emergency_contact_no',''),
      nullif(v_payload->>'wall_material',''), nullif(v_payload->>'roof_material',''), nullif(v_payload->>'floor_material',''), nullif(v_payload->>'cooking_fuel',''), nullif(v_payload->>'water_source',''),
      nullif(v_payload->>'gov_id_type',''), nullif(v_payload->>'gov_id_number',''),
      auth.uid(), v_profile.full_name, now(), auth.uid()
    ) returning id into v_id;

    perform public.log_audit(
      case when v_dup_flag then 'INSERT_FLAGGED_DUPLICATE' else 'INSERT' end,
      'residents', v_id::text, null,
      (select to_jsonb(r) from public.residents r where r.id = v_id),
      v_dup_reason
    );
  end if;

  -- Household members (replace this resident's declared rows, preserving household_id!)
  delete from public.household_members where resident_id = v_id;
  if jsonb_typeof(v_payload->'household_members') = 'array' then
    insert into public.household_members (resident_id, household_id, full_name, relation, date_of_birth, age, sex)
    select v_id,
      v_hh_id,
      btrim(m->>'full_name'),
      nullif(btrim(coalesce(m->>'relation','')), ''),
      nullif(m->>'date_of_birth','')::date,
      case
        when nullif(m->>'date_of_birth','') is not null then greatest(0, date_part('year', age(current_date, (m->>'date_of_birth')::date))::int)
        else nullif(m->>'age','')::int
      end,
      nullif(btrim(coalesce(m->>'sex','')), '')
    from jsonb_array_elements(v_payload->'household_members') m
    where coalesce(btrim(m->>'full_name'),'') <> '';
  end if;

  return v_id;
end;
$$;

-- =========================
-- 7) Verify / Approve / Release (Mayor = Super Admin; MCR = Verifier)
-- =========================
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
  v_old public.residents%rowtype;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found or v_profile.role not in ('mayor','mcr') then
    raise exception 'Only MCR or Mayor (Super Admin) can verify resident records.';
  end if;

  select * into v_old from public.residents where id = p_resident_id;
  if not found then raise exception 'Resident not found.'; end if;
  if v_old.registration_status = 'Released' and v_profile.role <> 'mayor' then
    raise exception 'Cannot change verification status after the ID has been released.';
  end if;

  update public.residents
  set verification_status = p_verification_status,
      registration_status = case
        when p_verification_status = 'Verified' then
          case when v_old.registration_status in ('Approved','Released') then v_old.registration_status else 'Verified'::public.registration_status end
        when v_profile.role = 'mayor' and v_old.registration_status = 'Released' then v_old.registration_status
        else 'Pending Verification'::public.registration_status
      end,
      remarks = coalesce(nullif(btrim(coalesce(p_remarks,'')), ''), remarks),
      verified_by = auth.uid(),
      verified_by_name = v_profile.full_name,
      verified_by_position = case when v_profile.role = 'mcr' then 'MCR' else 'Mayor''s Office (Super Admin)' end,
      verification_date = current_date,
      approved_by = case when p_verification_status = 'Verified' then approved_by else null end,
      approved_by_name = case when p_verification_status = 'Verified' then approved_by_name else null end,
      approved_at = case when p_verification_status = 'Verified' then approved_at else null end,
      updated_by = auth.uid()
  where id = p_resident_id;

  perform public.log_audit('VERIFY', 'residents', p_resident_id::text, to_jsonb(v_old),
    (select to_jsonb(r) from public.residents r where id = p_resident_id),
    p_remarks);
end;
$$;

create or replace function public.approve_resident_record(
  p_resident_id bigint,
  p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_old public.residents%rowtype;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found or v_profile.role not in ('mayor','mcr') then
    raise exception 'Only MCR or Mayor (Super Admin) can approve resident records.';
  end if;

  select * into v_old from public.residents where id = p_resident_id;
  if not found then raise exception 'Resident not found.'; end if;
  if v_old.verification_status <> 'Verified' and v_profile.role <> 'mayor' then
    raise exception 'Verify the resident record before approving.';
  end if;

  update public.residents
  set verification_status = 'Verified',
      verified_by = coalesce(verified_by, auth.uid()),
      verified_by_name = coalesce(verified_by_name, v_profile.full_name),
      verified_by_position = coalesce(verified_by_position, case when v_profile.role = 'mcr' then 'MCR' else 'Mayor''s Office (Super Admin)' end),
      verification_date = coalesce(verification_date, current_date),
      registration_status = 'Approved',
      approved_by = auth.uid(),
      approved_by_name = v_profile.full_name,
      approved_at = now(),
      remarks = coalesce(nullif(btrim(coalesce(p_remarks,'')), ''), remarks),
      updated_by = auth.uid()
  where id = p_resident_id;

  perform public.log_audit('APPROVE', 'residents', p_resident_id::text, to_jsonb(v_old),
    (select to_jsonb(r) from public.residents r where id = p_resident_id),
    p_remarks);
end;
$$;

create or replace function public.release_resident_id(
  p_resident_id bigint,
  p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_old public.residents%rowtype;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found or v_profile.role is distinct from 'mayor' then
    raise exception 'Only Mayor (Super Admin) can release Municipal IDs.';
  end if;

  select * into v_old from public.residents where id = p_resident_id;
  if not found then raise exception 'Resident not found.'; end if;

  update public.residents
  set verification_status = 'Verified',
      verified_by = coalesce(verified_by, auth.uid()),
      verified_by_name = coalesce(verified_by_name, v_profile.full_name),
      verified_by_position = coalesce(verified_by_position, 'Mayor''s Office (Super Admin)'),
      verification_date = coalesce(verification_date, current_date),
      registration_status = 'Released',
      approved_by = coalesce(approved_by, auth.uid()),
      approved_by_name = coalesce(approved_by_name, v_profile.full_name),
      approved_at = coalesce(approved_at, now()),
      released_by = auth.uid(),
      released_by_name = v_profile.full_name,
      released_at = now(),
      remarks = coalesce(nullif(btrim(coalesce(p_remarks,'')), ''), remarks),
      updated_by = auth.uid()
  where id = p_resident_id;

  perform public.log_audit('RELEASE', 'residents', p_resident_id::text, to_jsonb(v_old),
    (select to_jsonb(r) from public.residents r where id = p_resident_id),
    p_remarks);
end;
$$;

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
  v_old public.residents%rowtype;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found or v_profile.role not in ('mayor','mcr') then
    raise exception 'Not authorized.';
  end if;

  if p_registration_status = 'Approved' then
    perform public.approve_resident_record(p_resident_id, p_remarks);
  elsif p_registration_status = 'Released' then
    perform public.release_resident_id(p_resident_id, p_remarks);
  elsif p_registration_status = 'Verified' then
    perform public.verify_resident_record(p_resident_id, 'Verified', p_remarks);
  else
    if v_profile.role <> 'mayor' then
      raise exception 'Only Mayor can reset registration status directly.';
    end if;
    select * into v_old from public.residents where id = p_resident_id;
    if not found then raise exception 'Resident not found.'; end if;
    update public.residents
    set registration_status = 'Pending Verification',
        remarks = coalesce(nullif(btrim(coalesce(p_remarks,'')), ''), remarks),
        updated_by = auth.uid()
    where id = p_resident_id;
    perform public.log_audit('REGISTRATION_STATUS', 'residents', p_resident_id::text, to_jsonb(v_old),
      (select to_jsonb(r) from public.residents r where id = p_resident_id), p_remarks);
  end if;
end;
$$;

-- =========================
-- 8) Accurate Household Grouping RPCs (solo + deduplicated family counts)
-- =========================
drop function if exists public.search_households(text);
create or replace function public.search_households(p_query text default '')
returns table (id bigint, household_code text, head_name text, barangay text, address text, member_count integer, is_solo boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  q text;
begin
  if not public.is_verifier() then
    raise exception 'Only Mayor or MCR can search household groups.';
  end if;
  q := lower(btrim(coalesce(p_query, '')));

  return query
  with hh_counts as (
    select
      h.id as hh_id,
      (select count(*)::int from public.residents r where r.household_id = h.id) as enc_count,
      (
        select count(distinct public.household_name_key(hm.full_name))::int
        from public.household_members hm
        where (hm.household_id = h.id or hm.resident_id in (select r2.id from public.residents r2 where r2.household_id = h.id))
          and btrim(coalesce(hm.full_name,'')) <> ''
          and not exists (
            select 1 from public.residents r3
            where r3.household_id = h.id
              and public.household_names_match(
                concat_ws(' ', r3.first_name, r3.middle_name, r3.last_name, r3.suffix), hm.full_name
              )
          )
      ) as unenc_count
    from public.households h
  )
  select
    h.id,
    h.household_code,
    coalesce(nullif(trim(concat_ws(' ', head.first_name, head.middle_name, head.last_name)), ''), 'No head assigned'),
    coalesce(nullif(h.barangay,''), public.extract_agdangan_barangay(h.address), ''),
    coalesce(h.address, ''),
    greatest(1, coalesce(c.enc_count, 0) + coalesce(c.unenc_count, 0))::integer as member_count,
    (coalesce(c.enc_count, 0) + coalesce(c.unenc_count, 0)) <= 1 as is_solo
  from public.households h
  left join hh_counts c on c.hh_id = h.id
  left join public.residents head on head.id = h.head_resident_id
  where q = ''
     or lower(h.household_code) like '%' || q || '%'
     or lower(coalesce(h.address,'')) like '%' || q || '%'
     or lower(coalesce(h.barangay,'')) like '%' || q || '%'
     or lower(coalesce(head.first_name,'')) like '%' || q || '%'
     or lower(coalesce(head.last_name,'')) like '%' || q || '%'
     or exists (
       select 1 from public.residents rm
       where rm.household_id = h.id
         and (lower(rm.first_name) like '%' || q || '%' or lower(rm.last_name) like '%' || q || '%')
     )
  order by h.created_at desc
  limit 50;
end;
$$;

drop function if exists public.get_household_by_id(bigint);
create or replace function public.get_household_by_id(p_household_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row jsonb;
  v_res jsonb;
  v_other jsonb;
  v_total int;
begin
  if not public.is_verifier() then
    raise exception 'Only Mayor or MCR can view household groups.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'municipal_id_no', r.municipal_id_no,
    'name', trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)),
    'full_name', trim(concat_ws(' ', r.first_name, r.middle_name, r.last_name, r.suffix)),
    'date_of_birth', r.date_of_birth,
    'age', r.age,
    'sex', r.sex,
    'verification_status', r.verification_status,
    'registration_status', r.registration_status,
    'relationship_to_head', coalesce(nullif(r.relationship_to_head,''), case when r.is_household_head then 'Head' else 'Member' end),
    'is_household_head', r.is_household_head,
    'household_no', r.household_no
  ) order by r.is_household_head desc, r.last_name, r.first_name), '[]'::jsonb)
  into v_res
  from public.residents r
  where r.household_id = p_household_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'full_name', sub.full_name,
    'relation', sub.relation,
    'date_of_birth', sub.date_of_birth,
    'age', sub.age,
    'sex', sub.sex
  ) order by sub.first_id), '[]'::jsonb)
  into v_other
  from (
    select distinct on (public.household_name_key(hm.full_name))
      hm.id as first_id,
      btrim(hm.full_name) as full_name,
      hm.relation,
      hm.date_of_birth,
      hm.age,
      hm.sex
    from public.household_members hm
    where (hm.household_id = p_household_id or hm.resident_id in (select r2.id from public.residents r2 where r2.household_id = p_household_id))
      and btrim(coalesce(hm.full_name,'')) <> ''
      and not exists (
        select 1 from public.residents r3
        where r3.household_id = p_household_id
          and public.household_names_match(
            concat_ws(' ', r3.first_name, r3.middle_name, r3.last_name, r3.suffix), hm.full_name
          )
      )
    order by public.household_name_key(hm.full_name), hm.id
  ) sub;

  v_total := jsonb_array_length(v_res) + jsonb_array_length(v_other);

  select jsonb_build_object(
    'id', h.id,
    'household_code', h.household_code,
    'head_resident_id', h.head_resident_id,
    'head_name', coalesce(nullif(trim(concat_ws(' ', head.first_name, head.middle_name, head.last_name)), ''), 'No head assigned'),
    'address', coalesce(h.address,''),
    'barangay', coalesce(nullif(h.barangay,''), public.extract_agdangan_barangay(h.address), ''),
    'residents', v_res,
    'other_members', v_other,
    'total_member_count', greatest(1, v_total),
    'is_solo', (v_total <= 1)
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
  v_old public.residents%rowtype;
  v_hh public.households%rowtype;
  v_make_head boolean := coalesce(p_is_household_head, false);
  v_rel text := nullif(btrim(coalesce(p_relationship_to_head,'')), '');
  v_new_head_id bigint;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is distinct from 'mayor' then
    raise exception 'Only Mayor can link residents to households.';
  end if;
  select * into v_old from public.residents where id = p_resident_id;
  if not found then raise exception 'Resident not found.'; end if;
  select * into v_hh from public.households where id = p_household_id;
  if not found then raise exception 'Household not found.'; end if;

  -- A resident becomes head only when explicitly selected in the form.
  -- The first encoded family member is not necessarily the household head.
  if v_make_head and v_rel is null then
    v_rel := 'Head';
  elsif not v_make_head and v_rel = 'Head' then
    v_make_head := true;
  end if;

  -- If moving away from a previous household where this resident was head, clear/reassign old head
  if v_old.household_id is not null and v_old.household_id <> p_household_id then
    select r.id into v_new_head_id
    from public.residents r
    where r.household_id = v_old.household_id and r.id <> p_resident_id
    order by r.is_household_head desc, r.id
    limit 1;
    update public.households
    set head_resident_id = case when head_resident_id = p_resident_id then v_new_head_id else head_resident_id end,
        updated_by = auth.uid()
    where id = v_old.household_id;
  end if;

  -- Ensure only ONE head per target household
  if v_make_head then
    update public.residents
    set is_household_head = false,
        relationship_to_head = case when relationship_to_head = 'Head' then 'Other Relative' else relationship_to_head end
    where household_id = p_household_id and id <> p_resident_id and is_household_head = true;
  elsif v_hh.head_resident_id = p_resident_id then
    update public.households
    set head_resident_id = null, updated_by = auth.uid()
    where id = p_household_id;
  end if;

  update public.residents
  set household_id = p_household_id,
      relationship_to_head = v_rel,
      is_household_head = v_make_head,
      updated_by = auth.uid()
  where id = p_resident_id;

  update public.household_members
  set household_id = p_household_id
  where resident_id = p_resident_id;

  -- Remove this person's unencoded copy from the target household, including
  -- older rows attached through a resident whose household_id is set.
  delete from public.household_members hm
  using public.residents r
  where r.id = p_resident_id
    and (hm.household_id = p_household_id or hm.resident_id in (
      select household_resident.id from public.residents household_resident
      where household_resident.household_id = p_household_id
    ))
    and public.household_names_match(
      hm.full_name, concat_ws(' ', r.first_name, r.middle_name, r.last_name, r.suffix)
    );

  if v_make_head then
    update public.households
    set head_resident_id = p_resident_id, updated_by = auth.uid()
    where id = p_household_id;
  end if;

  perform public.log_audit('LINK_HOUSEHOLD', 'residents', p_resident_id::text, to_jsonb(v_old),
    (select to_jsonb(r) from public.residents r where r.id = p_resident_id), p_household_id::text);
end;
$$;

-- =========================
-- 9) Role-scoped resident detail fetch (Mayor = all; MCR = verifier fields ONLY)
-- =========================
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
  v_members jsonb;
  v_hh_code text;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role not in ('mayor','mcr') then
    raise exception 'Use role-scoped dashboard view for this account.';
  end if;

  select h.household_code into v_hh_code
  from public.residents r
  left join public.households h on h.id = r.household_id
  where r.id = p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'full_name', h.full_name,
    'relation', h.relation,
    'date_of_birth', h.date_of_birth,
    'age', h.age,
    'sex', h.sex
  ) order by h.id), '[]'::jsonb)
  into v_members
  from public.household_members h
  where h.resident_id = p_id;

  if v_role = 'mayor' then
    select to_jsonb(r) || jsonb_build_object(
      'barangay', coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address)),
      'household_code', v_hh_code,
      'household_members', v_members
    ) into v_row
    from public.residents r where r.id = p_id;
  else
    -- MCR verifier: ONLY civil registry, identity, residency, household, docs, duplicate flags & accountability
    select jsonb_build_object(
      'id', r.id,
      'municipal_id_no', r.municipal_id_no,
      'registration_reference_no', r.registration_reference_no,
      'registration_date', r.registration_date,
      'registration_status', r.registration_status,
      'verification_status', r.verification_status,
      'remarks', r.remarks,
      'possible_duplicate', r.possible_duplicate,
      'duplicate_flag_reason', r.duplicate_flag_reason,
      'duplicate_of_id', r.duplicate_of_id,
      'first_name', r.first_name,
      'middle_name', r.middle_name,
      'last_name', r.last_name,
      'suffix', r.suffix,
      'sex', r.sex,
      'date_of_birth', r.date_of_birth,
      'age', r.age,
      'place_of_birth', r.place_of_birth,
      'citizenship', r.citizenship,
      'religion', r.religion,
      'civil_status', r.civil_status,
      'household_id', r.household_id,
      'household_code', v_hh_code,
      'household_no', coalesce(r.household_no, 1),
      'is_household_head', r.is_household_head,
      'relationship_to_head', r.relationship_to_head,
      'household_members', v_members,
      'barangay', coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address)),
      'current_address', r.current_address,
      'permanent_address', r.permanent_address,
      'years_residing', r.years_residing,
      'months_residing', r.months_residing,
      'date_started_residing', r.date_started_residing,
      'previous_address', r.previous_address,
      'residency_status', r.residency_status,
      'housing_ownership', r.housing_ownership,
      'residency_classification', r.residency_classification,
      'proof_of_residency', r.proof_of_residency,
      'registered_voter', r.registered_voter,
      'contact_no', r.contact_no,
      'email', r.email,
      'gov_id_type', r.gov_id_type,
      'gov_id_number', r.gov_id_number,
      'photo_path', r.photo_path,
      'proof_of_residency_path', r.proof_of_residency_path,
      'government_id_path', r.government_id_path,
      'signature_path', r.signature_path,
      'encoded_by_name', r.encoded_by_name,
      'encoded_at', r.encoded_at,
      'verified_by_name', r.verified_by_name,
      'verified_by_position', r.verified_by_position,
      'verification_date', r.verification_date,
      'approved_by_name', r.approved_by_name,
      'approved_at', r.approved_at,
      'released_by_name', r.released_by_name,
      'released_at', r.released_at
    ) into v_row
    from public.residents r where r.id = p_id;
  end if;

  if v_row is null then raise exception 'Resident not found.'; end if;
  return v_row;
end;
$$;

-- =========================
-- 10) Residents overview (backward-compatible + duplicate flags + household + real barangay)
-- =========================
drop function if exists public.get_residents_overview();
create or replace function public.get_residents_overview()
returns table (
  id bigint,
  full_name text,
  barangay text,
  sex text,
  age integer,
  civil_status text,
  verification_status text,
  registration_status text,
  last_service text,
  eligible text,
  municipal_id_no text,
  registration_reference_no text,
  registration_date date,
  remarks text,
  encoded_by_name text,
  verified_by_name text,
  verification_date date,
  approved_by_name text,
  approved_at timestamptz,
  released_by_name text,
  released_at timestamptz,
  household_id bigint,
  household_code text,
  household_no integer,
  is_household_head boolean,
  possible_duplicate boolean,
  duplicate_flag_reason text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    r.id,
    trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)) as full_name,
    coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address), '-') as barangay,
    r.sex, r.age, r.civil_status,
    r.verification_status::text,
    r.registration_status::text,
    (
      select st.name || ' (' || to_char(t.service_date,'YYYY-MM-DD') || ')'
      from public.service_transactions t
      join public.service_types st on st.id = t.service_type_id
      where t.resident_id = r.id
        and t.status = 'received'
        and (
          public.is_mayor()
          or t.office = public.current_role()
          or (public.current_role() = 'mho' and t.service_code = 'aics_medical')
        )
      order by t.service_date desc, t.id desc limit 1
    ) as last_service,
    'Check'::text as eligible,
    r.municipal_id_no,
    r.registration_reference_no,
    r.registration_date,
    r.remarks,
    r.encoded_by_name,
    r.verified_by_name,
    r.verification_date,
    r.approved_by_name,
    r.approved_at,
    r.released_by_name,
    r.released_at,
    r.household_id,
    h.household_code,
    coalesce(r.household_no, 1) as household_no,
    r.is_household_head,
    case when public.is_verifier() then r.possible_duplicate else false end as possible_duplicate,
    case when public.is_verifier() then r.duplicate_flag_reason else null end as duplicate_flag_reason
  from public.residents r
  left join public.households h on h.id = r.household_id
  where public.is_staff()
  order by r.possible_duplicate desc, r.last_name, r.first_name;
$$;

-- =========================
-- 11) Complete Role-Scoped Resident List RPC (every account gets ALL data related to it, NOTHING else)
-- =========================
create or replace function public.get_role_residents()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
  v_result jsonb;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is null then
    raise exception 'Not authorized.';
  end if;

  if v_role = 'mayor' then
    -- SUPER ADMIN: full access to everything
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'full_name', trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)),
        'first_name', r.first_name, 'middle_name', r.middle_name, 'last_name', r.last_name, 'suffix', r.suffix,
        'municipal_id_no', r.municipal_id_no,
        'registration_reference_no', r.registration_reference_no,
        'registration_date', r.registration_date,
        'registration_status', r.registration_status,
        'verification_status', r.verification_status,
        'remarks', r.remarks,
        'barangay', coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address), '-'),
        'current_address', r.current_address,
        'sex', r.sex, 'date_of_birth', r.date_of_birth, 'age', r.age,
        'civil_status', r.civil_status, 'place_of_birth', r.place_of_birth,
        'citizenship', r.citizenship, 'contact_no', r.contact_no,
        'household_id', r.household_id, 'household_code', h.household_code,
        'household_no', coalesce(r.household_no, 1),
        'household_member_count', case when r.household_id is null then greatest(1, coalesce(r.household_no, 1)) else greatest(1,
          (select count(*) from public.residents hr where hr.household_id = r.household_id) +
          (select count(distinct public.household_name_key(hm.full_name))
           from public.household_members hm where (hm.household_id = r.household_id or hm.resident_id in (
               select hr.id from public.residents hr where hr.household_id = r.household_id
             ))
             and btrim(coalesce(hm.full_name,'')) <> ''
             and not exists (select 1 from public.residents er where er.household_id = r.household_id
               and public.household_names_match(
                 concat_ws(' ', er.first_name, er.middle_name, er.last_name, er.suffix), hm.full_name
               ))
          )) end,
        'is_household_head', r.is_household_head,
        'relationship_to_head', r.relationship_to_head,
        'possible_duplicate', r.possible_duplicate,
        'duplicate_flag_reason', r.duplicate_flag_reason,
        'duplicate_of_id', r.duplicate_of_id,
        'blood_type', r.blood_type, 'pwd', r.pwd, 'senior_citizen', r.senior_citizen,
        'solo_parent', r.solo_parent, 'pregnancy_status', r.pregnancy_status,
        'sector_membership', r.sector_membership, 'occupation', r.occupation,
        'disaster_assistance_needed', r.disaster_assistance_needed,
        'photo_path', r.photo_path,
        'encoded_by_name', r.encoded_by_name,
        'verified_by_name', r.verified_by_name, 'verification_date', r.verification_date,
        'approved_by_name', r.approved_by_name, 'approved_at', r.approved_at,
        'released_by_name', r.released_by_name, 'released_at', r.released_at,
        'last_service', (
          select st.name || ' (' || to_char(t.service_date,'YYYY-MM-DD') || ')'
          from public.service_transactions t
          join public.service_types st on st.id = t.service_type_id
          where t.resident_id = r.id and t.status = 'received'
          order by t.service_date desc, t.id desc limit 1
        )
      ) order by r.possible_duplicate desc, r.last_name, r.first_name
    ), '[]'::jsonb) into v_result
    from public.residents r
    left join public.households h on h.id = r.household_id;

  elsif v_role = 'mcr' then
    -- MCR VERIFIER: civil registry, identity, residency, household, verification docs & duplicate flags (NO medical/income/disaster data)
    select coalesce(jsonb_agg(
      (jsonb_build_object(
        'id', r.id,
        'full_name', trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)),
        'first_name', r.first_name, 'middle_name', r.middle_name, 'last_name', r.last_name, 'suffix', r.suffix,
        'municipal_id_no', r.municipal_id_no,
        'registration_reference_no', r.registration_reference_no,
        'registration_date', r.registration_date,
        'registration_status', r.registration_status,
        'verification_status', r.verification_status,
        'remarks', r.remarks,
        'possible_duplicate', r.possible_duplicate,
        'duplicate_flag_reason', r.duplicate_flag_reason,
        'sex', r.sex, 'date_of_birth', r.date_of_birth, 'age', r.age,
        'place_of_birth', r.place_of_birth, 'citizenship', r.citizenship,
        'religion', r.religion, 'civil_status', r.civil_status,
        'barangay', coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address), '-'),
        'current_address', r.current_address, 'permanent_address', r.permanent_address,
        'years_residing', r.years_residing, 'months_residing', r.months_residing,
        'date_started_residing', r.date_started_residing,
        'residency_status', r.residency_status, 'residency_classification', r.residency_classification,
        'housing_ownership', r.housing_ownership, 'proof_of_residency', r.proof_of_residency,
        'registered_voter', r.registered_voter, 'contact_no', r.contact_no, 'email', r.email,
        'gov_id_type', r.gov_id_type, 'gov_id_number', r.gov_id_number,
        'photo_path', r.photo_path,
        'proof_of_residency_path', r.proof_of_residency_path,
        'government_id_path', r.government_id_path,
        'signature_path', r.signature_path
      ) || jsonb_build_object(
        'household_id', r.household_id, 'household_code', h.household_code,
        'household_no', coalesce(r.household_no, 1),
        'is_household_head', r.is_household_head,
        'relationship_to_head', r.relationship_to_head,
        'household_members', coalesce((
          select jsonb_agg(jsonb_build_object('full_name',hm.full_name,'relation',hm.relation,'age',hm.age,'sex',hm.sex) order by hm.id)
          from public.household_members hm where hm.resident_id = r.id
        ), '[]'::jsonb),
        'encoded_by_name', r.encoded_by_name,
        'verified_by_name', r.verified_by_name, 'verification_date', r.verification_date,
        'approved_by_name', r.approved_by_name, 'approved_at', r.approved_at,
        'released_by_name', r.released_by_name, 'released_at', r.released_at
      )) order by r.possible_duplicate desc, r.last_name, r.first_name
    ), '[]'::jsonb) into v_result
    from public.residents r
    left join public.households h on h.id = r.household_id;

  elsif v_role = 'mho' then
    -- MHO (HEALTH): ALL health, nutrition, maternal, PWD, PhilHealth & emergency contact data + MHO/AICS-Medical service history
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'municipal_id_no', r.municipal_id_no,
        'full_name', trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)),
        'barangay', coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address), '-'),
        'current_address', r.current_address,
        'sex', r.sex, 'date_of_birth', r.date_of_birth, 'age', r.age, 'civil_status', r.civil_status,
        'contact_no', r.contact_no,
        'household_code', h.household_code, 'household_no', coalesce(r.household_no, 1),
        'verification_status', r.verification_status, 'registration_status', r.registration_status,
        -- ALL Health & Nutrition fields
        'philhealth_no', r.philhealth_no, 'philhealth_category', r.philhealth_category,
        'blood_type', r.blood_type,
        'pwd', r.pwd, 'pwd_id_no', r.pwd_id_no, 'pwd_member_name', r.pwd_member_name,
        'pwd_registration', r.pwd_registration, 'disability_types', r.disability_types,
        'functional_difficulty', r.functional_difficulty,
        'pregnancy_status', r.pregnancy_status, 'pregnancy_age', r.pregnancy_age,
        'pregnancy_category', r.pregnancy_category, 'lactating_status', r.lactating_status,
        'lmp', r.lmp, 'edc', r.edc, 'prenatal_checkups', r.prenatal_checkups,
        'nutrition_status', r.nutrition_status, 'height_cm', r.height_cm, 'weight_kg', r.weight_kg, 'bmi', r.bmi,
        'senior_citizen', r.senior_citizen,
        'emergency_contact_name', r.emergency_contact_name,
        'emergency_contact_relation', r.emergency_contact_relation,
        'emergency_contact_no', r.emergency_contact_no,
        'last_service', (
          select st.name || ' (' || to_char(t.service_date,'YYYY-MM-DD') || ')'
          from public.service_transactions t
          join public.service_types st on st.id = t.service_type_id
          where t.resident_id = r.id and t.status = 'received'
            and (t.office = 'mho' or t.service_code = 'aics_medical')
          order by t.service_date desc, t.id desc limit 1
        ),
        'service_declarations', coalesce((
          select jsonb_agg(jsonb_build_object(
            'service_code', d.service_code, 'received', d.received,
            'date_last_received', d.date_last_received, 'office_source', d.office_source
          ) order by d.service_code)
          from public.service_declarations d
          where d.resident_id = r.id and d.service_code in ('lingap_masa_medicine','turok_alaga','aics_medical')
        ), '[]'::jsonb),
        'service_history', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', t.id, 'service_code', t.service_code, 'status', t.status,
            'service_date', t.service_date, 'medicine_name', t.medicine_name,
            'animal_description', t.animal_description, 'remarks', t.remarks
          ) order by t.service_date desc, t.id desc)
          from public.service_transactions t
          where t.resident_id = r.id and (t.office = 'mho' or t.service_code = 'aics_medical')
        ), '[]'::jsonb)
      ) order by r.last_name, r.first_name
    ), '[]'::jsonb) into v_result
    from public.residents r
    left join public.households h on h.id = r.household_id;

  elsif v_role = 'mswdo' then
    -- MSWDO: social welfare, PWD, senior, solo parent, assistance programs, education, income & MSWDO service history
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'municipal_id_no', r.municipal_id_no,
        'full_name', trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)),
        'barangay', coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address), '-'),
        'current_address', r.current_address,
        'sex', r.sex, 'date_of_birth', r.date_of_birth, 'age', r.age, 'civil_status', r.civil_status,
        'contact_no', r.contact_no,
        'household_code', h.household_code, 'household_no', coalesce(r.household_no, 1),
        'is_household_head', r.is_household_head, 'relationship_to_head', r.relationship_to_head,
        'verification_status', r.verification_status, 'registration_status', r.registration_status,
        'philhealth_no', r.philhealth_no, 'philhealth_category', r.philhealth_category,
        'pwd', r.pwd, 'pwd_id_no', r.pwd_id_no, 'pwd_member_name', r.pwd_member_name,
        'pwd_registration', r.pwd_registration, 'disability_types', r.disability_types,
        'senior_citizen', r.senior_citizen, 'senior_id_no', r.senior_id_no, 'senior_pension_source', r.senior_pension_source,
        'solo_parent', r.solo_parent, 'solo_parent_registered', r.solo_parent_registered, 'solo_parent_id_no', r.solo_parent_id_no,
        'assistance_programs', r.assistance_programs,
        'educational_attainment', r.educational_attainment, 'enrolled', r.enrolled,
        'grade_year_level', r.grade_year_level, 'school_name', r.school_name, 'school_type', r.school_type,
        'employment_status', r.employment_status, 'monthly_income', r.monthly_income,
        'financial_support_source', r.financial_support_source,
        'sector_membership', r.sector_membership, 'organization_name', r.organization_name,
        'last_service', (
          select recent.service_label
          from (
            select st.name || ' (' || case when t.status = 'received'
              then to_char(t.service_date,'YYYY-MM-DD') else 'Not Yet Received' end || ')' as service_label,
              t.service_date as service_date, 1 as source_rank, t.id as record_id
            from public.service_transactions t
            join public.service_types st on st.id = t.service_type_id
            where t.resident_id = r.id and t.office = 'mswdo'
            union all
            select st.name || ' (' || to_char(d.date_last_received,'YYYY-MM-DD') || ')' as service_label,
              d.date_last_received as service_date, 0 as source_rank, d.id as record_id
            from public.service_declarations d
            join public.service_types st on st.code = d.service_code and st.office = 'mswdo'
            where d.resident_id = r.id and d.received = true and d.date_last_received is not null
          ) recent
          order by recent.service_date desc, recent.source_rank desc, recent.record_id desc
          limit 1
        ),
        'service_declarations', coalesce((
          select jsonb_agg(jsonb_build_object(
            'service_code', d.service_code, 'received', d.received,
            'date_last_received', d.date_last_received, 'office_source', d.office_source
          ) order by d.service_code)
          from public.service_declarations d
          where d.resident_id = r.id and d.service_code in ('aics_medical','aics_burial','aics_transportation','aics_food','aics_educational','lgu_burial')
        ), '[]'::jsonb),
        'service_history', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', t.id, 'service_code', t.service_code, 'status', t.status,
            'service_date', t.service_date, 'medicine_name', t.medicine_name,
            'deceased_relative_name', t.deceased_relative_name, 'remarks', t.remarks
          ) order by t.service_date desc, t.id desc)
          from public.service_transactions t
          where t.resident_id = r.id and t.office = 'mswdo'
        ), '[]'::jsonb)
      ) order by r.last_name, r.first_name
    ), '[]'::jsonb) into v_result
    from public.residents r
    left join public.households h on h.id = r.household_id;

  elsif v_role = 'agriculture' then
    -- AGRICULTURE: sector, organization, livelihood/occupation, income & agriculture service history
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'municipal_id_no', r.municipal_id_no,
        'full_name', trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)),
        'barangay', coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address), '-'),
        'current_address', r.current_address,
        'sex', r.sex, 'age', r.age, 'contact_no', r.contact_no,
        'household_code', h.household_code, 'household_no', coalesce(r.household_no, 1),
        'verification_status', r.verification_status, 'registration_status', r.registration_status,
        'sector_membership', r.sector_membership,
        'organization_name', r.organization_name, 'organization_type', r.organization_type,
        'employment_status', r.employment_status, 'occupation', r.occupation,
        'workplace', r.workplace, 'monthly_income', r.monthly_income,
        'financial_support_source', r.financial_support_source,
        'last_service', (
          select st.name || ' (' || to_char(t.service_date,'YYYY-MM-DD') || ')'
          from public.service_transactions t
          join public.service_types st on st.id = t.service_type_id
          where t.resident_id = r.id and t.status = 'received' and t.office = 'agriculture'
          order by t.service_date desc, t.id desc limit 1
        ),
        'service_declarations', coalesce((
          select jsonb_agg(jsonb_build_object(
            'service_code', d.service_code, 'received', d.received,
            'date_last_received', d.date_last_received, 'office_source', d.office_source
          ) order by d.service_code)
          from public.service_declarations d
          where d.resident_id = r.id and d.service_code = 'seeds_fertilizer'
        ), '[]'::jsonb),
        'service_history', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', t.id, 'service_code', t.service_code, 'status', t.status,
            'service_date', t.service_date, 'season', t.season, 'remarks', t.remarks
          ) order by t.service_date desc, t.id desc)
          from public.service_transactions t
          where t.resident_id = r.id and t.office = 'agriculture'
        ), '[]'::jsonb)
      ) order by r.last_name, r.first_name
    ), '[]'::jsonb) into v_result
    from public.residents r
    left join public.households h on h.id = r.household_id;

  elsif v_role = 'mdrrmo' then
    -- MDRRMO: disaster preparedness, evacuation needs, vulnerability flags, emergency contact, housing & facilities
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'municipal_id_no', r.municipal_id_no,
        'full_name', trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)),
        'barangay', coalesce(nullif(trim(r.barangay),''), public.extract_agdangan_barangay(r.current_address), '-'),
        'current_address', r.current_address,
        'sex', r.sex, 'age', r.age, 'contact_no', r.contact_no,
        'household_code', h.household_code, 'household_no', coalesce(r.household_no, 1),
        'is_household_head', r.is_household_head, 'relationship_to_head', r.relationship_to_head,
        'verification_status', r.verification_status, 'registration_status', r.registration_status,
        'disaster_assistance_needed', r.disaster_assistance_needed,
        'evacuation_accessible', r.evacuation_accessible,
        'disaster_assistance', r.disaster_assistance,
        'special_evacuation', r.special_evacuation,
        'emergency_contact_name', r.emergency_contact_name,
        'emergency_contact_relation', r.emergency_contact_relation,
        'emergency_contact_no', r.emergency_contact_no,
        'wall_material', r.wall_material, 'roof_material', r.roof_material, 'floor_material', r.floor_material,
        'cooking_fuel', r.cooking_fuel, 'water_source', r.water_source,
        'pwd', r.pwd, 'senior_citizen', r.senior_citizen,
        'is_pregnant', (r.pregnancy_status = 'Pregnant'),
        'functional_difficulty', r.functional_difficulty,
        'last_service', (
          select st.name || ' (' || to_char(t.service_date,'YYYY-MM-DD') || ')'
          from public.service_transactions t
          join public.service_types st on st.id = t.service_type_id
          where t.resident_id = r.id and t.status = 'received' and t.office = 'mdrrmo'
          order by t.service_date desc, t.id desc limit 1
        ),
        'service_declarations', coalesce((
          select jsonb_agg(jsonb_build_object(
            'service_code', d.service_code, 'received', d.received,
            'date_last_received', d.date_last_received, 'office_source', d.office_source
          ) order by d.service_code)
          from public.service_declarations d
          where d.resident_id = r.id and d.service_code = 'relief_goods'
        ), '[]'::jsonb),
        'service_history', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', t.id, 'service_code', t.service_code, 'status', t.status,
            'service_date', t.service_date, 'disaster_name', t.disaster_name, 'remarks', t.remarks
          ) order by t.service_date desc, t.id desc)
          from public.service_transactions t
          where t.resident_id = r.id and t.office = 'mdrrmo'
        ), '[]'::jsonb)
      ) order by r.last_name, r.first_name
    ), '[]'::jsonb) into v_result
    from public.residents r
    left join public.households h on h.id = r.household_id;
  end if;

  return coalesce(v_result, '[]'::jsonb);
end;
$$;

-- =========================
-- 12) Admin Settings & Audit Log RPCs (Mayor Super Admin)
-- =========================
create or replace function public.update_service_type_setting(
  p_id bigint,
  p_interval_type text,
  p_interval_months integer,
  p_is_active boolean,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb;
begin
  if not public.is_mayor() then
    raise exception 'Only Mayor (Super Admin) can modify service rules.';
  end if;
  select to_jsonb(st) into v_old from public.service_types st where st.id = p_id;
  if v_old is null then raise exception 'Service type not found.'; end if;

  update public.service_types
  set interval_type = p_interval_type,
      interval_months = p_interval_months,
      is_active = coalesce(p_is_active, true),
      notes = p_notes
  where id = p_id;

  perform public.log_audit('UPDATE_SETTING', 'service_types', p_id::text, v_old,
    (select to_jsonb(st) from public.service_types st where st.id = p_id), p_notes);
end;
$$;

create or replace function public.get_audit_log(p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_mayor() then
    raise exception 'Only Mayor (Super Admin) can view audit logs.';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(a) order by a.created_at desc)
    from (
      select id, actor_email, actor_role, action, table_name, record_id, reason, created_at
      from public.audit_log
      order by created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) a
  ), '[]'::jsonb);
end;
$$;

-- =========================
-- 13) ID Cards RPC (Mayor Super Admin; includes signature_path & household code)
-- =========================
create or replace function public.get_verified_id_cards(p_resident_id bigint default null)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is distinct from 'mayor' then
    raise exception 'Only Mayor can generate municipal ID cards.';
  end if;

  return query
  select jsonb_build_object(
    'id', r.id,
    'municipal_id_no', r.municipal_id_no,
    'last_name', r.last_name,
    'first_name', r.first_name,
    'middle_name', r.middle_name,
    'suffix', r.suffix,
    'current_address', r.current_address,
    'date_of_birth', r.date_of_birth,
    'sex', r.sex,
    'blood_type', r.blood_type,
    'place_of_birth', r.place_of_birth,
    'civil_status', r.civil_status,
    'citizenship', r.citizenship,
    'household_id_number', coalesce(h.household_code, nullif(r.household_no::text, '')),
    'emergency_contact_name', r.emergency_contact_name,
    'emergency_contact_no', r.emergency_contact_no,
    'date_issuance', coalesce(r.approved_at::date, r.verification_date, r.registration_date, current_date),
    'photo_path', r.photo_path,
    'signature_path', r.signature_path
  )
  from public.residents r
  left join public.households h on h.id = r.household_id
  where r.verification_status = 'Verified'
    and (p_resident_id is null or r.id = p_resident_id)
  order by r.last_name, r.first_name;
end;
$$;

-- =========================
-- 14) Grants
-- =========================
revoke all on function public.check_duplicate_residents(text, text, text, date, bigint, text, text, text) from public, anon;
revoke all on function public.save_resident_document_paths(bigint, text, text, text, text) from public, anon;
revoke all on function public.verify_resident_record(bigint, public.verification_status, text) from public, anon;
revoke all on function public.approve_resident_record(bigint, text) from public, anon;
revoke all on function public.release_resident_id(bigint, text) from public, anon;
revoke all on function public.update_resident_registration_status(bigint, public.registration_status, text) from public, anon;
revoke all on function public.search_households(text) from public, anon;
revoke all on function public.get_household_by_id(bigint) from public, anon;
revoke all on function public.link_resident_to_household(bigint, bigint, text, boolean) from public, anon;
revoke all on function public.get_resident_by_id(bigint) from public, anon;
revoke all on function public.get_residents_overview() from public, anon;
revoke all on function public.get_role_residents() from public, anon;
revoke all on function public.update_service_type_setting(bigint, text, integer, boolean, text) from public, anon;
revoke all on function public.get_audit_log(integer) from public, anon;
revoke all on function public.get_verified_id_cards(bigint) from public, anon;

grant execute on function public.check_duplicate_residents(text, text, text, date, bigint, text, text, text) to authenticated;
grant execute on function public.save_resident_document_paths(bigint, text, text, text, text) to authenticated;
grant execute on function public.verify_resident_record(bigint, public.verification_status, text) to authenticated;
grant execute on function public.approve_resident_record(bigint, text) to authenticated;
grant execute on function public.release_resident_id(bigint, text) to authenticated;
grant execute on function public.update_resident_registration_status(bigint, public.registration_status, text) to authenticated;
grant execute on function public.search_households(text) to authenticated;
grant execute on function public.get_household_by_id(bigint) to authenticated;
grant execute on function public.link_resident_to_household(bigint, bigint, text, boolean) to authenticated;
grant execute on function public.get_resident_by_id(bigint) to authenticated;
grant execute on function public.get_residents_overview() to authenticated;
grant execute on function public.get_role_residents() to authenticated;
grant execute on function public.update_service_type_setting(bigint, text, integer, boolean, text) to authenticated;
grant execute on function public.get_audit_log(integer) to authenticated;
grant execute on function public.get_verified_id_cards(bigint) to authenticated;

commit;
