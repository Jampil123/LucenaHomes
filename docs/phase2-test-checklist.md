# Phase 2 — Test checklist

One line per route served by the `api` Edge Function, plus one line per polling change. Tick each line after testing it on the **deployed** function from the real apps.

**Automated column** — what has already been run against the same database:
- **sweep** — every GET route called on Express and on the function as Member / Organizer / Treasurer / Auditor / Sysadmin; responses identical (312 calls).
- **flow** — the write was exercised in an end-to-end flow on the function, including the forbidden variants (wrong role, recorder ≠ approver).
- **live** — tested against the deployed function.
- ⬜ — covered by the shared code path but not yet exercised directly; test from the app.

Automated so far: **124 of 203** routes.

## How to test each line

- **Right role:** sign in as an allowed role → expected screen/data.
- **Wrong role (403):** sign in as a role not in "Allowed roles" → the app shows the same error as before.
- **No login (401):** `curl https://<PROJECT_REF>.supabase.co/functions/v1/api/<route>` → `{"error":"Missing Authorization header"}`.
- **Recorder ≠ approver:** for the bold rules, try the step as the person who recorded/confirmed/requested it → 403.
- **OCR / AI fallback:** remove `GROQ_API_KEY` temporarily → ID scan still fills fields via Vision OCR; remove `GOOGLE_VISION_API_KEY` → OCR routes answer 501 "not configured".

## Routes

### address

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 1 | `GET /api/address/provinces` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 2 | `GET /api/address/provinces/:province/cities` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 3 | `GET /api/address/cities/:city/barangays` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 4 | `GET /api/address/zip-check` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |

### adminAccount

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 5 | `GET /api/admin/account` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 6 | `PATCH /api/admin/account` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 7 | `PUT /api/admin/account/photo` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 8 | `POST /api/admin/account/password` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 9 | `GET /api/admin/account/sessions` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 10 | `POST /api/admin/account/sessions/revoke` | Sysadmin | 403 for other roles · 401 without login | ⬜ |

### adminReports

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 11 | `GET /api/admin/reports` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 12 | `GET /api/admin/reports/options` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 13 | `GET /api/admin/reports/:key` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |

### adminSecurity

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 14 | `PUT /api/admin/security-questions` | Sysadmin | 403 for other roles · 401 without login | ✅ flow |
| 15 | `GET /api/admin/recover/questions` | Public (logged out) | No login needed | ✅ live |
| 16 | `POST /api/admin/recover/reset` | Public (logged out) | No login needed | ✅ flow |

### announcements

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 17 | `GET /api/groups/:groupId/announcements` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 18 | `POST /api/groups/:groupId/announcements` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 19 | `GET /api/groups/:groupId/members/unpaid` | Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 20 | `POST /api/groups/:groupId/members/remind` | Organizer/Treasurer | 403 for other roles · 401 without login | ⬜ |

### auditlog

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 21 | `GET /api/groups/:groupId/audit-log` | Auditor/Organizer/Treasurer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 22 | `GET /api/groups/:groupId/audit-log/export` | Auditor | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 23 | `POST /api/groups/:groupId/audit-log/flag` | Auditor | 403 for other roles · 401 without login | ⬜ |
| 24 | `POST /api/groups/:groupId/audit-log/ask-proof` | Auditor | 403 for other roles · 401 without login | ⬜ |

### chat

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 25 | `GET /api/groups/:groupId/messages` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 26 | `POST /api/groups/:groupId/messages` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ flow |

### chatReads

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 27 | `GET /api/groups/:groupId/chat-reads` | Any group role | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 28 | `PUT /api/groups/:groupId/chat-reads/:conversation` | Any group role | 403 for other roles · 401 without login | ✅ flow |
| 29 | `GET /api/groups/:groupId/chat-reads/:conversation/readers` | Any group role | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |

