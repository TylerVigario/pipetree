/**
 * AddressesTab — the PM per-address read surface. Data-driven: it takes
 * server-authoritative AddressStatus[] plus per-property action-item and
 * sidecar-action maps, and renders a done-count header, filter chips, and
 * one expandable row per address. The row's verdict line + chips come
 * straight from the address diagnostics, so these tests assert the
 * address labels, the done rollup, a verdict, a sidecar chip, and the
 * empty state.
 *
 * The completion map (Google Maps) only mounts when mapCenter+mapLaterals
 * are both passed; we omit them, so no maps dependency is exercised.
 * Fixtures are `as unknown as <Type>` cast to trim the wide shapes.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { AddressesTab } from "@/app/(dashboard)/projects/[id]/addresses-tab";
import { TapObligationLevel } from "@/lib/enum-metadata";
import type { AddressStatus } from "@/lib/infrastructure/pipe-tree";

// The URL-filter hooks read live from useSearchParams and write via
// window.history.replaceState. Mirror that: useSearchParams reads the
// current window.location.search so a setFilter() write is reflected on
// the next render (matching production's replaceState → useSearchParams
// re-sync).
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

function address(
  over: Partial<AddressStatus> = {},
  propertyOver: Record<string, unknown> = {},
): AddressStatus {
  return {
    property: {
      id: 1,
      houseNumber: "100",
      streetName: "Main St",
      latitude: 0,
      longitude: 0,
      ...propertyOver,
    },
    laterals: [],
    branches: [],
    buildings: [],
    obligationLevel: TapObligationLevel.full,
    status: "complete",
    statusDescription: "Complete",
    diagnostics: [],
    diagnosticCounts: {},
    ...over,
  } as unknown as AddressStatus;
}

type Bundle = NonNullable<Parameters<typeof AddressesTab>[0]["actionsByAddress"][number]>;

function emptyBundle(over: Partial<Bundle> = {}): Bundle {
  return {
    cleanoutRequests: [],
    jettingRequests: [],
    customerAccess: { attempts: 0, qualifyingEscalation: false, lastAttempt: null },
    notes: [],
    openCount: 0,
    totalCount: 0,
    ...over,
  };
}

function renderTab(
  addresses: AddressStatus[],
  over: Partial<Parameters<typeof AddressesTab>[0]> = {},
) {
  return renderWithProviders(
    <AddressesTab
      projectId={1}
      addresses={addresses}
      actionItemsByPropertyId={{}}
      actionsByAddress={{}}
      isPmPlus={false}
      {...over}
    />,
  );
}

describe("AddressesTab", () => {
  it("renders one row per address with its house number + street label", () => {
    renderTab([
      address(),
      address({
        property: { id: 2, houseNumber: "200", streetName: "Oak Ave", latitude: 0, longitude: 0 },
      }),
    ]);
    expect(screen.getByText("100 Main St")).toBeInTheDocument();
    expect(screen.getByText("200 Oak Ave")).toBeInTheDocument();
  });

  it("counts a complete in-scope address in the done rollup and excludes NR from the denominator", () => {
    renderTab([
      address(),
      address(
        { status: "complete", obligationLevel: TapObligationLevel.nr },
        { id: 2, houseNumber: "200", streetName: "Oak Ave" },
      ),
    ]);
    // One in-scope address, done; the NR address is out of the denominator,
    // so the headline reads "1/1" (not "1/2").
    const headline = screen.getByText("addresses done").parentElement!;
    expect(within(headline).getByText("1")).toBeInTheDocument();
    expect(within(headline).getByText("/1")).toBeInTheDocument();
  });

  it("shows the conflicted verdict line for a conflicted address", () => {
    renderTab([
      address({
        status: "conflicted",
        diagnostics: [
          {
            kind: "lateral_conflicting_declarations",
            severity: "error",
            target: { scope: "address", propertyId: 1 },
            resolution: "",
            resolver: "pm",
          },
        ],
        diagnosticCounts: { lateral_conflicting_declarations: 1 },
      }),
    ]);
    // "Conflicting declarations" is both the row verdict text and a filter
    // chip label. Scope to the address row (the toggle button carrying the
    // "100 Main St" label) so we hit the verdict, not the chip.
    const row = screen.getByText("100 Main St").closest("button")!;
    expect(within(row).getByText("Conflicting declarations")).toBeInTheDocument();
  });

  it("renders a sidecar 'Needs cleanout' chip from the action bundle", () => {
    renderTab([address()], {
      actionsByAddress: {
        1: emptyBundle({
          cleanoutRequests: [
            {
              id: 1,
              submissionId: 5,
              type: "cleanout_request",
              date: "2026-01-01T00:00:00.000Z",
              operator: "JD",
              reason: null,
              notes: null,
              resolved: false,
              resolvedBy: null,
              lateralId: "L1",
              branchId: null,
              attachments: [],
            },
          ],
          openCount: 1,
          totalCount: 1,
        }),
      },
    });
    // "Needs cleanout" is both the sidecar chip and a filter chip label.
    // Scope to the address row so we hit the sidecar chip.
    const row = screen.getByText("100 Main St").closest("button")!;
    expect(within(row).getByText("Needs cleanout")).toBeInTheDocument();
  });

  it("renders the empty state when there are no addresses", () => {
    renderTab([]);
    expect(screen.getByText("No lateral taps recorded yet.")).toBeInTheDocument();
  });

  it("applies the Done URL filter — shows only the complete address", () => {
    // The URL-filter hooks read the active filter live from the query
    // string (?filter=done), so seeding it exercises the tab's filter
    // logic: only the complete in-scope address survives.
    window.history.replaceState(null, "", "/?filter=done");
    renderTab([
      address(),
      address(
        { status: "incomplete", diagnosticCounts: { lateral_not_inspected: 1 } },
        { id: 2, houseNumber: "200", streetName: "Oak Ave" },
      ),
    ]);
    expect(screen.getByText("100 Main St")).toBeInTheDocument();
    expect(screen.queryByText("200 Oak Ave")).not.toBeInTheDocument();
  });
});
