import { z } from "zod";
import { instant, calendarDay } from "@/lib/schemas/temporal";
import type { Prisma } from "@generated/prisma/client";
import { patchesSchema } from "@/lib/submissions/patches";
import { EntryType, SubmissionStatus } from "@/lib/enum-metadata";
import { attachmentReadSchema, loadedEntrySchema } from "@/lib/submissions/entries/read-schemas";
import { paginatedResponseSchema } from "@/lib/api/list-params";
import type { LoadedEntry } from "@/lib/submissions/entries/load";
import type { SubmissionDetailPayload } from "@/lib/submissions/includes";
import type { SubmissionListItem } from "@/lib/submissions/list-query";

export const createSubmissionSchema = z.object({
  workDate: z.string().min(1, "Work date is required"),
  projectName: z.string().optional(),
  projectId: z.number().int().positive().optional(),
  truckId: z.number().int().positive().optional(),
  userId: z.number().int().positive().optional(),
  operatorInitials: z.string().optional(),
  /** Optional list of operator user-ids to add as collaborators at
   *  submission creation. The handler validates that each
   *  id refers to an active operator and isn't the owner. Empty +
   *  omitted are equivalent: no collaborators. */
  collaboratorUserIds: z.array(z.number().int().positive()).optional(),
});

export const patchSubmissionSchema = z.object({
  patches: patchesSchema,
});

export const SUBMISSION_PATCHABLE_FIELDS = [
  "workDate",
  "projectId",
  "truckId",
  "userId",
  "notes",
] as const;

export type SubmissionPatchableField = (typeof SUBMISSION_PATCHABLE_FIELDS)[number];

const SUBMISSION_PATCHABLE_FIELD_SET = new Set<string>(SUBMISSION_PATCHABLE_FIELDS);

export function isSubmissionPatchableField(name: string): name is SubmissionPatchableField {
  return SUBMISSION_PATCHABLE_FIELD_SET.has(name);
}

/**
 * Canonical submission *header* wire shape — the response contract shared
 * by POST `/api/submissions` and PATCH `/api/submissions/{id}`. Before
 * this, POST returned the header-with-relations, PATCH returned a bare row
 * (no relations), and the PATCH no-op path returned just the patched
 * fields — three shapes for one resource. This is the one shape.
 *
 * The relation projections mirror `submissionHeaderInclude`. Temporal fields
 * use the typed wire helpers: instants (`submittedAt`, `createdAt`, …) emit ISO
 * `…Z` via `instant`; `workDate` (a calendar day) emits `YYYY-MM-DD` via
 * `calendarDay`. Mirrors live alongside the request schemas so the resource's
 * whole contract reads in one file.
 */
export const submissionHeaderResponseSchema = z.object({
  id: z.number().int(),
  workDate: calendarDay,
  userId: z.number().int(),
  truckId: z.number().int(),
  projectId: z.number().int(),
  status: z.nativeEnum(SubmissionStatus),
  locked: z.boolean(),
  submittedAt: instant.nullable(),
  notes: z.string().nullable(),
  createdAt: instant,
  updatedAt: instant,
  user: z.object({
    id: z.number().int(),
    initials: z.string(),
    firstName: z.string(),
    lastName: z.string(),
  }),
  truck: z.object({
    id: z.number().int(),
    name: z.string(),
    friendlyName: z.string().nullable(),
  }),
  project: z.object({
    id: z.number().int(),
    name: z.string(),
  }),
  collaborators: z.array(z.object({ userId: z.number().int() })),
});

export type SubmissionHeaderResponse = z.infer<typeof submissionHeaderResponseSchema>;

/**
 * One active draft in the detail payload — DraftEntry columns plus its
 * attachments. `data` is the opaque jsonb form-state blob (no column schema,
 * per the model) — passed through untouched, not validated or stripped. Also
 * the `drafts.upserted` shape in the /changes delta.
 */
export const draftEntryReadSchema = z.object({
  id: z.number().int(),
  submissionId: z.number().int(),
  entryType: z.nativeEnum(EntryType),
  sortOrder: z.number().int(),
  data: z.custom<Prisma.JsonValue>(),
  finalizedAsEntryId: z.number().int().nullable(),
  createdAt: instant,
  updatedAt: instant,
  removedAt: instant.nullable(),
  attachments: z.array(attachmentReadSchema),
});

/**
 * GET /api/submissions/[id] — the canonical header plus active drafts,
 * submission-scope attachments, and the merged typed-entry list. Replaces the
 * route's raw `{ ...log, entries }` echo; reuses the header contract and the
 * per-type entry schemas (so the wire shape has one source of truth).
 */
export const submissionDetailResponseSchema = submissionHeaderResponseSchema.extend({
  drafts: z.array(draftEntryReadSchema),
  attachments: z.array(attachmentReadSchema),
  entries: z.array(loadedEntrySchema),
});

// Compile-time proof: the contract's INPUT equals the GET query payload
// (`SubmissionDetailPayload`) merged with the loaded entries — the same
// mutual-assignability discipline as the per-type read schemas. A drifted
// include or a dropped column fails the build, not silently at runtime.
type _SameShape<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _detailCheck: _SameShape<
  z.input<typeof submissionDetailResponseSchema>,
  SubmissionDetailPayload & { entries: LoadedEntry[] }
> = true;
void _detailCheck;

/**
 * GET /api/submissions/[id]/changes — the delta-poll payload. Each of the
 * three resource kinds reports `upserted` (rows touched since the cursor,
 * reusing the same read schemas as the detail GET) and `deleted` (ids whose
 * delete event fired since). `now` is the ISO cursor the client stores for
 * its next poll.
 */
const deltaOf = <T extends z.ZodType>(item: T) =>
  z.object({ upserted: z.array(item), deleted: z.array(z.number().int()) });

export const submissionChangesResponseSchema = z.object({
  entries: deltaOf(loadedEntrySchema),
  drafts: deltaOf(draftEntryReadSchema),
  attachments: deltaOf(attachmentReadSchema),
  // ISO cursor the client passes back as `?since=` — validate the format so a
  // future change can't silently hand back an unusable cursor.
  now: z.string().datetime(),
});

/**
 * One row in the GET `/api/submissions` list. Same scalars + relations as the
 * header, but the list include carries an entry `_count` instead of the
 * collaborator junction — so reuse the header contract, drop `collaborators`,
 * add `_count`.
 */
export const submissionListItemSchema = submissionHeaderResponseSchema
  .omit({ collaborators: true })
  .extend({ _count: z.object({ entries: z.number().int() }) });

/** GET `/api/submissions` — the `{ data, pagination }` envelope of list items. */
export const submissionListResponseSchema = paginatedResponseSchema(submissionListItemSchema);

const _listItemCheck: _SameShape<
  z.input<typeof submissionListItemSchema>,
  SubmissionListItem
> = true;
void _listItemCheck;
