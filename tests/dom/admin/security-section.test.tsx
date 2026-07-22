/**
 * Security section of the admin user-detail page. Renders one of four states:
 * a pending invite resend, an inactive notice, a self notice, or a password
 * reset. The reset action confirms first, then POSTs to /reset-password; the
 * resend POSTs to /invite/resend with no confirm. Each surfaces a success or
 * server-error banner. fetch + window.confirm are stubbed per-test.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

import { SecuritySection } from "@/app/(dashboard)/admin/users/[id]/security-section";

const EMAIL = "user@example.com";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SecuritySection", () => {
  it("POSTs a fresh invite for a pending (never-onboarded) user", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(
      <SecuritySection userId={5} callerId={9} email={EMAIL} active={true} onboardedAt={null} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Resend invite/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/users/5/invite/resend");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(await screen.findByText(`Invite resent to ${EMAIL}.`)).toBeInTheDocument();
  });

  it("confirms then POSTs a reset link for an onboarded active user", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );

    renderWithProviders(
      <SecuritySection
        userId={5}
        callerId={9}
        email={EMAIL}
        active={true}
        onboardedAt={new Date("2026-01-01")}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Reset password/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/users/5/reset-password");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(await screen.findByText(`Reset link sent to ${EMAIL}.`)).toBeInTheDocument();
  });

  it("does not POST when the reset confirm is declined", () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "confirm",
      vi.fn(() => false),
    );

    renderWithProviders(
      <SecuritySection
        userId={5}
        callerId={9}
        email={EMAIL}
        active={true}
        onboardedAt={new Date("2026-01-01")}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Reset password/ }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces the server error detail on a failed resend", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: "Mailer offline" }), {
          status: 502,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(
      <SecuritySection userId={5} callerId={9} email={EMAIL} active={true} onboardedAt={null} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Resend invite/ }));
    expect(await screen.findByText("Mailer offline")).toBeInTheDocument();
  });
});
