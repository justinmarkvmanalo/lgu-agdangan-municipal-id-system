-- TEST DATA RESET ONLY
-- Run manually in the Supabase SQL Editor on your TEST project.
-- This permanently removes resident records, household groups/members,
-- service declarations, service transactions, and audit history.
-- It keeps profiles (logins/roles), service types/settings, schema, and auth users.
-- Supabase Storage files are not removed by this script.

begin;

truncate table
  public.audit_log,
  public.service_transactions,
  public.service_declarations,
  public.household_members,
  public.residents,
  public.households
restart identity;

commit;

-- Optional verification: these should all return 0.
select 'residents' as table_name, count(*) as remaining_rows from public.residents
union all select 'households', count(*) from public.households
union all select 'household_members', count(*) from public.household_members
union all select 'service_declarations', count(*) from public.service_declarations
union all select 'service_transactions', count(*) from public.service_transactions
union all select 'audit_log', count(*) from public.audit_log;
