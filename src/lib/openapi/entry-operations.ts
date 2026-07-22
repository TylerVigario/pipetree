/**
 * Programmatic OpenAPI generation for the typed-entry HTTP surface (Phase B
 * B2). The 20 entry types each expose three verbs through the
 * `makeEntryCollectionRoute` / `makeEntryDetailRoutes` factory
 * (`src/lib/api/entry-routes.ts`):
 *
 *   POST   /api/submissions/{id}/<slug>            create
 *   PATCH  /api/submissions/{id}/<slug>/{entryId}  field-level patch
 *   DELETE /api/submissions/{id}/<slug>/{entryId}  hard-delete (204)
 *
 * Rather than hand-author 60 operations + 60 component schemas, we drive them
 * from one registry row per type. Request bodies come from the per-type
 * create/patch zod schemas; responses come from `READ_SCHEMA_BY_ENTRY_TYPE`
 * — the same schema the factory feeds to `respond`, so the documented shape
 * is the wire shape.
 *
 * Spec: docs/entry/entry-api-surface.md.
 */

import { z } from "zod";
import { EntryType } from "@/lib/enum-metadata";
import { READ_SCHEMA_BY_ENTRY_TYPE } from "@/lib/submissions/entries/read-schemas";
import { json, ref, errRef, jsonContent, session, sessionOrBearer, pathParam } from "./builders";

import {
  mainlineInspectionCreateSchema,
  mainlineInspectionPatchSchema,
} from "@/lib/submissions/entries/mainline-inspection";
import {
  lateralInspectionCreateSchema,
  lateralInspectionPatchSchema,
} from "@/lib/submissions/entries/lateral-inspection";
import {
  branchInspectionCreateSchema,
  branchInspectionPatchSchema,
} from "@/lib/submissions/entries/branch-inspection";
import {
  customerAccessCreateSchema,
  customerAccessPatchSchema,
} from "@/lib/submissions/entries/customer-access";
import {
  mainlineJettingRequestCreateSchema,
  mainlineJettingRequestPatchSchema,
} from "@/lib/submissions/entries/mainline-jetting-request";
import {
  lateralJettingRequestCreateSchema,
  lateralJettingRequestPatchSchema,
} from "@/lib/submissions/entries/lateral-jetting-request";
import {
  branchJettingRequestCreateSchema,
  branchJettingRequestPatchSchema,
} from "@/lib/submissions/entries/branch-jetting-request";
import {
  mainlineJettingCreateSchema,
  mainlineJettingPatchSchema,
} from "@/lib/submissions/entries/mainline-jetting";
import {
  lateralJettingCreateSchema,
  lateralJettingPatchSchema,
} from "@/lib/submissions/entries/lateral-jetting";
import {
  branchJettingCreateSchema,
  branchJettingPatchSchema,
} from "@/lib/submissions/entries/branch-jetting";
import {
  lateralCleaningCreateSchema,
  lateralCleaningPatchSchema,
} from "@/lib/submissions/entries/lateral-cleaning";
import {
  branchCleaningCreateSchema,
  branchCleaningPatchSchema,
} from "@/lib/submissions/entries/branch-cleaning";
import {
  lateralCleanoutRequestCreateSchema,
  lateralCleanoutRequestPatchSchema,
} from "@/lib/submissions/entries/lateral-cleanout-request";
import {
  branchCleanoutRequestCreateSchema,
  branchCleanoutRequestPatchSchema,
} from "@/lib/submissions/entries/branch-cleanout-request";
import {
  lateralCleanoutInstallCreateSchema,
  lateralCleanoutInstallPatchSchema,
} from "@/lib/submissions/entries/lateral-cleanout-install";
import {
  branchCleanoutInstallCreateSchema,
  branchCleanoutInstallPatchSchema,
} from "@/lib/submissions/entries/branch-cleanout-install";
import {
  trafficControlRequestCreateSchema,
  trafficControlRequestPatchSchema,
} from "@/lib/submissions/entries/traffic-control-request";
import {
  repairRequestCreateSchema,
  repairRequestPatchSchema,
} from "@/lib/submissions/entries/repair-request";
import { noteCreateSchema, notePatchSchema } from "@/lib/submissions/entries/note";
import {
  addressNoteCreateSchema,
  addressNotePatchSchema,
} from "@/lib/submissions/entries/address-note";

