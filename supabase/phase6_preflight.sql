-- =====================================================================
-- KapitPondo — Phase 6 pre-flight (READ-ONLY). Run before migration 0082.
-- Counts what the Auditor removal will touch. Changes nothing.
-- Supabase dashboard → SQL Editor → paste → Run.
-- =====================================================================
select 'groups with an active Auditor' as item,
       count(distinct group_id) as count
  from memberships where role = 'auditor' and status = 'active'
union all
select 'Auditor memberships (any status)', count(*)
  from memberships where role = 'auditor'
union all
select 'contributions waiting (submitted / confirmed)', count(*)
  from contributions where status in ('submitted', 'confirmed')
union all
select 'loan repayments waiting (submitted / confirmed)', count(*)
  from loan_payments where status in ('submitted', 'confirmed')
union all
select 'loans released but not posted', count(*)
  from loans where disbursed_at is not null and disbursed_ledger_entry_id is null
union all
select 'withdrawals released but not verified', count(*)
  from withdrawals where status = 'released'
union all
select 'distributions waiting for the Auditor (previewed)', count(*)
  from distributions where status = 'previewed'
union all
select 'reversals waiting for the Auditor', count(*)
  from ledger_reversal_requests where status = 'pending_verification'
union all
select 'open audit flags (will be dropped)', count(*)
  from audit_flags where status = 'open'
union all
select 'open audit findings (will be dropped)', count(*)
  from audit_findings where status = 'open'
union all
select 'audit-trail rows written by an Auditor (kept, shown as Officer)', count(*)
  from audit_log where actor_role = 'auditor';
