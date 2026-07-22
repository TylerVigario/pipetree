/**
 * Notifications section of the admin user-detail page. Each checkbox PATCHes
 * its single field to /api/users/[id] the instant it toggles (no Save button),
 * shows a transient check on success, and rolls the toggle back if the request
 * throws OR the server rejects it (non-2xx). Which checkboxes render is gated
 * by role: operators see submission
 * reminders, PM+ see new-submission alerts. fetch is stubbed per-test.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

import { NotificationsSection } from "@/app/(dashboard)/admin/users/[id]/notifications-section";

describe("NotificationsSection", () => {
  it("PATCHes the toggled field and flashes the saved check", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(
      <NotificationsSection
        userId={11}
        initial={{ role: "operator", notifyNewSubmissions: false, notifyReminders: false }}
      />,
    );

    fireEvent.click(screen.getByRole("checkbox"));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/users/11");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "PATCH" });
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      notifyReminders: true,
    });

    await vi.waitFor(() => expect(container.querySelector(".lucide-check")).not.toBeNull());
  });

  it("rolls the checkbox back when the request throws", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.reject(new Error("offline")));
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(
      <NotificationsSection
        userId={11}
        initial={{ role: "operator", notifyNewSubmissions: false, notifyReminders: false }}
      />,
    );

    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(checkbox).not.toBeChecked());
  });

  it("rolls the checkbox back on a non-OK response", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 500 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(
      <NotificationsSection
        userId={11}
        initial={{ role: "operator", notifyNewSubmissions: false, notifyReminders: false }}
      />,
    );

    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(checkbox).not.toBeChecked());
  });

  it("shows only the new-submissions toggle for a PM+ user", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(
      <NotificationsSection
        userId={11}
        initial={{ role: "manager", notifyNewSubmissions: false, notifyReminders: false }}
      />,
    );

    expect(screen.getByText("New submissions")).toBeInTheDocument();
    expect(screen.queryByText("Submission reminders")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      notifyNewSubmissions: true,
    });
  });
});