interface EntryRow {
  entryType: EntryType;
  /** Route path segment (plural), e.g. "mainline-inspections". */
  slug: string;
  createSchema: z.ZodType;
  patchSchema: z.ZodType;
}

/**
 * The three inspection endpoints accept service-token auth on POST/DELETE (the
 * truck workstation companion ingests inspections) — `allowServiceToken: true`
 * in their descriptors, which the factory maps to `policies.authenticated`.
 * Per the security convention (builders.ts), those advertise bearer; every
 * action entry is session-only.
 */
const TOKEN_INGEST_TYPES = new Set<EntryType>([
  EntryType.mainline_inspection,
  EntryType.lateral_inspection,
  EntryType.branch_inspection,
]);

const ENTRY_ROWS: EntryRow[] = [
  {
    entryType: EntryType.mainline_inspection,
    slug: "mainline-inspections",
    createSchema: mainlineInspectionCreateSchema,
    patchSchema: mainlineInspectionPatchSchema,
  },
  {
    entryType: EntryType.lateral_inspection,
    slug: "lateral-inspections",
    createSchema: lateralInspectionCreateSchema,
    patchSchema: lateralInspectionPatchSchema,
  },
  {
    entryType: EntryType.branch_inspection,
    slug: "branch-inspections",
    createSchema: branchInspectionCreateSchema,
    patchSchema: branchInspectionPatchSchema,
  },
  {
    entryType: EntryType.customer_access,
    slug: "customer-accesses",
    createSchema: customerAccessCreateSchema,
    patchSchema: customerAccessPatchSchema,
  },
  {
    entryType: EntryType.mainline_jetting_request,
    slug: "mainline-jetting-requests",
    createSchema: mainlineJettingRequestCreateSchema,
    patchSchema: mainlineJettingRequestPatchSchema,
  },
  {
    entryType: EntryType.lateral_jetting_request,
    slug: "lateral-jetting-requests",
    createSchema: lateralJettingRequestCreateSchema,
    patchSchema: lateralJettingRequestPatchSchema,
  },
  {
    entryType: EntryType.branch_jetting_request,
    slug: "branch-jetting-requests",
    createSchema: branchJettingRequestCreateSchema,
    patchSchema: branchJettingRequestPatchSchema,
  },
  {
    entryType: EntryType.mainline_jetting,
    slug: "mainline-jettings",
    createSchema: mainlineJettingCreateSchema,
    patchSchema: mainlineJettingPatchSchema,
  },
  {
    entryType: EntryType.lateral_jetting,
    slug: "lateral-jettings",
    createSchema: lateralJettingCreateSchema,
    patchSchema: lateralJettingPatchSchema,
  },
  {
    entryType: EntryType.branch_jetting,
    slug: "branch-jettings",
    createSchema: branchJettingCreateSchema,
    patchSchema: branchJettingPatchSchema,
  },
  {
    entryType: EntryType.lateral_cleaning,
    slug: "lateral-cleanings",
    createSchema: lateralCleaningCreateSchema,
    patchSchema: lateralCleaningPatchSchema,
  },
  {
    entryType: EntryType.branch_cleaning,
    slug: "branch-cleanings",
    createSchema: branchCleaningCreateSchema,
    patchSchema: branchCleaningPatchSchema,
  },
  {
    entryType: EntryType.lateral_cleanout_request,
    slug: "lateral-cleanout-requests",
    createSchema: lateralCleanoutRequestCreateSchema,
    patchSchema: lateralCleanoutRequestPatchSchema,
  },
  {
    entryType: EntryType.branch_cleanout_request,
    slug: "branch-cleanout-requests",
    createSchema: branchCleanoutRequestCreateSchema,
    patchSchema: branchCleanoutRequestPatchSchema,
  },
  {
    entryType: EntryType.lateral_cleanout_install,
    slug: "lateral-cleanout-installs",
    createSchema: lateralCleanoutInstallCreateSchema,
    patchSchema: lateralCleanoutInstallPatchSchema,
  },
  {
    entryType: EntryType.branch_cleanout_install,
    slug: "branch-cleanout-installs",
    createSchema: branchCleanoutInstallCreateSchema,
    patchSchema: branchCleanoutInstallPatchSchema,
  },
  {
    entryType: EntryType.traffic_control_request,
    slug: "traffic-control-requests",
    createSchema: trafficControlRequestCreateSchema,
    patchSchema: trafficControlRequestPatchSchema,
  },
  {
    entryType: EntryType.repair_request,
    slug: "repair-requests",
    createSchema: repairRequestCreateSchema,
    patchSchema: repairRequestPatchSchema,
  },
  {
    entryType: EntryType.note,
    slug: "notes",
    createSchema: noteCreateSchema,
    patchSchema: notePatchSchema,
  },
  {
    entryType: EntryType.address_note,
    slug: "address-notes",
    createSchema: addressNoteCreateSchema,
    patchSchema: addressNotePatchSchema,
  },
];

