-- KapitPondo — 0081 Members can update only their own cosmetic columns directly.
-- Neither app writes `members` with the member's own token (profile changes go through the API's service-role
-- client), so this closes only the direct REST path. Before it, a signed-in member could set their own
-- verification_status, suspension fields, or identity fields that are locked after verification.

revoke update on table public.members from anon, authenticated;
grant update (avatar_url, notification_preferences) on table public.members to authenticated;

-- Same row rule as 0015, now also checked against the row after the update.
drop policy if exists "members: update own" on public.members;
create policy "members: update own"
  on public.members for update to authenticated
  using (auth_id = auth.uid())
  with check (auth_id = auth.uid());
