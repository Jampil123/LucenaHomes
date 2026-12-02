# Phase 2 — Supabase setup

How to run KapitPondo on Supabase only (no Railway): the whole API runs as one Edge Function named `api`. Background and test results: [phase2-progress.md](phase2-progress.md). What to test: [phase2-test-checklist.md](phase2-test-checklist.md).

All commands run from the project root in PowerShell.

## 1. Install and link the Supabase CLI

```powershell
npm install -D supabase
npx supabase login
npx supabase link --project-ref <PROJECT_REF>
```

`<PROJECT_REF>` is the id in the dashboard URL after `/project/` (also under **Project Settings → General**). `login` opens a browser; `link` asks for the database password (**Project Settings → Database**).

## 2. Secrets

The `api` Edge Function needs these secrets. `SUPABASE_URL` and the Supabase keys are built in — don't set them.

| Secret | Used for | Where to get it |
|---|---|---|
| `GROQ_API_KEY` | AI reading of ID photos | console.groq.com → API Keys (same value as `services/api/.env`) |
| `GOOGLE_VISION_API_KEY` | OCR of payment proofs and IDs | Google Cloud Console → APIs & Services → Credentials (same value as `services/api/.env`) |
| `GROQ_VISION_MODEL` | Optional — overrides the default `qwen/qwen3.8-27b` | — |

`IPROG_API_TOKEN` and `SEND_SMS_HOOK_SECRET` belong to the `send-sms-iprog` function and are **already set** in Supabase. Leave them out of any file you load.

**Set them all at once from a file:**

1. Put them in `supabase/.env.production`, one `KEY=value` per line. The file is git-ignored (`.env.*` in `.gitignore`) — never commit it.
2. Load it:
   ```powershell
   npx supabase secrets set --env-file supabase/.env.production --project-ref <PROJECT_REF>
   ```
3. Check in the dashboard: **Edge Functions → Secrets** lists each name with a digest (the value itself is never shown).

Every line in the file overwrites that secret in Supabase — an empty or placeholder value replaces the real one. Only list keys whose real value is in the file.

## 3. Database migrations

```powershell
npx supabase db push --dry-run   # lists what will be applied
npx supabase db push
```

Phase 2 adds:

| Migration | What it does |
|---|---|
| `0079_storage_private_rls.sql` | ID documents and proofs readable only by the roles that need them |
| `0080_admin_recovery_attempts.sql` | Table for the admin password-recovery attempt limit (shared by all function workers) |
| `0081_members_update_columns.sql` | Members can only change their own avatar and notification settings directly; everything else goes through the API |

`npx supabase migration list` should then show the same versions under Local and Remote.

## 4. Deploy the `api` function

```powershell
npm run build:edge --workspace=api
npx supabase functions deploy api --project-ref <PROJECT_REF> --no-verify-jwt
```

- `build:edge` regenerates `supabase/functions/api/app/` from `services/api/src`. **Run it after every change to the API code**, then deploy again.
- `--no-verify-jwt` is required: some routes are used before signing in (privacy policy, admin password recovery). Every protected route checks the login token itself, exactly as the Express API did.
- `send-sms-iprog` is deployed separately and is not touched by this.
- After the GitHub secrets are set, pushes to `master` do steps 3 and 4 automatically — see [phase5-backups.md](phase5-backups.md#5-automatic-deploys).

## 5. Point the apps at the function

| App | Variable | Value |
|---|---|---|
| Mobile (`apps/mobile/.env`) | `EXPO_PUBLIC_API_URL` | `https://<PROJECT_REF>.supabase.co/functions/v1` — **no `/api`**, the app adds it |
| Admin dashboard (`apps/admin/.env`) | `VITE_API_URL` | `https://<PROJECT_REF>.supabase.co/functions/v1/api` |

- Mobile: when `EXPO_PUBLIC_API_URL` is set it is used in development too. Leave it empty to use the Express API on your PC (port 4000).
- Production builds read these from wherever they are built: set the same values in the **Vercel** project settings (admin) and in the environment used for the APK / web build (EAS environment variables or the build machine's `.env`).

## 6. Test

Quick checks (no login needed):

```powershell
# A protected route answers from the API code → 401
curl.exe https://<PROJECT_REF>.supabase.co/functions/v1/api/me/notifications
# {"error":"Missing Authorization header"}

# A logged-out route works
curl.exe https://<PROJECT_REF>.supabase.co/functions/v1/api/system/policies/privacy
```

With a user's access token (from the app session):

```powershell
curl.exe -H "Authorization: Bearer <ACCESS_TOKEN>" https://<PROJECT_REF>.supabase.co/functions/v1/api/groups
```

Then go through [phase2-test-checklist.md](phase2-test-checklist.md) from the real apps.

## 7. Logs and limits

- **Edge Functions → api → Logs / Invocations** in the dashboard. Errors are logged as one short line (`[api] <status> <code> <message>`) to stay within the free plan's log quota.
- **Free plan:** 500,000 function calls per month. The polling audit estimates ~190,000/month for 55 members after the polling fixes. Check **Usage** in the dashboard after the first week.
- Groq's free tier allows about 3 ID scans per minute in total; when it's busy, ID scans fall back to Vision OCR automatically.

## 8. Rollback to Railway

The Express API is unchanged and still in `services/api` (it also has the new `/direct-messages/latest` route).

1. Make sure the Railway service is running the current `master` (it needs migration `0080` for admin recovery, already applied in step 3).
2. Set `EXPO_PUBLIC_API_URL` back to the Railway URL (no `/api`) and `VITE_API_URL` to the Railway URL **with** `/api`, in the `.env` files and in Vercel / the build environment.
3. Rebuild / redeploy the apps. The `api` function can stay deployed — nothing calls it.

Keep Railway available until every line of the test checklist passes on the function.

## Admin account

The platform admin (`admin@kapitpondo.local`) is created once per project with `supabase/seed_admin.sql`.

1. **Change the password after the first login.** In the admin dashboard, go to **Settings** and set a new, strong password. If the account was ever created with the old development default, treat that default as public — it is in the repository's history.
2. **Set the security questions** on the same Settings page. They are the only way to recover the admin account if the password is lost (Forgot password on the sign-in page).
3. **Never run `seed_admin.sql` on the production project.** It is for local development only: re-running it resets the admin's password, overwriting the one you set. It no longer runs automatically on `supabase db reset`, and it stops with an error unless `SEED_ADMIN_PASSWORD` is provided (see `supabase/.env.example` and the instructions at the top of the script).
