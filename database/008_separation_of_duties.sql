-- 008_separation_of_duties.sql
-- Run after 007_id_cards.sql.
-- Strict separation of duties:
--   Encode / capture photo & signature (Pending Verification) -> mayor
--   Verify (Verified / For Correction / For Further Validation / Rejected) & remarks -> mcr
--   Approve final status (Approved) -> mcr
--   Release ID (Released) -> mayor
-- Records which account performed each step and resets For Correction records on resubmission.

begin;

-- =========================
-- 1) Accountability & signature columns
-- =========================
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

-- Backfill encoded_by_name/encoded_at where encoded_by is already present
update public.residents r
set encoded_by_name = coalesce(r.encoded_by_name, p.full_name),
    encoded_at = coalesce(r.encoded_at, r.created_at)
from public.profiles p
where r.encoded_by = p.id
  and (r.encoded_by_name is null or r.encoded_at is null);

-- =========================
-- 2) Save document paths (adds optional p_signature_path)
-- =========================
drop function if exists public.save_resident_document_paths(bigint, text, text, text);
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
-- 3) Mayor-only encode/edit (never self-verifies or self-approves)
--    - Generates/preserves municipal_id_no, registration_reference_no, registration_date
--    - On INSERT: forces Pending Verification & records encoded_by/name/at
--    - On UPDATE of 'For Correction': resets to Pending Verification so MCR checks again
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
  v_preg_age int;
  v_yr text := to_char(current_date, 'YYYY');
  v_mun_id text;
  v_ref_no text;
  v_reg_date date;
  v_resubmit boolean := false;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found or v_profile.role is distinct from 'mayor' then
    raise exception 'Only Mayor account can encode/update resident records.';
  end if;

  -- auto pregnancy category
  v_preg_age := nullif(v_payload->>'pregnancy_age','')::int;
  if (v_payload->>'pregnancy_status') = 'Pregnant' and v_preg_age is not null then
    if v_preg_age < 20 then
      v_payload := jsonb_set(v_payload, '{pregnancy_category}', to_jsonb('Teenage Pregnancy'::text));
    elsif coalesce(v_payload->>'pregnancy_category','') = '' then
      v_payload := jsonb_set(v_payload, '{pregnancy_category}', to_jsonb('Normal / Low-Risk Pregnancy'::text));
    end if;
  end if;

  if nullif(v_payload->>'id','') is not null then
    select * into v_old from public.residents where id = (v_payload->>'id')::bigint;
    if not found then raise exception 'Resident not found.'; end if;
    if v_old.registration_status = 'Released' then
      raise exception 'Released ID records cannot be modified.';
    end if;
    v_old_json := to_jsonb(v_old);

    v_mun_id := coalesce(v_old.municipal_id_no, nullif(v_payload->>'municipal_id_no',''),
      'AGD-' || v_yr || '-' || lpad((floor(random() * 1000000))::bigint::text, 6, '0'));
    v_ref_no := coalesce(v_old.registration_reference_no, nullif(v_payload->>'registration_reference_no',''),
      'MUNREG-' || v_yr || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)));
    v_reg_date := coalesce(v_old.registration_date, nullif(v_payload->>'registration_date','')::date, current_date);

    v_resubmit := (v_old.verification_status = 'For Correction');

    update public.residents set
      municipal_id_no = v_mun_id,
      registration_reference_no = v_ref_no,
      registration_date = v_reg_date,
      -- Never allow Mayor to self-verify or self-approve via upsert.
      -- If MCR marked For Correction, resubmitting returns it to Pending Verification for MCR review.
      verification_status = case when v_resubmit then 'Pending Verification'::public.verification_status else v_old.verification_status end,
      registration_status = case when v_resubmit then 'Pending Verification'::public.registration_status else v_old.registration_status end,
      verified_by = case when v_resubmit then null else v_old.verified_by end,
      verified_by_name = case when v_resubmit then null else v_old.verified_by_name end,
      verified_by_position = case when v_resubmit then null else v_old.verified_by_position end,
      verification_date = case when v_resubmit then null else v_old.verification_date end,
      approved_by = case when v_resubmit then null else v_old.approved_by end,
      approved_by_name = case when v_resubmit then null else v_old.approved_by_name end,
      approved_at = case when v_resubmit then null else v_old.approved_at end,
      released_by = case when v_resubmit then null else v_old.released_by end,
      released_by_name = case when v_resubmit then null else v_old.released_by_name end,
      released_at = case when v_resubmit then null else v_old.released_at end,
      encoded_by = case when v_resubmit then auth.uid() else coalesce(v_old.encoded_by, auth.uid()) end,
      encoded_by_name = case when v_resubmit then v_profile.full_name else coalesce(v_old.encoded_by_name, v_profile.full_name) end,
      encoded_at = case when v_resubmit then now() else coalesce(v_old.encoded_at, v_old.created_at) end,
      remarks = coalesce(nullif(v_payload->>'remarks',''), v_old.remarks),
      first_name = coalesce(nullif(v_payload->>'first_name',''), first_name),
      middle_name = nullif(v_payload->>'middle_name',''),
      last_name = coalesce(nullif(v_payload->>'last_name',''), last_name),
      suffix = nullif(v_payload->>'suffix',''),
      sex = nullif(v_payload->>'sex',''),
      date_of_birth = nullif(v_payload->>'date_of_birth','')::date,
      age = nullif(v_payload->>'age','')::int,
      place_of_birth = nullif(v_payload->>'place_of_birth',''),
      citizenship = coalesce(nullif(v_payload->>'citizenship',''), citizenship),
      religion = nullif(v_payload->>'religion',''),
      civil_status = nullif(v_payload->>'civil_status',''),
      household_no = nullif(v_payload->>'household_no','')::int,
      sector_membership = nullif(v_payload->>'sector_membership',''),
      organization_name = nullif(v_payload->>'organization_name',''),
      organization_type = nullif(v_payload->>'organization_type',''),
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
      case when v_resubmit then 'RESUBMIT' else 'UPDATE' end,
      'residents', v_id::text, v_old_json,
      (select to_jsonb(r) from public.residents r where r.id = v_id),
      case when v_resubmit then 'Corrected and returned to MCR for verification.' else null end
    );
  else
    v_mun_id := coalesce(nullif(v_payload->>'municipal_id_no',''),
      'AGD-' || v_yr || '-' || lpad((floor(random() * 1000000))::bigint::text, 6, '0'));
    v_ref_no := coalesce(nullif(v_payload->>'registration_reference_no',''),
      'MUNREG-' || v_yr || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)));
    v_reg_date := coalesce(nullif(v_payload->>'registration_date','')::date, current_date);

    insert into public.residents (
      municipal_id_no, registration_reference_no, registration_date,
      registration_status, verification_status, remarks,
      first_name, middle_name, last_name, suffix, sex, date_of_birth, age, place_of_birth, citizenship, religion, civil_status, household_no,
      sector_membership, organization_name, organization_type,
      current_address, permanent_address, years_residing, months_residing, date_started_residing, previous_address, residency_status,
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
      'Pending Verification', 'Pending Verification', nullif(v_payload->>'remarks',''),
      v_payload->>'first_name', nullif(v_payload->>'middle_name',''), v_payload->>'last_name', nullif(v_payload->>'suffix',''),
      nullif(v_payload->>'sex',''), nullif(v_payload->>'date_of_birth','')::date, nullif(v_payload->>'age','')::int,
      nullif(v_payload->>'place_of_birth',''), coalesce(nullif(v_payload->>'citizenship',''),'Filipino'), nullif(v_payload->>'religion',''),
      nullif(v_payload->>'civil_status',''), nullif(v_payload->>'household_no','')::int,
      nullif(v_payload->>'sector_membership',''), nullif(v_payload->>'organization_name',''), nullif(v_payload->>'organization_type',''),
      nullif(v_payload->>'current_address',''), nullif(v_payload->>'permanent_address',''), nullif(v_payload->>'years_residing','')::int, nullif(v_payload->>'months_residing','')::int,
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

    perform public.log_audit('INSERT','residents', v_id::text, null,
      (select to_jsonb(r) from public.residents r where r.id = v_id), null);
  end if;

  -- household members (replace set)
  delete from public.household_members where resident_id = v_id;
  if jsonb_typeof(v_payload->'household_members') = 'array' then
    insert into public.household_members (resident_id, full_name, relation, date_of_birth, age, sex)
    select v_id,
      m->>'full_name',
      nullif(m->>'relation',''),
      nullif(m->>'date_of_birth','')::date,
      nullif(m->>'age','')::int,
      nullif(m->>'sex','')
    from jsonb_array_elements(v_payload->'household_members') m
    where coalesce(trim(m->>'full_name'),'') <> '';
  end if;

  return v_id;
end;
$$;

-- =========================
-- 4) MCR-only verification (strict separation of duties)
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
  if not found or v_profile.role is distinct from 'mcr' then
    raise exception 'Only MCR can verify resident records. Mayor encodes and releases IDs.';
  end if;

  select * into v_old from public.residents where id = p_resident_id;
  if not found then raise exception 'Resident not found.'; end if;
  if v_old.registration_status = 'Released' then
    raise exception 'Cannot change verification status after the ID has been released.';
  end if;

  update public.residents
  set verification_status = p_verification_status,
      registration_status = case
        when p_verification_status = 'Verified' then
          case when v_old.registration_status = 'Approved' then 'Approved'::public.registration_status else 'Verified'::public.registration_status end
        else 'Pending Verification'::public.registration_status
      end,
      remarks = coalesce(nullif(btrim(coalesce(p_remarks,'')), ''), remarks),
      verified_by = auth.uid(),
      verified_by_name = v_profile.full_name,
      verified_by_position = 'MCR',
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

