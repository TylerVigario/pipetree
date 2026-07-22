/**
 * Factory for the typed-entry HTTP surface. The 20 entry types each
 * had a ~60-line POST handler that differed in exactly four spots
 * (entryType, schema, the typed input, the create fn); the orchestration —
 * auth, submission-access, validation, sortOrder, draft-finalize, the
 * create+audit transaction, notify, the 201 — was copy-pasted. This
 * collapses each to a descriptor.
 *
 * Built on `withApiContext` (the identity gate). Submission-access is the
 * resource-level check, done in the handler once the row is loaded.
 */

import type { z } from "zod";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { respond } from "@/lib/api/respond";
import { READ_SCHEMA_BY_ENTRY_TYPE } from "@/lib/submissions/entries/read-schemas";
import { canAccessSubmission } from "@/lib/auth/guards";
import { badRequest, forbidden, notFound, zodError } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { EventAction, EventTargetType, type EntryType } from "@/lib/enum-metadata";
import { currentContext, recordEvent, RecordEventError } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import {
  validateDraftForFinalize,
  finalizeDraft,
  DraftAlreadyFinalizedError,
  draftFinalizedResponse,
} from "@/lib/submissions/draft-finalize";
import {
  detectConflicts,
  fieldConflictResponse,
  applyPatches,
  type Patches,
} from "@/lib/submissions/patches";
import { splitPatchesByBucket } from "@/lib/submissions/entry-patches";
import type { BaseCreateFields, BasePatchFields, PrismaTx } from "@/lib/submissions/entries/shared";

/** Fields every typed-entry POST body carries (from `basePostWireSchema`). */
interface BasePostWire {
  notes: string | null;
  sortOrder?: number;
  fromDraftId?: number;
}

export interface EntryCollectionConfig<Wire extends BasePostWire, Input> {
  entryType: EntryType;
  /** Draft-finalize type tag, e.g. "mainline_inspection". */
  typeName: string;
  /** The full POST wire schema (base fields + this type's typed child). */
  schema: z.ZodType<Wire>;
  /** Pull this type's typed input out of the validated wire body. */
  extractInput: (data: Wire) => Input;
  create: (tx: PrismaTx, args: BaseCreateFields & { input: Input }) => Promise<number>;
  /** Read the full entry for the 201 body + the `{ after }` audit snapshot. */
  read: (tx: PrismaTx, id: number) => Promise<unknown>;
  /**
   * Accept service-token auth on POST. Only the three inspection endpoints
   * do (the truck workstation companion ingests inspections). Default false
   * → session-only, which is every action entry. Spec: entry-api-surface.md
   * § "Service tokens".
   */
  allowServiceToken?: boolean;
}

/**
 * Build the collection `POST` (`/api/submissions/[id]/<type>`) for one entry
 * type. Returns `{ POST }` for the route module to re-export.
 */
