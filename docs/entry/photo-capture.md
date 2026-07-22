---
implementedBy:
  - src/app/(dashboard)/submissions/[id]/entry-attachments.tsx
  - src/app/(dashboard)/submissions/[id]/use-attachment-slot.ts
  - src/lib/attachments/save-attachment.ts
  - src/lib/photo-capture/collect-metadata.ts
  - src/lib/files/photo-metadata.ts
  - src/components/ui/photo-metadata-chips.tsx
stability: current
---

# Photo Capture

Client-side capture-metadata collection for image uploads. Companion to [`../platform/attachments.md`](../platform/attachments.md) (unified upload contract, scopes, endpoints) and [`../platform/file-storage.md`](../platform/file-storage.md) (on-disk layout + serving). This file owns the per-field capture rules and the client-side collector; the attachment endpoints and their FormData shape are in the attachments spec.

## Upload contract

One photo at a time via XHR with FormData. Endpoints and the base FormData shape are defined in [`../platform/attachments.md`](../platform/attachments.md) "Upload contract" — this file adds the image-specific capture fields that ride alongside when the file is an image.

| Field | Required | Type | Notes |
| --- | --- | --- | --- |
| `file` | Yes | Blob | Image (JPEG, PNG, WebP, HEIC/HEIF) |
| `category` | Yes | String | `AttachmentCategory` enum value. Free-form uploads pass `other_entry` explicitly |
| `caption` | No | String | Max 500 chars |

Both the entry-scope and draft-scope endpoints return HTTP 201 with the created `Attachment` + `ImageMetadata` sidecar.

### Limits

No application-level size or count limits. The operator knows what documentation the job needs — the system gets out of the way.

- **MIME validation** — images only (JPEG, PNG, WebP, HEIC/HEIF). Rejects non-image uploads.
- **Proxy body-size limit** — `proxyClientMaxBodySize: 100mb` in the Next.js config. The infrastructure-level ceiling. A field operator is never uploading 100 MB photos.
- **No per-file size cap, no per-entry count cap.** These were removed because they created friction without addressing a real threat model on an internal tool with trusted operators.

### Image processing (blocking, at upload time)

1. **HEIC/HEIF → JPEG**: decoded via libheif-js, encoded via sharp at 95% quality. Transparent to the operator — they shoot in whatever format; the server normalizes.
2. **Variant generation**: three files written to disk per upload, sharing the same UUID stem:
   - Original (`<uuid>.jpg`) — untouched, retained for regeneration
   - Optimized (`<uuid>_opt.jpg`) — 3072px longest edge, 90% JPEG
   - Thumbnail (`<uuid>_thumb.jpg`) — 256px longest edge, 70% JPEG
3. **Graceful degradation**: if variant generation fails, the upload still succeeds with the original preserved. Missing variants can be regenerated offline.

### Filename convention

