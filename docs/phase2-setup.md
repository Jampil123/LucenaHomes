# Phase 2 — Supabase setup

Setup steps for running KapitPondo on Supabase only (no Railway). The deploy, secrets, testing and rollback sections are added once every API module has been ported — see [phase2-progress.md](phase2-progress.md).

## Admin account

The platform admin (`admin@kapitpondo.local`) is created once per project with `supabase/seed_admin.sql`.

1. **Change the password after the first login.** In the admin dashboard, go to **Settings** and set a new, strong password. If the account was ever created with the old development default, treat that default as public — it is in the repository's history.
2. **Set the security questions** on the same Settings page. They are the only way to recover the admin account if the password is lost (Forgot password on the sign-in page).
3. **Never run `seed_admin.sql` on the production project.** It is for local development only: re-running it resets the admin's password, overwriting the one you set. It no longer runs automatically on `supabase db reset`, and it stops with an error unless `SEED_ADMIN_PASSWORD` is provided (see `supabase/.env.example` and the instructions at the top of the script).
