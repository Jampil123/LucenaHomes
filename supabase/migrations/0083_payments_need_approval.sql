-- =====================================================================
-- KapitPondo — 0083 Payments wait for the Treasurer's approval
--
-- A member's contribution or loan repayment stays 'submitted' (Pending) and
-- doesn't count in the group fund until approved:
--   * the Treasurer approves everyone's,
--   * the Organizer approves the Treasurer's own (nobody approves their own).
-- Cash the Treasurer records in person is approved on recording (the API
-- calls these right after inserting). Approving posts the ledger entry
-- through post_contribution / post_repayment (0082).
-- =====================================================================

-- Who approves a payment by someone with this role.
create or replace function payment_approver_role(p_payer_role text)
returns text language sql immutable as $$
  select case when p_payer_role = 'treasurer' then 'owner' else 'treasurer' end;
$$;

create or replace function approve_contribution(p_contribution_id uuid, p_approver_id uuid)
returns ledger_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c      contributions;
  v_payer  uuid;
  v_needed text;
  v_ledger ledger_entries;
begin
  select * into v_c from contributions where id = p_contribution_id;
  if not found then raise exception 'Contribution not found'; end if;
  if v_c.status not in ('submitted', 'confirmed') then
    raise exception 'This contribution is not waiting for approval';
  end if;

  select member_id into v_payer from memberships where id = v_c.membership_id;
  if p_approver_id = v_payer then raise exception 'You cannot approve your own contribution'; end if;
  v_needed := payment_approver_role(member_group_role(v_c.group_id, v_payer));
  if member_group_role(v_c.group_id, p_approver_id) is distinct from v_needed then
    raise exception 'This contribution must be approved by the %', role_label(v_needed);
  end if;

  v_ledger := post_contribution(p_contribution_id, p_approver_id);
  update contributions set approved_by = p_approver_id where id = p_contribution_id;
  return v_ledger;
end;
$$;

create or replace function approve_repayment(p_payment_id uuid, p_approver_id uuid)
returns ledger_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p        loan_payments;
  v_loan     loans;
  v_borrower uuid;
  v_needed   text;
  v_ledger   ledger_entries;
begin
  select * into v_p from loan_payments where id = p_payment_id;
  if not found then raise exception 'Repayment not found'; end if;
  if v_p.status not in ('submitted'::loan_payment_status, 'confirmed'::loan_payment_status) then
    raise exception 'This repayment is not waiting for approval';
  end if;

  select * into v_loan from loans where id = v_p.loan_id;
  select member_id into v_borrower from memberships where id = v_loan.membership_id;
  if p_approver_id = v_borrower then raise exception 'You cannot approve a repayment on your own loan'; end if;
  v_needed := payment_approver_role(member_group_role(v_loan.group_id, v_borrower));
  if member_group_role(v_loan.group_id, p_approver_id) is distinct from v_needed then
    raise exception 'This repayment must be approved by the %', role_label(v_needed);
  end if;

  v_ledger := post_repayment(p_payment_id, p_approver_id);
  -- loanpay_segregation forbids approved_by = recorded_by, so cash the
  -- Treasurer recorded (approved on recording) keeps approved_by empty.
  update loan_payments set approved_by = p_approver_id
  where id = p_payment_id and recorded_by is distinct from p_approver_id;
  return v_ledger;
end;
$$;

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('approve_contribution', 'approve_repayment', 'payment_approver_role')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
