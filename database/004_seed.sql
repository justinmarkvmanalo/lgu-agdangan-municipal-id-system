-- 004_seed.sql
-- Run after 003_functions.sql

begin;

insert into public.service_types (code, name, office, interval_type, interval_months, requires_same_medicine_check, blocks_same_medicine_code, notes)
values
('aics_medical','AICS - Medical','mswdo','months',3,false,null,'Once every 3 months per type of assistance.'),
('aics_burial','AICS - Burial','mswdo','months',3,false,null,'Once every 3 months per type of assistance.'),
('aics_transportation','AICS - Transportation','mswdo','months',3,false,null,'Once every 3 months per type of assistance.'),
('aics_food','AICS - Food','mswdo','months',3,false,null,'Once every 3 months per type of assistance.'),
('aics_educational','AICS - Educational','mswdo','months',3,false,null,'Once every 3 months per type of assistance.'),
('scholarship','Scholarship / Educational Assistance','mswdo','none',null,false,null,'Record actual scholarship or educational assistance distributions.'),
('lingap_masa_medicine','Free Medicines (Lingap sa Masa)','mho','months',3,true,'aics_medical','Once every 3 months. Not eligible if resident has already received AICS Medical assistance for the same medicine.'),
('lgu_burial','LGU Burial Assistance','mswdo','per_deceased_relative',null,false,null,'Once per deceased relative.'),
('turok_alaga','Turok sa Alaga (Pet Anti-Rabies Vaccination)','agriculture','per_animal_12_months',12,false,null,'Pet vaccination service handled by Agriculture; once every 12 months per animal.'),
('seeds_fertilizer','Seeds/Fertilizer Assistance','agriculture','per_season',null,false,null,'Once per season.'),
('relief_goods','Relief Goods','mdrrmo','per_disaster',null,false,null,'Once per disaster.')
on conflict (code) do update set
  name = excluded.name,
  office = excluded.office,
  interval_type = excluded.interval_type,
  interval_months = excluded.interval_months,
  requires_same_medicine_check = excluded.requires_same_medicine_check,
  blocks_same_medicine_code = excluded.blocks_same_medicine_code,
  notes = excluded.notes,
  is_active = true;

commit;

-- =========================
-- ACCOUNT CREATION (run in Supabase SQL Editor using service role context)
-- Replace emails/passwords before running. Passwords are hashed by Supabase Auth.
-- =========================
-- NOTE: Create users in Supabase Dashboard > Authentication > Users (recommended),
-- then insert matching profiles. This avoids exposing passwords in SQL logs.
--
-- After creating auth users, run this (replace UUIDs):
--
-- insert into public.profiles (id, email, full_name, role, office) values
-- ('MAYOR-UUID','mayor@agdangan.gov.ph','Mayor Office','mayor','Mayors Office'),
-- ('MCR-UUID','mcr@agdangan.gov.ph','MCR Account','mcr','Municipal Civil Registrar'),
-- ('MSWDO-UUID','mswdo@agdangan.gov.ph','MSWDO Account','mswdo','MSWDO'),
-- ('MHO-UUID','mho@agdangan.gov.ph','MHO Account','mho','MHO'),
-- ('AGRI-UUID','agriculture@agdangan.gov.ph','Agriculture Account','agriculture','Agriculture Office'),
-- ('MDRRMO-UUID','mdrrmo@agdangan.gov.ph','MDRRMO Account','mdrrmo','MDRRMO')
-- on conflict (id) do update set email=excluded.email, full_name=excluded.full_name, role=excluded.role, office=excluded.office, is_active=true;