export function makeEntryCollectionRoute<Wire extends BasePostWire, Input>(
  config: EntryCollectionConfig<Wire, Input>,
) {
  const POST = withApiContext<{ id: string }>(
    config.allowServiceToken ? policies.authenticated : policies.session,
    async ({ request, ctx, params }) => {
      const submissionId = parseId(params.id);
      if (!submissionId) return notFound("Submission");

      const log = await prisma.submission.findUnique({
        where: { id: submissionId },
        include: { collaborators: { select: { userId: true } } },
      });
      if (!log) return notFound("Submission");
      if (!canAccessSubmission(ctx, log)) return forbidden();

      const parsed = config.schema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return zodError(parsed);

      const maxOrder = await prisma.submissionEntry.aggregate({
        where: { submissionId },
        _max: { sortOrder: true },
      });
      const sortOrder = parsed.data.sortOrder ?? (maxOrder._max.sortOrder ?? -1) + 1;

      const fromDraftId = parsed.data.fromDraftId;
      if (fromDraftId) {
        const v = await validateDraftForFinalize({
          draftId: fromDraftId,
          submissionId,
          expectedEntryType: config.entryType,
          expectedTypeName: config.typeName,
        });
        if (!v.ok) return v.response;
      }

      const eventContext = await currentContext(ctx, request);

      let created: unknown;
      try {
        created = await prisma.$transaction(async (tx) => {
          const id = await config.create(tx, {
            submissionId,
            projectId: log.projectId,
            sortOrder,
            notes: parsed.data.notes,
            input: config.extractInput(parsed.data),
          });
          if (fromDraftId) {
            await finalizeDraft(tx, { draftId: fromDraftId, entryId: id });
          }
          const after = await config.read(tx, id);
          await recordEvent({
            client: tx,
            action: EventAction.submission_entry_created,
            target: { type: EventTargetType.submission_entry, id },
            payload: { after },
            ...eventContext,
          });
          return after;
        });
      } catch (err) {
        if (err instanceof RecordEventError) throw err;
        if (err instanceof DraftAlreadyFinalizedError) {
          return draftFinalizedResponse(err.finalizedEntryId);
        }
        // Coerce: a non-Error throw would make `.message` undefined and
        // leave the ProblemDetails `detail` empty, hiding the failure.
        return badRequest(err instanceof Error ? err.message : String(err));
      }

      notifySubmissionChange(submissionId);
      return respond(READ_SCHEMA_BY_ENTRY_TYPE[config.entryType], created, { status: 201 });
    },
  );

  return { POST };
}

/** Load a detail entry scoped to its submission + type, with the submission
 *  access fields. 404-fodder if it isn't this type under this submission. */
function loadDetailEntry(entryType: EntryType, submissionId: number, entryId: number) {
  return prisma.submissionEntry.findUnique({
    where: { id: entryId, submissionId, entryType },
    select: {
      id: true,
      submissionId: true,
      projectId: true,
      submission: { select: { userId: true, collaborators: { select: { userId: true } } } },
    },
  });
}

export interface EntryDetailConfig<Child, Tap = never, Branch = never> {
  entryType: EntryType;
  /** notFound label, e.g. "Mainline inspection". */
  notFoundLabel: string;
  /** Typed-child bucket name, e.g. "mainlineInspection". */
  childBucket: string;
  patchSchema: z.ZodType<{ patches: Patches }>;
  /** Current `{ "<bucket>.<field>": value }` map for conflict detection. */
  snapshotCurrent: (client: PrismaTx, entryId: number) => Promise<Record<string, unknown>>;
  /** Full read shape for the `before`/`after` audit snapshots + 200 body. */
  read: (client: PrismaTx, entryId: number) => Promise<unknown>;
  applyUpdate: (
    tx: PrismaTx,
    args: {
      entryId: number;
      submissionId: number;
      projectId: number;
      base?: BasePatchFields;
      child?: Partial<Child>;
      taps?: Tap[];
      branches?: Branch[];
    },
  ) => Promise<void>;
  /** Wholesale-replace `taps` bucket (mainline inspections). */
  hasTaps: boolean;
  /** Wholesale-replace `branches` bucket (lateral / branch inspections). */
  hasBranches: boolean;
  /**
   * Accept service-token auth on DELETE. Only the three inspection endpoints
   * do; default false → session-only (every action entry). PATCH is always
   * session-only regardless. Spec: entry-api-surface.md § "Service tokens".
   */
  allowServiceToken?: boolean;
}

/**
 * Build the detail `PATCH` + `DELETE` (`/api/submissions/[id]/<type>/[entryId]`)
 * for one entry type.
 *
 * PATCH is field-level optimistic-locked (always session-only): the
 * descriptor's `snapshotCurrent` drives `detectConflicts` → 409, then the
 * patch buckets feed `applyUpdate`, audited as `submission_entry_updated`.
 * DELETE is a hard-delete, audited as `submission_entry_deleted` with the
 * pre-delete snapshot, and returns `204 No Content` (api-conventions.md §
 * status codes — the entry is gone, there's no body to return). DELETE
 * accepts service tokens only when `allowServiceToken` is set (the three
 * inspection endpoints); every action entry is session-only. Spec:
 * entry-api-surface.md § "Service tokens".
 */
