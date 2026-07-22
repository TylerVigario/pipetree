---
implementedBy:
  - src/lib/attachments/save-attachment.ts
  - src/app/api/attachments/
  - src/lib/enum-metadata.ts
  - src/lib/files/pdf-metadata.ts
  - src/lib/submissions/photo-requirements.ts
stability: current
---

# Attachments

Unified contract for every uploaded file in the system, regardless of whether it's attached to a submission, an entry, or an in-progress draft. Companion to [`file-storage.md`](file-storage.md) (on-disk paths, variants, serving) and [`entry/photo-capture.md`](../entry/photo-capture.md) (client-side capture-metadata collection).

## Goal

Today there are two parallel attachment systems:

- **Per-entry**: rich capture metadata, slot system with per-entry-type requirements, image-only.
- **Per-submission**: hardcoded category set (Map / JSA / Documents), no metadata, mixed image + PDF.

Both share the same operator (camera + browse), the same viewer (`MediaViewer`), the same on-disk storage contract, and the same authorization story. Splitting them into separate tables, lookup taxonomies, upload endpoints, and UI components forces every cross-cutting change to land twice and drift in the meantime. The target state is one shape.

## Storage — `Attachment` + per-kind metadata sidecars

The common table holds the fields every attachment needs (scope, file, category). Kind-specific metadata lives in 1:1 sidecar tables keyed by `attachmentId`. **Absence of a sidecar row means "not applicable" — null inside a sidecar means "applicable but not collected".** That distinction is structurally lost when every column lives on one wide table; with sidecars it's free.

Every attachment carries a non-null `category`. Catch-all uploads target the `other_entry` / `other_submission` enum values — "Other" is a category like any other, not a NULL-as-value escape hatch.

```prisma
model Attachment {
  id           Int @id @default(autoincrement())
  submissionId Int                   // always set (lifecycle root)
  entryId      Int?                  // set for finalized per-entry attachments
  draftId      Int?                  // set for in-progress draft attachments
  category     AttachmentCategory    // Postgres enum (see enum-metadata.ts)
  filePath     String                // relative to STORAGE_PATH
  fileName     String                // operator-visible original name
  fileSize     Int
  fileType     FileType              // Postgres enum: image | pdf | video
  caption      String?
  createdAt    DateTime @default(now())
  deletedAt    DateTime?            // soft-delete; reads filter `IS NULL`

  submission Submission       @relation(fields: [submissionId], references: [id], onDelete: Cascade)
  entry      SubmissionEntry? @relation(fields: [entryId],      references: [id], onDelete: Cascade)
  draft      DraftEntry?      @relation(fields: [draftId],      references: [id], onDelete: Cascade)

  imageMetadata ImageMetadata?
  pdfMetadata   PdfMetadata?
  videoMetadata VideoMetadata?

  @@index([submissionId])
  @@index([entryId, createdAt])
  @@index([draftId, createdAt])
  @@index([category])
  @@index([submissionId, deletedAt])  // delta-endpoint cursor
}

model ImageMetadata {
  attachmentId    Int      @id
  capturedAt      DateTime              // chain-of-custody — every image upload sets this
  captureSource   String                // "camera" | "library"
  latitude        Float?
  longitude       Float?
  gpsAccuracy     Float?
  heading         Float?
  headingAccuracy Float?
  pitch           Float?
  orientation     String?

  attachment Attachment @relation(fields: [attachmentId], references: [id], onDelete: Cascade)
}

model PdfMetadata {
  attachmentId Int      @id
  pageCount    Int                       // every PDF has one
  title        String?
  author       String?
  // XMP geotag, when present in the document.
  latitude     Float?
  longitude    Float?

  attachment Attachment @relation(fields: [attachmentId], references: [id], onDelete: Cascade)
}

model VideoMetadata {
  attachmentId Int      @id
  durationMs   Int                       // every video has one
  width        Int
  height       Int
  codec        String?
  // Container-level capture, when present (e.g. iPhone QuickTime tags).
  capturedAt   DateTime?
  latitude     Float?
  longitude    Float?

  attachment Attachment @relation(fields: [attachmentId], references: [id], onDelete: Cascade)
}
```

