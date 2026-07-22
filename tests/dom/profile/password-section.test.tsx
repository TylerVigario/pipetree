/**
 * Password section behavior across the RHF migration. The three password
 * fields hold form state; submit runs three client guards in order
 * (strength → match → current-password-present) before PATCHing only
 * { currentPassword, newPassword } to /api/profile. On success the fields
 * clear and a confirmation banner shows. fetch is stubbed so each guard,
 * the request contract, the field-clear, and the server-error surface are
 * observable without an auth backend.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { PasswordSection } from "@/app/(dashboard)/profile/password-section";

const STRONG = "Abcdef123!@#";

function passwordInputs(container: HTMLElement) {
  const inputs = container.querySelectorAll<HTMLInputElement>('input[type="password"]');
  return { current: inputs[0], next: inputs[1], confirm: inputs[2] };
}
function submit(container: HTMLElement) {
  fireEvent.submit(container.querySelector("form")!);
}

describe("PasswordSection", () => {
  it("PATCHes current + new password, clears the fields, and confirms", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(<PasswordSection />);
    const f = passwordInputs(container);
    fireEvent.change(f.current, { target: { value: "oldsecret" } });
    fireEvent.change(f.next, { target: { value: STRONG } });
    fireEvent.change(f.confirm, { target: { value: STRONG } });
    submit(container);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/profile");
    const opts = fetchMock.mock.calls[0]?.[1];
    expect(opts?.method).toBe("PATCH");
    expect(JSON.parse((opts?.body as string) ?? "{}")).toEqual({
      currentPassword: "oldsecret",
      newPassword: STRONG,
    });
    expect(
      await screen.findByText("Password updated. Other devices have been signed out."),
    ).toBeInTheDocument();
    const after = passwordInputs(container);
    expect(after.current).toHaveValue("");
    expect(after.next).toHaveValue("");
    expect(after.confirm).toHaveValue("");
  });

  it("blocks submit when the new password fails the strength rules", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(<PasswordSection />);
    const f = passwordInputs(container);
    fireEvent.change(f.current, { target: { value: "oldsecret" } });
    fireEvent.change(f.next, { target: { value: "weak" } });
    fireEvent.change(f.confirm, { target: { value: "weak" } });
    submit(container);

    expect(await screen.findByText("New password does not meet requirements")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks submit when the confirmation does not match", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(<PasswordSection />);
    const f = passwordInputs(container);
    fireEvent.change(f.current, { target: { value: "oldsecret" } });
    fireEvent.change(f.next, { target: { value: STRONG } });
    fireEvent.change(f.confirm, { target: { value: "Abcdef123!@X" } });
    submit(container);

    expect(await screen.findByText("New passwords do not match")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks submit when the current password is missing", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(<PasswordSection />);
    const f = passwordInputs(container);
    fireEvent.change(f.next, { target: { value: STRONG } });
    fireEvent.change(f.confirm, { target: { value: STRONG } });
    submit(container);

    expect(await screen.findByText("Current password is required")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces the server error detail on a failed change", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: "Current password is incorrect" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(<PasswordSection />);
    const f = passwordInputs(container);
    fireEvent.change(f.current, { target: { value: "wrongpass" } });
    fireEvent.change(f.next, { target: { value: STRONG } });
    fireEvent.change(f.confirm, { target: { value: STRONG } });
    submit(container);

    expect(await screen.findByText("Current password is incorrect")).toBeInTheDocument();
  });
});
