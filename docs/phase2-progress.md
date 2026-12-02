# Phase 2 — Progress report: moving the Express API to Supabase

**Goal:** shut down Railway (zero paid hosting) by running the existing Express API inside one Supabase Edge Function named `api`.
**Approach (current revision):** lift and shift — same paths, request/response shapes, auth and role checks. The long-term redesign (direct queries / RPCs / separate functions) stays in [phase2-migration-map.md](phase2-migration-map.md).

| Step | Status |
|---|---|
| 0. Polling audit | ✅ Done — 3 fixes approved and applied |
| 1. Port the API into the `api` function | ✅ All 31 routers mounted, deployed; GET sweep identical to Express (292/312 calls, the 20 differences are the fixed 404s); write flows pass |
| 2. Skip routes marked D | ✅ `SKIP` list in `index.ts` (startup fails if an entry doesn't match a route); unused routers not imported |
| 3. Mount findings / flags / loan-audits (were 404) | ✅ Working, Auditor/Organizer only |
| 4. `admin_recovery_attempts` table | ✅ Migration 0080; tested live (5 wrong → 401, 6th → 429, success clears the counter) |
| 5. Background proof reading with `EdgeRuntime.waitUntil` | ✅ Build patch |
| 6. Restrict "members: update own" policy | ✅ Migration 0081, approved and applied; tested live |
| 7. Keep Groq vision AI as-is | ✅ No change |
| 8. No pg_cron / webhooks / push function | ✅ Notifications run inside `api` like before |
| 9. Point the apps at the function | ✅ `.env` files switched; mobile honours `EXPO_PUBLIC_API_URL` in dev; smoke-tested against the deployed function. Production build settings (Vercel / APK build) still to update |
| 10. Leave `send-sms-iprog` and the Express folder alone | ✅ |
| 11. `phase2-setup.md`, `phase2-test-checklist.md` | ✅ Written; 124 of 203 checklist routes already covered by automated runs |
---

## 1. Polling audit (step 0)

The free plan allows **500,000 Edge Function calls per month**. Once the API is an Edge Function, every API request counts.

### What repeats

Nothing in the apps polls on a timer (the only `setInterval`s are the 1-second "resend code" countdowns, which make no API calls). The repeated calls come from two mechanisms in [`useApi.ts`](../apps/mobile/src/hooks/useApi.ts):

1. **Realtime-triggered refetch** — about 40 screens refetch from the API whenever a watched table changes.
2. **Foreground refetch** — every mounted screen refetched whenever the app came back to the foreground.

| # | Where | Endpoint | Trigger | When | Calls/month (55 members) |
|---|---|---|---|---|---|
| 1 | Chat unread badge — `chatOverview.ts`, mounted by `GroupNav` | `GET /direct-messages/:otherId?limit=1` **once per other member (54 calls)** | App open, every foreground, every incoming DM | **Whole time a group is open** | **~460,000** |
| 2 | Same hook | messages, directory, announcements, chat-reads | App open, foreground, each group message | Same | ~45,000 |
| 3 | Chat list screen (`messages.tsx`) | A second copy of the badge hook + 2 "seen by" lists | Opening the chat list | While open | ~95,000 |
| 4 | Read receipts (`chatSeen.ts`) | `GET /chat-reads`, readers | **Any** member's read mark in the group | While the group is open | ~45,000 |
| 5 | Marking a chat read | `PUT /chat-reads/:conversation` | Open / leave / new message while viewing | Chat screen only | ~4,000 |
| 6 | All 76 `useQuery` screens | their own reads | Every foreground, for every mounted screen | Foreground only | in #1–2, #8 |
| 7 | ~40 table-watching queries | their own GET | Each matching Realtime change | While mounted; members only receive their own rows, officers the whole group | ~11,000 |
| 8 | Normal screen use | various | User action | — | ~25,000 |
| 9 | Admin dashboard badges | 2 counts | Each page change | 1–2 sysadmins | ~4,000 |
| — | Notifications bell, presence, open chat/DM screen, system announcements | — | Realtime only, no API call | — | 0 |

**Assumptions:** 55 members in one group (3 officers), ~30 min/day of use over 3 app opens, chat list opened twice a day, ~40 group messages and ~20 DMs a day, ~5 members online when a message arrives. Nothing runs in the background (React Native pauses Realtime when the app is backgrounded).

### Estimate

| | Calls/day | Calls/month | Share of 500k |
|---|---|---|---|
| Before the fixes | ~22,000 | **~660,000** | **~130%** ❌ |
| After the fixes | ~6,200 | **~190,000** | **~37%** ✅ |

The chat badge grows with the square of group size (every member checks every other member), so a 100-member group would have cost about 3× more before the fix.

### Fixes applied (all three approved)

| Fix | Change | Saving |
|---|---|---|
| 1. One call for the badge instead of 54 | New `GET /api/groups/:groupId/direct-messages/latest` (added to **both** Express and the function, so a rollback still works). [`chatOverview.ts`](../apps/mobile/src/features/chat/chatOverview.ts) uses it. Registered before `/:otherMemberId` so "latest" isn't read as an id. | ~450,000/month |
| 2. Badge watches only my own read marks | [`chatSeen.ts`](../apps/mobile/src/features/chat/chatSeen.ts): `useChatReads(groupId, ownMemberId)` filters Realtime to `member_id=eq.<me>`. "Seen by" on an open chat still watches the whole group. | ~40,000/month |
| 3. Foreground refetch only for stale data | [`useApi.ts`](../apps/mobile/src/hooks/useApi.ts): skipped when the data is under 60 seconds old. | ~25,000–40,000/month |

Mobile type check passes after the changes.

---

## 2. How the `api` Edge Function is built

The services, libraries and middleware never touch Express's `req`/`res` — only the route files do. So instead of rewriting ~200 handlers by hand:

| File | Role |
|---|---|
| [`services/api/scripts/build-edge.mjs`](../services/api/scripts/build-edge.mjs) | Generates `supabase/functions/api/app/` from `services/api/src`. Only changes module syntax (`require` → `import`). Run `npm run build:edge --workspace=api` after any change in `services/api/src`. |
| [`supabase/functions/api/express-shim.js`](../supabase/functions/api/express-shim.js) | Express-compatible `Router()`, `req`, `res` so the route files run on Hono unchanged. Unsupported Express features throw instead of misbehaving. |
| [`supabase/functions/api/index.ts`](../supabase/functions/api/index.ts) | Hono app, `basePath('/api')`, CORS like Express's `cors()`, mounts the routers, `SKIP` list for D routes. |
| [`supabase/functions/api/overrides/config/env.js`](../supabase/functions/api/overrides/config/env.js) | Reads the service key from `SUPABASE_SECRET_KEYS` ("default"), falling back to `SUPABASE_SERVICE_ROLE_KEY`. |
| [`supabase/functions/api/runtime.js`](../supabase/functions/api/runtime.js) | `runInBackground()` → `EdgeRuntime.waitUntil` on Supabase. |
| [`supabase/functions/api/deno.json`](../supabase/functions/api/deno.json) | Import map: Hono, supabase-js, and `express` / `dotenv` pointed at the shims. |

**Why:** the Express code stays the single source of truth (no two copies drifting apart), rollback to Railway is always in sync, and the logic is not retyped.

**The only behavior changes** are patches in the build script, each tied to exact source text so the build fails if the Express code changes underneath them:

1. Background proof reading after a submit is wrapped in `EdgeRuntime.waitUntil` (otherwise the runtime may stop it once the response is sent).
2. Error logs are one short line (Edge Function logs count toward the free plan's quota).

Notifications need no change: every `notify()` call is awaited and `notify()` awaits the push itself, so it finishes before the response, as in Express.

---

## 3. Test results

### All generated code loads

- All **85 generated modules** load in Deno 2.1 (not just contributions). This caught one converter bug (re-declared export names), now fixed.
- `index.ts` type-checks.

### Express vs Edge Function — same requests, same database (no test data needed)

| Check | Result |
|---|---|
| No token | ✅ identical — 401 "Missing Authorization header" |
| Bad token | ✅ identical — 401 "Invalid or expired token" |
| No token on a POST | ✅ identical — 401 |
| Signed in, not a member: list / check-reference / submit | ✅ identical — 403 "You are not an active member of this group" |
| Sysadmin on confirm / reject / dispute | ✅ identical — 403 "System administrators can't approve or reject a group's contributions or loans…" |
| Bad JSON body | ✅ identical — 400, same parser message |
| CORS preflight | ✅ identical — 204, `origin=*`, requested headers allowed |
| Unknown route | ⚠️ Intentional difference: Express returns an HTML error page, the function returns JSON `{"error":"Cannot GET …"}` with the same text — the apps read errors as JSON. |

### Contributions flow end to end (Edge Function)

Setup went through the existing Express API (create group → join → approve → assign Treasurer and Auditor → create cycle). The flow under test went through the Edge Function.

| Check | Result |
|---|---|
| Member submits own GCash contribution | ✅ `submitted` |
| Reference check flags the reused GCash reference | ✅ `duplicate: true` |
| Auditor tries the Treasurer's confirm step | ✅ 403 "This contribution must be confirmed by the Treasurer" |
| Member tries to verify | ✅ 403 |
| Treasurer confirms | ✅ `confirmed` |
| Treasurer tries to verify what they confirmed (**recorder ≠ approver**) | ✅ 403 "The person who confirmed a contribution cannot also verify it" |
| Nothing posted to the ledger before verification | ✅ 0 rows |
| Auditor verifies | ✅ posted — ledger 0 → 1, contribution `approved` |
| Verifying twice | ✅ 409 |
| Treasurer records a cash walk-in for the member | ✅ `confirmed` on recording |
| Treasurer tries to verify their own walk-in (**recorder ≠ approver**) | ✅ 403 "You cannot verify a contribution you recorded" |
| Member tries to record for someone else | ✅ 403 "Only officers can record a contribution for another member" |
| Member disputes the walk-in | ✅ 201, flag raised for the Auditor |
| Auditor rejects with a reason | ✅ `rejected` |
| Contribution lists for member / treasurer / organizer | ✅ **identical on Express and the function**; the member sees only their own |

The one setup step that "failed" — activating the cycle (404 on Express) — was a wrong assumption in the test: new cycles are created already active and "activate" only applies to drafts. Not a bug.

Recorder ≠ approver holds because it is enforced in the existing SQL functions and the function runs the same code as Express; no rule was rewritten.

### Test data left in the database

Created with permission, in the new Supabase project only:

- Group **`ZZ-TEST Phase 2`** (fund code `ZZTEST2`) with one active ₱100 cycle.
- 4 users: `zz-test-organizer`, `zz-test-treasurer`, `zz-test-auditor`, `zz-test-member` — all `@example.invalid`, marked ID-verified directly (test setup only). Passwords are random and kept only on the developer's machine, not in the repo.
- 2 contributions, 1 ledger entry, 1 dispute flag — permanent, because the ledger is append-only.

---

## 4. Integrations

| Integration | What it does | Key | On the Edge Function |
|---|---|---|---|
| **Groq** (AI) | Reads the ID photo in identity verification and pre-fills the form | `GROQ_API_KEY` (+ optional `GROQ_VISION_MODEL`, default `qwen/qwen3.8-27b`) | Same code — set the secret |
| **Google Cloud Vision** (OCR) | Reads payment proofs; fallback for ID scans when Groq is busy or fails | `GOOGLE_VISION_API_KEY` | Same code — set the secret |
| **Gemini** | **Not used** — removed when the AI moved to Groq. The empty `GEMINI_API_KEY` line in `services/api/.env` can be deleted. | — | — |
| **Expo Push** | Push notifications | none | Works as-is |
| **PSGC API** | Province / city / barangay lists | none (`PSGC_API_BASE_URL` optional) | Works as-is, bundled fallback included |
| **iProg SMS** | OTP text messages | `IPROG_API_TOKEN` (already set) | Separate `send-sms-iprog` function — working, untouched |

Only ID scans use AI. Payment proof scanning uses Vision OCR plus pattern matching. The unused "AI reads a payment proof" route is not ported (no screen calls it).

A Groq → Gemini fallback on OCR **text** is part of the long-term `ai-receipt` design in the migration map; it is not part of this revision.

---

## 5. What has to be configured in Supabase

### Now

- **Change the seeded admin password.** The platform admin created by `seed_admin.sql` still has the development default password on the new project (confirmed by signing in with it). Authentication → Users → set a new password.

### At deploy time (exact steps will be in `phase2-setup.md`)

1. **Secrets:** `GOOGLE_VISION_API_KEY`, `GROQ_API_KEY` (same values as `services/api/.env`). `SUPABASE_URL` and the service key are provided to functions automatically.
2. **Deploy:**
   ```powershell
   npm run build:edge --workspace=api
   npx supabase functions deploy api --project-ref <PROJECT_REF> --no-verify-jwt
   ```
3. **Migrations** (`npx supabase db push`): the private-storage migration `0079`, the `admin_recovery_attempts` table, and the `members` update-policy fix (SQL to be reviewed first).
4. **App settings:**
   - mobile `EXPO_PUBLIC_API_URL = https://<PROJECT_REF>.supabase.co/functions/v1` (the app's paths already start with `/api`)
   - admin `VITE_API_URL = https://<PROJECT_REF>.supabase.co/functions/v1/api` (the dashboard's paths don't)

`<PROJECT_REF>` is the id in the Supabase dashboard URL after `/project/`, also shown in Project Settings → General.

---

## 6. Running it locally

From the project root:

```powershell
# Express API (what the apps use today) — http://localhost:4000
npm run dev:api

# Edge Function version — http://localhost:8000
npm run build:edge --workspace=api
cd supabase\functions\api
npx -y deno@2.1.10 run -A --config deno.json --env-file=../../../services/api/.env index.ts
```

Deno is run directly because `npx supabase functions serve` needs Docker, which is not installed. The function currently answers only the contributions routes; other paths return 404 until their modules are ported.

---

## 7. Open decisions

1. **`--no-verify-jwt` for `api`.** With JWT verification on, Supabase rejects requests without a signed-in token before they reach the code, which breaks the logged-out routes (privacy policy before sign-up, admin password recovery). Every protected route already checks the token itself (`requireAuth`), exactly as Express does, so turning it off loosens nothing. **Recommended; awaiting approval.**
2. **Mobile dev mode** ignores `EXPO_PUBLIC_API_URL` and always calls the PC on port 4000. Testing the app against the function needs a one-line change to use the variable when it is set (part of step 9).

## 8. Next

Port the remaining modules the same way — mount each router, skip its D routes, then run a parity check and a flow check per module. Order: groups / cycles / memberships first (every other module depends on them), then lending, ledger, distribution, reporting, chat and notifications, identity, and the sysadmin modules.
