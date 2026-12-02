// Edge Function version of services/api/src/config/env.js — same exports and same checks.
// Supabase injects SUPABASE_URL and the keys into every function; no .env file is read here.
import process from 'node:process';

// Dashboard-pasted values often keep their quotes or spaces; strip both.
function clean(name) {
  const raw = process.env[name];
  if (raw == null) return undefined;
  const v = raw.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  if (v !== raw) process.env[name] = v;
  return v || undefined;
}

['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'GROQ_API_KEY', 'GROQ_VISION_MODEL', 'GOOGLE_VISION_API_KEY'].forEach(clean);

// New-style keys come as JSON ({ "default": "sb_secret_..." }); older projects only have the JWT service role key.
function secretKey() {
  try {
    const keys = JSON.parse(process.env.SUPABASE_SECRET_KEYS ?? '{}');
    if (keys.default) return keys.default;
  } catch {
    // fall through to the legacy key
  }
  return process.env.SUPABASE_SERVICE_ROLE_KEY;
}

const port = process.env.PORT || 4000;
let supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = secretKey();

if (supabaseUrl && !/^https?:\/\//i.test(supabaseUrl)) {
  console.error('SUPABASE_URL is invalid. Expected https://<project-ref>.supabase.co. Database features are off until it is fixed.');
  supabaseUrl = undefined;
}

if (!supabaseUrl || !supabaseServiceKey) {
  const missing = [!supabaseUrl && 'SUPABASE_URL', !supabaseServiceKey && 'SUPABASE_SECRET_KEYS / SUPABASE_SERVICE_ROLE_KEY'].filter(Boolean).join(', ');
  console.warn(`Supabase not configured (${missing}). Database features stay off until they're set.`);
}

const __exports = { port, supabaseUrl, supabaseServiceKey };
export default __exports;
export { port, supabaseUrl, supabaseServiceKey };
