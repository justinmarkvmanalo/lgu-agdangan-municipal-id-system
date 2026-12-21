-- 003_functions.sql
-- Secure RPCs for app. Run after 002_rls_policies.sql.

begin;

-- -------------------------
-- AUDIT helper
-- -------------------------
create or replace function public.log_audit(
  p_action text,
  p_table_name text,
  p_record_id text,
  p_old jsonb default null,
  p_new jsonb default null,
  p_reason text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
begin
  select * into v_profile from public.profiles where id = auth.uid();
  insert into public.audit_log(actor_id, actor_email, actor_role, action, table_name, record_id, old_data, new_data, reason)
  values (auth.uid(), v_profile.email, v_profile.role::text, p_action, p_table_name, p_record_id, p_old, p_new, p_reason);
end;
$$;

-- -------------------------
-- Profile bootstrap (call after creating auth user) / fetch own profile
-- -------------------------
create or replace function public.get_my_profile()
returns public.profiles
language sql
stable
security definer
set search_path = public
as $$
  select * from public.profiles where id = auth.uid() and is_active = true;
$$;

-- -------------------------
-- UPSERT RESIDENT (Mayor only)
-- -------------------------
create or replace function public.upsert_resident_record(p_payload jsonb)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.app_role;
  v_id bigint;
  v_old jsonb;
  v_payload jsonb := p_payload;
  v_preg_age int;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active = true;
  if v_role is distinct from 'mayor' then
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
    select to_jsonb(r) into v_old from public.residents r where id = (v_payload->>'id')::bigint;
    update public.residents set
      municipal_id_no = nullif(v_payload->>'municipal_id_no',''),
      registration_reference_no = nullif(v_payload->>'registration_reference_no',''),
      registration_date = nullif(v_payload->>'registration_date','')::date,
      registration_status = coalesce(nullif(v_payload->>'registration_status','')::public.registration_status, registration_status),
      verification_status = coalesce(nullif(v_payload->>'verification_status','')::public.verification_status, verification_status),
      verified_by_name = nullif(v_payload->>'verified_by_name',''),
      verified_by_position = nullif(v_payload->>'verified_by_position',''),
      verification_date = nullif(v_payload->>'verification_date','')::date,
      remarks = nullif(v_payload->>'remarks',''),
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
    perform public.log_audit('UPDATE','residents', v_id::text, v_old, v_payload, null);
  else
    insert into public.residents (
      municipal_id_no, registration_reference_no, registration_date, registration_status, verification_status,
      verified_by_name, verified_by_position, verification_date, remarks,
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
      wall_material, roof_material, floor_material, cooking_fuel, water_source, gov_id_type, gov_id_number, encoded_by, updated_by
    ) values (
      nullif(v_payload->>'municipal_id_no',''), nullif(v_payload->>'registration_reference_no',''), nullif(v_payload->>'registration_date','')::date,
      coalesce(nullif(v_payload->>'registration_status','')::public.registration_status,'Pending Verification'),
      coalesce(nullif(v_payload->>'verification_status','')::public.verification_status,'Pending Verification'),
      nullif(v_payload->>'verified_by_name',''), nullif(v_payload->>'verified_by_position',''), nullif(v_payload->>'verification_date','')::date, nullif(v_payload->>'remarks',''),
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
      nullif(v_payload->>'gov_id_type',''), nullif(v_payload->>'gov_id_number',''), auth.uid(), auth.uid()
    ) returning id into v_id;
    perform public.log_audit('INSERT','residents', v_id::text, null, v_payload, null);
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

-- -------------------------
-- Residents overview (all staff read)
-- -------------------------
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
  eligible text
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
    'Check'::text as eligible
  from public.residents r
  where public.is_staff()
  order by r.last_name, r.first_name;
$$;

-- -------------------------
-- Eligibility check (per service)
-- -------------------------
create or replace function public.check_service_eligibility(p_resident_id bigint, p_service_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_type public.service_types%rowtype;
  v_last date;
  v_count bigint;
  v_next date;
  v_eligible boolean := true;
  v_reason text := null;
  v_block record;
begin
  if not public.is_staff() then raise exception 'Not authorized.'; end if;
  select * into v_type from public.service_types where code = p_service_code and is_active = true;
  if not found then return jsonb_build_object('eligible', false, 'reason', 'Unknown service type'); end if;

  select max(service_date), count(*) into v_last, v_count
  from public.service_transactions
  where resident_id = p_resident_id and service_code = p_service_code and status = 'received';

  if v_type.interval_type = 'months' and v_type.interval_months is not null and v_last is not null then
    v_next := (v_last + make_interval(months => v_type.interval_months))::date;
    if current_date < v_next then
      v_eligible := false;
      v_reason := 'Within waiting period';
    end if;
  elsif v_type.interval_type = 'per_animal_12_months' and v_last is not null then
    v_next := (v_last + interval '12 months')::date;
    if current_date < v_next then v_eligible := false; v_reason := 'Within 12-month waiting period'; end if;
  elsif v_type.interval_type in ('per_season','per_disaster','per_deceased_relative','once') and v_count > 0 then
    -- needs contextual check by caller (season/disaster/relative). return last/count.
    v_eligible := false;
    v_reason := 'Already received; verify same ' || replace(v_type.interval_type,'per_','') || ' context';
  end if;

  -- same-medicine rule (Lingap sa Masa blocked by AICS Medical same medicine)
  if v_type.requires_same_medicine_check and v_type.blocks_same_medicine_code is not null then
    -- generic warning; actual match checked when recording with medicine_name
    v_reason := coalesce(v_reason || '; ', '') || 'Check same medicine against AICS Medical';
  end if;

  return jsonb_build_object(
    'service_code', p_service_code,
    'service_name', v_type.name,
    'eligible', v_eligible,
    'last_received', v_last,
    'times_received', v_count,
    'next_eligible_date', v_next,
    'reason', v_reason
  );
end;
$$;

-- -------------------------
-- Record/mark assistance (dept-scoped) + audit
-- -------------------------
create or replace function public.record_service_transaction(p_payload jsonb)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_type public.service_types%rowtype;
  v_id bigint;
  v_status public.service_status;
  v_is_override boolean := coalesce((p_payload->>'is_override')::boolean, false);
  v_reason text := nullif(p_payload->>'override_reason','');
  v_medicine text := nullif(p_payload->>'medicine_name','');
  v_same_med_count int := 0;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found then raise exception 'Not authorized.'; end if;

  select * into v_type from public.service_types where code = p_payload->>'service_code' and is_active = true;
  if not found then raise exception 'Invalid service type.'; end if;

  if v_profile.role <> 'mayor' and v_profile.role <> v_type.office then
    raise exception 'You can only record services for your own office.';
  end if;

  v_status := coalesce(nullif(p_payload->>'status','')::public.service_status, 'received');

  -- same medicine block (Lingap sa Masa vs AICS Medical)
  if v_status = 'received' and v_type.requires_same_medicine_check and v_type.blocks_same_medicine_code is not null and v_medicine is not null then
    select count(*) into v_same_med_count
    from public.service_transactions
    where resident_id = (p_payload->>'resident_id')::bigint
      and service_code = v_type.blocks_same_medicine_code
      and status = 'received'
      and lower(trim(medicine_name)) = lower(trim(v_medicine));
    if v_same_med_count > 0 and not v_is_override then
      raise exception 'Not eligible: same medicine already received via AICS Medical. Use authorized override with reason if necessary.';
    end if;
  end if;

  if v_is_override then
    if v_profile.role <> 'mayor' then raise exception 'Only Mayor can authorize override.'; end if;
    if v_reason is null then raise exception 'Override reason is required.'; end if;
  end if;

  insert into public.service_transactions (
    resident_id, service_type_id, service_code, office, status, service_date,
    medicine_name, deceased_relative_name, animal_description, season, disaster_name,
    remarks, encoded_by, encoded_by_name, is_override, override_reason
  ) values (
    (p_payload->>'resident_id')::bigint, v_type.id, v_type.code, v_type.office, v_status,
    coalesce(nullif(p_payload->>'service_date','')::date, current_date),
    v_medicine, nullif(p_payload->>'deceased_relative_name',''), nullif(p_payload->>'animal_description',''),
    nullif(p_payload->>'season',''), nullif(p_payload->>'disaster_name',''),
    nullif(p_payload->>'remarks',''), auth.uid(), v_profile.full_name, v_is_override, v_reason
  ) returning id into v_id;

  perform public.log_audit('INSERT','service_transactions', v_id::text, null, p_payload, v_reason);
  return v_id;
end;
$$;

-- -------------------------
-- Update transaction status (mark received/not yet received) - dept scoped
-- -------------------------
create or replace function public.update_service_transaction_status(p_id bigint, p_status public.service_status, p_remarks text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_old jsonb;
  v_row public.service_transactions%rowtype;
begin
  select * into v_profile from public.profiles where id = auth.uid() and is_active = true;
  if not found then raise exception 'Not authorized.'; end if;
  select * into v_row from public.service_transactions where id = p_id;
  if not found then raise exception 'Transaction not found.'; end if;
  if v_profile.role <> 'mayor' and v_profile.role <> v_row.office then
    raise exception 'Not allowed for this office.'; end if;
  v_old := to_jsonb(v_row);
  update public.service_transactions set status = p_status, remarks = coalesce(p_remarks, remarks) where id = p_id;
  perform public.log_audit('UPDATE_STATUS','service_transactions', p_id::text, v_old, jsonb_build_object('status',p_status,'remarks',p_remarks), null);
end;
$$;

grant usage on schema public to authenticated;
grant execute on function public.get_my_profile() to authenticated;
grant execute on function public.upsert_resident_record(jsonb) to authenticated;
grant execute on function public.get_residents_overview() to authenticated;
grant execute on function public.check_service_eligibility(bigint,text) to authenticated;
grant execute on function public.record_service_transaction(jsonb) to authenticated;
grant execute on function public.update_service_transaction_status(bigint,public.service_status,text) to authenticated;

commit;
