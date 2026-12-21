# Supabase Setup (Secure, Government Use) - LGU Agdangan Municipal ID System

This setup uses **Supabase Auth + Postgres RLS + SECURITY DEFINER RPCs**. It is designed so:
- Mayor is the only account that can encode/edit resident master records.
- Departments (MCR/MSWDO/MHO/Agriculture/MDRRMO) are read-only on resident master records.
- Departments can only mark/record **their own** service distribution transactions.
- Every sensitive action is written to an immutable `audit_log`.
- Direct table access is restricted by RLS (forced). Public/anon has no access.

## 1) Create Supabase project
1. Create a new Supabase project (separate from e-Leave).
2. In **Authentication > Providers > Email**, enable Email.
3. Disable public self-signup if possible (recommended): create users only via Dashboard/Admin.
4. In **Authentication > URL Configuration**, set Site URL to your deployed domain.

## 2) Run SQL (SQL Editor) in order
Run these files in order:
1. `database/001_schema.sql`
2. `database/002_rls_policies.sql`
3. `database/003_functions.sql`
4. `database/004_seed.sql`

## 3) Create official accounts (no passwords in SQL)
Create users in **Supabase Dashboard > Authentication > Users > Add user**:
- mayor@agdangan.gov.ph (Mayor's Office / Super Admin)
- mcr@agdangan.gov.ph
- mswdo@agdangan.gov.ph
- mho@agdangan.gov.ph
- agriculture@agdangan.gov.ph
- mdrrmo@agdangan.gov.ph

Use strong passwords (12+ chars, mixed). Store in LGU-controlled password manager.

Then copy each user's UUID and run:

```sql
insert into public.profiles (id, email, full_name, role, office) values
('MAYOR-UUID','mayor@agdangan.gov.ph','Mayor Office','mayor','Mayors Office'),
('MCR-UUID','mcr@agdangan.gov.ph','MCR Account','mcr','Municipal Civil Registrar'),
('MSWDO-UUID','mswdo@agdangan.gov.ph','MSWDO Account','mswdo','MSWDO'),
('MHO-UUID','mho@agdangan.gov.ph','MHO Account','mho','MHO'),
('AGRI-UUID','agriculture@agdangan.gov.ph','Agriculture Account','agriculture','Agriculture Office'),
('MDRRMO-UUID','mdrrmo@agdangan.gov.ph','MDRRMO Account','mdrrmo','MDRRMO')
on conflict (id) do update set email=excluded.email, full_name=excluded.full_name, role=excluded.role, office=excluded.office, is_active=true;
```

## 4) Connect the website
Edit `assets/js/supabase-config.js`:
```js
window.SUPABASE_CONFIG = {
  url: "https://YOUR-PROJECT.supabase.co",
  anonKey: "YOUR_ANON_PUBLIC_KEY"
};
```
Only use the **anon/public** key in frontend. Never put service_role key in frontend.

## 5) Security controls (must-do for government)
- **Keys**: anon key in frontend only; service_role key stays server-side/admin only.
- **RLS**: enabled + forced on all tables. Policies restrict by role/office.
- **Auth**: disable public signup; admin-created accounts only; strong passwords; rotate on staff change.
- **Least privilege**: Mayor = encode/edit master + settings/override. MCR/depts = read-only master; depts can mark only own service transactions.
- **Audit trail**: `audit_log` records actor, action, old/new data, reason (overrides require reason).
- **Data protection**: enable PITR/backups in Supabase (Pro) or scheduled exports; restrict project access to LGU admins.
- **Network**: use HTTPS only (Vercel/Supabase default). Set allowed redirect URLs.
- **Secrets**: never commit real keys/passwords. Use `.env`/Vercel env for any server-side tooling.
- **Ownership/turnover**: SQL schema is in repo; LGU owns Supabase project, DB, users, and exports. Export CSV/PDF reports as needed.

## 6) How the app uses it (RPCs)
- `get_my_profile()` - current logged-in profile/role
- `upsert_resident_record(payload jsonb)` - Mayor-only resident + household upsert (auto pregnancy category)
- `get_residents_overview()` - staff read-only resident list
- `check_service_eligibility(resident_id, service_code)` - interval/eligibility check
- `record_service_transaction(payload jsonb)` - dept-scoped insert; blocks same-medicine Lingap vs AICS Medical; override requires Mayor + reason
- `update_service_transaction_status(id,status,remarks)` - dept-scoped status marking

## 7) Prescribed default rules (seeded)
- AICS Medical/Burial/Transportation/Food/Educational: once every 3 months per type.
- Free Medicines (Lingap sa Masa): once every 3 months; blocked if same medicine already received via AICS Medical.
- LGU Burial Assistance: once per deceased relative.
- Turok sa Alaga (Anti-Rabies): once every 12 months per animal.
- Seeds/Fertilizer Assistance: once per season.
- Relief Goods: once per disaster.
All configurable in `public.service_types` (Admin Settings UI to wire next).

## 8) Important note (real security)
This is a strong baseline, but for production government deployment also:
- use Supabase Auth (not custom plaintext passwords), enable MFA for Mayor/admin where possible,
- keep a signed access-control policy,
- perform acceptance testing with LGU before go-live,
- review RLS with real accounts.
