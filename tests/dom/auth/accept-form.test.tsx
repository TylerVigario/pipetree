/**
 * Invite-accept form. Shows the (disabled) provisioned username and a
 * greeting, runs the same two client gates as the reset form (password
 * policy + confirm-match) before posting `{ token, password }` to
 * `/api/invites/accept`, then hard-navigates via `window.location`
 * (stubbed). `fetch` is stubbed per-test.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { AcceptInviteForm } from "@/app/invite/[token]/accept-form";

// Satisfies every rule in `isPasswordValid` (12+ chars, upper, lower,
// number, special) so confirm-match / network is the only gate left.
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

function renderForm() {
  return renderWithProviders(<AcceptInviteForm token="inv-123" username="jdoe" firstName="Jane" />);
}

function fill(password: string, confirm: string) {
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
  fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: confirm } });
}

function submitForm() {
  fireEvent.submit(
    screen.getByRole("button", { name: "Set password and sign in" }).closest("form")!,
  );
}

describe("AcceptInviteForm", () => {
  it("greets the invitee and shows the disabled provisioned username", () => {
    vi.stubGlobal("fetch", vi.fn());
    renderForm();

    expect(screen.getByText(/Hi Jane/)).toBeInTheDocument();
    const usernameField = screen.getByDisplayValue("jdoe");
    expect(usernameField).toBeDisabled();
  });

  it("blocks submit and surfaces the policy error for a weak password", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderForm();

    fill("short", "short");
    submitForm();

    expect(
      screen.getByText("Password doesn't meet the requirements shown below."),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks submit and surfaces the mismatch error when confirm differs", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    renderForm();

    fill(VALID_PASSWORD, `${VALID_PASSWORD}x`);
    submitForm();

    expect(screen.getByText("Passwords do not match")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts the token + password and navigates home on success", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse(200, { ok: true })));
    vi.stubGlobal("fetch", fetchMock);
    renderForm();

    fill(VALID_PASSWORD, VALID_PASSWORD);
    submitForm();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/invites/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "inv-123", password: VALID_PASSWORD }),
    });
    await vi.waitFor(() => expect(hrefSetter).toHaveBeenCalledWith("/"));
  });

  it("renders the server detail message on a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse(410, { detail: "Invite already used" }))),
    );
    renderForm();

    fill(VALID_PASSWORD, VALID_PASSWORD);
    submitForm();

    expect(await screen.findByText("Invite already used")).toBeInTheDocument();
    expect(hrefSetter).not.toHaveBeenCalled();
  });
});
