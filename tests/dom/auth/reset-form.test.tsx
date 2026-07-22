/**
 * Reset-password form. Two client-side validation gates (password policy
 * via `isPasswordValid`, confirm-match) run before any network call; on a
 * valid pair it POSTs `{ token, password }` to
 * `/api/password-reset/accept` and hard-navigates via `window.location`
 * (stubbed). `fetch` is stubbed per-test.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { ResetForm } from "@/app/reset/[token]/reset-form";

// A password satisfying every rule in `isPasswordValid` (12+ chars, upper,
// lower, number, special) so the only gate left is confirm-match / network.
const VALID_PASSWORD = "Abcdefgh1234!";

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let hrefSetter: (v: string) => void;

beforeEach(() => {
  hrefSetter = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      set href(v: string) {
        hrefSetter(v);
      },
    },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function fill(password: string, confirm: string) {
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: password } });
  fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: confirm } });
}

function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: "Reset password" }).closest("form")!);
}

describe("ResetForm", () => {
  it("blocks submit and surfaces the policy error for a weak password", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<ResetForm token="tok-123" />);

    fill("short", "short");
    submitForm();

    expect(
      await screen.findByText("Password doesn't meet the requirements shown below."),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks submit and surfaces the mismatch error when confirm differs", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<ResetForm token="tok-123" />);

    fill(VALID_PASSWORD, `${VALID_PASSWORD}x`);
    submitForm();

    expect(await screen.findByText("Passwords do not match")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts the token + password and navigates home on success", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse(200, { ok: true })));
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<ResetForm token="tok-123" />);

    fill(VALID_PASSWORD, VALID_PASSWORD);
    submitForm();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/password-reset/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "tok-123", password: VALID_PASSWORD }),
    });
    await vi.waitFor(() => expect(hrefSetter).toHaveBeenCalledWith("/"));
  });

  it("bounces to /login when the server reports no auto-sign-in", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse(200, { ok: true, autoSignIn: false }))),
    );
    renderWithProviders(<ResetForm token="tok-123" />);

    fill(VALID_PASSWORD, VALID_PASSWORD);
    submitForm();

    await vi.waitFor(() => expect(hrefSetter).toHaveBeenCalledWith("/login?reason=password_reset"));
  });

  it("renders the server detail message on a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse(400, { detail: "Token expired" }))),
    );
    renderWithProviders(<ResetForm token="tok-123" />);

    fill(VALID_PASSWORD, VALID_PASSWORD);
    submitForm();

    expect(await screen.findByText("Token expired")).toBeInTheDocument();
    expect(hrefSetter).not.toHaveBeenCalled();
  });
});
