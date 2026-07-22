/**
 * Server-side env reads for values destined for client components.
 *
 * Module-load semantics: `process.env.X` evaluates ONCE when this
 * module is first imported (at server startup / first request,
 * whichever comes first), then the const is fixed for the process
 * lifetime. Env vars don't change without a restart, so reading
 * per-request would be wasted work.
 *
 * `import "server-only"` keeps Next.js from accidentally bundling
 * this module into a client chunk. The values flow to the browser
 * as serialized RSC payload props (per-request output, per-deploy
 * value) — NOT inlined into the static JS bundle. That's the whole
 * point of moving off `NEXT_PUBLIC_*` for these.
 *
 * Presence is enforced at boot by `runtime-config.ts`'s
 * `validateRuntimeConfig()`. By the time any page renders, every
 * value here is guaranteed non-empty — the fallback `?? ""` is
 * defensive against build-time module loads only.
 */
import "server-only";

/** Browser-side Google Maps JS API key. Used by the project / address
 *  map views and the location-picker for the new-submission and
 *  project-edit flows. Referrer-locked to the deployed origin per
 *  Google's standard client-key security model — even if extracted
 *  from devtools, Google rejects requests with a non-allowlisted
 *  `Referer:` header. */
export const CLIENT_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY_CLIENT ?? "";