**Scope discriminators on `Attachment`.** Exactly one of these patterns holds per row:

| Pattern              | submissionId | entryId | draftId |
| -------------------- | :----------: | :-----: | :-----: |
| Submission-scoped    |      ✓       |    ✗    |    ✗    |
| Entry-scoped (live)  |      ✓       |    ✓    |    ✗    |
| Entry-scoped (draft) |      ✓       |    ✗    |    ✓    |

`submissionId` is always set so authorization, deletion cascade, and "all files for this submission" queries work uniformly without joining through entry or draft.

Finalize moves a draft attachment from `(submissionId, draftId)` to `(submissionId, entryId)` via a column update. Files stay at their draft path on disk; `filePath` remains authoritative. Sidecars are unaffected.

**Sidecar invariants** are enforced at write time, not by DB constraint:

- An `Attachment` with `fileType = image` MUST have an `ImageMetadata` row.
- An `Attachment` with `fileType = pdf` MUST have a `PdfMetadata` row.
- An `Attachment` with `fileType = video` MUST have a `VideoMetadata` row.

The upload pipeline creates the attachment + sidecar in one `prisma.$transaction`. The application invariant means consumers can `LEFT JOIN` the sidecar and trust that an absent row means the file kind doesn't have one (today: never; reserved for future kinds that might not have sidecars at all).

## Categories — `AttachmentCategory` enum + policy maps

```prisma
enum AttachmentCategory {
  // Submission scope
  map
  jsa
  document
  other_submission
  // Entry scope
  usa_marks
  proposed_location
  install_before
  install_after
  access_point
  before_work
  after_work
  property_marks
  damaged_equipment
  traffic_location
  other_entry
}
```

Everything category-shaped is a closed dev-controlled set. The enum lives in the schema; behavioral + policy metadata lives in [`src/lib/enum-metadata.ts`](../../src/lib/enum-metadata.ts):

| Map | Shape | Purpose |
|---|---|---|
| `AttachmentCategoryMeta` | `Record<AttachmentCategory, { label, description, scope }>` | Display label, description (in the picker), and scope (`"submission"` vs `"entry"`). |
| `AttachmentCategoryAllowedFileTypes` | `Record<AttachmentCategory, readonly FileType[]>` | Which `FileType` enum values a category accepts. Server validates uploaded MIME against this set; client derives the file-input `accept` string from the same source. |
| `SubmissionAttachmentRequirements` | `readonly AttachmentRequirement[]` | Submission-scope required-minimum list. Currently `[{ category: map, required: true, minCount: 1 }]`. |
| `EntryAttachmentRequirements` | `Record<EntryType, readonly AttachmentRequirement[]>` | Per-entry-type required-minimum list. Every entry type carries an `other_entry` slot (minCount 0) so the operator can attach free-form context photos. |

The `satisfies Record<EnumName, ...>` clause on every map is the load-bearing guarantee: the type checker rejects any enum value that's missing or any stray key — adding a new `EntryType` value, for example, forces a corresponding entry in `EntryAttachmentRequirements`.

Three things this enables:

1. Submission categories (Map / JSA / Documents) carry `scope: "submission"` in `AttachmentCategoryMeta`. Map's requirement lives in `SubmissionAttachmentRequirements`.
2. Entry categories (USA marks, before pipe, etc.) carry `scope: "entry"` and have per-entry-type requirement lists in `EntryAttachmentRequirements`.
3. Allowed file types per category is a first-class fact in `AttachmentCategoryAllowedFileTypes`. Every shipped category currently allows image + pdf — operators on a damage-equipment slot can drop a PDF report without pushing it to submission scope as a workaround. Future inspection-footage will allow `video` by adding it to the list, no schema change.

Server enforces the allowed-type set on upload; client filters the file picker `accept` string from the same source. The "Map category 404'd a PDF served as an image variant" failure mode goes away because the category's allowed-types set forbids it from happening upstream.

