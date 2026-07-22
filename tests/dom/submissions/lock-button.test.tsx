/**
 * LockButton toggles a submission's lock with a direct POST (no confirm)
 * to /lock or /unlock depending on current state, flips its own label on
 * a successful response, and refreshes the router. next/navigation is
 * mocked for the router context.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh, push: vi.fn() }),
}));

import { LockButton } from "@/app/(dashboard)/submissions/[id]/lock-button";

afterEach(() => {
  routerRefresh.mockReset();
});

describe("LockButton", () => {
  it("POSTs to /lock when currently unlocked", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<LockButton submissionId={4} locked={false} />);
    fireEvent.click(screen.getByRole("button", { name: /Unlocked/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/submissions/4/lock");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
  });

  it("POSTs to /unlock when currently locked", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<LockButton submissionId={4} locked={true} />);
    fireEvent.click(screen.getByRole("button", { name: /Locked/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/submissions/4/unlock");
  });

  it("flips its label from Unlocked to Locked after a successful lock", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<LockButton submissionId={4} locked={false} />);
    fireEvent.click(screen.getByRole("button", { name: /Unlocked/ }));

    expect(await screen.findByRole("button", { name: /Locked/ })).toBeInTheDocument();
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not flip its label when the request fails", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 500 })));
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<LockButton submissionId={4} locked={false} />);
    fireEvent.click(screen.getByRole("button", { name: /Unlocked/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: /Unlocked/ })).toBeInTheDocument();
    expect(routerRefresh).not.toHaveBeenCalled();
  });
});
