/**
 * ArchiveButton: an unarchived draft opens a confirm modal first, then
 * POSTs to /archive on confirm; an already-archived draft restores
 * directly (POST /unarchive, no confirm). next/navigation is mocked so
 * the post-action router.refresh has a context to call into.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh, push: vi.fn() }),
}));

import { ArchiveButton } from "@/app/(dashboard)/submissions/[id]/archive-button";

afterEach(() => {
  routerRefresh.mockReset();
});

describe("ArchiveButton", () => {
  it("opens a confirm modal before archiving rather than POSTing immediately", () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ArchiveButton submissionId={3} archived={false} />);
    fireEvent.click(screen.getByTitle("Archive this draft"));

    expect(screen.getByText("Archive this draft?")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POSTs to the archive endpoint when the confirm is accepted", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ArchiveButton submissionId={3} archived={false} />);
    fireEvent.click(screen.getByTitle("Archive this draft"));
    // Two "Archive" buttons now exist (trigger + confirm) — scope to the dialog.
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/submissions/3/archive");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
  });

  it("restores an archived draft directly without a confirm modal", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ArchiveButton submissionId={8} archived={true} />);
    fireEvent.click(screen.getByRole("button", { name: /Restore/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/submissions/8/unarchive");
    expect(screen.queryByText("Archive this draft?")).not.toBeInTheDocument();
  });

  it("refreshes the router after a successful toggle", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ArchiveButton submissionId={8} archived={true} />);
    fireEvent.click(screen.getByRole("button", { name: /Restore/ }));

    await vi.waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
  });
});