`FileType` is a Postgres enum (see [`src/lib/enum-metadata.ts`](../../src/lib/enum-metadata.ts)) with `image`, `pdf`, and `video` defined from day one even though video upload itself is deferred — a future "Inspection footage" category just adds `FileType.video` to its `AttachmentCategoryAllowedFileTypes` list, no schema migration. Adding the upload pipeline for video later is purely additive: a new MIME branch, a new sidecar probe, and `MediaViewer`'s existing `VideoSlide` already renders.

**"Other" as a real category.** `other_entry` (scope=entry) and `other_submission` (scope=submission) are first-class enum values. Free-form uploads target them explicitly; the client picks them from the same category list like any typed row. No NULL-as-value, no fallback computation, no special UI branch — just a category that happens to be named "Other."

## Metadata by kind

Each file kind owns its own sidecar with the fields that are meaningful to it. The client and server only collect what the kind supports — there's no "fill all the columns" pressure that comes from a shared wide table.

**Image** (`ImageMetadata`). Same field set as today's [`entry/photo-capture.md`](../entry/photo-capture.md), promoted to apply to every scope. The client collector (`collectCaptureMetadata`) runs unconditionally on every image upload regardless of scope — a Map photographed on site carries the same lat/lng/heading as a USA-marks entry photo. `capturedAt` and `captureSource` are NOT NULL because every image upload has both.

**PDF** (`PdfMetadata`). Server reads page count, title, and author during upload via `pdf-lib` (pure JS, no native deps, no browser globals). XMP geotag extraction is deferred — pdf-lib surfaces catalog entries but not XMP directly; lat/lng come back null today. `pageCount` is NOT NULL because every PDF has one; the rest are nullable because they depend on the document. pdf-lib replaced an earlier pdfjs-dist attempt that crashed at module load on Node (DOMMatrix at top-level scope); pdfjs-dist is a viewer library and lives only on the client via react-pdf.

**Video** (`VideoMetadata`). Server reads duration, dimensions, and container-level capture metadata (iPhone QuickTime tags carry GPS + timestamp on iOS-recorded videos) during upload. `durationMs`, `width`, `height` are NOT NULL.

**Reading.** Consumers join the sidecar they need:

```ts
prisma.attachment.findMany({
  where: { submissionId },
  include: { imageMetadata: true, pdfMetadata: true },
});
```

A list view that just needs filenames + thumbnails skips the includes entirely. The viewer chip overlay includes only the sidecar matching the current item's kind.

**Absence is information.** Distinct states the schema can now represent:

| Attachment row state                   | Meaning                              |
| -------------------------------------- | ------------------------------------ |
| No matching sidecar row                | Kind has no metadata table (future)  |
| Sidecar present, all nullable null     | Permission denied / device unsupported |
| Sidecar present, fields populated      | Collected at upload time             |

## API surface

Every attachment-shaped operation lives under `/api/attachments` — including byte-serving. There is no separate `/api/files` namespace: the on-disk `filePath` is an internal detail and never appears in a URL. Upload is the resumable chunk protocol owned by [`resumable-uploads.md`](resumable-uploads.md); listing + byte-serving + soft-delete + the persistent-row contract live in this spec.

| Route                                                | Method | Purpose                                            |
| ---------------------------------------------------- | ------ | -------------------------------------------------- |
| `/api/attachments/init`                              | POST   | Begin an upload session — declares scope + category, returns `uploadId` |
| `/api/attachments/sessions/{uploadId}/{n}`           | PUT    | Upload chunk `n` (idempotent on chunk index)        |
| `/api/attachments/sessions/{uploadId}/complete`      | POST   | Finalize the session into an `Attachment` row + sidecar |
| `/api/attachments/sessions/{uploadId}`               | GET    | Session status (received chunks, expiry)            |
| `/api/attachments/sessions/{uploadId}`               | DELETE | Cancel session, GC staging chunks                   |
| `/api/attachments?submissionId=N`                    | GET    | List submission-scoped attachments                  |
| `/api/attachments?entryId=N`                         | GET    | List attachments on a finalized entry               |
| `/api/attachments/{id}?variant=opt\|thumb`           | GET    | Serve file bytes (see [`file-storage.md`](file-storage.md)) — `variant` required for images, rejected for non-images |
| `/api/attachments/{id}`                              | DELETE | Soft-delete a persisted attachment (any scope)      |

