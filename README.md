# LGU Agdangan Municipal ID System (Website)

Website-first system for resident registration and service eligibility monitoring (Agdangan e-Leave design system).

## Vercel + Supabase (no keys in GitHub)
`assets/js/supabase-config.js` is generated at build time (placeholders in repo).

In Vercel Project Settings > Environment Variables, add:
- `SUPABASE_URL` = `https://edhgnaznsfiaynglyzvi.supabase.co`
- `SUPABASE_ANON_KEY` = your Supabase **Publishable** key (safe with RLS)

`vercel.json` runs `node scripts/generate-supabase-config.js` during deploy and serves the folder as static output.
After adding env vars, redeploy.

## Folders
- `index.html` - landing page
- `login/` - single login (role detected from account/profile)
- `mayor-dashboard/` - full access + resident encoding (MUN-ID form, step-by-step)
- `mcr-dashboard/` - read-only records + reports/filters
- `mswdo-dashboard/`, `mho-dashboard/`, `agriculture-dashboard/`, `mdrrmo-dashboard/` - read-only + mark assistance
- `admin-settings/` - service interval/rule settings (Mayor only)
- `database/` - Supabase SQL schema/RLS/functions/seed

## Supabase setup
1. Run `database/001_schema.sql` to `009_fixes_and_features.sql` in Supabase SQL Editor (in order).
2. Create Auth users (Mayor/departments).
3. Insert matching rows in `public.profiles` with each Auth user's UUID + role.
4. See `database/SECURE_SUPABASE_SETUP.md`.
