import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import type { DraftEntry, Prisma } from "@generated/prisma/client";
import { EntryType } from "@/lib/enum-metadata";
import { patchesSchema } from "@/lib/submissions/patches";
import { type SameShape } from "./common";

/**
 * Create a new draft. `entryType` lives on the DraftEntry row itself
 * (not the jsonb blob) so finalize can validate that the typed POST
 * URL matches the draft's type. `data` is the partial typed form state
 * for that entry type — jsonb blob, no wire-level schema.
 */
export const createDraftSchema = z.object({
  entryType: z.nativeEnum(EntryType),
  data: z.record(z.string(), z.unknown()).optional().default({}),
});

/**
 * Auto-save the draft's jsonb blob. Field-level optimistic locking
 * via per-key `{ from, to }` baselines — same shape as submission
 * and entry PATCH (see docs/entry/multi-device-editing.md).
 *
 * Each key in `patches` is a top-level key of the typed form state
 * (`distance`, `lateralId`, `branches`, `address`, `notes`, ...).
 * The draft blob is schemaless by design; the server validates only
 * the patches envelope and applies `to` per matching `from`.
 */
export const patchDraftSchema = z.object({
  patches: patchesSchema,
});

/**
 * Bare DraftEntry row — POST `/api/submissions/[id]/drafts` and PATCH
 * `.../drafts/[draftId]` return the created/updated row with no relations
 * (distinct from the with-attachments draft shape in the submission detail
 * payload). `data` is the opaque jsonb form-state blob.
 */
export const draftScalarResponseSchema = z.object({
  id: z.number().int(),
  submissionId: z.number().int(),
  entryType: z.nativeEnum(EntryType),
  sortOrder: z.number().int(),
  data: z.custom<Prisma.JsonValue>(),
  finalizedAsEntryId: z.number().int().nullable(),
  createdAt: instant,
  updatedAt: instant,
  removedAt: instant.nullable(),
});

const _draftCheck: SameShape<z.input<typeof draftScalarResponseSchema>, DraftEntry> = true;
void _draftCheck;
