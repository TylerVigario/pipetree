/**
 * Notifications section behavior across the RHF migration. The two
 * preference toggles auto-save on change: each flips its checkbox, PATCHes
 * the single changed field to /api/profile, shows a brief checkmark on
 * success, and reverts the checkbox if the request throws OR the server
 * rejects it (non-2xx). Role gates which
 * toggle renders (operator → reminders, PM+ → new submissions). fetch is
 * stubbed so the per-field request contract, the success checkmark, and the
 * failure revert are observable.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { NotificationsSection } from "@/app/(dashboard)/profile/notifications-section";

const operatorInitial = {
  role: "operator",
  notifyNewSubmissions: false,
  notifyReminders: false,
};
const pmInitial = {
  role: "admin",
  notifyNewSubmissions: false,
  notifyReminders: false,
};

describe("NotificationsSection", () => {
  it("renders only the reminders toggle for operators", () => {
    renderWithProviders(<NotificationsSection initial={operatorInitial} />);
    expect(screen.getByText("Submission reminders")).toBeInTheDocument();
    expect(screen.queryByText("New submissions")).not.toBeInTheDocument();
  });

  it("renders only the new-submissions toggle for PM+", () => {
    renderWithProviders(<NotificationsSection initial={pmInitial} />);
    expect(screen.getByText("New submissions")).toBeInTheDocument();
    expect(screen.queryByText("Submission reminders")).not.toBeInTheDocument();
  });

  it("PATCHes the toggled reminders field and shows the saved checkmark", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(<NotificationsSection initial={operatorInitial} />);
    fireEvent.click(screen.getByRole("checkbox"));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/profile");
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      notifyReminders: true,
    });
    expect(screen.getByRole("checkbox")).toBeChecked();
    await vi.waitFor(() => expect(container.querySelector(".lucide-check")).toBeTruthy());
  });

  it("PATCHes the new-submissions field for PM+", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NotificationsSection initial={pmInitial} />);
    fireEvent.click(screen.getByRole("checkbox"));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      notifyNewSubmissions: true,
    });
  });

  it("reverts the checkbox when the save throws", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.reject(new Error("network")));
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NotificationsSection initial={operatorInitial} />);
    fireEvent.click(screen.getByRole("checkbox"));

    await vi.waitFor(() => expect(screen.getByRole("checkbox")).not.toBeChecked());
  });

  it("reverts the checkbox when the save returns a non-OK response", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 500 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NotificationsSection initial={operatorInitial} />);
    fireEvent.click(screen.getByRole("checkbox"));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(screen.getByRole("checkbox")).not.toBeChecked());
  });
});
