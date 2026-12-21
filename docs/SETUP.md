# LGU Agdangan Municipal ID System (Website)

Website-first scaffold (same design system as Agdangan e-Leave). Supabase/database will be connected next.

## Folders
- `index.html` - landing page
- `login/` - role-based login (Mayor, MCR, MSWDO, MHO, Agriculture, MDRRMO)
- `mayor-dashboard/` - full access + resident encoding (MUN-ID form A-I)
- `mcr-dashboard/` - read-only records + required reports/filters
- `mswdo-dashboard/`, `mho-dashboard/`, `agriculture-dashboard/`, `mdrrmo-dashboard/` - read-only + mark assistance distribution
- `admin-settings/` - service interval/rule settings (Mayor only)
- `assets/css/styles.css` - reused e-Leave design
- `assets/js/app.js` - role guards, preview data, Supabase RPC hooks (ready to wire)
- `assets/js/supabase-config.js` - set Supabase URL/anon key
- `database/` - SQL to be added when Supabase is created

## Run locally
Serve the `lgu-agdangan-municipal-id-system` folder with any static server (or open with VS Code Live Server).

## Next (when Supabase is ready)
1. Create Supabase project and paste keys into `assets/js/supabase-config.js`.
2. Run SQL schema/RPCs (to be added in `database/`) for:
   - accounts/roles (Mayor super admin + dept read-only accounts)
   - residents + household members + service history (A-I form)
   - service types/settings (configurable intervals)
   - service transactions + audit trail + eligibility RPC
   - MCR report RPC/views
3. Connect form save/mark actions to RPCs (hooks already in `app.js`).

## Checklist mapping (built into UI)
- Mayor-only encoding; departments read-only master records.
- Dept distribution marking (Received/Not Yet Received) with remarks.
- MCR reports + filters (Barangay/Sex/Age Group/Civil Status/Verification/Date Range).
- Automated eligibility rules shown; intervals configurable in Admin Settings.
- Form corrections included: Senior Social Pension on Non-Member; Magulang na Solo; No Income + support source; Pregnancy age/category auto; Nutrition fields; Disaster assistance options; Women in special evacuation; Self-employed = Place of Work / Business; ID layout/print placeholder.
