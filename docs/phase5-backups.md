# Phase 5 — Backups, keep-alive and automatic deploys

Three GitHub Actions workflows in `.github/workflows/`:

| Workflow | When it runs | What it does |
|---|---|---|
| **Database backup** (`db-backup.yml`) | Mondays 02:00 PH time, or by hand | Dumps the database, encrypts it, keeps it for 90 days, then restores it into a throwaway database to prove the backup works |
| **Supabase keep-alive** (`keep-alive.yml`) | Every 3 days, or by hand | One small request that reaches the database, so the free project is not paused |
| **Deploy Supabase** (`deploy-supabase.yml`) | Every push to `master` that changes the API or migrations, or by hand | Applies new migrations, rebuilds and deploys the `api` function, then checks that it answers |

The web apps are not in this list: Cloudflare Pages (and Vercel, until it is removed) already rebuild them on every push to `master`.

## 1. Add the secrets

GitHub → repository → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Used by | Value |
|---|---|---|
| `SUPABASE_DB_URL` | Backup, Deploy | The **Session pooler** connection string, with the database password filled in (see below) |
| `BACKUP_PASSPHRASE` | Backup | A long random passphrase. **Also store it in a password manager** — without it no backup can be opened |
| `SUPABASE_ACCESS_TOKEN` | Deploy | Supabase → your avatar → **Account preferences → Access Tokens → Generate new token** |

**`SUPABASE_DB_URL`:** Supabase → **Connect** (top bar) → **Connection String** → Method **Session pooler**. It looks like:

```
postgresql://postgres.yenwoppfnkgjorjemzyy:<DB_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres
```

Use the Session pooler, not "Direct connection": the direct address is IPv6-only on the free plan and GitHub's runners can't reach it. If the password contains `@`, `:`, `/`, `#` or `?`, either reset it to letters and digits only (**Project Settings → Database → Reset database password**) or URL-encode those characters.

**`BACKUP_PASSPHRASE`:** generate one in PowerShell:

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RNGCryptoServiceProvider]::new().GetBytes($b); [Convert]::ToBase64String($b)
```

Never put any of these values in a file in the repository.

## 2. Backups

**What is saved:** `roles.sql`, `schema.sql` and `data.sql` — every table, including sign-in accounts (`auth.users`), in the format Supabase documents for restoring into a project. They are made with `supabase db dump`, which runs `pg_dump` with the exclusions Supabase needs.

**What is not saved:** files in Storage (ID photos, payment proofs, avatars). Those live in Supabase Storage, not in the database.

**Where:** each run → **Actions → Database backup → the run → Artifacts** → `kapitpondo-db-<date>`. Artifacts are kept 90 days, so there are always about 13 weekly backups.

**Why encrypted:** the repository is public. Anyone signed in to GitHub can download a public repository's artifacts, so the archive is encrypted (AES-256, `BACKUP_PASSPHRASE`) before it is uploaded, and the workflow never prints any data — only file sizes and row totals.

**Open a backup on your PC** (Git Bash, which includes `gpg`):

```bash
unzip kapitpondo-db-<date>.zip
gpg --decrypt kapitpondo-db-<date>.tar.gz.gpg | tar -xzf -   # asks for BACKUP_PASSPHRASE
# → roles.sql  schema.sql  data.sql
```

Treat the decrypted files like the live database: they contain members' personal data. Delete them when done.

## 3. Test restore

**Automatic, every week:** the backup workflow's second job (`verify-restore`) decrypts the new backup, starts an empty Supabase Postgres 17 database on the runner (a separate, throwaway database), restores `roles.sql` + `schema.sql` + `data.sql` into it in one transaction, and checks that **every table has the same number of rows as the backup** and that `public.members` is not empty. A failed restore makes the run fail (red), and GitHub emails you.

**Do the first one now:** after adding the secrets, **Actions → Database backup → Run workflow**. Both jobs must be green. Open `verify-restore → Check every table…` — the last line reads `Checked <N> tables, <M> rows`.

**Real restore (disaster):** restore into a **new** Supabase project, never on top of the live one:

1. Create a new project (Postgres 17) and copy its Session pooler connection string.
2. Decrypt the backup (above), then in Git Bash, with `psql` installed:
   ```bash
   psql --file roles.sql --dbname "<NEW_PROJECT_SESSION_POOLER_URL>"
   psql --single-transaction --variable ON_ERROR_STOP=1 \
     --file schema.sql \
     --command 'SET session_replication_role = replica' \
     --file data.sql \
     --dbname "<NEW_PROJECT_SESSION_POOLER_URL>"
   ```
   `roles.sql` may print "permission denied" for Supabase's own roles (e.g. `authenticator`, `supabase_realtime_admin`) — the new project already has them, so those errors are harmless. The second command must finish with no errors.
3. Deploy the `api` function and secrets to the new project ([phase2-setup.md](phase2-setup.md)), copy the Storage files, and point the apps at the new project URL and publishable key.

## 4. Keep-alive

Free Supabase projects pause after about 7 days without activity. Every 3 days the workflow calls the public route `GET /api/system/policies/privacy`, which reads the `system_policies` table. 200 (a policy is published) and 404 (none yet) both mean the database answered; anything else is retried 3 times, then the run fails and GitHub emails you. If that happens, the project may already be paused: **Supabase dashboard → the project → Restore**.

The weekly backup also counts as activity, so the two together keep the project awake.

**GitHub's own limit:** in a public repository, GitHub turns off scheduled workflows after **60 days with no commits**. It emails a warning first. If they get turned off, re-enable them from **Actions → (workflow) → Enable workflow**, or push any commit.

## 5. Automatic deploys

On every push to `master` that touches `services/api/src/**`, `services/api/scripts/build-edge.mjs`, `supabase/functions/api/**` or `supabase/migrations/**`:

1. `build:edge` regenerates `supabase/functions/api/app/` from `services/api/src` — the deployed function always matches the API source, even if you forgot to run it before committing (the run shows a warning in that case).
2. `supabase db push` applies migrations that are not yet in the database (none → nothing happens). It does **not** run `seed_admin.sql`.
3. `supabase functions deploy api --no-verify-jwt` deploys the function. `send-sms-iprog` is not touched.
4. A smoke test checks that `GET /api/me/notifications` without login returns 401.

Pushes that only change the mobile or admin apps or the docs don't trigger it. To deploy by hand: **Actions → Deploy Supabase → Run workflow**.

**Be careful with migrations:** pushing a new file in `supabase/migrations/` applies it to the **live** database within a minute. Test it locally first ([phase2-setup.md](phase2-setup.md) step 3, `db push --dry-run`), and never edit a migration that has already been applied — add a new one instead.

Function secrets (`GROQ_API_KEY`, `GOOGLE_VISION_API_KEY`, …) are not part of the deploy; they stay as set in Supabase.

## Checklist

| | Item | Status |
|---|---|---|
| ☐ | Add `SUPABASE_DB_URL`, `BACKUP_PASSPHRASE`, `SUPABASE_ACCESS_TOKEN` as GitHub Actions secrets | You |
| ✅ | Weekly scheduled `pg_dump` backup workflow (encrypted, 90-day retention) | `db-backup.yml` |
| ✅ | Keep-alive request every 3 days | `keep-alive.yml` |
| ☐ | One test restore into a separate database — run **Database backup** by hand; `verify-restore` must be green | You (one click) |
| ✅ | Automatic deploy of migrations + `api` function on push to `master` | `deploy-supabase.yml` |
