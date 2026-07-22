/**
 * Entry summary components — per-kind one-line list summaries. Each
 * takes an already-narrowed `LoadedEntryByKind<…>`. Verifies the
 * load-bearing fields surface for a couple of kinds (note, lateral
 * inspection, lateral cleaning) and that DB-driven labels (cleaning
 * method) render via the enum-metadata maps rather than raw codes.
 *
 * Fixtures are trimmed to the fields each summary reads, cast via
 * `as unknown as` per the reducer-test convention.
 */

import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import {
  NoteSummary,
  AddressNoteSummary,
  LateralInspectionSummary,
  LateralCleaningSummary,
} from "@/app/(dashboard)/submissions/[id]/entry-summary";
import { AccessPointType, CleaningMethod, Direction } from "@/lib/enum-metadata";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";

describe("entry-summary", () => {
  it("NoteSummary renders the note text", () => {
    const entry = {
      kind: "note",
      text: "watch for gas line",
    } as unknown as LoadedEntryByKind<"note">;
    renderWithProviders(<NoteSummary entry={entry} />);
    expect(screen.getByText("watch for gas line")).toBeInTheDocument();
  });

  it("AddressNoteSummary renders the address followed by the note text", () => {
    const entry = {
      kind: "addressNote",
      text: "lockbox on side gate",
      property: { houseNumber: "1420", streetName: "Oak St" },
    } as unknown as LoadedEntryByKind<"addressNote">;
    renderWithProviders(<AddressNoteSummary entry={entry} />);
    expect(screen.getByText("1420 Oak St")).toBeInTheDocument();
    expect(screen.getByText("lockbox on side gate")).toBeInTheDocument();
  });

  it("LateralInspectionSummary renders address, lateral id, segment, and distance", () => {
    const entry = {
      kind: "lateralInspection",
      property: { houseNumber: "1420", streetName: "Oak St" },
      building: null,
      lateralId: "L3",
      fromType: AccessPointType.M,
      fromId: "",
      toType: AccessPointType.F,
      toId: "",
      direction: Direction.upstream,
      distance: 62,
    } as unknown as LoadedEntryByKind<"lateralInspection">;
    renderWithProviders(<LateralInspectionSummary entry={entry} />);
    expect(screen.getByText("1420 Oak St")).toBeInTheDocument();
    expect(screen.getByText("L3")).toBeInTheDocument();
    expect(screen.getByText("M → F")).toBeInTheDocument();
    expect(screen.getByText("62ft")).toBeInTheDocument();
  });

  it("LateralCleaningSummary renders the cleaning method via its DB-driven label", () => {
    const entry = {
      kind: "lateralCleaning",
      property: { houseNumber: "1420", streetName: "Oak St" },
      lateralId: "L1",
      cleaningMethod: CleaningMethod.flex_shaft,
    } as unknown as LoadedEntryByKind<"lateralCleaning">;
    renderWithProviders(<LateralCleaningSummary entry={entry} />);
    // Label comes from CleaningMethodLabel, not the raw "flex_shaft" code.
    expect(screen.getByText("Flex Shaft")).toBeInTheDocument();
    expect(screen.queryByText("flex_shaft")).not.toBeInTheDocument();
  });
});
