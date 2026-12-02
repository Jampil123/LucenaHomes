// GENERATED from services/api/src/integrations/ai/groq.js by services/api/scripts/build-edge.mjs — do not edit.
import process from 'node:process';
// Drafts only: the AI never computes, verifies, or writes money — a member reviews and an officer confirms.
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_VISION_MODEL = 'qwen/qwen3.8-27b';
// Groq rejects base64 images over 4MB per request.
const MAX_IMAGE_BASE64_LEN = 4 * 1024 * 1024;

function apiKey() {
  const key = process.env.GROQ_API_KEY;
  if (!key) {
    throw Object.assign(new Error('GROQ_API_KEY is not configured'), { status: 501 });
  }
  return key;
}

function visionModel() {
  return process.env.GROQ_VISION_MODEL || DEFAULT_VISION_MODEL;
}

// --- Output normalization ---------------------------------------------------

const str = (v) => {
  if (v == null) return null;
  const s = String(v).trim();
  return s && !/^(null|n\/a|none|unknown)$/i.test(s) ? s : null;
};

// "PHP 1,250.00" / "₱1,250" / 1250 -> 1250
const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = str(v);
  if (!s) return null;
  const n = Number(s.replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) && /\d/.test(s) ? n : null;
};

// Accepts only a real YYYY-MM-DD calendar date.
const isoDate = (v) => {
  const s = str(v);
  const m = s && s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(`${m[1]}-${m[2]}-${m[3]}`)
    ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

const oneOf = (allowed, fallback = null) => (v) => {
  const s = str(v)?.toLowerCase().replace(/[\s-]+/g, '_');
  return allowed.includes(s) ? s : fallback;
};

const PAYMENT_METHOD = (v) => {
  const s = str(v)?.toLowerCase() ?? '';
  if (!s) return null;
  if (s.includes('gcash')) return 'gcash';
  if (s.includes('maya') || s.includes('paymaya')) return 'maya';
  if (s.includes('bank') || s.includes('transfer') || s.includes('instapay') || s.includes('pesonet')) return 'bank_transfer';
  if (s.includes('cash')) return 'cash';
  return 'other';
};

const SEX = (v) => {
  const s = str(v)?.toLowerCase();
  if (s === 'm' || s === 'male') return 'male';
  if (s === 'f' || s === 'female') return 'female';
  return null;
};

function normalize(raw, spec) {
  const out = {};
  for (const [key, fn] of Object.entries(spec)) out[key] = fn(raw?.[key]);
  return out;
}

// --- Groq call --------------------------------------------------------------

function stripDataUriPrefix(imageBase64) {
  const commaIndex = imageBase64.indexOf(',');
  return imageBase64.startsWith('data:') && commaIndex !== -1
    ? imageBase64.slice(commaIndex + 1)
    : imageBase64;
}

async function readImageAsJson({ prompt, imageBase64, mediaType, unreadableMessage }) {
  const data = stripDataUriPrefix(imageBase64);
  if (data.length > MAX_IMAGE_BASE64_LEN) {
    throw Object.assign(new Error('Image is too large for AI reading — use a smaller photo (under ~3MB).'), { status: 413 });
  }

  const res = await fetch(GROQ_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
    body: JSON.stringify({
      model: visionModel(),
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:${mediaType};base64,${data}` } },
        ],
      }],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    // 429 = rate limit / quota; callers (identity.routes.js) log and fall back.
    throw Object.assign(new Error(`Groq request failed (${res.status})`), {
      status: res.status === 429 ? 429 : 502,
      detail: body.slice(0, 500),
    });
  }

  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content ?? '';
  // Some reasoning models prefix a <think>…</think> block; keep only the JSON.
  const cleaned = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    throw Object.assign(new Error(unreadableMessage), { status: 422 });
  }
}

// --- Proof of payment -------------------------------------------------------

const PROOF_SPEC = {
  amount: num,
  reference_number: (v) => str(v)?.replace(/\s+/g, '') ?? null,
  date: isoDate,
  payment_method: PAYMENT_METHOD,
  recipient_number: str,
  confidence: oneOf(['high', 'medium', 'low'], 'low'),
  notes: str,
};

const STRUCTURE_PROMPT = `You read Philippine payment receipts and proof-of-payment screenshots (GCash, Maya, bank transfer, cash deposit slips) and extract exactly what's printed on them.

Rules:
- Report only what is actually visible in the image. Never guess, round, or infer a value that isn't legible — return null for anything you can't read clearly, and say why in "notes".
- You are not verifying, approving, or recording this payment. A human still reviews every field before submitting, and a different officer still confirms it afterward. Your output is only a draft to save typing.
- "amount" is the peso amount printed on the receipt, as a plain JSON number (no currency symbol, no thousands separators), e.g. 1250.00.
- "reference_number" is the transaction reference number exactly as printed.
- "date" is the transaction date printed on the receipt in YYYY-MM-DD form, or null if not legible — never today's date, never a guess.
- "payment_method" is one of "gcash", "maya", "bank_transfer", "cash", "other", or null.
- "recipient_number" is the recipient's mobile number or account shown on the receipt (e.g. GCash's "Sent to" field), exactly as printed — null if the receipt doesn't show one.
- "confidence" is "high", "medium", or "low" — how sure you are of the fields overall.
- "notes" is a short note about anything the member should double-check, or null.

Reply with ONLY a JSON object with exactly these keys: amount, reference_number, date, payment_method, recipient_number, confidence, notes.`;

async function structureProofImage({ imageBase64, mediaType }) {
  const raw = await readImageAsJson({
    prompt: STRUCTURE_PROMPT,
    imageBase64,
    mediaType,
    unreadableMessage: 'Could not read this image — try a clearer photo.',
  });
  return normalize(raw, PROOF_SPEC);
}

// --- Government ID ----------------------------------------------------------

const ID_SPEC = {
  first_name: str,
  middle_name: str,
  last_name: str,
  birthday: isoDate,
  sex: SEX,
  id_number: str,
  nationality: str,
  province: str,
  city: str,
  barangay: str,
  street_address: str,
  confidence: oneOf(['high', 'medium', 'low'], 'low'),
  notes: str,
};

const ID_STRUCTURE_PROMPT = `You read Philippine government-issued ID cards (PhilSys National ID, driver's license, passport, UMID, PRC ID, voter's ID, postal ID, SSS ID, GSIS eCard) and extract exactly what's printed on them, to save a member from retyping their own details into a form.

Rules:
- Report only what is actually printed/visible on the ID. Never guess, invent, or infer a value that isn't legible or isn't printed at all — return null for it, and say why in "notes" if it's worth flagging (e.g. "no middle name printed on this ID type").
- Filipino IDs commonly print the name as "Last Name, First Name, Middle Name" — split it into first_name/middle_name/last_name correctly rather than copying the printed order.
- "birthday" is in YYYY-MM-DD form, or null if not legible — never a guess.
- "sex" is "male" or "female" exactly as printed (M/F expands to that), or null if not printed on this ID type.
- "id_number" is the ID's own printed number/serial (e.g. the PhilSys number, license number, passport number) — whatever number uniquely identifies this specific document, not a barcode/QR payload.
- Split the printed address into province/city/barangay/street_address as best you can tell from how it's written; leave a part null if it isn't distinguishable in the text. Do not include a region or zip code even if printed.
- "confidence" is "high", "medium", or "low".
- You are not verifying this person's identity or the ID's authenticity — a human reviews and can edit every field before it's submitted. Your output is only a draft to save typing.

Reply with ONLY a JSON object with exactly these keys: first_name, middle_name, last_name, birthday, sex, id_number, nationality, province, city, barangay, street_address, confidence, notes.`;

async function structureIdImage({ imageBase64, mediaType }) {
  const raw = await readImageAsJson({
    prompt: ID_STRUCTURE_PROMPT,
    imageBase64,
    mediaType,
    unreadableMessage: 'Could not read this ID photo — try a clearer photo.',
  });
  return normalize(raw, ID_SPEC);
}

const __exports = { structureProofImage, structureIdImage };
export default __exports;
export { structureProofImage, structureIdImage };
