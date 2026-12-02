// Work that must finish after the response is sent (e.g. reading an uploaded proof).
// On Supabase, EdgeRuntime.waitUntil keeps the worker alive until it settles; locally there is no
// EdgeRuntime, so it just runs.
export function runInBackground(promise) {
  if (typeof globalThis.EdgeRuntime !== 'undefined') globalThis.EdgeRuntime.waitUntil(promise);
  return promise;
}