-- =========================
-- 5) MCR-only final approval (requires Verified)
-- =========================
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
  if not found or v_profile.role is distinct from 'mcr' then
    raise exception 'Only MCR can approve resident records.';
  end if;

  select * into v_old from public.residents where id = p_resident_id;
  if not found then raise exception 'Resident not found.'; end if;
  if v_old.registration_status = 'Released' then
    raise exception 'This ID has already been released.';
  end if;
  if v_old.verification_status <> 'Verified' then
    raise exception 'Verify the resident record before approving.';
  end if;

  update public.residents
  set registration_status = 'Approved',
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

-- =========================
-- 6) Mayor-only ID release (requires Verified + Approved by MCR)
-- =========================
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
    raise exception 'Only Mayor can release Municipal IDs.';
  end if;

  select * into v_old from public.residents where id = p_resident_id;
  if not found then raise exception 'Resident not found.'; end if;
  if v_old.verification_status <> 'Verified' or v_old.registration_status <> 'Approved' then
    raise exception 'MCR must verify and approve this record before Mayor can release the ID.';
  end if;

  update public.residents
  set registration_status = 'Released',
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

-- =========================
-- 7) Guard legacy registration status RPC with the same rules
-- =========================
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
begin
  if p_registration_status = 'Approved' then
    perform public.approve_resident_record(p_resident_id, p_remarks);
  elsif p_registration_status = 'Released' then
    perform public.release_resident_id(p_resident_id, p_remarks);
  elsif p_registration_status = 'Verified' then
    perform public.verify_resident_record(p_resident_id, 'Verified', p_remarks);
  else
    raise exception 'Use the verification or resubmission workflow to return a record to Pending Verification.';
  end if;
