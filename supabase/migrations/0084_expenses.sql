-- =====================================================================
-- KapitPondo — 0084 Group expenses
-- (docs/phase6-expenses-and-two-officers.md §4)
--
-- Money the group spends as a whole (meeting snacks, transfer fees,
-- printing...). The Treasurer records it with a receipt; the Organizer
-- approves it, which posts one debit to the ledger, or returns it with a
-- reason. Members see posted expenses only.
--
--   pending_approval ──approve (Organizer)──▶ posted ──correction──▶ reversed
--        │  ▲                                (ledger debit)
--  return│  │edit + resubmit (Treasurer)
--        ▼  │
--      returned ──cancel (Treasurer)──▶ cancelled
--
-- Paying back the Organizer (they're the payee): nobody else is left to
-- approve, so it posts on the Treasurer's record and every member is told
-- (decision D5; the API sends the notice).
-- =====================================================================

create type expense_status as enum ('pending_approval', 'returned', 'posted', 'cancelled', 'reversed');

create table expenses (
  id                  uuid primary key default gen_random_uuid(),
  expense_no          integer not null,
  group_id            uuid not null references groups(id) on delete cascade,
  cycle_id            uuid references cycles(id) on delete set null,
  category            text not null check (category in (
                        'meeting_supplies', 'transfer_fees', 'printing_supplies',
                        'venue', 'transport', 'celebration', 'admin_fees', 'other')),
  description         text,
  payee_name          text,
  payee_membership_id uuid references memberships(id) on delete set null,
  amount              numeric(14,2) not null check (amount > 0),
  spent_on            date not null,
  payment_method      payment_method not null,
  proof_url           text,
  proof_reading       jsonb,
  proof_read_at       timestamptz,
  no_receipt_reason   text,
  external_reference  text,
  status              expense_status not null default 'pending_approval',
  recorded_by         uuid not null references members(id),
  approved_by         uuid references members(id),
  approved_at         timestamptz,
  returned_by         uuid references members(id),
  returned_at         timestamptz,
  return_reason       text,
  cancelled_by        uuid references members(id),
  cancelled_at        timestamptz,
  ledger_entry_id     uuid references ledger_entries(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint expense_no_unique unique (group_id, expense_no),
  constraint expense_segregation check (approved_by is null or approved_by <> recorded_by),
  constraint expense_receipt check (proof_url is not null or nullif(trim(no_receipt_reason), '') is not null),
  constraint expense_other_described check (category <> 'other' or nullif(trim(description), '') is not null)
);
create index idx_expenses_group  on expenses (group_id, status, spent_on desc);
create index idx_expenses_cycle  on expenses (cycle_id);
create index expenses_proof_url_idx on expenses (proof_url) where proof_url is not null;

create trigger trg_expenses_updated before update on expenses
  for each row execute function set_updated_at();

-- Numbers expenses 1, 2, 3 … per group (shown as EX-0001).
create or replace function assign_expense_no()
returns trigger language plpgsql as $$
begin
  if new.expense_no is null then
    perform pg_advisory_xact_lock(hashtext('expense_no:' || new.group_id::text));
    select coalesce(max(expense_no), 0) + 1 into new.expense_no
    from expenses where group_id = new.group_id;
  end if;
  return new;
end; $$;

create trigger expenses_assign_expense_no before insert on expenses
  for each row execute function assign_expense_no();

-- ---------------------------------------------------------------------
-- Approve: posts the ledger debit
-- ---------------------------------------------------------------------

-- Who approves this expense: the Organizer, unless the Organizer is the payee
-- (a reimbursement) — then it posts on the Treasurer's record (D5).
create or replace function expense_approver_role(p_expense_id uuid)
returns text language sql stable security definer
set search_path = public
as $$
  select case when ms.role::text = 'owner' then 'treasurer' else 'owner' end
  from expenses x
  left join memberships ms on ms.id = x.payee_membership_id
  where x.id = p_expense_id;
$$;

create or replace function approve_expense(p_expense_id uuid, p_actor_id uuid)
returns expenses
language plpgsql
security definer
set search_path = public
as $$
declare
  v_x      expenses;
  v_payee  uuid;
  v_needed text;
  v_free   numeric(14,2);
  v_ledger ledger_entries;
begin
  select * into v_x from expenses where id = p_expense_id for update;
  if not found then raise exception 'Expense not found'; end if;
  if v_x.status <> 'pending_approval' then raise exception 'This expense is not waiting for approval'; end if;

  if v_x.payee_membership_id is not null then
    select member_id into v_payee from memberships where id = v_x.payee_membership_id;
    if p_actor_id = v_payee then raise exception 'You cannot approve an expense paid to you'; end if;
  end if;
  v_needed := expense_approver_role(p_expense_id);
  if member_group_role(v_x.group_id, p_actor_id) is distinct from v_needed then
    raise exception 'This expense must be approved by the %', role_label(v_needed);
  end if;
  if v_needed = 'owner' and p_actor_id = v_x.recorded_by then
    raise exception 'You cannot approve an expense you recorded';
  end if;

  -- Year-end payouts approved but not released are the members' money.
  v_free := group_available_cash(v_x.group_id) - group_unreleased_payouts(v_x.group_id);
  if v_free < v_x.amount then
    raise exception 'Only % is available in the fund', to_char(greatest(v_free, 0), 'FM999,999,990.00');
  end if;

  insert into ledger_entries (
    group_id, membership_id, cycle_id,
    entry_type, direction, amount,
    source_type, source_id, description, posted_by
  ) values (
    v_x.group_id, null, v_x.cycle_id,
    'expense', 'debit', v_x.amount,
    'expense', v_x.id, coalesce(nullif(trim(v_x.description), ''), replace(v_x.category, '_', ' ')), p_actor_id
  ) returning * into v_ledger;

  update expenses set
    status          = 'posted',
    -- Posted on the Treasurer's own record (D5) leaves approved_by empty.
    approved_by     = case when p_actor_id = v_x.recorded_by then null else p_actor_id end,
    approved_at     = now(),
    ledger_entry_id = v_ledger.id
  where id = p_expense_id
  returning * into v_x;
  return v_x;
end;
$$;

-- ---------------------------------------------------------------------
-- Reversal (correction) of a posted expense marks it 'reversed'
-- ---------------------------------------------------------------------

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

  -- Undo the record behind the entry (as 0063, plus expenses).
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

  elsif v_e.entry_type = 'expense' and v_e.source_type = 'expense' then
    update expenses set status = 'reversed', updated_at = now()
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
-- Security: members read posted expenses only; writes go through the API
-- ---------------------------------------------------------------------

alter table expenses enable row level security;

create policy "expenses: officers read all, members read posted"
  on expenses for select to authenticated
  using (
    public.has_group_role(group_id, array['owner', 'treasurer'])
    or (status = 'posted' and public.has_group_role(group_id))
  );

-- Receipts: officers always; members once the expense is posted.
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
    -- Expense receipt: officers always; members once it's posted (0084).
    or exists (
      select 1
      from expenses x
      where x.proof_url = p_name
        and public.storage_uploader_in_group(p_owner, x.group_id)
        and (public.has_group_role(x.group_id, array['owner', 'treasurer'])
             or (x.status = 'posted' and public.has_group_role(x.group_id)))
    )
    or exists (
      select 1
      from profile_update_requests r
      where r.proof_url = p_name
        and r.member_id = public.current_member_id()
    )
$$;

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('approve_expense', 'expense_approver_role', 'approve_reversal')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'expenses') then
    alter publication supabase_realtime add table expenses;
  end if;
end $$;
