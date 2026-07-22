/**
 * Bucket-splitter for the `<bucket>.<field>` patches shape that every
 * typed-entry PATCH route accepts.
 *
 * Entry patches live in TWO logical rows — the shared SubmissionEntry
 * base row (only `notes` is patchable here) and the typed-child row
 * (LateralInspection / CustomerAccess / …). The wire shape flattens
 * them both into one map, keyed by `<bucket>.<field>`:
 *
 * ```json
 * {
 *   "base.notes":                  { "from": null, "to": "clean run" },
 *   "lateralInspection.distance":  { "from": 40,   "to": 42 }
 * }
 * ```
 *
 * Route handlers work in terms of the existing `update<Type>` helpers,
 * which take `base` + `child` + optional `branches` / `taps` arrays.
 * This splitter regroups the flat patches back into those per-update
 * buckets so the handler can feed them straight through.
 *
 * See `docs/entry/multi-device-editing.md` for the full contract
 * (`patches` wire shape, 409 response, tap-array wholesale replace).
 */

import type { FieldPatch, Patches } from "./patches";

export interface BucketedPatches {
  /** `base.*` patches grouped under their field name (drops the prefix). */
  base?: Record<string, FieldPatch>;
  /** `<childBucketName>.<field>` patches (excluding `taps` / `branches`). */
  child?: Record<string, FieldPatch>;
  /** `<childBucketName>.taps` patch — wholesale replace carries the
   *  full array in `to`. Kept as a whole FieldPatch so the caller can
   *  still read the baseline from `from` if needed. */
  taps?: FieldPatch;
  /** `<childBucketName>.branches` patch — same wholesale-replace shape
   *  as `taps`, used by lateral + branch inspections. */
  branches?: FieldPatch;
}

/**
 * Flatten a typed entry payload (`{ kind, notes, [kind]: {...} }`) into
 * the bucket-prefixed snapshot shape the patches server compares
 * against: `{ "base.notes": ..., "<kind>.field1": ..., "<kind>.taps": [...] }`.
 *
 * Used client-side to build the baseline + current snapshot that feeds
 * `buildPatches`. The output key convention matches what the server
 * sends back in `fieldConflictResponse`'s `current` map, so the baseline
 * ref can be seeded directly from the 409 echo.
 */
export function flattenPayloadToBucketed(
  payload: { kind: string; notes: string | null } & Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { "base.notes": payload.notes ?? null };
  const childKey = payload.kind;
  const child = payload[childKey];
  if (child && typeof child === "object") {
    for (const [k, v] of Object.entries(child as Record<string, unknown>)) {
      out[`${childKey}.${k}`] = v;
    }
  }
  return out;
}

/**
 * Split a flat `Patches` map into per-bucket groups. `childBucketName`
 * is the typed child's wire key (e.g. `"lateralInspection"`); anything
 * that doesn't start with `base.` or `<childBucketName>.` is ignored
 * defensively — schema validation upstream should have rejected it.
 */
export function splitPatchesByBucket(patches: Patches, childBucketName: string): BucketedPatches {
  const out: BucketedPatches = {};
  for (const [key, patch] of Object.entries(patches)) {
    const dot = key.indexOf(".");
    if (dot === -1) continue;
    const bucket = key.slice(0, dot);
    const field = key.slice(dot + 1);

    if (bucket === "base") {
      (out.base ??= {})[field] = patch;
      continue;
    }
    if (bucket === childBucketName) {
      if (field === "taps") {
        out.taps = patch;
        continue;
      }
      if (field === "branches") {
        out.branches = patch;
        continue;
      }
      (out.child ??= {})[field] = patch;
      continue;
    }
    // Unknown bucket — ignored.
  }
  return out;
}
