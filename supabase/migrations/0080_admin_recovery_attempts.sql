-- KapitPondo — 0080 Admin password-recovery attempt limiter, shared by every API instance / Edge Function worker.

create table if not exists admin_recovery_attempts (
  key           text primary key,          -- sha256 of the lower-cased email, never the email itself
  count         integer not null default 0,
  first_attempt timestamptz not null default now()
);

-- No policies: only the service role (the API) reads or writes it.
alter table admin_recovery_attempts enable row level security;
revoke all on table admin_recovery_attempts from anon, authenticated;

-- One failed attempt, counted atomically; a window older than p_window starts over at 1. Returns the new count.
create or replace function public.record_admin_recovery_failure(p_key text, p_window interval)
returns integer
language sql
security invoker
set search_path = public
as $$
  insert into admin_recovery_attempts as a (key, count, first_attempt)
  values (p_key, 1, now())
  on conflict (key) do update set
    count         = case when a.first_attempt < now() - p_window then 1 else a.count + 1 end,
    first_attempt = case when a.first_attempt < now() - p_window then now() else a.first_attempt end
  returning count;
$$;

revoke all on function public.record_admin_recovery_failure(text, interval) from public, anon, authenticated;
grant execute on function public.record_admin_recovery_failure(text, interval) to service_role;
