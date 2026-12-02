// GENERATED from services/api/src/modules/identity/identity.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import requireSystemAdmin from '../../middleware/requireSystemAdmin.js';
import service from './identity.service.js';
import { extractText } from '../../integrations/ocr/googleVision.js';
import { parseIdFields } from '../../integrations/ocr/idFieldParser.js';
import { structureIdImage } from '../../integrations/ai/groq.js';
import { LOCKABLE_FIELDS } from '../profileUpdateRequests/profileUpdateRequests.service.js';
import { getSetting } from '../../lib/systemConfig.js';
import process from 'node:process';
const router = express.Router();

// Verification requirements set in System Configuration — the accepted ID
// types, whether the back photo and selfie are required, and a minimum age.
// Returns the first unmet requirement as a message, or null.
function checkVerificationRequirements(req, { idType, idDocumentBackUrl, selfieUrl, birthday }) {
  const accepted = (req.accepted_id_types ?? []).filter((t) => t.active !== false);
  if (idType && accepted.length && !accepted.some((t) => t.value === idType)) {
    return `This ID type isn't accepted. Use one of: ${accepted.map((t) => t.label).join(', ')}.`;
  }
  if (req.require_id_back && !idDocumentBackUrl) return 'A photo of the back of your ID is required.';
  if (req.require_selfie && !selfieUrl) return 'A selfie is required.';
  const minAge = Number(req.minimum_age) || 0;
  if (minAge && birthday) {
    const b = new Date(birthday);
    if (!Number.isNaN(b.getTime())) {
      const now = new Date();
      let age = now.getFullYear() - b.getFullYear();
      if (now < new Date(now.getFullYear(), b.getMonth(), b.getDate())) age -= 1;
      if (age < minAge) return `You must be at least ${minAge} years old to verify an account.`;
    }
  }
  return null;
}

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// ~8MB source image, base64-encoded (~1.37x larger) — same budget as
// ai.routes.js's proof-photo endpoint, well under app.js's 10mb json limit.
const MAX_IMAGE_BASE64_LEN = 8 * 1024 * 1024 * 1.4;

// extract-fields needs AT LEAST ONE of the two extraction paths configured —
// AI is tried first (see the route below), OCR is the fallback, so this only
// 501s if neither key is set at all.
function requireExtractionConfigured(req, res, next) {
  if (!process.env.GROQ_API_KEY && !process.env.GOOGLE_VISION_API_KEY) {
    return res.status(501).json({ error: 'ID field extraction is not configured yet — set GROQ_API_KEY and/or GOOGLE_VISION_API_KEY.' });
  }
  next();
}

// Groq usually answers in ~1-3s; the app gives up at 30s, and
// uploading a full photo over mobile data eats into that. Past this budget
// the route stops waiting and uses the OCR fallback (~1s) instead.
const AI_TIMEOUT_MS = 12_000;

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms / 1000}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Heuristic only, for logging — every AI failure falls back to OCR below
// regardless of what kind of error this was, so this never changes behavior,
// it just makes the server log say WHY the fallback happened.
function looksLikeQuotaError(err) {
  const haystack = `${err?.status ?? ''} ${err?.message ?? ''}`.toLowerCase();
  return haystack.includes('429') || haystack.includes('resource_exhausted') || haystack.includes('quota') || haystack.includes('rate limit');
}

// --- Member-facing ---

