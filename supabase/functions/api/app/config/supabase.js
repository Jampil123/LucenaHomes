// GENERATED from services/api/src/config/supabase.js by services/api/scripts/build-edge.mjs — do not edit.
import { createClient } from '@supabase/supabase-js';
import env from './env.js';

// Service-role client bypasses Row Level Security.
// It lives ONLY on the backend. Never expose this key to the apps.
let supabaseAdmin = null;
if (env.supabaseUrl && env.supabaseServiceKey) {
  supabaseAdmin = createClient(env.supabaseUrl, env.supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export default supabaseAdmin;