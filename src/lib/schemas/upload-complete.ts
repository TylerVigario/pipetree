/**
 * Zod schema for the OPTIONAL `POST /complete` body.
 *
 * The page-side runner ships its end-to-end trace (milestone journey:
 * enqueue → init → pathway → completing, incl. frozen-resume /
 * auth-park markers) with the finalize call; the server persists it
 * as `UploadTrace.clientTrace` next to its own markers. The body is
 * best-effort in both directions: the SW finalizer sends none (it
 * doesn't carry the queue row), older clients send none, and a body
 * that fails validation is DROPPED — never a 4xx. Finalizing the
 * upload must not be hostage to diagnostics.
 */

import { z } from "zod";

/** Client-side cap is TRACE_CAP (60); accept headroom so a capped
 *  trace plus the final `complete.request` marker never trips. */
const MAX_TRACE_EVENTS = 80;

export const uploadTraceEventSchema = z.object({
  t: z.number().int().nonnegative(),
  e: z.string().min(1).max(64),
  d: z.record(z.string(), z.unknown()).optional(),
});

export const uploadCompleteBodySchema = z.object({
  clientTrace: z.array(uploadTraceEventSchema).max(MAX_TRACE_EVENTS),
});

export type UploadCompleteBody = z.infer<typeof uploadCompleteBodySchema>;