// POST /me/identity/extract-fields  { image_base64, media_type }
// Reads the ID photo captured in step 1 of the wizard and suggests personal-
// info field values for step 3 — a draft only, the member still reviews/
// edits every field before /me/identity is called; this never verifies
// identity. Not scoped to a group — this runs before the member necessarily
// belongs to any group.
//
// AI-first (Groq's structureIdImage, integrations/ai/groq.js) since it
// reads the address well enough to fill street_address, which plain OCR
// pattern-matching (idFieldParser.js) can never do reliably. If the AI call
// fails for ANY reason — a exhausted quota/rate limit being the one this is
// specifically guarding against, but also a bad image, timeout, or the key
// being unset — this falls back to the plain-OCR path (Google Vision +
// idFieldParser.js) instead of erroring out, so a member's flow never breaks
// because the AI provider is temporarily unavailable or over budget. Only if
// BOTH paths fail does the request actually error.
router.post('/me/identity/extract-fields', requireAuth, requireExtractionConfigured, async (req, res, next) => {
  try {
    const { image_base64, media_type } = req.body;
    if (!image_base64 || typeof image_base64 !== 'string') {
      return res.status(400).json({ error: 'image_base64 is required' });
    }
    if (image_base64.length > MAX_IMAGE_BASE64_LEN) {
      return res.status(400).json({ error: 'Image is too large' });
    }
    if (!ALLOWED_IMAGE_TYPES.includes(media_type)) {
      return res.status(400).json({ error: `media_type must be one of: ${ALLOWED_IMAGE_TYPES.join(', ')}` });
    }

    if (process.env.GROQ_API_KEY) {
      try {
        const fields = await withTimeout(structureIdImage({ imageBase64: image_base64, mediaType: media_type }), AI_TIMEOUT_MS);
        return res.json({ fields });
      } catch (err) {
        console.warn(
          `[identity] AI field extraction failed (${looksLikeQuotaError(err) ? 'looks like a quota/rate-limit hit' : 'other error'}), falling back to OCR:`,
          err.message ?? err,
        );
      }
    }

    if (!process.env.GOOGLE_VISION_API_KEY) {
      return res.status(502).json({ error: 'AI extraction failed and OCR fallback is not configured.' });
    }
    const { text } = await extractText({ imageBase64: image_base64 });
    const fields = parseIdFields(text);
    res.json({ fields });
  } catch (err) { next(err); }
});

// View my own profile and verification status
router.get('/me/profile', requireAuth, async (req, res, next) => {
  try {
    const member = await service.getMyProfile(req.member.id);
    res.json({ member });
  } catch (err) { next(err); }
});

// Update my own personal info (not the KYC document/selfie/status).
// Once verified, this "personal information shall be locked from direct
// editing" — a member must submit an Information Update Request instead
// (POST /me/profile-update-requests). avatar_url is cosmetic, not KYC
// data, and stays editable regardless of verification status.
router.patch('/me/profile', requireAuth, async (req, res, next) => {
  try {
    if (req.member.verification_status === 'verified') {
      const lockedFieldsPresent = LOCKABLE_FIELDS.filter((f) => req.body[f] !== undefined);
      if (lockedFieldsPresent.length) {
        return res.status(400).json({
          error: `These fields are locked once your identity is verified: ${lockedFieldsPresent.join(', ')}. Submit an Information Update Request instead.`,
        });
      }
    }
    const {
      full_name, first_name, middle_name, last_name, email, birthday,
      nationality, region, province, city, barangay, street_address, zip_code,
      source_of_funds, employment_status, occupation, avatar_url,
    } = req.body;
    const member = await service.updateProfile({
      memberId: req.member.id,
      fullName: full_name,
      firstName: first_name,
      middleName: middle_name,
      lastName: last_name,
      email,
      birthday,
      avatarUrl: avatar_url,
      nationality,
      region,
      province,
      city,
      barangay,
      streetAddress: street_address,
      zipCode: zip_code,
      sourceOfFunds: source_of_funds,
      employmentStatus: employment_status,
      occupation,
    });
    res.json({ message: 'Profile updated', member });
  } catch (err) { next(err); }
});

// After the app changes the sign-in phone (Supabase updateUser + SMS code to
// the new number), copy it onto the member row. The number comes from the
// auth record (req.authUser, read fresh in requireAuth), never the request body.
router.post('/me/phone/sync', requireAuth, async (req, res, next) => {
  try {
    const phone = req.authUser?.phone;
    if (!phone) return res.status(400).json({ error: 'No confirmed phone number on this account.' });
    const member = await service.syncPhone(req.member.id, phone);
    res.json({ message: 'Phone number updated', member });
  } catch (err) { next(err); }
});

// Submit / resubmit identity document
router.post('/me/identity', requireAuth, async (req, res, next) => {
  try {
    const {
      id_document_url, id_document_back_url, id_document_qr_data, full_name, phone, id_type, selfie_url, email,
      first_name, middle_name, last_name, birthday, sex, id_number,
      nationality, region, province, city, barangay, street_address, zip_code,
      source_of_funds, employment_status, occupation,
    } = req.body;
    if (!id_document_url) {
      return res.status(400).json({ error: 'id_document_url is required' });
    }
    const requirementError = checkVerificationRequirements(
      await getSetting('verification_requirements'),
      { idType: id_type, idDocumentBackUrl: id_document_back_url, selfieUrl: selfie_url, birthday },
    );
    if (requirementError) return res.status(400).json({ error: requirementError });
    const member = await service.submitDocument({
      memberId: req.member.id,
      idDocumentUrl: id_document_url,
      idDocumentBackUrl: id_document_back_url,
      idDocumentQrData: id_document_qr_data,
      fullName: full_name,
      phone,
      idType: id_type,
      selfieUrl: selfie_url,
      email,
      firstName: first_name,
      middleName: middle_name,
      lastName: last_name,
      birthday,
      sex,
      idNumber: id_number,
      nationality,
      region,
      province,
      city,
      barangay,
      streetAddress: street_address,
      zipCode: zip_code,
      sourceOfFunds: source_of_funds,
      employmentStatus: employment_status,
      occupation,
    });
    if (!member) {
      return res.status(409).json({ error: 'Cannot submit — already verified, in review, or rejected' });
    }
    res.json({ message: 'Identity submitted for review', member });
  } catch (err) { next(err); }
});

