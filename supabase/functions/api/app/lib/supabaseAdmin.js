// GENERATED from services/api/src/lib/supabaseAdmin.js by services/api/scripts/build-edge.mjs — do not edit.
import supabaseAdmin from '../config/supabase.js';
// The whole `routes/admin/*` tree and `middleware/requireSysAdmin.js` import
// `{ supabaseAdmin }` from here, but this module never existed — every file
// under routes/admin/ has been unimportable (and the whole tree unmountable
// in app.js) since it was written. `config/supabase.js` already IS the
// service-role client every other module in this app uses directly; this
// just re-exports it under the name admin code expects, instead of building
// a second client.

const __exports = { supabaseAdmin };
export default __exports;
export { supabaseAdmin };
