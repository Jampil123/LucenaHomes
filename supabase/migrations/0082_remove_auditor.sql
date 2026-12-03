-- =====================================================================
-- KapitPondo — 0082 Remove the Auditor; two officers, no verify steps
-- (docs/phase6-expenses-and-two-officers.md §3, §5.1)
--
-- Roles are Organizer (owner), Treasurer and Member only.
--
--   Money in      member submits ─────────────────────────────▶ posted
--   Loans         Organizer approves ─▶ Treasurer releases ───▶ posted
--                 (the Treasurer approves the Organizer's own)
--   Withdrawals   Organizer starts ──▶ Treasurer releases ────▶ posted
--   Reversals     one officer requests ─▶ the other approves ─▶ posted
--                 (the Treasurer approves corrections to the Organizer's own)
--
-- Records caught waiting on a confirm/verify step are posted here under
-- the new rules. Existing Auditors become Members. The Auditor's flags and
-- findings tables are dropped. 'auditor' is removed from membership_role.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Money in posts on submit
-- ---------------------------------------------------------------------

-- Posts a contribution claim (status 'submitted', or 'confirmed' left over
-- from the old flow). Was verify_contribution (0068) without the role checks.
create or replace function post_contribution(p_contribution_id uuid, p_actor_id uuid)
returns ledger_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c      contributions;
  v_ledger ledger_entries;
begin
  select * into v_c from contributions where id = p_contribution_id for update;
  if not found then raise exception 'Contribution not found'; end if;
  if v_c.status not in ('submitted', 'confirmed') then
    raise exception 'Contribution is not waiting to be posted';
  end if;

  if v_c.credit_applied > 0 then
    update memberships set contribution_credit = contribution_credit - v_c.credit_applied
    where id = v_c.membership_id and contribution_credit >= v_c.credit_applied;
    if not found then raise exception 'Not enough advance credit left for this contribution'; end if;
  end if;

  insert into ledger_entries (
    group_id, membership_id, cycle_id,
    entry_type, direction, amount,
    source_type, source_id, posted_by
  ) values (
    v_c.group_id, v_c.membership_id, v_c.cycle_id,
    'contribution', 'credit', v_c.amount,
    'contribution', v_c.id, p_actor_id
  ) returning * into v_ledger;

  update contributions set
    status          = 'approved',
    paid_date       = current_date,
    ledger_entry_id = v_ledger.id,
    updated_at      = now()
  where id = p_contribution_id;

  return v_ledger;
end;
$$;

-- Posts a repayment claim. Was verify_repayment (0077) without the role
-- checks: late penalty first, then the flat-rate interest/principal split.
create or replace function post_repayment(p_payment_id uuid, p_actor_id uuid)
returns ledger_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment        loan_payments;
  v_loan           loans;
  v_ledger         ledger_entries;
  v_penalty        numeric(14,2);
  v_rest           numeric(14,2);
  v_interest       numeric(14,2);
  v_principal      numeric(14,2);
  v_loan_amount    numeric(14,2);
  v_month_interest numeric(14,2);
  v_monthly        numeric(14,2);
  v_interest_left  numeric(14,2);
begin
  select * into v_payment from loan_payments where id = p_payment_id for update;
  if not found then raise exception 'Repayment not found'; end if;
  if v_payment.status not in ('submitted'::loan_payment_status, 'confirmed'::loan_payment_status) then
    raise exception 'Repayment is not waiting to be posted';
  end if;

  select * into v_loan from loans where id = v_payment.loan_id for update;
  if not found then raise exception 'Loan not found'; end if;
  if v_loan.status not in ('active'::loan_status, 'approved'::loan_status) then
    raise exception 'Loan is not active (status: %)', v_loan.status;
  end if;

  v_penalty := least(loan_penalty_owed(v_loan.id), v_payment.amount);
  v_rest    := v_payment.amount - v_penalty;

  v_loan_amount := coalesce(v_loan.approved_principal, v_loan.principal);
  if v_rest > 0 and coalesce(v_loan.interest_rate, 0) > 0 and coalesce(v_loan.term_months, 0) > 0 then
    v_month_interest := round(v_loan_amount * v_loan.interest_rate, 2);
    v_monthly        := v_loan_amount / v_loan.term_months + v_month_interest;

    select greatest(round(v_loan_amount * v_loan.interest_rate * v_loan.term_months, 2) - coalesce(sum(interest_portion), 0), 0)
      into v_interest_left
    from loan_payments
    where loan_id = v_loan.id and status in ('paid'::loan_payment_status, 'approved'::loan_payment_status);

    v_interest := least(round(v_rest * v_month_interest / v_monthly, 2), v_interest_left, v_rest);
  else
    v_interest := 0;
  end if;
  v_principal := greatest(least(v_rest - v_interest, v_loan.outstanding_balance), 0);

  insert into ledger_entries (
    group_id, membership_id,
    entry_type, direction, amount,
    source_type, source_id, posted_by
  ) values (
    v_loan.group_id, v_loan.membership_id,
    'loan_repayment'::ledger_entry_type, 'credit'::ledger_direction, v_payment.amount,
    'loan_payment', v_payment.id, p_actor_id
  ) returning * into v_ledger;

  update loan_payments set
    penalty_portion   = v_penalty,
    principal_portion = v_principal,
    interest_portion  = v_interest,
    status            = 'paid'::loan_payment_status,
    ledger_entry_id   = v_ledger.id,
    paid_date         = current_date,
    updated_at        = now()
  where id = p_payment_id;

  update loans set
    outstanding_balance = greatest(outstanding_balance - v_principal, 0),
    status              = case when outstanding_balance - v_principal <= 0 then 'paid'::loan_status else 'active'::loan_status end,
    updated_at          = now()
  where id = v_loan.id;

  return v_ledger;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Loans: the Organizer decides (the Treasurer decides the Organizer's
--    own); the Treasurer's release posts.
-- ---------------------------------------------------------------------

create or replace function loan_approver_role(p_group_id uuid, p_borrower_role text)
returns text language sql stable security definer
set search_path = public
as $$
  select case when p_borrower_role = 'owner' then 'treasurer' else 'owner' end;
$$;

create or replace function disburse_loan(p_loan_id uuid, p_disburser_id uuid)
returns ledger_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_loan   loans;
  v_cash   numeric(14,2);
  v_amount numeric(14,2);
  v_ledger ledger_entries;
begin
  select * into v_loan from loans where id = p_loan_id for update;
  if not found then raise exception 'Loan not found'; end if;
  if v_loan.status <> 'approved' then raise exception 'Loan is not approved'; end if;

  -- The Treasurer releases every loan, their own included (the Organizer approved it).
  if member_group_role(v_loan.group_id, p_disburser_id) is distinct from 'treasurer' then
    raise exception 'This loan must be released by the Treasurer';
  end if;

  v_amount := coalesce(v_loan.approved_principal, v_loan.principal);
  select group_available_cash(v_loan.group_id) into v_cash;
  if v_cash < v_amount then
    raise exception 'Insufficient liquidity: available cash (%) is less than the approved amount (%)', v_cash, v_amount;
  end if;

  insert into ledger_entries (
    group_id, membership_id,
    entry_type, direction, amount,
    source_type, source_id, posted_by, posted_at
  ) values (
    v_loan.group_id, v_loan.membership_id,
    'loan_disbursement', 'debit', v_amount,
    'loan', v_loan.id, p_disburser_id, now()
  ) returning * into v_ledger;

  update loans set
    status                    = 'active',
    outstanding_balance       = v_amount,
    disbursed_by              = p_disburser_id,
    disbursed_at              = now(),
    disbursed_ledger_entry_id = v_ledger.id,
    updated_at                = now()
  where id = p_loan_id;

  return v_ledger;
end;
$$;

-- No more released-but-unposted loans, so cash on hand is just the ledger.
create or replace function group_available_cash(p_group_id uuid)
returns numeric(14,2)
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(sum(case when direction = 'credit' then amount else -amount end), 0)::numeric(14,2)
  from ledger_entries where group_id = p_group_id;
$$;

-- ---------------------------------------------------------------------
-- 3. Withdrawals: the Treasurer's release posts the settlement.
-- ---------------------------------------------------------------------

-- The settlement posting that verify_withdrawal (0060) did.
create or replace function post_withdrawal_settlement(p_withdrawal_id uuid, p_actor_id uuid)
returns withdrawals
language plpgsql security definer
set search_path = public
as $$
declare
  v_w        withdrawals;
  v_s        record;
  v_loan     loans;
  v_owed     numeric(14,2);
  v_interest numeric(14,2);
  v_payment  loan_payments;
  v_pen      penalties;
  v_ledger   ledger_entries;
begin
  select * into v_w from withdrawals where id = p_withdrawal_id for update;
  if not found then raise exception 'Withdrawal not found'; end if;
  if v_w.status <> 'released' then raise exception 'This withdrawal has not been released'; end if;

  perform 1 from memberships where id = v_w.membership_id for update;

  select * into v_s from withdrawal_settlement(v_w.membership_id);
  if abs(v_s.capital - v_w.capital) > 0.01 or abs(v_s.loan_owed - v_w.loan_owed) > 0.01 or abs(v_s.penalties - v_w.penalties) > 0.01 then
    raise exception 'The member''s balances changed since the withdrawal started. Ask the Organizer to cancel it and start again.';
  end if;

  for v_loan in select * from loans where membership_id = v_w.membership_id and status = 'active' for update loop
    v_owed := loan_amount_owed(v_loan);
    continue when v_owed <= 0;
    v_interest := v_owed - v_loan.outstanding_balance;

    insert into loan_payments (
      loan_id, amount, principal_portion, interest_portion, status, payment_method, external_reference,
      recorded_by, approved_by, paid_date
    ) values (
      v_loan.id, v_owed, v_loan.outstanding_balance, v_interest, 'paid', 'other', 'Withdrawal settlement',
      v_w.initiated_by, p_actor_id, current_date
    ) returning * into v_payment;

    insert into ledger_entries (group_id, membership_id, entry_type, direction, amount, source_type, source_id, description, posted_by)
    values (v_w.group_id, v_w.membership_id, 'loan_repayment', 'credit', v_owed, 'loan_payment', v_payment.id, 'Paid from withdrawal settlement', p_actor_id)
    returning * into v_ledger;

    update loan_payments set ledger_entry_id = v_ledger.id where id = v_payment.id;
    update loans set outstanding_balance = 0, status = 'paid', updated_at = now() where id = v_loan.id;
  end loop;

  for v_pen in select * from penalties where membership_id = v_w.membership_id and status = 'pending' and amount > 0 for update loop
    insert into ledger_entries (group_id, membership_id, cycle_id, entry_type, direction, amount, source_type, source_id, description, posted_by)
    values (v_pen.group_id, v_pen.membership_id, v_pen.cycle_id, 'penalty', 'credit', v_pen.amount, 'penalty', v_pen.id, 'Paid from withdrawal settlement', p_actor_id)
    returning * into v_ledger;
    update penalties set status = 'paid', ledger_entry_id = v_ledger.id, updated_at = now() where id = v_pen.id;
  end loop;

  if v_w.capital > 0 then
    insert into ledger_entries (group_id, membership_id, entry_type, direction, amount, source_type, source_id, description, posted_by)
    values (v_w.group_id, v_w.membership_id, 'withdrawal', 'debit', v_w.capital, 'withdrawal', v_w.id, 'Withdrawal settlement', p_actor_id)
    returning * into v_ledger;
  else
    v_ledger := null;
  end if;

  -- 'verified' = settled and posted.
  update withdrawals set
    status = 'verified', verified_by = p_actor_id, verified_at = now(), payout_ledger_entry_id = v_ledger.id
  where id = p_withdrawal_id
  returning * into v_w;

  update memberships set
    status = 'exited', status_reason = 'Withdrew',
    status_changed_at = now(), status_changed_by = p_actor_id, updated_at = now()
  where id = v_w.membership_id;

  return v_w;
end;
$$;

-- The Treasurer hands over the payout, and that posts the settlement.
create or replace function release_withdrawal(p_withdrawal_id uuid, p_actor_id uuid)
returns withdrawals
language plpgsql security definer
set search_path = public
as $$
declare
  v_w      withdrawals;
  v_member uuid;
begin
  select * into v_w from withdrawals where id = p_withdrawal_id for update;
  if not found then raise exception 'Withdrawal not found'; end if;
  if v_w.status <> 'pending_release' then raise exception 'This withdrawal is not waiting for release'; end if;

  select member_id into v_member from memberships where id = v_w.membership_id;
  if p_actor_id = v_member then raise exception 'You cannot release your own withdrawal'; end if;
  if member_group_role(v_w.group_id, p_actor_id) is distinct from 'treasurer' then
    raise exception 'This withdrawal must be released by the Treasurer';
  end if;

  update withdrawals set status = 'released', released_by = p_actor_id, released_at = now()
  where id = p_withdrawal_id;

  return post_withdrawal_settlement(p_withdrawal_id, p_actor_id);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Reversals: requested by one officer, approved by the other.
--    New requests start at 'verified' (= waiting for approval).
-- ---------------------------------------------------------------------

-- Who approves a correction to this entry: the Treasurer when it's the
-- Organizer's own, otherwise the Organizer.
create or replace function reversal_approver_role(p_entry_id uuid)
returns text language sql stable security definer
set search_path = public
as $$
  select case when ms.role::text = 'owner' then 'treasurer' else 'owner' end
  from ledger_entries e
  left join memberships ms on ms.id = e.membership_id
  where e.id = p_entry_id;
$$;

create or replace function approve_reversal(p_request_id uuid, p_actor_id uuid)
returns ledger_reversal_requests
language plpgsql security definer
set search_path = public
as $$
declare
  v_r        ledger_reversal_requests;
  v_e        ledger_entries;
  v_block    text;
  v_needed   text;
  v_owner    uuid;
  v_reversal ledger_entries;
  v_payment  loan_payments;
begin
  select * into v_r from ledger_reversal_requests where id = p_request_id for update;
  if not found then raise exception 'Reversal request not found'; end if;
  if v_r.status not in ('verified', 'pending_verification') then
    raise exception 'This reversal is not waiting for approval';
  end if;

  select * into v_e from ledger_entries where id = v_r.entry_id;
  if v_e.membership_id is not null then
    select member_id into v_owner from memberships where id = v_e.membership_id;
    if p_actor_id = v_owner then raise exception 'You cannot approve a correction to your own transaction'; end if;
  end if;
  if p_actor_id = v_r.initiated_by then
    raise exception 'The person who requested a reversal cannot also approve it';
  end if;
  v_needed := reversal_approver_role(v_r.entry_id);
  if member_group_role(v_r.group_id, p_actor_id) is distinct from v_needed then
    raise exception 'This reversal must be approved by the %', role_label(v_needed);
  end if;

  v_block := reversal_block(v_r.entry_id);
  if v_block is not null then raise exception '%', v_block; end if;

  v_reversal := reverse_ledger_entry(v_r.entry_id, v_r.reason, p_actor_id);

  -- Undo the record behind the entry (as 0063).
  if v_e.source_type = 'contribution' and v_e.entry_type = 'contribution' then
    update contributions set status = 'rejected', rejection_reason = 'Reversed: ' || v_r.reason, updated_at = now()
    where id = v_e.source_id;

  elsif v_e.entry_type = 'loan_repayment' then
    select * into v_payment from loan_payments
    where (v_e.source_type = 'loan_payment' and id = v_e.source_id) or ledger_entry_id = v_e.id
    limit 1;
    if found then
      update loan_payments set status = 'rejected', rejection_reason = 'Reversed: ' || v_r.reason, updated_at = now()
      where id = v_payment.id;
      update loans set
        outstanding_balance = outstanding_balance + v_payment.principal_portion,
        status = case when status = 'paid' then 'active'::loan_status else status end,
        updated_at = now()
      where id = v_payment.loan_id;
    end if;

  elsif v_e.entry_type = 'loan_disbursement' and v_e.source_type = 'loan' then
    update loans set
      status = 'approved', outstanding_balance = 0,
      disbursed_by = null, disbursed_at = null, disbursed_ledger_entry_id = null,
      release_verified_by = null, release_verified_at = null,
      updated_at = now()
    where id = v_e.source_id;

  elsif v_e.entry_type = 'penalty' and v_e.source_type = 'penalty' then
    update penalties set status = 'pending', ledger_entry_id = null, updated_at = now()
    where id = v_e.source_id;
  end if;

  update ledger_reversal_requests set
    status = 'finalized', finalized_by = p_actor_id, finalized_at = now(),
    reversal_entry_id = v_reversal.id, updated_at = now()
  where id = p_request_id
  returning * into v_r;
  return v_r;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Helpers that named the Auditor
-- ---------------------------------------------------------------------

create or replace function role_label(p_role text)
returns text language sql immutable as $$
  select case p_role when 'owner' then 'Organizer' when 'treasurer' then 'Treasurer' else 'Member' end;
$$;

create or replace function get_pending_members(p_group_id uuid)
returns table (
  id                  uuid,
  member_id           uuid,
  role                text,
  created_at          timestamptz,
  full_name           text,
  email               text,
  verification_status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_id uuid;
begin
  select id into v_caller_id from members where auth_id = auth.uid();
  if not found then
    raise exception 'Unauthorized';
  end if;

  if not exists (
    select 1 from memberships
    where member_id = v_caller_id
      and group_id  = p_group_id
      and status    = 'active'
      and role::text in ('owner', 'treasurer')
  ) then
    raise exception 'Forbidden: you are not an officer of this group';
  end if;

  return query
  select
    m.id,
    m.member_id,
    m.role::text,
    m.created_at,
    mem.full_name,
    mem.email,
    mem.verification_status::text
  from memberships m
  join members mem on mem.id = m.member_id
  where m.group_id = p_group_id
    and m.status   = 'pending'
  order by m.created_at asc;
end;
$$;

create or replace function public.can_read_proof(p_name text, p_owner text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select
    public.is_sysadmin()
    or p_owner = auth.uid()::text
    or exists (
      select 1
      from contributions c
      join memberships m on m.id = c.membership_id
      where c.proof_url = p_name
        and public.storage_uploader_in_group(p_owner, c.group_id)
        and (m.member_id = public.current_member_id()
             or public.has_group_role(c.group_id, array['owner', 'treasurer']))
    )
    or exists (
      select 1
      from loan_payments lp
      join loans l on l.id = lp.loan_id
      join memberships m on m.id = l.membership_id
      where lp.proof_url = p_name
        and public.storage_uploader_in_group(p_owner, l.group_id)
        and (m.member_id = public.current_member_id()
             or public.has_group_role(l.group_id, array['owner', 'treasurer']))
    )
    or exists (
      select 1
      from groups g
      where public.storage_uploader_in_group(p_owner, g.id)
        and ((g.treasurer_gcash_qr_url = p_name and public.has_group_role(g.id))
          or (g.treasurer_gcash_pending_qr_url = p_name
              and public.has_group_role(g.id, array['owner', 'treasurer'])))
    )
    or exists (
      select 1
      from profile_update_requests r
      where r.proof_url = p_name
        and r.member_id = public.current_member_id()
    )
$$;

-- ---------------------------------------------------------------------
-- 6. Finish records caught mid-flow, under the new rules
-- ---------------------------------------------------------------------

do $$
declare
  v_id    uuid;
  v_actor uuid;
  v_r     record;
begin
  -- Contributions waiting to be confirmed or verified: post them.
  for v_r in
    select c.id, c.recorded_by, c.penalty_applied, ms.member_id as payer
    from contributions c join memberships ms on ms.id = c.membership_id
    where c.status in ('submitted', 'confirmed')
    order by c.created_at
  loop
    begin
      v_actor := coalesce(v_r.recorded_by, v_r.payer);
      perform post_contribution(v_r.id, v_actor);
      if v_r.penalty_applied > 0 then
        perform settle_contribution_penalties(v_r.id, v_actor);
      end if;
    exception when others then
      -- A closed cycle's rows can't change at all (0073 guard); leave those as they are.
      begin
        update contributions set status = 'rejected',
          rejection_reason = 'Could not be posted when the review steps were removed: ' || sqlerrm || ' Please pay again.',
          updated_at = now()
        where id = v_r.id;
      exception when others then
        raise notice 'Contribution % left as it was: %', v_r.id, sqlerrm;
      end;
    end;
  end loop;

  -- Repayments waiting to be confirmed or verified: post them.
  for v_r in
    select p.id, coalesce(p.recorded_by, ms.member_id) as actor
    from loan_payments p
    join loans l on l.id = p.loan_id
    join memberships ms on ms.id = l.membership_id
    where p.status in ('submitted', 'confirmed')
    order by p.created_at
  loop
    begin
      perform post_repayment(v_r.id, v_r.actor);
    exception when others then
      begin
        update loan_payments set status = 'rejected',
          rejection_reason = 'Could not be posted when the review steps were removed: ' || sqlerrm || ' Please pay again.',
          updated_at = now()
        where id = v_r.id;
      exception when others then
        raise notice 'Repayment % left as it was: %', v_r.id, sqlerrm;
      end;
    end;
  end loop;

  -- Loans released but not posted yet: post the release.
  for v_r in
    select * from loans
    where disbursed_at is not null and disbursed_ledger_entry_id is null
  loop
    insert into ledger_entries (
      group_id, membership_id, entry_type, direction, amount,
      source_type, source_id, posted_by, posted_at
    ) values (
      v_r.group_id, v_r.membership_id, 'loan_disbursement', 'debit', coalesce(v_r.approved_principal, v_r.principal),
      'loan', v_r.id, v_r.disbursed_by, v_r.disbursed_at
    ) returning id into v_id;
    update loans set disbursed_ledger_entry_id = v_id, updated_at = now() where id = v_r.id;
  end loop;

  -- Withdrawals released but not verified: post the settlement.
  for v_r in select id, released_by from withdrawals where status = 'released' loop
    begin
      perform post_withdrawal_settlement(v_r.id, v_r.released_by);
    exception when others then
      raise notice 'Withdrawal % could not be settled automatically: %', v_r.id, sqlerrm;
    end;
  end loop;

  -- Reversal requests waiting for the Auditor go straight to approval.
  update ledger_reversal_requests set
    status = 'verified', verified_by = initiated_by, verified_at = now(), updated_at = now()
  where status = 'pending_verification';

  -- Loans waiting on the old before-release review.
  update loans set review_required = false, updated_at = now()
  where status = 'approved' and review_required;
end $$;

-- ---------------------------------------------------------------------
-- 7. Drop what only the Auditor used
-- ---------------------------------------------------------------------

drop function if exists confirm_contribution(uuid, uuid);
drop function if exists verify_contribution(uuid, uuid);
drop function if exists approve_contribution(uuid, uuid);
drop function if exists record_walk_in_contribution(uuid, uuid);
drop function if exists post_walk_in_contribution(uuid, uuid);
drop function if exists money_in_confirm_role(text);
drop function if exists money_in_verify_role(uuid, text, text);
drop function if exists confirm_repayment(uuid, uuid);
drop function if exists verify_repayment(uuid, uuid);
drop function if exists confirm_loan_repayment(uuid, uuid);
drop function if exists record_walk_in_repayment(uuid, uuid);
drop function if exists verify_loan_release(uuid, uuid);
drop function if exists verify_withdrawal(uuid, uuid);
drop function if exists review_loan(uuid, uuid, boolean, text);
drop function if exists loan_duty_role(text, text);

-- Any other overloads of the dropped names (signatures changed over time).
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('review_loan', 'verify_loan_release', 'verify_withdrawal', 'loan_duty_role')
  loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;

drop table if exists audit_findings;
drop table if exists audit_flags;

-- ---------------------------------------------------------------------
-- 8. Auditors become Members; 'auditor' leaves membership_role
-- ---------------------------------------------------------------------

update memberships set role = 'member', updated_at = now() where role = 'auditor';

-- Policies that read memberships.role block the type change; they're
-- recreated right after (without the Auditor).
drop policy if exists "messages: read officers as officer" on messages;
drop policy if exists "messages: insert officers as officer" on messages;
drop policy if exists "announcements: insert as owner" on announcements;
drop policy if exists "chat_reads: read as active member" on chat_reads;

alter type membership_role rename to membership_role_old;
create type membership_role as enum ('owner', 'treasurer', 'member');
alter table memberships alter column role drop default;
alter table memberships alter column role type membership_role using role::text::membership_role;
alter table memberships alter column role set default 'member';
drop type membership_role_old;

create policy "messages: read officers as officer"
  on messages for select to authenticated
  using (
    channel = 'officers'
    and group_id in (
      select group_id from memberships
      where member_id = (select id from members where auth_id = auth.uid())
        and status = 'active'
        and role in ('owner', 'treasurer')
    )
  );

create policy "messages: insert officers as officer"
  on messages for insert to authenticated
  with check (
    channel = 'officers'
    and sender_id = (select id from members where auth_id = auth.uid())
    and group_id in (
      select group_id from memberships
      where member_id = (select id from members where auth_id = auth.uid())
        and status = 'active'
        and role in ('owner', 'treasurer')
    )
  );

create policy "announcements: insert as owner"
  on announcements for insert to authenticated
  with check (
    sender_id = (select id from members where auth_id = auth.uid())
    and group_id in (
      select group_id from memberships
      where member_id = (select id from members where auth_id = auth.uid())
        and status = 'active'
        and role = 'owner'
    )
  );

create policy "chat_reads: read as active member"
  on chat_reads for select to authenticated
  using (
    exists (
      select 1 from memberships ms
      where ms.group_id = chat_reads.group_id
        and ms.member_id = (select id from members where auth_id = auth.uid())
        and ms.status = 'active'
        and (
          chat_reads.member_id = ms.member_id
          or chat_reads.conversation = 'dm:' || ms.member_id
          or chat_reads.conversation in ('general', 'announcements')
          or (chat_reads.conversation = 'officers' and ms.role in ('owner', 'treasurer'))
        )
    )
  );

-- ---------------------------------------------------------------------
-- 9. Read policies that listed the Auditor
-- ---------------------------------------------------------------------

drop policy if exists "audit_log: read as officer" on audit_log;
create policy "audit_log: read as officer"
  on audit_log for select to authenticated
  using (public.has_group_role(group_id, array['owner', 'treasurer']));

drop policy if exists "ledger_entries: officers read group, members read own" on ledger_entries;
create policy "ledger_entries: officers read group, members read own"
  on ledger_entries for select to authenticated
  using (
    public.has_group_role(group_id, array['owner', 'treasurer'])
    or (membership_id is not null and public.owns_membership(membership_id) and public.has_group_role(group_id))
  );

drop policy if exists "contributions: officers read group, members read own" on contributions;
create policy "contributions: officers read group, members read own"
  on contributions for select to authenticated
  using (
    public.has_group_role(group_id, array['owner', 'treasurer'])
    or (public.owns_membership(membership_id) and public.has_group_role(group_id))
  );

drop policy if exists "penalties: officers read group, members read own" on penalties;
create policy "penalties: officers read group, members read own"
  on penalties for select to authenticated
  using (
    public.has_group_role(group_id, array['owner', 'treasurer'])
    or (public.owns_membership(membership_id) and public.has_group_role(group_id))
  );

drop policy if exists "loans: officers read group, members read own" on loans;
create policy "loans: officers read group, members read own"
  on loans for select to authenticated
  using (
    public.has_group_role(group_id, array['owner', 'treasurer'])
    or (public.owns_membership(membership_id) and public.has_group_role(group_id))
  );

drop policy if exists "loan_payments: officers read group, members read own" on loan_payments;
create policy "loan_payments: officers read group, members read own"
  on loan_payments for select to authenticated
  using (exists (
    select 1 from loans l
    where l.id = loan_payments.loan_id
      and (
        public.has_group_role(l.group_id, array['owner', 'treasurer'])
        or (public.owns_membership(l.membership_id) and public.has_group_role(l.group_id))
      )
  ));

drop policy if exists "distribution_allocations: officers read group, members read own" on distribution_allocations;
create policy "distribution_allocations: officers read group, members read own"
  on distribution_allocations for select to authenticated
  using (exists (
    select 1 from distributions d
    where d.id = distribution_allocations.distribution_id
      and (
        public.has_group_role(d.group_id, array['owner', 'treasurer'])
        or (public.owns_membership(distribution_allocations.membership_id) and public.has_group_role(d.group_id))
      )
  ));

drop policy if exists "ledger_reversal_requests: officers read group, members read own" on ledger_reversal_requests;
create policy "ledger_reversal_requests: officers read group, members read own"
  on ledger_reversal_requests for select to authenticated
  using (
    public.has_group_role(group_id, array['owner', 'treasurer'])
    or exists (
      select 1 from ledger_entries e
      where e.id = ledger_reversal_requests.entry_id
        and e.membership_id is not null
        and public.owns_membership(e.membership_id)
        and public.has_group_role(ledger_reversal_requests.group_id)
    )
  );

drop policy if exists "withdrawals: officers read group, members read own" on withdrawals;
create policy "withdrawals: officers read group, members read own"
  on withdrawals for select to authenticated
  using (
    public.has_group_role(group_id, array['owner', 'treasurer'])
    or public.owns_membership(membership_id)
  );

-- ---------------------------------------------------------------------
-- 10. Money functions: API (service_role) only — see 0015.
-- ---------------------------------------------------------------------

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'post_contribution', 'post_repayment', 'disburse_loan',
        'post_withdrawal_settlement', 'release_withdrawal', 'reversal_approver_role',
        'approve_reversal'
      )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
