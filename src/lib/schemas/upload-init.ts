/**
 * Zod schema for `POST /api/attachments/init`.
 *
 * The body is the resumable-upload init payload — see
 * docs/platform/resumable-uploads.md "Init". Image-kind uploads also
 * carry the `imageMetadata` block validated by the same rules the
 * legacy FormData path used (per docs/entry/photo-capture.md) — but
 * because we already have a typed shape here, we don't need the
 * FormData parser; we just zod the JSON.
 */

import { z } from "zod";
import { AttachmentCategory, CaptureSource } from "@/lib/enum-metadata";

const captureSourceSchema = z.nativeEnum(CaptureSource);

const orientationSchema = z.enum([
  "portrait-primary",
  "portrait-secondary",
  "landscape-primary",
  "landscape-secondary",
]);

export const imageMetadataSchema = z.object({
  capturedAt: z.string().datetime(),
  captureSource: captureSourceSchema,
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  gpsAccuracy: z.number().min(0).nullable(),
  heading: z.number().min(0).lt(360).nullable(),
  headingAccuracy: z.number().min(0).nullable(),
  pitch: z.number().min(-90).max(90).nullable(),
  orientation: orientationSchema.nullable(),
});

export const uploadInitSchema = z
  .object({
    scope: z.enum(["submission", "entry", "draft"]),
    submissionId: z.number().int().positive(),
    scopeId: z.number().int().positive().nullable(),
    category: z.nativeEnum(AttachmentCategory),
    caption: z.string().max(500).nullable(),
    fileName: z.string().min(1).max(255),
    fileSize: z.number().int().positive(),
    fileType: z.string().min(1).max(255),
    totalChunks: z.number().int().positive().max(10_000),
    chunkSize: z.number().int().positive(),
    imageMetadata: imageMetadataSchema.nullable(),
    // Black-box correlation handle (see src/lib/uploads/black-box.ts):
    // the uploader tab's per-load id, stored on the session so the
    // abandoned-session sweep can name the client context that died.
    // Optional — older clients and non-browser callers don't send it.
    clientTabId: z.string().min(1).max(64).optional(),
  })
  .refine((v) => (v.scope === "submission" ? v.scopeId === null : v.scopeId !== null), {
    message: "scopeId must be null for submission scope and set otherwise",
    path: ["scopeId"],
  });

export type UploadInitBody = z.infer<typeof uploadInitSchema>;

/**
 * POST `/api/attachments/init` 201 — the resumable-upload session descriptor.
 * Hand-built (not a Prisma row): `uploadId` is the server-assigned UUID,
 * `expiresAt` is an ISO string. See docs/platform/resumable-uploads.md.
 */
export const uploadInitResponseSchema = z.object({
  uploadId: z.string().uuid(),
  chunkSize: z.number().int().positive(),
  expiresAt: z.string().datetime(),
});

/**
 * GET `/api/attachments/sessions/[uploadId]` — resumable-upload session
 * status: which chunk indices have landed, plus the negotiated parameters.
 */
export const uploadSessionStatusSchema = z.object({
  uploadId: z.string().uuid(),
  receivedChunks: z.array(z.number().int().nonnegative()),
  totalChunks: z.number().int().positive(),
  chunkSize: z.number().int().positive(),
  expiresAt: z.string().datetime(),
});