Each upload's filename is a UUID stem (generated via `crypto.randomUUID()` in [`save-attachment.ts`](../../src/lib/attachments/save-attachment.ts)) — collision-free under concurrent writes to the same (scope, category) bucket. Render order is `createdAt` within each category group; there's no separate `sortOrder` column (attachments aren't drag-reorderable). Path structure per [`file-storage.md`](../platform/file-storage.md).

## Capture metadata

Six (plus three optional) pieces of context captured at photo-capture time and stored alongside the file. Lets PMs verify what the photo represents — is this the manhole the inspection refers to? was it taken on site or imported from a phone library days later? — without having to ask the operator.

### Fields

| Field | Source | Required | Notes |
| --- | --- | --- | --- |
| `latitude` / `longitude` | Client (Geolocation API) | If permission granted | Decimal degrees. Nullable if denied or unavailable. |
| `gpsAccuracy` | Client (Geolocation API) | When lat/lng set | Meters. Nullable when lat/lng is null. |
| `heading` | Client (DeviceOrientation / Geolocation) | If permission granted + device supports | Degrees clockwise from true north (0=N, 90=E). Nullable. |
| `headingAccuracy` | Client | When heading set | Degrees of confidence ± . Nullable when heading is null. |
| `pitch` | Client (DeviceOrientation API) | Optional | Degrees from horizontal (positive = looking up, negative = looking down). Nullable. |
| `orientation` | Client (Screen Orientation API) | Always when supported | One of `portrait-primary`, `portrait-secondary`, `landscape-primary`, `landscape-secondary`. Captured via `screen.orientation.type` **independent of any orientation-lock setting** — a portrait photo taken on a locked-landscape phone still records `portrait-primary`. |
| `capturedAt` | Client | Always | ISO 8601 timestamp at capture (not upload). For library imports, EXIF `DateTimeOriginal` where available, else the file's last-modified time. |
| `captureSource` | Client | Always | `camera` (live capture via `<input capture>`) or `library` (gallery import). Disambiguates on-site evidence from after-the-fact uploads. |

`captureSource` and `capturedAt` are the chain-of-custody fields. A `camera`-sourced photo with a `capturedAt` matching the inspection's submission date is structurally different evidence from a `library`-sourced photo timestamped three days earlier; PMs should be able to see this at a glance.

### Wire shape

All metadata rides along the FormData upload as additional fields. The server validates types and persists to the `ImageMetadata` sidecar (1:1 to `Attachment`). Fields are independent — denial of one (e.g., user blocks geolocation) doesn't prevent capture of the others. Missing fields land as `null` in the sidecar.

```text
file:            Blob
category:        AttachmentCategory          // enum value, always present
caption:         string | null
latitude:        number | null
longitude:       number | null
gpsAccuracy:     number | null
heading:         number | null
headingAccuracy: number | null
pitch:           number | null
orientation:     string | null
capturedAt:      string                      // ISO 8601, always present
captureSource:   "camera" | "library"        // always present
```

### Storage

Image-kind metadata lives in the `ImageMetadata` sidecar (1:1 to `Attachment`), not on the attachment row itself. Per [`../platform/attachments.md`](../platform/attachments.md) "Metadata by kind":

| Column | Type | Notes |
| --- | --- | --- |
| `attachmentId` | int PK | FK to Attachment; 1:1 |
| `capturedAt` | timestamp NOT NULL | |
| `captureSource` | text NOT NULL | `camera` or `library` |
| `latitude` | float NULL | |
| `longitude` | float NULL | |
| `gpsAccuracy` | float NULL | meters |
| `heading` | float NULL | degrees clockwise from N |
| `headingAccuracy` | float NULL | degrees |
| `pitch` | float NULL | degrees from horizontal |
| `orientation` | text NULL | `screen.orientation.type` value |

When `captureSource` cannot be determined (bulk imports, etc.), default to `library` — conservative: it doesn't retroactively claim on-site capture.

### Client-collected vs server-derived

All capture metadata is **client-collected** at photo-capture time, before the upload starts. This is intentional:

- The browser is the only place these signals exist (Geolocation, DeviceOrientation, Screen Orientation APIs are browser-only).
- Server-side EXIF parsing is a fallback for `capturedAt` on library imports but not the primary source — operators can strip EXIF, and on iOS, gallery exports often have geo data stripped automatically.
- This means the wire payload is the source of truth. The server validates types but doesn't second-guess the values.

The trade-off: an operator with privileged client-side access could spoof these fields. Acceptable on an internal tool with trusted operators where the audit log captures who uploaded each photo. If the threat model ever shifts, server-side EXIF cross-checking can be layered on without changing the wire shape.

### Permission failure modes

The metadata-collection surface is explicitly degradable. Each capture attempt should:

1. Try to resolve geolocation, heading, orientation, etc. independently.
2. Persist whichever pieces succeeded; null the rest.
3. **Never block the upload** — a photo with no metadata is still a useful photo.

If the operator has permanently denied a permission, the client should not re-prompt on every capture. The browser handles this via the permissions UI; the form should surface "GPS denied — enable in browser settings" once per session as a status hint, not a blocking modal.

### PM-facing display

The entry detail / photo viewer surfaces the metadata as small chips below each photo:

- **Lat/lng + accuracy** → linked map pin (Google Maps URL); chip color reflects accuracy band (green ≤10m, yellow ≤50m, red >50m). Without the accuracy band, the lat/lng is a false-precision claim.
- **Heading** → arrow icon rotated to the bearing + cardinal letter (`N`, `NE`, `E`, …). Headings with low confidence (`headingAccuracy` > 30°) get a "±" hint or a dimmer arrow.
- **Pitch** → "looking down 60°" label when present.
- **Orientation** → not displayed; used internally so the viewer rotates the image correctly.
- **Captured at** → relative time ("3h ago", "yesterday at 2:14 PM").
- **Capture source** → small icon (camera vs gallery) next to the timestamp.

Photos missing a field show no chip for that field — **absence is information**. Missing GPS on every photo of an entry is a sign the operator's device had permission denied; missing heading on a single photo is normal.

### Metadata out of scope (deferred)

- **Altitude** — sewer depth is measured directly via the inspection's `depthFrom` / `depthTo` columns; GPS altitude adds no operational value.
- **Device model / OS / camera identifier** — diagnostic-only, no PM value.
- **Speed** — irrelevant for stationary photo capture.

## Slot system

### Categories

Ten predefined entry-scope categories, each with a `code`, `label`, and `description`:

- `usa_marks`, `proposed_location`, `install_before`, `install_after`, `access_point`, `before_work`, `after_work`, `property_marks`, `damaged_equipment`, `traffic_location`

Plus `other_entry` — a first-class enum value for free-form context photos. Operators pick it from the category list like any typed value. See [`../platform/attachments.md`](../platform/attachments.md) "Categories" for the full unified model.

### Requirements

`EntryAttachmentRequirements` (in [`src/lib/enum-metadata.ts`](../../src/lib/enum-metadata.ts)) is `Record<EntryType, readonly AttachmentRequirement[]>` — each entry type's list binds categories to `(required, minCount, sortOrder)`. Submission-scope requirements live in `SubmissionAttachmentRequirements`. Both are static code-side maps; `satisfies Record<EntryType, ...>` enforces completeness at compile time.

The entry type IS the pipe type — there are 20 distinct `EntryType`
enum values (e.g. `mainline_inspection`, `lateral_inspection`,
`lateral_cleanout_request`), no separate pipe-type scope column.
Requirements are per-entry-type.

### Enforcement

Requirements are checked at two gates:

1. **Draft finalize** — draft cannot become an entry if any required category has fewer than `minCount` photos. Blocks with a list of unsatisfied categories.
2. **Submission submit** — submission cannot move to submitted if any entry's required categories are unsatisfied. Blocks with per-entry detail.

Between these two gates, the operator sees required-category status via the camera button color: red (unsatisfied), green (all satisfied), gray (no requirements apply).

## Delete

Endpoint: `DELETE /api/attachments/{id}`.

- Resolves the owning submission via `Attachment.submissionId`
- Runs `unlinkWithVariants()` — removes original + `_opt` + `_thumb` from disk (missing files are silent)
- Deletes the `Attachment` DB row; the 1:1 sidecar (`ImageMetadata`) cascades
- Entry-attached and submission-attached deletes are audited (one `Event` row, `action = attachment_deleted`, `targetType = attachment`); draft-attached deletes are ephemeral

## Draft → entry reassignment

On draft finalize (inside the finalize transaction):

```text
UPDATE Attachment SET draftId = NULL, entryId = {newEntryId} WHERE draftId = {draftId}
```

Files stay at their draft path on disk — no rename, no move. The `filePath` column is the source of truth; the fact that it contains `drafts/` is an implementation detail opaque to the client. The attachment-serve route resolves authorization from `Attachment.submissionId` regardless of the path prefix.

## Client state contract

The `EntryAttachments` component (in `entry-attachments.tsx`) manages attachments via the shared `useAttachmentSlot` hook plus a thin local layer for the modal/banner UI. Two mutation paths:

### Upload

1. XHR POST fires with FormData
2. Server processes image + variants, creates `Attachment` + `ImageMetadata` rows, returns the record
3. Client appends the returned record to local state (optimistic — photo appears immediately)
4. Client calls `onChange(updatedList)` so the parent's entry state also updates

### Delete (client)

1. Client calls `DELETE /api/attachments/{id}`
2. On success, client filters the deleted photo from local state
3. Client calls `onChange(updatedList)` to sync the parent

### Sync from server props

The parent re-derives the photo list from its entry state on every render, producing a new array reference each time. The child syncs from props only when the **content changes** (compared by joined id list), not on every reference change — otherwise an unrelated parent re-render mid-upload wipes optimistic updates that haven't propagated through the parent's state cycle yet.

```text
sync fires when: photoKey(initialPhotos) !== prevKey
photoKey = photos.map(p => p.id).join(",")
```

## Out of scope

- **File storage layout and serving** — see [`file-storage.md`](../platform/file-storage.md)
- **Submission-level files** (map, JSA, documents) — see [`file-storage.md`](../platform/file-storage.md) for on-disk layout
- **PM review of photos** — photos are visible on the pipe tree and address detail page but PMs don't act on individual photos; they act on entries