## Upload contract

Uploads use the resumable chunk protocol described in [`resumable-uploads.md`](resumable-uploads.md). The `init` step declares `{ scope, category, fileName, fileSize, fileType, ... }`; chunks are streamed; `complete` writes the `Attachment` row + sidecar applying the following rules:

1. Scope/category compatibility: `AttachmentCategoryMeta[category].scope` is `submission | entry`. A submission-scoped category requires an upload session with `submission` scope; an entry-scoped category requires an upload session with `entry` OR `draft` scope (draft is treated as entry context for category compatibility).
2. File MIME against the category's `AttachmentCategoryAllowedFileTypes` entry.
3. HEIC/HEIF normalization runs for any image upload regardless of scope.
4. Image variant generation (`_opt`, `_thumb`) runs for any image upload regardless of scope. The originals-rejection rule in [`file-storage.md`](file-storage.md) applies uniformly.
5. **Sidecar derivation** by file kind:
   - Image: `ImageMetadata` row from upload metadata. `capturedAt` + `captureSource` are required at init time, so the sidecar is always created for image uploads.
   - PDF: `PdfMetadata` row from `pdf-lib` document inspection (`pageCount`, title, author). **Best-effort**: probe failures are logged but non-fatal — the `Attachment` row is created without a sidecar so a corrupt PDF still uploads. Absence of a `PdfMetadata` row on a PDF attachment is the "probe failed" signal (see the sidecar-state table above).
   - Video: `VideoMetadata` row from container probe (duration, dimensions, container tags). Deferred — no uploads today.
6. `Attachment` + sidecar commit together in a single transaction; failure of either rolls back the other. **Exception**: the PDF sidecar's best-effort handling (step 5) — a probe failure skips the sidecar write entirely and the Attachment row commits alone.

## UI — two components sharing the data layer

Shipped state is two client components with different UX shapes, both consuming the unified Attachment data model:

- **`attachments-step.tsx`** — the submission editor's attachments tab. Inline cards per category (Map / JSA / Additional Documents / Other), files listed below each, camera + browse split buttons per category. Takes `scope = submission`.
- **`entry-attachments.tsx`** — per-entry pill in the entry list. One button per entry row (red/green/neutral by required-slot satisfaction); tapping opens a modal with the entry type's applicable categories as rows. Takes `scope = entry | draft`.

Both consume the shared `useAttachmentSlot` hook from `use-attachment-slot.ts` for the upload mechanics — the hook owns target → editor-store-scope mapping, queue interaction, completion dispatch, in-flight surfacing, and the delete round-trip. Both call `collectCaptureMetadata` for image uploads (skipped for non-image MIME), both prime permissions on the camera-button click, both route thumbnail clicks into `MediaViewer`, and both feed uploads through the resumable protocol described in [`resumable-uploads.md`](resumable-uploads.md). The UX split is intentional — the editor's attachments step is a deliberate "upload the canonical submission documents" flow while the entry pill is a compact inline affordance that needs to disappear into the entry list.

The data-layer unification (Attachment table, category lookup, upload routes, save-attachment helper, MediaViewer) PLUS the upload-mechanics hook (`useAttachmentSlot`) carry the "one shape" goal; the UI component layer is split per affordance because unifying the two layouts would force one UX to compromise.

The `MediaViewer` integration is shared — it renders image + PDF + (future) video uniformly with metadata chips per kind.

## Path layout

Every attachment is stored under its owning submission's subtree with the category code as the final segment:

```text
submissions/{submissionId}/{categoryCode}/         ← submission-scoped
submissions/{submissionId}/entries/{entryId}/{categoryCode}/  ← entry-scoped (live)
submissions/{submissionId}/drafts/{draftId}/{categoryCode}/   ← entry-scoped (draft)
```

Collapsing everything under `submissions/{id}/` makes "all files for this submission" a single subtree (`rm -rf submissions/{id}/`) and matches the table's `submissionId`-required invariant.

Variant generation, the served-only-as-`_opt` rule, and the authorization story in [`file-storage.md`](file-storage.md) are unchanged.
