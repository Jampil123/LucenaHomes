-- KapitPondo — 0079 Private storage: ID documents and proofs readable only by the roles that need them.

update storage.buckets
set public = false
where id in ('id-documents', 'proofs');

-- Uploads are compressed on the phone (~250 KB); the cap only stops abuse.
update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id in ('id-documents', 'proofs', 'avatars', 'chat-media');

create index if not exists contributions_proof_url_idx on contributions (proof_url) where proof_url is not null;
create index if not exists loan_payments_proof_url_idx on loan_payments (proof_url) where proof_url is not null;

-- Stops a row in one group from pointing at a file uploaded by someone outside it.
create or replace function public.storage_uploader_in_group(p_owner text, p_group_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1
    from memberships m
    join members mb on mb.id = m.member_id
    where m.group_id = p_group_id
      and mb.auth_id::text = p_owner
  )
$$;

create or replace function public.can_read_proof(p_name text, p_owner text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select
    public.is_sysadmin()
    or p_owner = auth.uid()::text
    -- Contribution proof: the contributor, or an officer of that group.
    or exists (
      select 1
      from contributions c
      join memberships m on m.id = c.membership_id
      where c.proof_url = p_name
        and public.storage_uploader_in_group(p_owner, c.group_id)
        and (m.member_id = public.current_member_id()
             or public.has_group_role(c.group_id, array['owner', 'treasurer', 'auditor']))
    )
    -- Loan repayment proof: the borrower, or an officer of that group.
    or exists (
      select 1
      from loan_payments lp
      join loans l on l.id = lp.loan_id
      join memberships m on m.id = l.membership_id
      where lp.proof_url = p_name
        and public.storage_uploader_in_group(p_owner, l.group_id)
        and (m.member_id = public.current_member_id()
             or public.has_group_role(l.group_id, array['owner', 'treasurer', 'auditor']))
    )
    -- Treasurer's GCash QR: every active member needs the live one to pay; the pending one is for officers.
    or exists (
      select 1
      from groups g
      where public.storage_uploader_in_group(p_owner, g.id)
        and ((g.treasurer_gcash_qr_url = p_name and public.has_group_role(g.id))
          or (g.treasurer_gcash_pending_qr_url = p_name
              and public.has_group_role(g.id, array['owner', 'treasurer', 'auditor'])))
    )
    -- Profile update evidence: the member who asked (admins are covered by is_sysadmin).
    or exists (
      select 1
      from profile_update_requests r
      where r.proof_url = p_name
        and r.member_id = public.current_member_id()
    )
$$;

revoke all on function public.storage_uploader_in_group(text, uuid) from public, anon;
revoke all on function public.can_read_proof(text, text) from public, anon;
grant execute on function public.storage_uploader_in_group(text, uuid) to authenticated;
grant execute on function public.can_read_proof(text, text) to authenticated;

-- Replaces 0016's "any signed-in user can read every ID / proof".
drop policy if exists "authenticated can read own id documents" on storage.objects;
drop policy if exists "id documents: read own or as admin" on storage.objects;
create policy "id documents: read own or as admin"
  on storage.objects for select to authenticated
  using (bucket_id = 'id-documents' and (owner_id = auth.uid()::text or public.is_sysadmin()));

drop policy if exists "authenticated can read proofs" on storage.objects;
drop policy if exists "proofs: read by role" on storage.objects;
create policy "proofs: read by role"
  on storage.objects for select to authenticated
  using (bucket_id = 'proofs' and public.can_read_proof(name, owner_id));

-- 0016 let any signed-in user overwrite any avatar.
drop policy if exists "authenticated can update own avatars" on storage.objects;
create policy "authenticated can update own avatars"
  on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and owner_id = auth.uid()::text)
  with check (bucket_id = 'avatars' and owner_id = auth.uid()::text);
