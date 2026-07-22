/**
 * Forgot-password request form. Submits the identifier to
 * `/api/password-reset/request` via `fetch` (stubbed per-test), then swaps
 * the form for the neutral "if that account exists" confirmation on a 2xx
 * or renders the server `detail` on a non-ok response. `useSearchParams`
 * is mocked to seed the identifier field from the URL.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

let searchParams = new URLSearchParams("");

vi.mock("next/navigation", () => ({
  useSearchParams: () => searchParams,
}));

import { ForgotForm } from "@/app/forgot/forgot-form";

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  searchParams = new URLSearchParams("");
});

describe("ForgotForm", () => {
  it("seeds the identifier input from the `identifier` search param", () => {
    searchParams = new URLSearchParams("identifier=jdoe");
    renderWithProviders(<ForgotForm />);
    expect(screen.getByLabelText("Username or email")).toHaveValue("jdoe");
  });

  it("posts the trimmed identifier and shows the neutral confirmation on success", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse(200, { ok: true })));
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<ForgotForm />);

    fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "  jdoe  " } });
    fireEvent.submit(screen.getByRole("button", { name: "Send reset link" }).closest("form")!);

    expect(
      await screen.findByText(/If that account exists, a reset email has been sent/),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/password-reset/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: "jdoe" }),
    });
  });

  it("renders the server detail message on a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse(400, { detail: "Identifier required" }))),
    );
    renderWithProviders(<ForgotForm />);

    fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "x" } });
    fireEvent.submit(screen.getByRole("button", { name: "Send reset link" }).closest("form")!);

    expect(await screen.findByText("Identifier required")).toBeInTheDocument();
    // Still on the form, not the confirmation panel.
    expect(screen.queryByText(/a reset email has been sent/)).not.toBeInTheDocument();
  });

  it("disables the input and shows the pending label while the request is in flight", async () => {
    let resolve!: (v: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((r) => (resolve = r))),
    );
    renderWithProviders(<ForgotForm />);

    fireEvent.change(screen.getByLabelText("Username or email"), { target: { value: "jdoe" } });
    fireEvent.submit(screen.getByRole("button", { name: "Send reset link" }).closest("form")!);

    const button = await screen.findByRole("button", { name: "Sending..." });
    expect(button).toBeDisabled();
    expect(screen.getByLabelText("Username or email")).toBeDisabled();

    resolve(jsonResponse(200, { ok: true }));
  });
});