// --- System Administrator only ---

// The verification queue (default: pending; pass ?status=verified|resubmission_required|rejected to filter)
router.get('/admin/verifications', requireAuth, requireSystemAdmin, async (req, res, next) => {
  try {
    const members = await service.listForReview(req.query.status || 'pending');
    res.json({ members });
  } catch (err) { next(err); }
});

// Inspect one member's full record
router.get('/admin/verifications/:id', requireAuth, requireSystemAdmin, async (req, res, next) => {
  try {
    const member = await service.getMember(req.params.id, req.authUser.id);
    res.json({ member });
  } catch (err) { next(err); }
});

// Approve
router.post('/admin/verifications/:id/approve', requireAuth, requireSystemAdmin, async (req, res, next) => {
  try {
    const member = await service.approveMember({
      memberId: req.params.id,
      reviewerId: req.member.id,
      actorAuthId: req.authUser.id,
    });
    if (!member) {
      return res.status(409).json({ error: 'Member is not pending verification' });
    }
    res.json({ message: 'Member verified', member });
  } catch (err) { next(err); }
});

// Ask the member to fix something and submit again
router.post('/admin/verifications/:id/request-resubmission', requireAuth, requireSystemAdmin, async (req, res, next) => {
  try {
    const reason = String(req.body?.reason ?? '').trim();
    if (!reason) return res.status(400).json({ error: 'A reason is required so the member knows what to fix.' });
    const member = await service.requestResubmission({
      memberId: req.params.id,
      reviewerId: req.member.id,
      actorAuthId: req.authUser.id,
      reason,
    });
    if (!member) {
      return res.status(409).json({ error: 'Member is not pending verification' });
    }
    res.json({ message: 'Re-submission requested', member });
  } catch (err) { next(err); }
});

// Reject (final — the member can't resubmit)
router.post('/admin/verifications/:id/reject', requireAuth, requireSystemAdmin, async (req, res, next) => {
  try {
    const member = await service.rejectMember({
      memberId: req.params.id,
      reviewerId: req.member.id,
      actorAuthId: req.authUser.id,
      reason: req.body?.reason,
    });
    if (!member) {
      return res.status(409).json({ error: 'Member is not pending verification' });
    }
    res.json({ message: 'Member rejected', member });
  } catch (err) { next(err); }
});

// Suspend an account (platform-wide). Distinct from a group officer
// suspending a membership inside one fund group.
router.post('/admin/accounts/:id/suspend', requireAuth, requireSystemAdmin, async (req, res, next) => {
  try {
    if (req.params.id === req.member.id) {
      return res.status(400).json({ error: 'You cannot suspend your own account' });
    }
    const reason = String(req.body?.reason ?? '').trim();
    if (!reason) return res.status(400).json({ error: 'A reason is required so the member knows why.' });
    if (await service.isPlatformAdmin(req.params.id)) {
      return res.status(400).json({ error: 'System administrators cannot be suspended' });
    }
    const member = await service.suspendMember({
      memberId: req.params.id,
      adminMemberId: req.member.id,
      actorAuthId: req.authUser.id,
      reason,
    });
    if (!member) return res.status(409).json({ error: 'Account is already suspended, or not found' });
    res.json({ message: 'Account suspended', member });
  } catch (err) { next(err); }
});

// Lift a suspension.
router.post('/admin/accounts/:id/reinstate', requireAuth, requireSystemAdmin, async (req, res, next) => {
  try {
    const member = await service.reinstateMember({
      memberId: req.params.id,
      actorAuthId: req.authUser.id,
    });
    if (!member) return res.status(409).json({ error: 'Account is not suspended, or not found' });
    res.json({ message: 'Account reinstated', member });
  } catch (err) { next(err); }
});

export default router;