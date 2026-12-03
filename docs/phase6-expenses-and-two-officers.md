# Phase 6 — Group Expenses & the Two-Officer Model (Plan)

> Status: **Steps 1–3 live (0082). Payment approval (0083) and Expenses (0084, steps 4–5) built, not yet deployed — see §9.**
>
> Two changes, planned together because they depend on each other:
>
> 1. **Remove the Auditor role entirely.** The app goes back to three roles
>    only, as if the Auditor had never existed: **Organizer**, **Treasurer**
>    and **Member**. The two officers check each other's work. No Auditor
>    screens, endpoints, tables, labels or "former Auditor" leftovers remain.
> 2. **Add Group Expenses.** The Treasurer records money the group spends,
>    the Organizer approves it, and everyone else can view it but not change it.

---

## 1. Why

- Most groups don't have a third person willing to be the Auditor, so
  contributions and loans stall until one is appointed. Today
  `POST /contributions` and `POST /loans` refuse to open when the group has no Auditor
  ([contributions.routes.js:37-45](../services/api/src/modules/contributions/contributions.routes.js#L37-L45)).
- Groups do spend money (meeting snacks, GCash fees, printing, venue),
  but the app can't record it. The `expense` ledger type exists, and the
  reports, ledger labels and PDF already know how to show it, but nothing
  posts it ([0001_foundation.sql:34](../supabase/migrations/0001_foundation.sql#L34)).

## 2. The rules that replace the Auditor

> 1. **Money in posts straight away.** When a member (or an officer paying as a
>    member) submits a contribution or loan repayment, it goes into the fund and
>    the ledger right away. Nobody confirms or verifies it.
> 2. **Money out needs a decision by one officer and a release by the other.**
>    The Organizer approves and the Treasurer releases. The release posts to the
>    ledger right away, with no verification step after it.
> 3. **No officer approves anything of their own.** When the Organizer would
>    be approving their own loan, penalty, correction or reimbursement, the
>    Treasurer approves it instead.

What happens to each Auditor job:

| Old Auditor job | Now |
|---|---|
| Verify money in (contributions, repayments) and post it | **Removed.** It posts when it's submitted |
| Verify a loan release and post it | **Removed.** The Treasurer's release posts it |
| Decide the Organizer's own loan | **Treasurer** |
| Waive the Organizer's own penalty | **Treasurer** |
| Verify reversals | **Removed.** The request goes straight to the approver (§3.5) |
| Verify a member's withdrawal | **Removed.** The Treasurer's release posts it |
| Verify year-end distribution figures | **Organizer** approves, with the ledger check shown (§3.6) |
| Flags, findings, loan audits, proof requests | **Deleted** (screens, API, tables). The useful automated checks move to where decisions are made (§5.4) |
| Audit trail / audit report export | **Organizer and Treasurer**, read-only |
| *(new)* Approve group expenses | **Organizer** |

Members are the extra check. They can see the group ledger already, and they
will be able to see every posted expense and its receipt.

---

## 3. Flows (logic)

### 3.1 Money in: contributions & loan repayments

```
Member submits (GCash + proof, or cash recorded by an officer) ──▶ POSTED to the ledger
```

| Who pays | How | Result |
|---|---|---|
| Member | Pays in the app with a proof screenshot | Posted right away |
| Member | Hands cash to the Treasurer or Organizer, who records it | Posted right away. The member sees it under *Recorded for me* |
| Treasurer / Organizer | Pays their own share in the app | Posted right away, the same as any member |

- **No confirm or verify steps.** The `submitted → confirmed → approved` chain
  becomes one insert: the record is saved as `approved` with its ledger entry,
  in a single transaction.
- **Proof is required** for GCash or bank payments. Cash recorded by an officer
  doesn't need one.
- Late-payment penalties are still worked out when it's submitted, as they are now.
- **Safety net, since nobody checks before it posts:** the Treasurer sees every
  incoming payment in a "Received" list, along with the proof-match check (§5.4).
  If the money never arrived, or the amount is wrong, the Treasurer **requests a
  correction** (a reversal, §3.5). Once the Organizer approves it, the
  contribution goes back to `rejected` and the member is notified to pay again.
  Nothing is ever deleted from the ledger.
- Contributions open once the group has a **Treasurer**, because someone has to
  receive the money.

### 3.2 Loans

```
Member requests ──▶ Organizer APPROVES ──▶ Treasurer RELEASES (proof) ──▶ POSTED to the ledger
```

| Borrower | Approves | Releases (and posts) |
|---|---|---|
| Member | Organizer | Treasurer |
| Treasurer | Organizer | Treasurer |
| Organizer | **Treasurer** (the Organizer can't approve their own) | Treasurer |

- The release posts the `loan_disbursement` entry right away. Verifying a release
  is gone, and so is the "released but not verified yet" hold in
  `group_available_cash()`.
- **Cash check** when it's approved **and** when it's released: the loan can't be
  more than the cash available.
- **Rejecting:** the approver rejects with a reason. The Treasurer can also refuse
  to release, with a reason, which sends the loan back to the approver.
- Repayments follow §3.1. They post when they're submitted.

### 3.3 Penalty waivers

- A member's or the Treasurer's penalty: the **Organizer** waives it.
- The Organizer's own penalty: the **Treasurer** waives it.

### 3.4 Member withdrawal

```
Organizer starts ──▶ Treasurer releases the payout (proof) ──▶ POSTED
```

- The verify step is gone. The release posts the payout and settles any loan
  or penalty out of the member's contributions, as verify does today.
- **Officers can't withdraw while in office.** The Treasurer steps down
  first (the Organizer appoints a new one), and the Organizer hands over first.

### 3.5 Ledger reversals (corrections)

One officer requests and the other approves. Nobody approves a correction to
their own transaction.

| Entry belongs to | Requests | Approves |
|---|---|---|
| Member, group, or expense | Treasurer | Organizer |
| Treasurer | Treasurer | Organizer |
| Organizer | Organizer | Treasurer |

`pending_verification` is skipped. A request goes straight to "waiting for
approval". Either add a `pending_approval` status, or insert it as `verified`
with `verified_by = initiated_by`. Pick one during implementation.

### 3.6 Year-end distribution

```
Treasurer prepares preview ──▶ Organizer approves (or returns with notes) ──▶ Treasurer releases each payout
```

The Auditor's "verify / undo verify / return" endpoints move to the Organizer.
The `distribution_ledger_check()` comparison (0075) is shown on the Organizer's
approval screen.

### 3.7 Groups and appointing officers

- The only roles are **Organizer**, **Treasurer** and **Member**. A new group
  starts with the Organizer, who appoints one Treasurer, and everyone else joins
  as a Member. The role picker offers `member | treasurer` and nothing else.
- The Organizer and the Treasurer must be **two different people**. This is
  already true, because roles are per membership.

### 3.8 What goes away with the verification steps

- The **"Needs your sign-off"** screen (`signoffs.tsx`) and `VerificationQueue`
  for money in and loan releases. The Organizer's to-do list keeps only real
  decisions: loans to approve, expenses to approve, corrections to approve,
  withdrawals to start, and the year-end preview.
- The SQL helpers `money_in_confirm_role`, `money_in_verify_role`,
  `confirm_contribution`, the verify-contribution and repayment functions, and
  `verify_loan_release` are replaced by direct-post versions.
- The `confirmed` statuses stay in the enum for old rows, but nothing writes them anymore.

---

## 4. Group Expenses: feature design

### 4.1 What counts as an expense

Money that leaves the fund for the **group as a whole**, not for one
member. Examples: snacks or water for meetings, GCash or bank transfer fees,
printing and photocopies, the logbook, the tarpaulin, venue rental, notarization,
the Christmas party, transport for group errands.

It is **not** a loan, withdrawal or dividend. Those already have their own
flows.

### 4.2 Who can do what

| | Organizer | Treasurer | Member |
|---|---|---|---|
| View posted expenses + receipts | ✅ | ✅ | ✅ read-only |
| View pending / returned expenses | ✅ | ✅ | ❌ (decision D4) |
| Record an expense | ❌ | ✅ | ❌ |
| Edit / resubmit a returned expense | ❌ | ✅ | ❌ |
| Cancel before it posts | ❌ | ✅ | ❌ |
| Approve (posts to ledger) / Return with reason | ✅ | ❌ | ❌ |
| Request reversal of a posted expense | — | ✅ | ❌ |
| Approve reversal | ✅ | — | ❌ |

### 4.3 Status flow

```
            ┌──────── return (Organizer, reason) ───────┐
            ▼                                            │
 Treasurer records ──▶ PENDING_APPROVAL ──approve (Organizer)──▶ POSTED ──reversal──▶ REVERSED
            ▲                │                         (ledger debit)
            └── edit/resubmit┘
                 RETURNED ──cancel (Treasurer)──▶ CANCELLED
 PENDING_APPROVAL ──cancel (Treasurer)──▶ CANCELLED
```

- **Only approval touches the ledger.** It posts one entry:
  `entry_type='expense', direction='debit', membership_id=NULL,
  source_type='expense', source_id=<expense id>`.
- A posted expense is never edited. To fix one, use a reversal (§3.5), which
  sets the expense to `reversed`. The Treasurer then records a correct one.

### 4.4 Validation rules

- `amount > 0`.
- **Cash check.** The amount can't be more than the cash available
  (`group_available_cash − group_unreleased_payouts`). This is checked when the
  expense is recorded **and again when it is approved**.
- **Receipt.** A photo is required. The Treasurer can skip it only by giving a
  "no receipt" reason (e.g. tricycle fare). Expenses without a receipt get a
  badge on every screen (decision D3).
- `spent_on` must fall inside an active or the latest cycle and can't be in
  the future. The expense attaches to that cycle.
- **Category** is required. "Other" also requires a description.
- The recorder can't approve (DB constraint `approved_by <> recorded_by`).
- If the **payee is an officer** (reimbursement), see decision D5.

### 4.5 Effect on balances and year-end

- **Cash on hand** goes down when the expense is approved. Until then, the Treasurer's
  cash card shows a small "₱X waiting for approval" note under "Expenses paid".
- **Member balances don't change.** It's a group-level entry
  (`membership_id NULL`), so `membership_balance()` is unaffected.
- **Year-end:** net income = cash + deductions − capital, so expenses come
  out of the group's **earnings** (interest + penalties) before dividends
  are shared. The distribution preview gets an "Expenses this cycle" line.
- ⚠️ **Loss year:** if expenses are more than earnings, net income goes negative
  and would eat into capital. Check how `distribution_breakdown()` handles
  negative net income, and show a warning on the preview.

### 4.6 Data model (new migration `0084_expenses.sql`)

```sql
create type expense_status as enum
  ('pending_approval', 'returned', 'posted', 'cancelled', 'reversed');

create table expenses (
  id                  uuid primary key default gen_random_uuid(),
  expense_no          integer not null,          -- per group, shown as EX-0001
  group_id            uuid not null references groups(id),
  cycle_id            uuid references cycles(id),
  category            text not null check (category in (
                        'meeting_supplies','transfer_fees','printing_supplies',
                        'venue','transport','celebration','admin_fees','other')),
  description         text,
  payee_name          text,                      -- store / person paid
  payee_membership_id uuid references memberships(id),  -- set when paid to a member/officer
  amount              numeric(14,2) not null check (amount > 0),
  spent_on            date not null,
  payment_method      payment_method not null,
  proof_url           text,                      -- private 'proofs' bucket path
  proof_reading       jsonb,                     -- OCR of the receipt (reuse receiptOcr)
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
  constraint expense_segregation check (approved_by is null or approved_by <> recorded_by),
  constraint expense_receipt check (proof_url is not null or no_receipt_reason is not null),
  constraint expense_no_unique unique (group_id, expense_no)
);
```

SQL functions (security definer, service_role only, like the others):
`record_expense`, `approve_expense` (cash check + posts the ledger entry, one
transaction with `for update`), `return_expense`, `cancel_expense`.
Extend `reversal_block` / `approve_reversal` so an expense can be reversed and
ends up `reversed`.

RLS: active members of the group can `select`. Members see only rows where
`status = 'posted'`, officers see all. There is no direct insert/update: all writes
go through the API. Receipt images use the 0079 private-storage policy, extended
to the `expenses` table.

### 4.7 API (`services/api/src/modules/expenses/`)

| Method & path | Roles | Notes |
|---|---|---|
| `GET  /groups/:groupId/expenses?cycle_id&category&status` | all | members are forced to `status=posted` |
| `GET  /groups/:groupId/expenses/summary?cycle_id` | all | totals by category, this cycle vs. all time |
| `GET  /groups/:groupId/expenses/:id` | all | signed receipt URL, timeline |
| `POST /groups/:groupId/expenses` | treasurer | notifies the Organizer `expense.to_approve` |
| `PATCH /groups/:groupId/expenses/:id` | treasurer | only while `returned`; resubmits |
| `POST /groups/:groupId/expenses/:id/approve` | owner | posts; notifies the Treasurer (+ members, D9) |
| `POST /groups/:groupId/expenses/:id/return` | owner | reason required; notifies the Treasurer |
| `POST /groups/:groupId/expenses/:id/cancel` | treasurer | before it posts |

Every action writes an audit-log row. `describe.ts` already has expense
wording for approved and returned. Remember to regenerate the edge copy
(`services/api/scripts/build-edge.mjs` → `supabase/functions/api/app`).

### 4.8 Mobile screens

New screens under `app/(app)/[groupId]/expenses/`:

- **`index.tsx` — Expenses list (all roles).** Header shows the total spent this
  cycle and a breakdown by category. Filters: cycle and category. Officers also
  get a status filter (Pending / Returned / Posted). Each row shows the category
  icon, description, amount, date, and a "No receipt" badge when it applies.
  Members see this screen read-only, with no add button.
- **`new.tsx` — Record expense (Treasurer).** Fields: amount, category,
  description, payee, date, method, receipt photo (camera/gallery, with receipt
  OCR pre-filling amount and date), or "no receipt" plus a reason. Shows cash
  available above the amount field. The same screen handles editing a returned expense.
- **`[id].tsx` — Expense detail (all roles).** Receipt image, all fields,
  timeline (recorded → returned → approved → posted LE-####). Buttons depend on role:
  the Organizer gets **Approve / Return**, the Treasurer gets **Edit / Cancel**
  (while unposted) or **Request correction** (once posted).

**Shortcuts & dashboards: "Expenses" added everywhere:**

| Where | Change |
|---|---|
| `shortcuts.tsx` (shared "See more" grid) | add tile **Expenses** (`Receipt` icon) → `expenses` |
| `MemberDashboard` shortcut row | add **Expenses** (read-only list) |
| `TreasurerDashboard` Records row | add **Expense** → `expenses/new`; cash card gets an "Expenses paid" line (with pending) |
| `OwnerDashboard` Manage row | add **Expenses** → `expenses` (badge = count waiting for approval) |
| `PendingActionsCard` (Organizer) | new group "Expenses to approve" |
| Group ledger / Activity / PDF | already label `expense`. Just check that the detail screen opens the expense record |

Capabilities in `roles.ts`: `viewExpenses: ALL_ROLES`,
`recordExpense: ['treasurer']`, `approveExpense: ['owner']`.

---

## 5. Removing the Auditor: work breakdown

**Goal:** after this phase, searching the code and database for `auditor`
finds nothing except the migration that removes it and old migration files.
The Auditor appears in about 94 files today. Grouped by layer:

### 5.1 Database (migration `0082_remove_auditor.sql`, separate from the expenses migration)

1. **Pre-flight report** (run by hand first): count groups with an active
   Auditor and items waiting on an Auditor step: contributions/repayments
   `confirmed`, loan releases not verified, withdrawals `released`,
   distributions `previewed`, reversals `pending_verification`, open flags and
   findings. Take a backup right before (phase 5).
2. **Existing Auditors become Members.** Set `memberships.role = 'member'`
   for every `'auditor'` row. Nothing labels them as a former Auditor.
3. **Take `auditor` out of the role type itself.** Recreate the enum as
   `membership_role ('owner','treasurer','member')`:
   create the new type, `alter column role type ... using role::text::new_type`
   on every column that uses it, drop the old type, rename. Every function
   and policy that mentions `'auditor'` has to be replaced first, or the drop fails.
4. **Drop the Auditor-only tables:** `audit_flags`, `audit_findings`, and any
   proof-request and loan-audit storage. Their contents are in the pre-migration
   backup if they're ever needed.
5. **Money in posts on submit (§3.1).** Replace the submit functions for
   contributions and repayments so they insert as `approved`/`paid` and post the
   ledger entry in the same transaction. Drop `confirm_contribution`, the verify
   functions, `money_in_confirm_role` and `money_in_verify_role`.
6. **Loans (§3.2).** `loan_approver_role` becomes: Treasurer for the
   Organizer's own loan, Organizer for everyone else. Drop `loan_duty_role`.
   The release function posts the `loan_disbursement` entry itself, with a cash
   check. Drop `verify_loan_release`, and drop the unverified-release hold from
   `group_available_cash()`.
7. **Withdrawal (§3.4).** The release posts the settlement. Drop `verify_withdrawal`.
8. **Reversal:** drop the verify step (§3.5).
9. `role_label()` (0009) and the officer checks in 0010: remove the Auditor.
10. **Replace every RLS policy that lists `'auditor'`** (0015, 0058, 0060,
    0062, 0064, 0079) in the same migration. They aren't left for later.
11. **Items caught mid-flow are finished by the migration under the new rules:**
    contributions and repayments that are `submitted` or `confirmed` are posted;
    loan releases waiting for verification are posted; withdrawals that are
    `released` are posted; distributions that are `previewed` go to the Organizer
    to approve; reversals that are `pending_verification` go to the approver.
    The pre-flight count tells us how many of each.
12. **Audit trail (`audit_log`):** it's append-only (a trigger blocks
    edits), and it's the group's record of what happened. Old rows keep the
    `actor_role` text they were written with. The app shows any officer role
    it doesn't know as **"Officer"**, so the word "Auditor" never appears.
    Rows about flags and findings stay in the trail as plain entries with no link.
    (Decision D6 covers rewriting these instead.)

### 5.2 API (`services/api/src`)

- `lib/officers.js`: keep only `loanApproverRole` (Treasurer for the Organizer's own
  loan, otherwise the Organizer). Remove `confirmRole`, `verifyRole` and `LOAN_DUTY`.
- `contributions.routes.js`, repayment routes in `lending.routes.js`: submit posts it.
  Delete the confirm and verify endpoints. The gate requires only a Treasurer.
  Notify the Treasurer with "Payment received" instead of "to confirm".
- `lending.routes.js`: delete the release-verify endpoint. Release posts the loan.
- `ledger.service.js`: new reversal routing. Remove `reversalReviewBlock`'s Auditor branch.
- `penalties.service.js`: `waiveRole` → Organizer, or the Treasurer when it's the Organizer's own penalty.
- `distributions.routes.js`: verify / unverify / return → `owner`.
- `groups.routes.js`: delete withdrawal verify, and release posts it. The role picker allows only `member | treasurer`.
- `memberships.routes.js` and `.service.js`, `handover.service.js`: remove the Auditor role option.
- `auditlog.routes.js`: export → owner + treasurer. Delete the flag and request-proof endpoints.
- **Delete** the `findings/`, `flags/` and `loanAudits/` modules and their routes in `app.js`.
  Move the loan check logic from `loanAudits.service.js` into `lending/` (§5.4).
- `auditlog.service.js`, `lib/auditSubjects.js`: remove the flag, finding and proof-request subjects.
- Every `requireGroupRole([... 'auditor' ...])`: remove `'auditor'`. This is mechanical.
- Scripts: update `verify-m*.js` and `e2e-test.js` for the new routing.

### 5.3 Mobile (`apps/mobile`)

- `constants/roles.ts`, `packages/shared/src/enums.ts`: remove `auditor`.
- `[groupId]/index.tsx`: drop the Auditor dashboard and role switch.
- **Delete** `features/dashboard/AuditorDashboard.tsx`; the `audit/*` screens
  (`findings`, `new-finding`, `flags`, `flag/[id]`, `loans`, `loan/[id]`, `proofs`,
  `proof/[id]`, `[id]`); `features/flags`, `features/findings`,
  `features/loanAudits` (except the checks moved per §5.4); and `api/flags.ts`,
  `api/findings.ts`, `api/loanAudits.ts`.
- Keep the **Audit trail** (`audit/log`) and **audit report export** for the
  Organizer and Treasurer. Rename the screens "Activity trail" so the word "audit"
  isn't tied to a role that no longer exists. That rename is optional.
- `OrganizerActions.tsx`: remove the `hasAuditor` logic and every confirm/verify
  queue. The Organizer's to-do list is: loans to approve, expenses to approve,
  corrections to approve, and the year-end preview. The Treasurer's list is: loans
  to release, withdrawals to release, the Organizer's own loan or penalty to decide,
  and corrections on the Organizer's entries.
- **Delete** `VerificationQueue.tsx`, `signoffs.tsx`, `verify/[key].tsx`,
  `contributions/confirm.tsx` (its "record for a member" tab moves to
  `contributions/record.tsx`), and `features/signoff/*` except `proofMatch.ts`.
- Contribution and repayment screens: after submitting, the member sees
  **"Posted"** right away instead of "Under review".
- Copy: `role-guide.tsx`, `content/helpCenter.ts`, `content/privacyPolicy.ts`,
  the members/officers screens, and the "the Auditor waives it" pills.
- Old audit-log rows with an unknown `actor_role` show as "Officer" (§5.1.12).
- Remove the "Auditor" option from the Help Center role FAQs and onboarding tours.

### 5.4 Keep the useful audit checks

The Auditor dashboard's automated checks are worth keeping. Show them where
the decision is made:

- loan eligibility checks (`loanAudits.service` checks) → the **approver's**
  loan decision screen (Organizer, or Treasurer for the Organizer's own loan),
- proof-vs-amount match (`signoff/proofMatch.ts`) → the **Treasurer's "Received"
  list** of posted payments, so a mismatch stands out and the Treasurer can
  request a correction (§3.1), and the Organizer's expense approval screen.

### 5.5 Admin app

`apps/admin`: in `GroupDetailPage`, `HandoverCard`, and the reports/analytics,
remove the Auditor column and labels. The platform audit page (`features/audit`) is
the admin's own log and is unrelated, so keep it.

### 5.6 Docs

Update `docs/ERD.md`, the role tables in the README, and the help center.

---

## 6. Rollout order

| Step | What | Ships |
|---|---|---|
| 1 | Migration 0082: direct posting for money in and releases, new approver rules, mid-flow items finished, Auditors→Members, role type without `auditor`, Auditor tables dropped, policies replaced | Database has only three roles and no verify steps |
| 2 | API: same flows, confirm/verify endpoints and Auditor modules deleted, gates fixed | Server matches |
| 3 | Mobile + admin: Auditor dashboard, sign-off and verify screens deleted, to-do lists rebuilt, inline checks added, copy cleaned | App matches |
| 4 | Expenses: DB (`0084_expenses.sql`) + API | — |
| 5 | Expenses: mobile screens, shortcuts, dashboards, reports, year-end line | Feature live |

Steps 1–3 ship **together in one release**. An app build that still knows
the Auditor would break against a database that doesn't have the role.
The update for Android (APK) and the web app goes out at the same time as the migration.

Before step 1 goes to production, run the pre-flight report (§5.1.1) and
tell the groups that have an Auditor. Backups (phase 5) run before the migration.

### Test checklist (to expand into `phase6-test-checklist.md`)

- [ ] Member contribution (GCash + proof) → posted right away, ledger and cash updated
- [ ] Cash contribution recorded by the Treasurer → posted right away, shows in *Recorded for me*
- [ ] Officers' own contributions → posted right away
- [ ] Repayment → posted right away, and the loan balance drops
- [ ] GCash contribution without proof is refused
- [ ] "Not received" correction: Treasurer requests → Organizer approves → contribution `rejected`, member notified
- [ ] Member loan: Organizer approves → Treasurer releases → posted (no verify step)
- [ ] Organizer's own loan: the Organizer can't approve it. The Treasurer approves and releases → posted
- [ ] Treasurer's own loan: the Organizer approves, the Treasurer releases → posted
- [ ] Loan larger than available cash is refused at approval and at release
- [ ] Organizer's own penalty: the Organizer can't waive it. The Treasurer can
- [ ] Withdrawal: Organizer starts → Treasurer releases → posted
- [ ] Items mid-flow before the migration are posted or re-routed (§5.1.11)
- [ ] Reversal of an Organizer entry is approved by the Treasurer
- [ ] Former Auditor logs in → sees the normal member dashboard, with no mention of the Auditor
- [ ] `grep -ri auditor` over `apps/`, `services/`, `packages/` returns nothing
- [ ] DB: `membership_role` enum has only `owner, treasurer, member`. `audit_flags` and `audit_findings` are gone
- [ ] Role picker offers only Member / Treasurer
- [ ] Old audit-trail entries by an Auditor show as "Officer"
- [ ] Expense: record → return → edit → approve → ledger debit, cash drops
- [ ] Expense larger than available cash is refused at record and at approve
- [ ] Organizer can't record, Treasurer can't approve, member can't do either (API 403)
- [ ] Member sees posted expenses and receipts only. Pending ones are hidden
- [ ] Expense reversal → status `reversed`, cash restored
- [ ] Year-end preview shows expenses. Loss-year warning when expenses > earnings
- [ ] Suspended group / suspended member can't record or approve expenses

---

## 7. Decisions (all settled, 2026-12-03)

| # | Question | Decision |
|---|---|---|
| D1 | Money in and loans: what has to be checked? | Money in posts on submit. Loans: Organizer approves, Treasurer releases, and the release posts. No officer approves their own (§3). |
| D2 | Expenses: record after spending, or request before? | **Record after spending.** "Request before spending" may come later. |
| D3 | Receipt required? | **Yes, unless the Treasurer gives a no-receipt reason.** Shown as a badge. |
| D4 | Can members see pending and returned expenses? | **No, posted only.** |
| D5 | Paying back the Organizer (no officer left to approve) | **Posts on the Treasurer's record, a receipt is required, and all members are notified** with the receipt. |
| D6 | Old activity-trail rows written by an Auditor | **Keep as written, shown as "Officer".** The append-only trail is not edited. |
| D7 | Flags, findings, loan audits | **Deleted.** The automated checks move to where decisions are made (§5.4). |
| D8 | Expense categories | **Fixed list + "Other".** |
| D9 | Notify all members about expenses? | **Only above ₱1,000** (the Organizer can change it in cycle settings), plus every officer reimbursement. Everything appears in Activity. |
| — | Existing Auditors | **Become Members**, with no "former" label. The Auditor is removed entirely. |

---

## 8. Real-life scenario

**Samahan ng Lucena Homes Phase 2**: 20 households, ₱500 a month per head,
loans at 5% a month. The group has two officers and everyone else is a Member.

| Person | Role |
|---|---|
| **Aling Rosa** | Organizer |
| **Mark** | Treasurer, holds the cash box and the group's GCash |
| **Liza, Joy, Ben** | Members |

### Day 0: the update ships
Liza used to be the group's Auditor. After the update, Liza opens the app and
sees the ordinary member dashboard, the same as Joy and Ben. Nothing mentions
an Auditor. The three contributions that were still waiting for Liza to verify
were posted by the update. No money record is lost and nothing has to be redone.

### Monthly contributions (Dec 5)
- **Joy** pays ₱500 by GCash and uploads the screenshot. It's **posted right
  away**: Joy's balance goes up and cash on hand goes up. Mark gets *"Payment
  received: Joy · ₱500"*.
- **Ben** hands ₱500 cash to Mark at the meeting. Mark records it for Ben, it
  posts right away, and Ben sees it under *Recorded for me*.
- **Mark's own** and **Aling Rosa's own** ₱500 also post the moment they submit,
  the same as any member.
- **Liza** submits ₱500, but the screenshot is from last month. In the
  *Received* list Mark sees the proof-match warning ⚠️ and the GCash inbox shows no
  new transfer. Mark taps **Request correction**: *"Not received. Screenshot is
  from November."* Aling Rosa approves it. A reversing entry posts, Liza's
  contribution goes back to *Rejected*, and Liza is asked to pay again. Both
  entries stay in the ledger.

### An everyday expense (Dec 5)
The meeting needs snacks. Mark takes ₱650 from the cash box and buys pandesal and
juice at the bakery.
1. Mark opens **Dashboard → Records → Expense**, takes a photo of the receipt
   (OCR fills in ₱650 and today's date), picks **Meeting supplies**, writes
   *"Snacks for Dec meeting"*, and taps *Submit*. **EX-0007** is now *Waiting
   for approval*.
2. Aling Rosa gets *"Expense to approve: ₱650 · Meeting supplies"*. Aling Rosa
   opens it, sees the receipt matches, and taps **Approve**.
3. The ledger posts **LE-1088 · Expense · −₱650**. Cash on hand goes from ₱42,300
   to ₱41,650.
4. That night Joy opens **Shortcuts → Expenses** and sees *Meeting supplies
   ₱650* with the bakery receipt. Joy can view it but can't change anything.

### A returned expense (Dec 9)
Mark records a tarpaulin for **₱1,200**, but the receipt photo says **₱1,020**.
Aling Rosa taps **Return**: *"Receipt shows ₱1,020."* Mark gets the
notification, corrects the amount and resubmits. Aling Rosa approves ₱1,020.
Because ₱1,020 is above the ₱1,000 notice threshold, all members get *"Group
expense posted: ₱1,020 · Printing (tarpaulin)"*.

### Reimbursing an officer (Dec 12)
Aling Rosa paid ₱300 out of pocket to notarize the group's bylaws. Mark records the
expense with **payee = Aling Rosa** and the notary receipt. Aling Rosa can't approve
money paid to Aling Rosa, so under decision D5 it posts on Mark's record and
**every member is notified** with the receipt attached. Mark gives Aling Rosa ₱300
from the cash box.

### A spending limit at work (Dec 15)
Mark tries to record ₱45,000 for the Christmas party. The app refuses:
*"Only ₱40,330 is available in the fund."* The officers agree on a ₱6,000
budget instead, and it goes through the normal approval.

### Loans (Dec 15)
- **Ben** asks to borrow ₱5,000. **Aling Rosa approves.** Mark sends it by GCash,
  attaches the proof, and taps **Release**. It **posts to the ledger right away**,
  and Ben's loan is active.
- **Aling Rosa** needs ₱3,000 for school fees. Aling Rosa can't approve
  their own loan, so the request goes to **Mark, who approves it**, hands over
  the cash and taps **Release**. It posts right away.
- **Mark** needs ₱2,000. **Aling Rosa approves**, and Mark releases it with
  the proof. It posts.
- Repayments work like contributions: Ben pays ₱1,250 by GCash, it posts right
  away, and Ben's loan balance drops.

### A mistake (Dec 18)
Aling Rosa accidentally approved the snacks expense twice (EX-0007 and a duplicate,
EX-0008). Mark opens LE-1091 → **Request correction**: *"Duplicate of EX-0007."*
Aling Rosa approves the reversal. A reversing entry +₱650 posts, EX-0008 becomes
*Reversed*, and the cash on hand is right again. Both entries stay in the ledger,
so members can see what happened.

### Year-end (Dec 28)
For the year, the group earned ₱18,400 in loan interest and penalties and spent
₱4,150 on expenses.
1. **Mark prepares** the distribution preview. It shows *Earnings ₱18,400 −
   Expenses ₱4,150 = Net income ₱14,250*, shared across 24 heads (about ₱593.75
   a head).
2. **Aling Rosa reviews**. The ledger check shows every figure matching, so Aling Rosa approves.
3. **Mark releases** each household's payout one by one, and each member sees
   their share and the year's expense list in the app.

Payments go in without waiting, money only goes out when one officer decides
and the other releases, no officer approves their own, and every member can see
where each peso went.

---

## 9. Implementation notes (steps 1–3, 2026-12-03)

Built on branch `phase6-two-officers-expenses`. Not yet applied to any
database: merging to `master` runs `0082_remove_auditor.sql` and redeploys the
API through the existing *Deploy Supabase* workflow.

**What was checked:** the migration parses with the Postgres parser (all 65
statements and every PL/pgSQL body); every API module loads; the edge copy is
rebuilt; the mobile and admin apps type-check with zero errors; no file in
`apps/`, `services/`, `packages/` or `supabase/functions/` mentions the Auditor.
**Not yet checked:** running the migration on a real database, and the flows
end to end — run `services/api/scripts/e2e-test.js` and the §6 checklist on the
dev project after deploying.

Where the build differs from the plan above:

- **The sign-off queue stays, smaller.** It no longer holds payments to confirm
  or verify, but loans and withdrawals to release and corrections to approve
  still need a "waiting on you" list, so `signoffs` / `verify/[key]` were kept
  and trimmed rather than deleted (§5.3).
- **Loan audits were deleted outright.** The approver's loan screen already
  shows the pre-decision eligibility checks (`/loans/:id/eligibility`), so the
  after-the-fact audit list had nothing left to add (§5.4).
- **The Treasurer's "Received" lists** reuse the old confirm screens
  (`contributions/confirm`, `loans/record-repayment`): posted payments with
  warnings (amount differs, duplicate reference, no proof, proof doesn't
  match). Tapping one opens its ledger entry with **Request correction**.
- **Year-end:** the Organizer's single **Approve** both checks the figures
  against the ledger and finalizes; there's no separate verify step.
- **Disputes:** a member's "This isn't right" now notifies both officers and is
  logged as `disputed`; the audit trail's filters are Recorded / Decisions /
  Disputes / Reversals.
- **Withdrawals:** release posts the settlement; the row ends as `verified`
  (the existing "done" status).
- **Test scripts:** `verify-m7-reversal.js` and `verify-m9-distribution.js`
  (Auditor-only flows) were deleted; `e2e-test.js`, `load-test-50.js`, m3, m5
  and m6 were updated. Several older scripts still point at a previous Supabase
  project and were already out of date.

### Change after testing (2026-12-03): payments need approval again

Testing showed payments counting in the group fund before anyone had checked
the money arrived. Migration `0083_payments_need_approval.sql` changes §3.1:

- A contribution or loan repayment waits as **Pending** and doesn't count in
  the group fund until approved. The **Treasurer** approves everyone's; the
  **Organizer** approves the Treasurer's own. The approver can reject it with a
  reason, and the member pays again.
- **Cash the Treasurer records in person** is approved on recording, because
  the Treasurer is the one who received it.
- Dashboards show pending amounts only as a "+ ₱X waiting for approval" note,
  never inside cash on hand, fund value or a member's capital.
- The Treasurer's Contributions and Loan repayments screens have a **Pending**
  tab with Approve / Reject; payments to approve also appear in each officer's
  Pending actions.

Loans, withdrawals and corrections are unchanged. Expenses move to `0084`.

### Expenses built (steps 4–5)

- Migration `0084_expenses.sql`: `expenses` table (numbered EX-0001 per group),
  `approve_expense` (cash check, posts one ledger debit), corrections set an
  expense to `reversed`, members read posted expenses and their receipts only.
- API `modules/expenses`: list, summary, detail, record, fix & resubmit,
  approve, return, cancel. Paying the Organizer back posts on the Treasurer's
  record and notifies every member (D5); expenses of ₱1,000 or more notify every
  member (D9 — a fixed threshold for now, not yet a cycle setting).
- App: Expenses list (totals by category this cycle), record/fix form with
  receipt photo or a no-receipt reason, detail with Approve / Return / Fix /
  Cancel / Request correction. Linked from Shortcuts, every dashboard, More,
  the officers' pending actions, the Treasurer's cash card ("Expenses paid"),
  the group ledger, and the year-end preview (expenses line + loss warning).
- Member dashboard: its four-tile row now shows Expenses in place of
  Group & Officers, which stays under "See more".

