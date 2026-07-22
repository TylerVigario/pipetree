/**
 * PM read-surface helpers exported from pipe-tree-view.tsx. These are the
 * highest-value-per-effort units on the project detail page: pure status
 * presentation (StatusDot), the Accept PM-action button (PATCHes an
 * endpoint then refreshes the route), the per-lateral detail row with its
 * route + review-badge derivation, and the mainline entry list with its
 * elected-first ordering + pass/review/fail banding.
 *
 * Fixtures are minimal and `as unknown as <Type>` cast — the components
 * read a small slice of each large pipe-tree type, mirroring the trimming
 * style in tests/unit/submission-editor-reducer.test.ts.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import {
  StatusDot,
  AcceptButton,
  LateralDetail,
  MainlineEntries,
} from "@/app/(dashboard)/projects/[id]/pipe-tree-view";
import { AccessPointType, Direction, QcStatus, ResultCode } from "@/lib/enum-metadata";
import type { LateralStatus, LateralSegment } from "@/lib/infrastructure/pipe-tree";

// next/navigation's router/search-params hooks read process-wide stubs in
// the App Router; the test env has no provider, so stub the bits the
// PM-action buttons touch (router.refresh on a successful PATCH).
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function segment(over: Partial<LateralSegment> = {}): LateralSegment {
  return {
    id: 1,
    submissionId: 10,
    pipeSystem: null,
    fromType: AccessPointType.M,
    fromId: "1",
    toType: AccessPointType.F,
    toId: "1",
    distance: 50,
    resultCode: ResultCode.success,
    qcStatus: null,
    isContinuation: false,
    visualOnly: false,
    elected: true,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    direction: null,
    operatorName: "JD",
    date: new Date("2026-01-01T00:00:00.000Z"),
    notes: null,
    attachments: [],
    ...over,
  };
}

function lateral(over: Partial<LateralStatus> = {}): LateralStatus {
  return {
    key: "1|L1",
    property: { id: 1, houseNumber: "100", streetName: "Main St", latitude: 0, longitude: 0 },
    building: null,
    lateralId: "L1",
    totalDistance: 50,
    segments: [],
    declaringTaps: [],
    subBranchTaps: [],
    obligationLevel: "full",
    status: "complete",
    statusDescription: "Complete",
    diagnostics: [],
    diagnosticCounts: {},
    ...over,
  } as unknown as LateralStatus;
}

describe("StatusDot", () => {
  it("renders a known status icon (does not crash on the verdict literal)", () => {
    const { container } = renderWithProviders(<StatusDot status="complete" />);
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("falls back to the not_started icon for an unknown status", () => {
    const known = renderWithProviders(<StatusDot status="not_started" />);
    const knownClass = known.container.querySelector("svg")?.getAttribute("class");
    const unknown = renderWithProviders(<StatusDot status="totally-made-up" />);
    const unknownClass = unknown.container.querySelector("svg")?.getAttribute("class");
    // Unknown maps to the not_started config — same gray color class.
    expect(unknownClass).toContain("text-gray-400");
    expect(knownClass).toContain("text-gray-400");
  });
});

describe("AcceptButton", () => {
  it("PATCHes the accept endpoint and refreshes on success", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("{}", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<AcceptButton entryId={42} />);
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/entries/42/accept");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "PATCH" });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("surfaces a Retry label and does not refresh when the PATCH fails", async () => {
    refresh.mockClear();
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ detail: "nope" }), { status: 500 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<AcceptButton entryId={7} />);
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument());
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("MainlineEntries", () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    id: 1,
    submissionId: 5,
    distance: 100,
    resultCode: ResultCode.success,
    qcStatus: null,
    isContinuation: false,
    visualOnly: false,
    elected: true,
    direction: Direction.upstream,
    operatorName: "AB",
    notes: null,
    date: "2026-01-02T00:00:00.000Z",
    attachments: [],
    ...over,
  });

  it("renders a Pass badge for a successful elected entry", () => {
    renderWithProviders(<MainlineEntries entries={[entry()] as never} />);
    expect(screen.getByText("Pass")).toBeInTheDocument();
    expect(screen.getByText("100ft")).toBeInTheDocument();
  });

  it("renders a Review badge and an Accept button for a PM on a questionable run", () => {
    renderWithProviders(
      <MainlineEntries
        entries={[entry({ id: 9, resultCode: ResultCode.questionable })] as never}
        isPmPlus
      />,
    );
    expect(screen.getByText("Review")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
  });

  it("orders elected runs ahead of non-elected ones", () => {
    renderWithProviders(
      <MainlineEntries
        entries={
          [
            entry({ id: 1, elected: false, distance: 10 }),
            entry({ id: 2, elected: true, distance: 20 }),
          ] as never
        }
      />,
    );
    const stars = screen.getAllByTitle("Elected run for this segment direction");
    expect(stars).toHaveLength(1);
    // The elected (20ft) row carries the star and sorts first.
    const distances = screen.getAllByText(/ft$/).map((n) => n.textContent);
    expect(distances[0]).toBe("20ft");
  });
});

describe("LateralDetail", () => {
  it("renders the lateral id and a successful route summary", () => {
    const seg = segment();
    const lat = lateral({
      segments: [
        { entries: [seg], status: "complete", diagnostics: [] },
      ] as unknown as LateralStatus["segments"],
    });
    renderWithProviders(<LateralDetail lateral={lat} />);
    expect(screen.getByText("L1")).toBeInTheDocument();
    // M → F route derived from the single successful segment.
    expect(screen.getByText(/M 1.*→.*F 1/)).toBeInTheDocument();
  });

  it("shows a review badge for a PM when a segment is pending_review", () => {
    const seg = segment({ resultCode: ResultCode.questionable });
    const lat = lateral({
      status: "pending_review",
      segments: [
        { entries: [seg], status: "pending_review", diagnostics: [] },
      ] as unknown as LateralStatus["segments"],
    });
    renderWithProviders(<LateralDetail lateral={lat} isPmPlus />);
    expect(screen.getByText("review")).toBeInTheDocument();
  });

  it("expands the entries drilldown when the lateral id is clicked", () => {
    const seg = segment({ qcStatus: QcStatus.accepted });
    const lat = lateral({
      segments: [
        { entries: [seg], status: "complete", diagnostics: [] },
      ] as unknown as LateralStatus["segments"],
    });
    renderWithProviders(<LateralDetail lateral={lat} />);
    expect(screen.queryByText("Entries")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /L1/ }));
    expect(screen.getByText("Entries")).toBeInTheDocument();
  });
});
