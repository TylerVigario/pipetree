/**
 * MainlineTab — the PM mainline read surface. Data-driven: it takes
 * derived MainlineSegmentStatus[] plus per-segment action-item + jetting
 * maps, and renders a header rollup, filter chips, and one expandable row
 * per segment. These tests render a minimal fixture and assert the rows,
 * status chips, clear-count rollup, and the Accept PM-action path on an
 * expanded questionable entry.
 *
 * Fixtures are `as unknown as <Type>` cast to trim the wide pipe-tree
 * shapes, per tests/unit/submission-editor-reducer.test.ts.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { MainlineTab } from "@/app/(dashboard)/projects/[id]/mainline-tab";
import { AccessPointType, PipeSystem, ResultCode } from "@/lib/enum-metadata";
import type { MainlineSegmentStatus } from "@/lib/infrastructure/pipe-tree";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function mainlineEntry(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    submissionId: 5,
    pipeSystem: PipeSystem.sewer,
    fromType: AccessPointType.MH,
    fromId: "1",
    toType: AccessPointType.MH,
    toId: "2",
    distance: 200,
    resultCode: ResultCode.success,
    qcStatus: null,
    isContinuation: false,
    visualOnly: false,
    elected: true,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    direction: null,
    operatorName: "JD",
    date: "2026-01-01T00:00:00.000Z",
    notes: null,
    attachments: [],
    ...over,
  } as unknown as MainlineSegmentStatus["entries"][number];
}

function segment(over: Partial<MainlineSegmentStatus> = {}): MainlineSegmentStatus {
  return {
    key: "MH:1→MH:2",
    fromType: AccessPointType.MH,
    fromId: "1",
    toType: AccessPointType.MH,
    toId: "2",
    pipeSystem: PipeSystem.sewer,
    distance: 200,
    entries: [mainlineEntry()],
    taps: [],
    status: "complete",
    statusDescription: "Complete",
    diagnostics: [],
    diagnosticCounts: {},
    ...over,
  } as unknown as MainlineSegmentStatus;
}

function renderTab(
  segments: MainlineSegmentStatus[],
  over: Partial<Parameters<typeof MainlineTab>[0]> = {},
) {
  return renderWithProviders(
    <MainlineTab
      segments={segments}
      actionItemsBySegmentKey={{}}
      jettingRequests={[]}
      isPmPlus={false}
      {...over}
    />,
  );
}

describe("MainlineTab", () => {
  it("renders one row per segment with its access-point label", () => {
    renderTab([segment(), segment({ key: "MH:2→MH:3", fromId: "2", toId: "3" })]);
    expect(screen.getByText("MH 1 → MH 2")).toBeInTheDocument();
    expect(screen.getByText("MH 2 → MH 3")).toBeInTheDocument();
    expect(screen.getByText(/2.*of.*2.*segments|Mainline \(2/)).toBeInTheDocument();
  });

  it("shows the clear-count rollup — both segments clear with no diagnostics", () => {
    renderTab([segment(), segment({ key: "MH:2→MH:3", fromId: "2", toId: "3" })]);
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("/2")).toBeInTheDocument();
    expect(screen.getByText("segments clear")).toBeInTheDocument();
  });

  it("rolls up a diagnostic group into the header line", () => {
    // The "Not inspected" string also appears as a static filter chip, so
    // a clear segment shows it once; a not_inspected segment adds the
    // header rollup occurrence, giving two.
    const clear = renderTab([segment()]);
    expect(clear.getAllByText("Not inspected")).toHaveLength(1);
    clear.unmount();

    renderTab([
      segment({
        status: "incomplete",
        diagnostics: [],
        diagnosticCounts: { not_inspected: 1 },
      }),
    ]);
    expect(screen.getAllByText("Not inspected")).toHaveLength(2);
  });

  it("renders the empty state when there are no segments", () => {
    renderTab([]);
    expect(screen.getByText("No mainline inspections recorded yet.")).toBeInTheDocument();
  });

  it("expands a row and fires Accept on a questionable elected entry for a PM", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response("{}", { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);
    renderTab(
      [
        segment({
          status: "pending_review",
          entries: [mainlineEntry({ id: 88, resultCode: ResultCode.questionable })],
        }),
      ],
      { isPmPlus: true },
    );
    fireEvent.click(screen.getByText("MH 1 → MH 2"));
    const accept = await screen.findByRole("button", { name: "Accept" });
    fireEvent.click(accept);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/entries/88/accept", expect.anything()),
    );
  });
});
