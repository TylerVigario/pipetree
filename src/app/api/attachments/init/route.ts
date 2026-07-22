import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { badRequest, forbidden, notFound, zodError } from "@/lib/api-error";
import { respond } from "@/lib/api/respond";
import { uploadInitSchema, uploadInitResponseSchema } from "@/lib/schemas/upload-init";
import { emptyMask } from "@/lib/uploads/received-mask";
import {
  AttachmentCategoryAllowedFileTypes,
  AttachmentCategoryMeta,
  FileType,
} from "@/lib/enum-metadata";
import {
  DEFAULT_CHUNK_SIZE,
  MAX_CHUNK_SIZE,
  MIN_CHUNK_SIZE,
  SESSION_TTL_MS,
} from "@/lib/uploads/session";
import { uploadStagingDir } from "@/lib/uploads/paths";
import { Prisma } from "@generated/prisma/client";

export const POST = withApiContext(policies.session, async ({ request, ctx }) => {
  // Per docs/platform/service-tokens.md, service tokens only create
  // inspections — never upload attachments. The chunked-upload path
  // is session-only; if/when service tokens need to upload, give
  // `UploadSession.userId` a nullable migration first.
  if (ctx.userId === null) return forbidden();

  const raw: unknown = await request.json().catch(() => null);
  const parsed = uploadInitSchema.safeParse(raw);
  if (!parsed.success) return zodError(parsed);
  const body = parsed.data;

  // Submission ownership gate — same `canAccessOwn` rule the
  // attachment routes used. Operators write to their own submissions;
  // PM+ can write to anyone's. Service tokens pass via `canAccessOwn`'s
  // service branch.
  const submission = await prisma.submission.findUnique({
    where: { id: body.submissionId },
    select: { userId: true, collaborators: { select: { userId: true } } },
  });
  if (!submission) return notFound("Submission");
  if (!canAccessSubmission(ctx, submission)) return forbidden();

  // Scope-target sanity: the entry/draft must belong to the named submission.
  if (body.scope === "entry") {
    const entry = await prisma.submissionEntry.findUnique({
      where: { id: body.scopeId! },
      select: { submissionId: true },
    });
    if (!entry || entry.submissionId !== body.submissionId) return notFound("Entry");
  } else if (body.scope === "draft") {
    const draft = await prisma.draftEntry.findUnique({
      where: { id: body.scopeId! },
      select: { submissionId: true, finalizedAsEntryId: true, removedAt: true },
    });
    if (!draft || draft.submissionId !== body.submissionId) return notFound("Draft");
    if (draft.removedAt !== null) {
      // Draft has been finalized or discarded — uploading against it
      // would orphan the chunks. Client should re-target the entry id
      // or stop trying.
      return badRequest("Draft is no longer active");
    }
  }

  // Category scope match + MIME allowed by the category. Both come from
  // code-side maps in `enum-metadata.ts` (`AttachmentCategoryMeta.scope`
  // + `AttachmentCategoryAllowedFileTypes`).
  const categoryScope = AttachmentCategoryMeta[body.category].scope;
  if (categoryScope === "submission" && body.scope !== "submission") {
    return badRequest("Submission category used in entry context");
  }
  if (categoryScope === "entry" && body.scope === "submission") {
    return badRequest("Entry category used in submission context");
  }

  const kindCode: FileType | null = body.fileType.startsWith("image/")
    ? FileType.image
    : body.fileType === "application/pdf"
      ? FileType.pdf
      : body.fileType.startsWith("video/")
        ? FileType.video
        : null;
  if (!kindCode) return badRequest(`Unsupported file type: ${body.fileType}`);
  // Widen to `readonly FileType[]` so `.includes()` accepts the full
  // `FileType` union — see save-attachment.ts for the rationale.
  const allowed: readonly FileType[] = AttachmentCategoryAllowedFileTypes[body.category];
  if (!allowed.includes(kindCode)) {
    return badRequest(`${kindCode.toUpperCase()} files are not allowed in this category`);
  }

  if (kindCode === "image" && body.imageMetadata === null) {
    return badRequest("imageMetadata is required for image uploads");
  }

  // Negotiate chunk size — clamp the client's choice into our band.
  // Client gets back what we accepted; further chunk PUTs MUST use it.
  const chunkSize = Math.max(
    MIN_CHUNK_SIZE,
    Math.min(MAX_CHUNK_SIZE, body.chunkSize || DEFAULT_CHUNK_SIZE),
  );

  // Sanity-check totalChunks against fileSize / chunkSize. The server
  // is the authority — if the client claims totalChunks doesn't line up
  // with its own fileSize, refuse.
  const expectedTotal = Math.ceil(body.fileSize / chunkSize);
  if (body.totalChunks !== expectedTotal) {
    return badRequest(
      `totalChunks must be ${expectedTotal} for fileSize=${body.fileSize} chunkSize=${chunkSize}`,
    );
  }

  const uploadId = randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await fs.mkdir(uploadStagingDir(body.submissionId, uploadId), { recursive: true });

  await prisma.uploadSession.create({
    data: {
      uploadId,
      submissionId: body.submissionId,
      scope: body.scope,
      scopeId: body.scope === "submission" ? null : body.scopeId,
      category: body.category,
      caption: body.caption,
      fileName: body.fileName,
      fileSize: body.fileSize,
      fileType: body.fileType,
      chunkSize,
      totalChunks: body.totalChunks,
      // Buffer (Uint8Array<ArrayBufferLike>) → Uint8Array<ArrayBuffer>
      // Prisma's Bytes column wants the strict typing; the runtime
      // bytes are identical.
      receivedMask: new Uint8Array(emptyMask(body.totalChunks)),
      // Prisma distinguishes JSON null from DB null; use Prisma.JsonNull
      // so the column is set to JSON `null` for non-image uploads.
      imageMetadata: body.imageMetadata
        ? (body.imageMetadata as Prisma.InputJsonValue)
        : Prisma.DbNull,
      userId: ctx.userId,
      // Crash-forensics correlation (see black-box.ts): UA is read
      // server-side; the tab id comes from the client when present.
      // Truncated defensively — UA strings are unbounded in theory.
      clientUserAgent: request.headers.get("user-agent")?.slice(0, 400) ?? null,
      clientTabId: body.clientTabId ?? null,
      expiresAt,
    },
  });

  return respond(
    uploadInitResponseSchema,
    { uploadId, chunkSize, expiresAt: expiresAt.toISOString() },
    { status: 201 },
  );
});
