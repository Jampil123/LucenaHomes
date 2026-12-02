// GENERATED from services/api/src/modules/adminSecurity/recovery.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import crypto from 'node:crypto';
import express from 'express';
import supabaseAdmin from '../../config/supabase.js';
import { verifyAnswer } from '../../lib/passwordHash.js';
/**
 * services/api/src/modules/adminSecurity/recovery.routes.js
 * Public (unauthenticated) password recovery for system admins, via security
 * questions instead of an email link — the static admin account has no real
 * inbox. On a correct answer pair, sets the new password directly through
 * the service-role client; no token/email round-trip needed.
 *
 * Failed attempts are counted in the admin_recovery_attempts table (0080), shared
 * by every server instance.
 */
const router = express.Router();

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

// Attempts live in admin_recovery_attempts (0080), not in memory: the Edge Function runs as many short-lived
// workers, so an in-memory counter would reset on every request.
const keyFor = (email) => crypto.createHash('sha256').update(email).digest('hex');

async function isLocked(email) {
  const { data, error } = await supabaseAdmin
    .from('admin_recovery_attempts')
    .select('count, first_attempt')
    .eq('key', keyFor(email))
    .maybeSingle();
  if (error) throw error;
  if (!data || Date.now() - Date.parse(data.first_attempt) > WINDOW_MS) return false;
  return data.count >= MAX_ATTEMPTS;
}

async function recordFailure(email) {
  const { error } = await supabaseAdmin.rpc('record_admin_recovery_failure', {
    p_key: keyFor(email), p_window: `${WINDOW_MS / 1000} seconds`,
  });
  if (error) throw error;
}

async function clearAttempts(email) {
  const { error } = await supabaseAdmin.from('admin_recovery_attempts').delete().eq('key', keyFor(email));
  if (error) throw error;
}

// The member row for an active platform admin with this email, or null.
async function findAdminMember(email) {
  const { data, error } = await supabaseAdmin
    .from('members')
    .select('id, auth_id, email')
    .eq('email', email)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { data: admin, error: adminErr } = await supabaseAdmin
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', data.auth_id)
    .eq('active', true)
    .maybeSingle();
  if (adminErr) throw adminErr;
  return admin ? data : null;
}

router.get('/admin/recover/questions', async (req, res, next) => {
  try {
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Email is required.' });
    if (await isLocked(email)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });

    const member = await findAdminMember(email);
    const qs = member
      ? (
          await supabaseAdmin
            .from('admin_security_questions')
            .select('question_1, question_2')
            .eq('member_id', member.id)
            .maybeSingle()
        ).data
      : null;

    if (!qs) {
      await recordFailure(email);
      return res.status(404).json({ error: 'No recovery questions are set up for this account.' });
    }
    res.json({ question_1: qs.question_1, question_2: qs.question_2 });
  } catch (err) { next(err); }
});

router.post('/admin/recover/reset', async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const { answer_1, answer_2, new_password } = req.body || {};
    if (!email || !answer_1 || !answer_2 || !new_password) {
      return res.status(400).json({ error: 'All fields are required.' });
    }
    if (new_password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if (await isLocked(email)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });

    const member = await findAdminMember(email);
    const qs = member
      ? (
          await supabaseAdmin
            .from('admin_security_questions')
            .select('answer_1_hash, answer_2_hash')
            .eq('member_id', member.id)
            .maybeSingle()
        ).data
      : null;

    const ok = !!qs && verifyAnswer(answer_1, qs.answer_1_hash) && verifyAnswer(answer_2, qs.answer_2_hash);
    if (!ok) {
      await recordFailure(email);
      return res.status(401).json({ error: 'One or more answers are incorrect.' });
    }

    const { error } = await supabaseAdmin.auth.admin.updateUserById(member.auth_id, { password: new_password });
    if (error) throw error;

    await clearAttempts(email);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

export default router;