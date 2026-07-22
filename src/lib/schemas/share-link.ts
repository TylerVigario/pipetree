import { z } from "zod";
import { instant } from "./temporal";
import { SHARE_LINK_MAX_EXPIRY_DAYS } from "@/lib/share/share-links";

/**
 * Share-link API contracts. The credential never appears in any
 * response shape except `mint.path` — the one-time capability URL
 * path returned at creation. List/revoke responses carry only the
 * sanitized row (`ShareLinkView` on the lib side).
 */

/** POST mint request. Contract: indefinite by default (no body or
 *  omitted field) · explicit expiry selectable · explicit values
 *  capped at 365 days. */
export const shareLinkMintRequestSchema = z
  .object({
    expiresInDays: z.number().int().positive().max(SHARE_LINK_MAX_EXPIRY_DAYS).nullish(),
  })
  .strict();

export const shareLinkResponseSchema = z.object({
  id: z.number().int(),
  submissionId: z.number().int(),
  createdById: z.number().int(),
  createdAt: instant,
  expiresAt: instant.nullable(),
  revokedAt: instant.nullable(),
  lastViewedAt: instant.nullable(),
  viewCount: z.number().int(),
});

/** POST mint response — `path` is relative (`/share/{token}`); the
 *  client absolutizes against its own origin. The raw token is not
 *  otherwise persisted or echoed anywhere, ever again. */
export const shareLinkMintResponseSchema = z.object({
  path: z.string(),
  link: shareLinkResponseSchema,
});

export const shareLinkListResponseSchema = z.array(shareLinkResponseSchema);
