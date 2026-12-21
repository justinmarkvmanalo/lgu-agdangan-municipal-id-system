begin;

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
    'date_issuance', coalesce(r.verification_date, r.registration_date, current_date),
    'photo_path', r.photo_path
  )
  from public.residents r
  left join public.households h on h.id = r.household_id
  where r.verification_status = 'Verified'
    and (p_resident_id is null or r.id = p_resident_id)
  order by r.last_name, r.first_name;
end;
$$;

revoke all on function public.get_verified_id_cards(bigint) from public, anon;
grant execute on function public.get_verified_id_cards(bigint) to authenticated;

commit;
