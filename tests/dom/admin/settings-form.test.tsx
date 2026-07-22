/**
 * Settings form behavior across the RHF migration. The form fetches the
 * current settings on mount (GET /api/settings), then PATCHes the editable
 * fields on save. Field state lives in react-hook-form; loading / error /
 * success stay UI state. fetch is stubbed (branching on method) so the
 * mount load, the request contract, and the failure surface are observable
 * without a backend. No router is used by this form.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { SettingsForm } from "@/app/(dashboard)/admin/settings/settings-form";

const LOADED = {
  id: 1,
  softCutoffTime: "07:00",
  hardCutoffTime: "19:00",
  appName: "Acme",
  appShortName: "AC",
  appOwner: "Acme Co",
  logoFile: "logo.png",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: /Save Settings/ }).closest("form")!);
}

describe("SettingsForm", () => {
  it("loads settings, PATCHes the editable fields, and surfaces success", async () => {
    const fetchMock = vi.fn<typeof fetch>((_url, init) =>
      Promise.resolve(jsonResponse(LOADED, init?.method === "PATCH" ? 200 : 200)),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<SettingsForm />);

    // Mount GET populates the inputs.
    const appName = await screen.findByDisplayValue("Acme");
    expect(screen.getByDisplayValue("07:00")).toBeInTheDocument();
    expect(screen.getByDisplayValue("AC")).toBeInTheDocument();

    fireEvent.change(appName, { target: { value: "NewName" } });
    submitForm();

    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true),
    );
    const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(patchCall[0]).toBe("/api/settings");
    expect(JSON.parse((patchCall[1]?.body as string) ?? "{}")).toEqual({
      softCutoffTime: "07:00",
      hardCutoffTime: "19:00",
      appName: "NewName",
      appShortName: "AC",
      appOwner: "Acme Co",
      logoFile: "logo.png",
    });

    expect(await screen.findByText(/Settings saved/)).toBeInTheDocument();
  });

  it("clears optional brand fields to null on the wire when emptied", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(jsonResponse(LOADED)));
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<SettingsForm />);
    const shortName = await screen.findByDisplayValue("AC");
    fireEvent.change(shortName, { target: { value: "" } });
    fireEvent.change(screen.getByDisplayValue("Acme Co"), { target: { value: "" } });
    submitForm();

    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true),
    );
    const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse((patchCall[1]?.body as string) ?? "{}")).toMatchObject({
      appShortName: null,
      appOwner: null,
    });
  });

  it("surfaces the server error detail when the save fails", async () => {
    const fetchMock = vi.fn<typeof fetch>((_url, init) =>
      init?.method === "PATCH"
        ? Promise.resolve(jsonResponse({ detail: "Soft cutoff must precede hard cutoff" }, 400))
        : Promise.resolve(jsonResponse(LOADED)),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<SettingsForm />);
    await screen.findByDisplayValue("Acme");
    submitForm();

    expect(await screen.findByText("Soft cutoff must precede hard cutoff")).toBeInTheDocument();
  });
});
