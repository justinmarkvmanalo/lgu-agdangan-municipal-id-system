-- LGU Agdangan Municipal ID System
-- Secure schema for government use
-- Run in Supabase SQL Editor (in order: 001_schema.sql, 002_rls_policies.sql, 003_functions.sql, 004_seed.sql)

begin;

create extension if not exists pgcrypto;

-- =========================
-- ENUMS
-- =========================
do $$ begin
  create type public.app_role as enum ('mayor', 'mcr', 'mswdo', 'mho', 'agriculture', 'mdrrmo');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.verification_status as enum ('Pending Verification', 'Verified', 'For Correction', 'For Further Validation', 'Rejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.registration_status as enum ('Pending Verification', 'Verified', 'Approved', 'Released');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.service_status as enum ('received', 'not_yet_received');
exception when duplicate_object then null; end $$;

-- =========================
-- PROFILES (linked to Supabase Auth users)
-- =========================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null,
  role public.app_role not null,
  office text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_role_idx on public.profiles(role);
create index if not exists profiles_active_idx on public.profiles(is_active);

-- =========================
-- RESIDENTS (master record - encoded by Mayor only)
-- =========================
create table if not exists public.residents (
  id bigint generated always as identity primary key,
  municipal_id_no text unique,
  registration_reference_no text,
  registration_date date,
  registration_status public.registration_status not null default 'Pending Verification',
  verification_status public.verification_status not null default 'Pending Verification',
  verified_by_name text,
  verified_by_position text,
  verification_date date,
  remarks text,

  -- A. Personal Information
  first_name text not null,
  middle_name text,
  last_name text not null,
  suffix text,
  sex text,
  date_of_birth date,
  age integer,
  place_of_birth text,
  citizenship text default 'Filipino',
  religion text,
  civil_status text,
  household_no integer,

  -- B. Affiliation
  sector_membership text,
  organization_name text,
  organization_type text,

  -- C. Residency
  current_address text,
  permanent_address text,
  years_residing integer,
  months_residing integer,
  date_started_residing date,
  previous_address text,
  residency_status text,
  housing_ownership text,
  residency_classification text,
  proof_of_residency text,
  registered_voter text,
  voter_precinct text,
  contact_no text,
  email text,

  -- D. Social Services & Education
  philhealth_no text,
  philhealth_category text,
  pwd text,
  pwd_id_no text,
  pwd_member_name text,
  pwd_registration text,
  disability_types text[] not null default '{}',
  senior_citizen text,
  senior_id_no text,
  senior_pension_source text[] not null default '{}',
  solo_parent text,
  solo_parent_registered text,
  solo_parent_id_no text,
  assistance_programs text[] not null default '{}',
  educational_attainment text,
  enrolled text,
  grade_year_level text,
  school_name text,
  school_location text,
  school_type text,

  -- E. Livelihood
  employment_status text,
  occupation text,
  workplace text,
  monthly_income text,
  financial_support_source text[] not null default '{}',

  -- F. Health & Nutrition
  blood_type text,
  functional_difficulty text,
  pregnancy_status text,
  pregnancy_age integer,
  pregnancy_category text,
  lactating_status text,
  lmp date,
  edc date,
  prenatal_checkups text,
  nutrition_status text,
  height_cm numeric(6,2),
  weight_kg numeric(6,2),
  bmi numeric(6,2),

  -- G. Disaster / MDRRM
  disaster_assistance_needed text,
  evacuation_accessible text,
  disaster_assistance text[] not null default '{}',
  special_evacuation text[] not null default '{}',
  emergency_contact_name text,
  emergency_contact_relation text,
  emergency_contact_no text,
  wall_material text,
  roof_material text,
  floor_material text,

  -- H. Facilities
  cooking_fuel text,
  water_source text,

  -- I. Verification / ID
  gov_id_type text,
  gov_id_number text,

  -- Audit
  encoded_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists residents_name_idx on public.residents(last_name, first_name);
create index if not exists residents_barangay_idx on public.residents((lower(current_address)));
create index if not exists residents_verification_idx on public.residents(verification_status);
create index if not exists residents_registration_idx on public.residents(registration_status);
create index if not exists residents_created_idx on public.residents(created_at desc);

-- =========================
-- HOUSEHOLD MEMBERS
-- =========================
create table if not exists public.household_members (
  id bigint generated always as identity primary key,
  resident_id bigint not null references public.residents(id) on delete cascade,
  full_name text not null,
  relation text,
  date_of_birth date,
  age integer,
  sex text,
  created_at timestamptz not null default now()
);
create index if not exists household_members_resident_idx on public.household_members(resident_id);

-- =========================
-- SERVICE DECLARATIONS (Form 21-A, resident-declared history)
-- =========================
create table if not exists public.service_declarations (
  id bigint generated always as identity primary key,
  resident_id bigint not null references public.residents(id) on delete cascade,
  service_code text not null,
  received boolean not null default false,
  date_last_received date,
  office_source text,
  details text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(resident_id, service_code, date_last_received)
);
create index if not exists service_declarations_resident_idx on public.service_declarations(resident_id);

-- =========================
-- SERVICE TYPES / SETTINGS (configurable, no code changes needed)
-- =========================
create table if not exists public.service_types (
  id bigint generated always as identity primary key,
  code text not null unique,
  name text not null,
  office public.app_role not null, -- owning department
  interval_type text not null check (interval_type in ('months','per_deceased_relative','per_animal_12_months','per_season','per_disaster','once','none')),
  interval_months integer,
  requires_same_medicine_check boolean not null default false,
  blocks_same_medicine_code text, -- e.g. lingap blocked if aics_medical same medicine
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- =========================
-- SERVICE TRANSACTIONS (actual distributions / office records)
-- =========================
create table if not exists public.service_transactions (
  id bigint generated always as identity primary key,
  resident_id bigint not null references public.residents(id) on delete cascade,
  service_type_id bigint not null references public.service_types(id),
  service_code text not null,
  office public.app_role not null,
  status public.service_status not null default 'received',
  service_date date not null default current_date,
  medicine_name text,
  deceased_relative_name text,
  animal_description text,
  season text,
  disaster_name text,
  remarks text,
  encoded_by uuid references public.profiles(id),
  encoded_by_name text,
  is_override boolean not null default false,
  override_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists service_transactions_resident_idx on public.service_transactions(resident_id, service_date desc);
create index if not exists service_transactions_service_idx on public.service_transactions(service_code, service_date desc);
create index if not exists service_transactions_office_idx on public.service_transactions(office);

-- =========================
-- AUDIT LOG (immutable)
-- =========================
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles(id),
  actor_email text,
  actor_role text,
  action text not null,
  table_name text not null,
  record_id text,
  old_data jsonb,
  new_data jsonb,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_created_idx on public.audit_log(created_at desc);
create index if not exists audit_log_actor_idx on public.audit_log(actor_id);
create index if not exists audit_log_table_idx on public.audit_log(table_name, record_id);

-- =========================
-- UPDATED_AT trigger
-- =========================
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles for each row execute function public.set_updated_at();
drop trigger if exists residents_set_updated_at on public.residents;
create trigger residents_set_updated_at before update on public.residents for each row execute function public.set_updated_at();
drop trigger if exists service_types_set_updated_at on public.service_types;
create trigger service_types_set_updated_at before update on public.service_types for each row execute function public.set_updated_at();
drop trigger if exists service_transactions_set_updated_at on public.service_transactions;
create trigger service_transactions_set_updated_at before update on public.service_transactions for each row execute function public.set_updated_at();
drop trigger if exists service_declarations_set_updated_at on public.service_declarations;
create trigger service_declarations_set_updated_at before update on public.service_declarations for each row execute function public.set_updated_at();

commit;