### contributions

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 30 | `POST /api/groups/:groupId/contributions` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ flow |
| 31 | `GET /api/groups/:groupId/contributions` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 32 | `GET /api/groups/:groupId/contributions/check-reference` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 33 | `POST /api/groups/:groupId/contributions/:id/read-proof` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ⬜ |
| 34 | `POST /api/groups/:groupId/contributions/:id/confirm` | Treasurer/Auditor/Organizer | **Only the Treasurer (Organizer for the Treasurer's own); Auditor blocked** | ✅ flow |
| 35 | `POST /api/groups/:groupId/contributions/:id/verify` | Treasurer/Auditor/Organizer | **Confirmer / recorder cannot verify** | ✅ flow |
| 36 | `POST /api/groups/:groupId/contributions/:id/approve` | Treasurer/Auditor/Organizer | **Same rules as confirm/verify (older clients)** | ⬜ |
| 37 | `POST /api/groups/:groupId/contributions/:id/dispute` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ flow |
| 38 | `POST /api/groups/:groupId/contributions/:id/reject` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ flow |

### cycles

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 39 | `POST /api/groups/:groupId/cycles` | Organizer/Treasurer | 403 for other roles · 401 without login | ✅ flow |
| 40 | `GET /api/groups/:groupId/cycles` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 41 | `POST /api/groups/:groupId/cycles/:id/activate` | Organizer/Treasurer | 403 for other roles · 401 without login | ⬜ |
| 42 | `GET /api/groups/:groupId/cycles/:id/close-check` | Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 43 | `POST /api/groups/:groupId/cycles/:id/close` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 44 | `GET /api/groups/:groupId/cycles/:id/progress` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |

### directMessages

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 45 | `GET /api/groups/:groupId/direct-messages/:otherMemberId` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 46 | `POST /api/groups/:groupId/direct-messages` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ flow |
| 47 | `GET /api/groups/:groupId/direct-messages/latest` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ flow + live |

### distribution

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 48 | `PATCH /api/groups/:groupId/memberships/:id/heads` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ⬜ |
| 49 | `GET /api/groups/:groupId/memberships/:id/head-names` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 50 | `PUT /api/groups/:groupId/memberships/:id/head-names` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ⬜ |
| 51 | `GET /api/groups/:groupId/distributions/estimate` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 52 | `GET /api/groups/:groupId/distributions/readiness` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 53 | `POST /api/groups/:groupId/distributions/preview` | Treasurer | 403 for other roles · 401 without login | ⬜ |
| 54 | `POST /api/groups/:groupId/distributions/:id/submit` | Treasurer | 403 for other roles · 401 without login | ⬜ |
| 55 | `GET /api/groups/:groupId/distributions/:id/ledger-check` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 56 | `POST /api/groups/:groupId/distributions/:id/verify` | Auditor | **Preparer cannot verify** | ⬜ |
| 57 | `POST /api/groups/:groupId/distributions/:id/unverify` | Auditor | 403 for other roles · 401 without login | ⬜ |
| 58 | `POST /api/groups/:groupId/distributions/:id/return` | Auditor | 403 for other roles · 401 without login | ⬜ |
| 59 | `GET /api/groups/:groupId/distributions` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 60 | `GET /api/groups/:groupId/distributions/:id` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 61 | `POST /api/groups/:groupId/distributions/:id/finalize` | Organizer | **Organizer only, after verification** | ⬜ |
| 62 | `POST /api/groups/:groupId/distributions/:id/allocations/:allocationId/release` | Treasurer | 403 for other roles · 401 without login | ⬜ |
| 63 | `DELETE /api/groups/:groupId/distributions/:id` | Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ⬜ |

### feedback

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 64 | `POST /api/me/feedback` | Signed in | 403 for other roles · 401 without login | ✅ flow |
| 65 | `GET /api/admin/feedback/unread-count` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 66 | `POST /api/admin/feedback/:id/read` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 67 | `GET /api/admin/feedback` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |

### findings

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 68 | `GET /api/groups/:groupId/findings` | Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep — was 404 on Express, now works |
| 69 | `POST /api/groups/:groupId/findings` | Auditor | 403 for other roles · 401 without login | ⬜ |
| 70 | `POST /api/groups/:groupId/findings/:id/close` | Organizer | **Organizer cannot close a finding they raised** | ⬜ |

### flags

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 71 | `GET /api/groups/:groupId/flags` | Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep — was 404 on Express, now works |
| 72 | `GET /api/groups/:groupId/flags/:id` | Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep — was 404 on Express, now works |
| 73 | `POST /api/groups/:groupId/flags/:id/close` | Organizer | **Organizer cannot close a flag they raised** | ⬜ |

### groups

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 74 | `POST /api/groups` | Signed in | 403 for other roles · 401 without login | ✅ flow |
| 75 | `POST /api/groups/join-by-code` | Signed in | 403 for other roles · 401 without login | ✅ flow |
| 76 | `GET /api/groups` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 77 | `POST /api/groups/:groupId/gcash/propose` | Treasurer | 403 for other roles · 401 without login | ⬜ |
| 78 | `POST /api/groups/:groupId/gcash/cancel` | Treasurer | 403 for other roles · 401 without login | ⬜ |
| 79 | `POST /api/groups/:groupId/gcash/approve` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 80 | `POST /api/groups/:groupId/gcash/reject` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 81 | `GET /api/groups/:groupId/gcash/history` | Treasurer/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 82 | `GET /api/groups/:groupId/members/pending` | Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 83 | `PATCH /api/groups/:groupId/members/:memberId/approve` | Organizer/Treasurer | 403 for other roles · 401 without login | ✅ flow |
| 84 | `PATCH /api/groups/:groupId/members/:memberId/reject` | Organizer/Treasurer | 403 for other roles · 401 without login | ⬜ |
| 85 | `GET /api/groups/:groupId/officers` | Member/Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 86 | `GET /api/groups/:groupId/members/directory` | Member/Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 87 | `GET /api/groups/:groupId/members` | Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 88 | `PATCH /api/groups/:groupId/members/:memberId/role` | Organizer | 403 for other roles · 401 without login | ✅ flow |
| 89 | `POST /api/groups/:groupId/members/:memberId/revoke` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 90 | `GET /api/groups/:groupId/handover` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 91 | `GET /api/groups/:groupId/handover/options` | Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 92 | `POST /api/groups/:groupId/handover` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 93 | `POST /api/groups/:groupId/handover/:id/cancel` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 94 | `POST /api/groups/:groupId/handover/:id/accept` | Member | 403 for other roles · 401 without login | ⬜ |
| 95 | `POST /api/groups/:groupId/handover/:id/decline` | Member | 403 for other roles · 401 without login | ⬜ |
| 96 | `GET /api/admin/fund-groups/:groupId/handover` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 97 | `POST /api/admin/fund-groups/:groupId/handover` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 98 | `POST /api/admin/fund-groups/:groupId/handover/:id/cancel` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 99 | `POST /api/groups/:groupId/members/:memberId/nudge` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ⬜ |
| 100 | `DELETE /api/groups/:groupId/members/:memberId` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 101 | `GET /api/groups/:groupId/memberships/:membershipId/standing` | Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 102 | `POST /api/groups/:groupId/memberships/:membershipId/suspend` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 103 | `POST /api/groups/:groupId/memberships/:membershipId/reactivate` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 104 | `POST /api/groups/:groupId/memberships/:membershipId/withdraw` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 105 | `GET /api/groups/:groupId/withdrawals` | Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 106 | `POST /api/groups/:groupId/withdrawals/:id/release` | Treasurer | 403 for other roles · 401 without login | ⬜ |
| 107 | `POST /api/groups/:groupId/withdrawals/:id/verify` | Auditor | **Releaser cannot verify** | ⬜ |
| 108 | `POST /api/groups/:groupId/withdrawals/:id/cancel` | Organizer | 403 for other roles · 401 without login | ⬜ |
| 109 | `POST /api/groups/:groupId/leave` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ⬜ |

### identity

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 110 | `POST /api/me/identity/extract-fields` | Signed in | 403 for other roles · 401 without login | ✅ flow |
| 111 | `GET /api/me/profile` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 112 | `PATCH /api/me/profile` | Signed in | 403 for other roles · 401 without login | ⬜ |
| 113 | `POST /api/me/phone/sync` | Signed in | 403 for other roles · 401 without login | ⬜ |
| 114 | `POST /api/me/identity` | Signed in | 403 for other roles · 401 without login | ⬜ |
| 115 | `GET /api/admin/verifications` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 116 | `GET /api/admin/verifications/:id` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 117 | `POST /api/admin/verifications/:id/approve` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 118 | `POST /api/admin/verifications/:id/request-resubmission` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 119 | `POST /api/admin/verifications/:id/reject` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 120 | `POST /api/admin/accounts/:id/suspend` | Sysadmin | 403 for other roles · 401 without login | ✅ flow |
| 121 | `POST /api/admin/accounts/:id/reinstate` | Sysadmin | 403 for other roles · 401 without login | ✅ flow |

### ledger

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 122 | `GET /api/groups/:groupId/ledger/entries/:entryId` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 123 | `POST /api/groups/:groupId/ledger/:entryId/reverse` | Treasurer | 403 for other roles · 401 without login | ✅ flow |
| 124 | `GET /api/groups/:groupId/reversal-requests` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 125 | `POST /api/groups/:groupId/reversal-requests/:id/verify` | Auditor/Treasurer/Organizer | **Requester cannot verify** | ✅ flow |
| 126 | `POST /api/groups/:groupId/reversal-requests/:id/unverify` | Auditor/Treasurer/Organizer | 403 for other roles · 401 without login | ⬜ |
| 127 | `POST /api/groups/:groupId/reversal-requests/:id/reject` | Auditor/Treasurer/Organizer | 403 for other roles · 401 without login | ⬜ |
| 128 | `POST /api/groups/:groupId/reversal-requests/:id/finalize` | Organizer | **Organizer only; posts a reversing entry, original kept** | ✅ flow |
| 129 | `POST /api/groups/:groupId/ledger/adjustment` | Organizer/Treasurer | 403 for other roles · 401 without login | ⬜ |

### lending

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 130 | `POST /api/groups/:groupId/loans` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ flow |
| 131 | `GET /api/groups/:groupId/loans` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 132 | `GET /api/groups/:groupId/loans/eligibility` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 133 | `GET /api/groups/:groupId/loans/borrowers` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 134 | `GET /api/groups/:groupId/loans/:id` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 135 | `GET /api/groups/:groupId/loans/:id/eligibility` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 136 | `GET /api/groups/:groupId/liquidity` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 137 | `POST /api/groups/:groupId/loans/:id/approve` | Organizer/Treasurer/Auditor | **Organizer only (Treasurer blocked); not the borrower** | ✅ flow |
| 138 | `POST /api/groups/:groupId/loans/:id/review` | Auditor/Treasurer/Organizer | 403 for other roles · 401 without login | ⬜ |
| 139 | `POST /api/groups/:groupId/loans/:id/disburse` | Treasurer/Organizer | **Treasurer only; the authorizer cannot disburse** | ✅ flow |
| 140 | `POST /api/groups/:groupId/loans/:id/verify-release` | Auditor/Organizer | **Releaser cannot verify** | ✅ flow |
| 141 | `POST /api/groups/:groupId/loans/:id/reject` | Organizer/Treasurer/Auditor | 403 for other roles · 401 without login | ⬜ |
| 142 | `POST /api/groups/:groupId/loans/:id/cancel` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ⬜ |
| 143 | `POST /api/groups/:groupId/loans/:id/repayments/submit` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ flow |
| 144 | `GET /api/groups/:groupId/repayments` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 145 | `GET /api/groups/:groupId/repayments/check-reference` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 146 | `POST /api/groups/:groupId/repayments/:paymentId/read-proof` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ⬜ |
| 147 | `POST /api/groups/:groupId/repayments/:paymentId/confirm-receipt` | Signed in | **Only the Treasurer; Auditor blocked** | ✅ flow |
| 148 | `POST /api/groups/:groupId/repayments/:paymentId/verify` | Treasurer/Auditor/Organizer | **Confirmer cannot verify** | ✅ flow |
| 149 | `POST /api/groups/:groupId/repayments/:paymentId/confirm` | Treasurer/Auditor/Organizer | **Same rules as confirm-receipt/verify (older clients)** | ⬜ |
| 150 | `POST /api/groups/:groupId/repayments/:paymentId/dispute` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ⬜ |
| 151 | `POST /api/groups/:groupId/repayments/:paymentId/reject` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ⬜ |

### loanAudits

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 152 | `GET /api/groups/:groupId/loan-audits` | Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep — was 404 on Express, now works |
| 153 | `GET /api/groups/:groupId/loan-audits/:loanId` | Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep — was 404 on Express, now works |

### loginActivity

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 154 | `POST /api/me/login-activity` | Signed in | 403 for other roles · 401 without login | ⬜ |
| 155 | `GET /api/me/login-activity` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |

### monitoring

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 156 | `GET /api/admin/me` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 157 | `GET /api/admin/monitoring/fund-groups` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 158 | `GET /api/admin/monitoring/fund-groups/:groupId` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 159 | `POST /api/admin/fund-groups/:groupId/suspend` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 160 | `POST /api/admin/fund-groups/:groupId/reinstate` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 161 | `GET /api/admin/monitoring/audit` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 162 | `GET /api/admin/monitoring/dashboard` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 163 | `GET /api/admin/search` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |

### notificationPreferences

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 164 | `PATCH /api/me/notification-preferences` | Signed in | 403 for other roles · 401 without login | ⬜ |

### notifications

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 165 | `GET /api/me/notifications` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 166 | `POST /api/me/notifications/:id/read` | Signed in | 403 for other roles · 401 without login | ⬜ |
| 167 | `POST /api/me/notifications/read-all` | Signed in | 403 for other roles · 401 without login | ✅ flow |
| 168 | `POST /api/me/push-token` | Signed in | 403 for other roles · 401 without login | ✅ flow |
| 169 | `DELETE /api/me/push-token` | Signed in | 403 for other roles · 401 without login | ✅ flow |

### ocr

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 170 | `POST /api/ocr/extract-text` | Signed in | 403 for other roles · 401 without login | ✅ flow |

### penalties

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 171 | `GET /api/groups/:groupId/penalties/mine` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 172 | `GET /api/groups/:groupId/penalties` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 173 | `POST /api/groups/:groupId/penalties/:id/waive` | Organizer/Auditor | 403 for other roles · 401 without login | ⬜ |

### problemReports

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 174 | `POST /api/me/problem-reports` | Signed in | 403 for other roles · 401 without login | ⬜ |
| 175 | `GET /api/me/problem-reports/categories` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 176 | `GET /api/me/problem-reports` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 177 | `GET /api/admin/problem-reports/meta` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 178 | `GET /api/admin/problem-reports` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 179 | `GET /api/admin/problem-reports/:id` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 180 | `POST /api/admin/problem-reports/:id/status` | Sysadmin | 403 for other roles · 401 without login | ⬜ |

### profileUpdateRequests

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 181 | `POST /api/me/profile-update-requests` | Signed in | 403 for other roles · 401 without login | ⬜ |
| 182 | `GET /api/me/profile-update-requests` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |

### reporting

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 183 | `GET /api/groups/:groupId/reports/summary` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 184 | `GET /api/groups/:groupId/reports/fund-summary` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 185 | `GET /api/groups/:groupId/reports/member-balances` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 186 | `GET /api/groups/:groupId/reports/financial` | Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 187 | `GET /api/groups/:groupId/reports/fund-totals` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 188 | `GET /api/groups/:groupId/reports/fund-ledger` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 189 | `GET /api/groups/:groupId/reports/ledger` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 190 | `GET /api/groups/:groupId/reports/my-balance` | Member/Treasurer/Auditor/Organizer | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |

### systemConfig

| # | Route | Allowed roles | Wrong role → 403 · no login → 401 · recorder ≠ approver | Automated |
|---|---|---|---|---|
| 191 | `GET /api/admin/system-config` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 192 | `PUT /api/admin/system-config/:key` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 193 | `GET /api/admin/system-config/announcements` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 194 | `POST /api/admin/system-config/announcements` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 195 | `PATCH /api/admin/system-config/announcements/:id` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 196 | `DELETE /api/admin/system-config/announcements/:id` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 197 | `GET /api/admin/system-config/policies` | Sysadmin | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 198 | `POST /api/admin/system-config/policies` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 199 | `POST /api/admin/system-config/policies/:id/publish` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 200 | `DELETE /api/admin/system-config/policies/:id` | Sysadmin | 403 for other roles · 401 without login | ⬜ |
| 201 | `GET /api/system/config` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 202 | `GET /api/system/announcements` | Signed in | 403 for other roles · 401 without login | ✅ sweep (identical to Express) |
| 203 | `GET /api/system/policies/:kind` | Public | No login needed | ✅ sweep (identical to Express) |

## Polling changes

| # | Change | Test | Result |
|---|---|---|---|
| P1 | Chat badge: one `GET /direct-messages/latest` instead of one request per member | Open a group → Edge Function logs show one `/direct-messages/latest` call, not one per member; send a DM from another account → the badge updates | ✅ route live; ⬜ app check |
| P2 | Badge refetches only on my own read marks | Another member reads the chat → no new `/chat-reads` call on your phone; you open a chat → the badge clears | ⬜ app check |
| P3 | Foreground refetch skipped when data is under 60 s old | Switch away and back within a minute → no burst of API calls; after more than a minute → screens refresh | ⬜ app check |

## Other checks

| Check | Result |
|---|---|
| Admin recovery: 5 wrong answers → 401, 6th → 429, right answers after the window reset the password and clear the counter | ✅ live |
| Security-question hashes made by Express verify on the function and vice versa | ✅ |
| `members`: a signed-in member can no longer change `verification_status`, suspension, name or phone directly (0081) | ✅ live |
| Browser CORS preflight from the admin dashboard's origin | ✅ live |
| Background proof reading finishes after the response (`EdgeRuntime.waitUntil`) — submit a contribution with a proof photo, then open it as the Auditor: "Read from proof" is filled | ⬜ app check |