export function makeEntryDetailRoutes<Child, Tap = never, Branch = never>(
  config: EntryDetailConfig<Child, Tap, Branch>,
) {
  const PATCH = withApiContext<{ id: string; entryId: string }>(
    policies.session,
    async ({ request, ctx, params }) => {
      const submissionId = parseId(params.id);
      const entryId = parseId(params.entryId);
      if (!submissionId) return notFound("Submission");
      if (!entryId) return notFound(config.notFoundLabel);

      const entry = await loadDetailEntry(config.entryType, submissionId, entryId);
      if (!entry) return notFound(config.notFoundLabel);
      if (!canAccessSubmission(ctx, entry.submission)) return forbidden();

      const parsed = config.patchSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return zodError(parsed);
      const { patches } = parsed.data;

      const fullCurrent = await config.snapshotCurrent(prisma, entryId);
      const conflicts = detectConflicts(patches, fullCurrent);
      if (conflicts.length > 0) return fieldConflictResponse(conflicts, fullCurrent);

      const bucketed = splitPatchesByBucket(patches, config.childBucket);
      const base = bucketed.base ? (applyPatches(bucketed.base) as BasePatchFields) : undefined;
      const child = bucketed.child ? (applyPatches(bucketed.child) as Partial<Child>) : undefined;
      const taps = config.hasTaps && bucketed.taps ? (bucketed.taps.to as Tap[]) : undefined;
      const branches =
        config.hasBranches && bucketed.branches ? (bucketed.branches.to as Branch[]) : undefined;

      const before = await config.read(prisma, entryId);
      const eventContext = await currentContext(ctx, request);

      let updated: unknown;
      try {
        updated = await prisma.$transaction(async (tx) => {
          await config.applyUpdate(tx, {
            entryId,
            submissionId,
            projectId: entry.projectId,
            base,
            child,
            taps,
            branches,
          });
          const after = await config.read(tx, entryId);
          await recordEvent({
            client: tx,
            action: EventAction.submission_entry_updated,
            target: { type: EventTargetType.submission_entry, id: entryId },
            payload: { before, after },
            ...eventContext,
          });
          return after;
        });
      } catch (err) {
        if (err instanceof RecordEventError) throw err;
        return badRequest(err instanceof Error ? err.message : String(err));
      }

      notifySubmissionChange(submissionId);
      return respond(READ_SCHEMA_BY_ENTRY_TYPE[config.entryType], updated);
    },
  );

  const DELETE = withApiContext<{ id: string; entryId: string }>(
    config.allowServiceToken ? policies.authenticated : policies.session,
    async ({ request, ctx, params }) => {
      const submissionId = parseId(params.id);
      const entryId = parseId(params.entryId);
      if (!submissionId) return notFound("Submission");
      if (!entryId) return notFound(config.notFoundLabel);

      const entry = await loadDetailEntry(config.entryType, submissionId, entryId);
      if (!entry) return notFound(config.notFoundLabel);
      if (!canAccessSubmission(ctx, entry.submission)) return forbidden();

      // Snapshot before delete — the deletion event's payload is the only
      // surviving record (Event has no FK back to the entry).
      const before = await config.read(prisma, entryId);
      const eventContext = await currentContext(ctx, request);
      await prisma.$transaction(async (tx) => {
        await recordEvent({
          client: tx,
          action: EventAction.submission_entry_deleted,
          target: { type: EventTargetType.submission_entry, id: entryId },
          payload: { before },
          ...eventContext,
        });
        await tx.submissionEntry.delete({ where: { id: entryId } });
      });

      notifySubmissionChange(submissionId);
      // 204 No Content: the entry is gone and there's no body to return
      // (api-conventions.md § status codes). Every typed-entry DELETE routes
      // through this factory, so this is the single source of the shape.
      return new Response(null, { status: 204 });
    },
  );

  return { PATCH, DELETE };
}
