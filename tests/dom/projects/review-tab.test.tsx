/**
 * ReviewTab — the reduced "video-file receipt" checklist (the pipe tree
 * is the real review surface now; this tab only confirms each flagged
 * entry's video + map landed). Data-driven over ReviewEntry[]. These
 * tests assert the reviewed/total rollup, per-entry rows, the
 * needs-review/partial/reviewed state derivation, and the optimistic
 * toggle that PATCHes /verify when the PM confirms a video.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { ReviewTab, type ReviewEntry } from "@/app/(dashboard)/projects/[id]/review-tab";
import { PipeType, ResultCode } from "@/lib/enum-metadata";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

function entry(over: Partial<ReviewEntry> = {}): ReviewEntry {
  return {
    id: 1,
    pipe: PipeType.lateral,
    segment: "M 1 → F 1",
    address: "100 Main St",
    lateralId: "L1",
    branchId: null,
    distance: 50,
    resultCode: ResultCode.success,
    operatorInitials: "JD",
    date: "2026-01-01T00:00:00.000Z",
    notes: null,
    videoReceivedAt: null,
    mapUpdatedAt: null,
    attachments: [],
    submissionMaps: [],
    ...over,
  };
}

describe("ReviewTab", () => {
  it("renders the reviewed/total rollup from the entry states", () => {
    renderWithProviders(
      <ReviewTab
        entries={[
          entry({ id: 1, videoReceivedAt: "2026-01-02", mapUpdatedAt: "2026-01-02" }),
          entry({ id: 2, address: "200 Oak Ave" }),
        ]}
      />,
    );
    // One fully reviewed of two total.
    const headline = screen.getByText("reviewed").parentElement!;
    expect(within(headline).getByText("1")).toBeInTheDocument();
    expect(within(headline).getByText("/2")).toBeInTheDocument();
  });

  it("renders a row per entry with its address + lateral label", () => {
    renderWithProviders(
      <ReviewTab entries={[entry(), entry({ id: 2, address: "200 Oak Ave", lateralId: "L7" })]} />,
    );
    expect(screen.getByText("100 Main St")).toBeInTheDocument();
    expect(screen.getByText("200 Oak Ave")).toBeInTheDocument();
    expect(screen.getByText("L7")).toBeInTheDocument();
  });

  it("shows the empty state when there are no elected inspections", () => {
    renderWithProviders(<ReviewTab entries={[]} />);
    expect(screen.getByText("No elected inspections to review.")).toBeInTheDocument();
  });

  it("applies the reviewed URL filter to hide a needs-review entry", () => {
    window.history.replaceState(null, "", "/?filter=reviewed");
    renderWithProviders(
      <ReviewTab
        entries={[
          entry({ id: 1, videoReceivedAt: "2026-01-02", mapUpdatedAt: "2026-01-02" }),
          entry({ id: 2, address: "200 Oak Ave" }),
        ]}
      />,
    );
    expect(screen.getByText("100 Main St")).toBeInTheDocument();
    expect(screen.queryByText("200 Oak Ave")).not.toBeInTheDocument();
  });

  it("optimistically confirms a video and PATCHes the verify endpoint", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("{}", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<ReviewTab entries={[entry({ id: 55 })]} />);
    // Open the entry's review modal, then confirm the video.
    fireEvent.click(screen.getByText("100 Main St"));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm video" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/entries/55/verify", expect.anything()),
    );
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string) as {
      step?: string;
      completed?: boolean;
    };
    expect(body).toMatchObject({ step: "videoReceived", completed: true });
  });
});