end;
$$;

-- =========================
-- 8) Residents overview with ID/Ref + accountability columns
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
  released_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    r.id,
    trim(concat_ws(' ', r.last_name || ',', r.first_name, r.middle_name, r.suffix)) as full_name,
    coalesce(nullif(split_part(r.current_address, ',', 2), ''), r.current_address, '-') as barangay,
    r.sex, r.age, r.civil_status,
    r.verification_status::text,
    r.registration_status::text,
    (
      select st.name || ' (' || to_char(t.service_date,'YYYY-MM-DD') || ')'
      from public.service_transactions t
      join public.service_types st on st.id = t.service_type_id
      where t.resident_id = r.id and t.status = 'received'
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
    r.released_at
  from public.residents r
  where public.is_staff()
  order by r.last_name, r.first_name;
$$;

-- =========================
-- 9) ID cards only for MCR-verified & approved (or released) residents, including signature_path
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
    and r.registration_status in ('Approved', 'Released')
    and (p_resident_id is null or r.id = p_resident_id)
  order by r.last_name, r.first_name;
end;
$$;

revoke all on function public.save_resident_document_paths(bigint, text, text, text, text) from public, anon;
revoke all on function public.verify_resident_record(bigint, public.verification_status, text) from public, anon;
revoke all on function public.approve_resident_record(bigint, text) from public, anon;
revoke all on function public.release_resident_id(bigint, text) from public, anon;
revoke all on function public.update_resident_registration_status(bigint, public.registration_status, text) from public, anon;
revoke all on function public.get_residents_overview() from public, anon;
revoke all on function public.get_verified_id_cards(bigint) from public, anon;

grant execute on function public.save_resident_document_paths(bigint, text, text, text, text) to authenticated;
grant execute on function public.verify_resident_record(bigint, public.verification_status, text) to authenticated;
grant execute on function public.approve_resident_record(bigint, text) to authenticated;
grant execute on function public.release_resident_id(bigint, text) to authenticated;
grant execute on function public.update_resident_registration_status(bigint, public.registration_status, text) to authenticated;
grant execute on function public.get_residents_overview() to authenticated;
grant execute on function public.get_verified_id_cards(bigint) to authenticated;

commit;
