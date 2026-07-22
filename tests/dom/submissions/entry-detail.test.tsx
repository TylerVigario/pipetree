/**
 * Entry detail components — per-kind read-only views. Each takes an
 * already-narrowed `LoadedEntryByKind<…>` and renders through the shared
 * `DetailFrame` (title + Close button). Verifies the DB-driven title
 * label, the typed field rows (segment, distance, direction), the
 * result badge label/icon, notes, and the `onClose` affordance for a
 * note and a lateral inspection.
 *
 * Fixtures are trimmed to the fields each component reads, cast via
 * `as unknown as` per the reducer-test convention. `photos` is omitted
 * so the MediaViewer/attachment-grid paths stay out of scope.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import {
  NoteDetail,
  LateralInspectionDetail,
} from "@/app/(dashboard)/submissions/[id]/entry-detail";
import { AccessPointType, Direction, EntryType, PipeSystem, ResultCode } from "@/lib/enum-metadata";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";

describe("entry-detail", () => {
  it("NoteDetail renders the title label and the note body", () => {
    const entry = {
      kind: "note",
      text: "watch for gas line",
      entry: { id: 1, entryType: EntryType.note },
    } as unknown as LoadedEntryByKind<"note">;
    renderWithProviders(<NoteDetail entry={entry} onClose={vi.fn()} />);
    expect(screen.getByText("Note")).toBeInTheDocument();
    expect(screen.getByText("watch for gas line")).toBeInTheDocument();
  });

  it("NoteDetail fires onClose from the Close button", () => {
    const onClose = vi.fn();
    const entry = {
      kind: "note",
      text: "x",
      entry: { id: 1, entryType: EntryType.note },
    } as unknown as LoadedEntryByKind<"note">;
    renderWithProviders(<NoteDetail entry={entry} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("LateralInspectionDetail renders address, segment, direction, distance, and result", () => {
    const entry = {
      kind: "lateralInspection",
      property: { houseNumber: "1420", streetName: "Oak St" },
      building: null,
      lateralId: "L3",
      pipeSystem: PipeSystem.sewer,
      fromType: AccessPointType.M,
      fromId: "",
      toType: AccessPointType.F,
      toId: "",
      direction: Direction.upstream,
      distance: 62,
      depthFrom: null,
      depthTo: null,
      isContinuation: false,
      visualOnly: false,
      permissionRequired: false,
      resultCode: ResultCode.success,
      entry: {
        id: 7,
        entryType: EntryType.lateral_inspection,
        notes: "clean run",
        branchTaps: [],
      },
    } as unknown as LoadedEntryByKind<"lateralInspection">;
    renderWithProviders(<LateralInspectionDetail entry={entry} onClose={vi.fn()} />);

    expect(screen.getByText("Lateral Inspection")).toBeInTheDocument();
    expect(screen.getByText("1420 Oak St")).toBeInTheDocument();
    expect(screen.getByText("L3")).toBeInTheDocument();
    expect(screen.getByText("M → F")).toBeInTheDocument();
    expect(screen.getByText("Upstream")).toBeInTheDocument();
    expect(screen.getByText("62 ft")).toBeInTheDocument();
    expect(screen.getByText("clean run")).toBeInTheDocument();
    // Result badge: icon + DB-driven label (success → "Pass").
    expect(screen.getByText("✓ Pass")).toBeInTheDocument();
  });

  it("LateralInspectionDetail shows the Continuation and VISUAL badges when flagged", () => {
    const entry = {
      kind: "lateralInspection",
      property: { houseNumber: "1420", streetName: "Oak St" },
      building: null,
      lateralId: "L3",
      pipeSystem: PipeSystem.sewer,
      fromType: AccessPointType.M,
      fromId: "",
      toType: AccessPointType.F,
      toId: "",
      direction: Direction.upstream,
      distance: 10,
      depthFrom: null,
      depthTo: null,
      isContinuation: true,
      visualOnly: true,
      permissionRequired: false,
      resultCode: ResultCode.questionable,
      entry: {
        id: 8,
        entryType: EntryType.lateral_inspection,
        notes: null,
        branchTaps: [],
      },
    } as unknown as LoadedEntryByKind<"lateralInspection">;
    renderWithProviders(<LateralInspectionDetail entry={entry} onClose={vi.fn()} />);
    expect(screen.getByText("Continuation")).toBeInTheDocument();
    expect(screen.getByText("VISUAL")).toBeInTheDocument();
    // Questionable → "Review".
    expect(screen.getByText("? Review")).toBeInTheDocument();
  });
});