// Guard: the registry must cover every EntryType exactly once. A new entry
// type without a row here trips this at module load (and the unit test).
const ENUM_TYPES = Object.values(EntryType);
if (ENTRY_ROWS.length !== ENUM_TYPES.length) {
  throw new Error(
    `entry-operations registry is out of sync with EntryType: ${ENTRY_ROWS.length} rows, ${ENUM_TYPES.length} enum values`,
  );
}

/** "mainline_inspection" → "MainlineInspection" (component-name prefix). */
const pascal = (entryType: string) =>
  entryType
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");

/** "mainline_inspection" → "mainline inspection" (prose label). */
const label = (entryType: string) => entryType.replace(/_/g, " ");

const idParam = pathParam("id");
const entryIdParam = pathParam("entryId");

export const entrySchemaComponents: Record<string, unknown> = {};
export const entryPaths: Record<string, Record<string, unknown>> = {};

for (const row of ENTRY_ROWS) {
  const P = pascal(row.entryType);
  const L = label(row.entryType);
  const tokenable = TOKEN_INGEST_TYPES.has(row.entryType);

  const createName = `${P}Create`;
  const patchName = `${P}Patch`;
  const entryName = `${P}Entry`;

  entrySchemaComponents[createName] = json(row.createSchema);
  entrySchemaComponents[patchName] = json(row.patchSchema);
  entrySchemaComponents[entryName] = json(READ_SCHEMA_BY_ENTRY_TYPE[row.entryType]);

  entryPaths[`/api/submissions/{id}/${row.slug}`] = {
    post: {
      tags: ["Entries"],
      summary: `Create a ${L}`,
      description: `Typed create for ${L} entries; finalizes a draft when \`fromDraftId\` is set.`,
      // POST gates on the factory's policy: authenticated (session|bearer) for
      // the inspection ingest types, session-only for action entries.
      security: tokenable ? sessionOrBearer : session,
      parameters: [idParam],
      requestBody: { required: true, ...jsonContent(ref(createName)) },
      responses: {
        201: { description: `Created ${L}`, ...jsonContent(ref(entryName)) },
        400: errRef("BadRequest"),
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
        404: { description: "Submission not found" },
        // Every typed-entry POST can finalize a draft via `fromDraftId`, so
        // every one can hit the already-finalized 410 (entry-routes.ts).
        410: errRef("DraftGone"),
      },
    },
  };

  entryPaths[`/api/submissions/{id}/${row.slug}/{entryId}`] = {
    patch: {
      tags: ["Entries"],
      summary: `Update a ${L}`,
      description:
        "Field-level optimistic-locked patch (docs/entry/multi-device-editing.md). " +
        "Always session-only; owner, collaborator, or PM+.",
      security: session,
      parameters: [idParam, entryIdParam],
      requestBody: { required: true, ...jsonContent(ref(patchName)) },
      responses: {
        200: { description: `Updated ${L}`, ...jsonContent(ref(entryName)) },
        400: errRef("BadRequest"),
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
        404: errRef("NotFound"),
        409: errRef("FieldConflict"),
      },
    },
    delete: {
      tags: ["Entries"],
      summary: `Delete a ${L}`,
      description: "Hard-delete; the pre-delete snapshot is preserved in the audit event.",
      security: tokenable ? sessionOrBearer : session,
      parameters: [idParam, entryIdParam],
      responses: {
        204: { description: `${L} deleted (no content)` },
        400: errRef("BadRequest"),
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
        404: errRef("NotFound"),
      },
    },
  };
}
