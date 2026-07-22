/**
 * Public share-scoped attachment bytes — the anonymous counterpart of
 * `GET /api/attachments/[id]`, gated by a share token instead of a
 * session. The token authorizes EXACTLY the attachments belonging to
 * its submission:
 *
 *   - unknown / revoked / expired token → 404 (indistinguishable)
 *   - attachment from a different submission → 404 (not 403 — a
 *     capability holder learns nothing about other ids)
 *   - draft-scoped attachments → 404 (drafts are pre-finalize
 *     workspace; they are never part of the shared record)
 *
 * Rate-limited per IP alongside the other public token endpoints.
 * Byte serving (variant discipline, path containment, headers) is the
 * shared `serveAttachmentBytes` core.
 */

import type { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { notFound, tooManyRequests } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { resolveShareToken } from "@/lib/share/share-links";
import { serveAttachmentBytes } from "@/lib/files/serve-attachment";

/** Generous — a share page can legitimately fetch dozens of thumbs
 *  per view — but still a hard wall against scripted scraping. */
const SHARE_BYTES_PER_MIN_PER_IP = 300;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string; id: string }> },
) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const limit = checkRateLimit(`share-bytes:${ip}`, SHARE_BYTES_PER_MIN_PER_IP, 60);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds ?? 60);

  const { token, id } = await params;
  const link = await resolveShareToken(token);
  if (!link) return notFound("Attachment");

  const attachmentId = parseId(id);
  if (!attachmentId) return notFound("Attachment");

  const attachment = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    select: { filePath: true, submissionId: true, draftId: true },
  });
  if (!attachment || attachment.submissionId !== link.submissionId || attachment.draftId !== null) {
    return notFound("Attachment");
  }

  const { searchParams } = request.nextUrl;
  return serveAttachmentBytes(attachment.filePath, {
    variant: searchParams.get("variant"),
    download: searchParams.get("download") === "1",
  });
}
