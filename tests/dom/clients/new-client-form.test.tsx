/**
 * New-client form behavior through the RHF migration. Field state lives in
 * react-hook-form; the form POSTs to /api/clients and navigates via Next's
 * useRouter on success. next/navigation + fetch are mocked so the
 * pre-network guard, the request contract, and the failure surface are
 * observable without a router context or backend.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerPush = vi.fn();
const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, refresh: routerRefresh }),
}));

import { NewClientForm } from "@/app/(dashboard)/clients/new/new-client-form";

function nameInput() {
  return screen.getByLabelText(/Client Name/);
}
function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: /Create Client/ }).closest("form")!);
}

afterEach(() => {
  routerPush.mockReset();
  routerRefresh.mockReset();
});

describe("NewClientForm", () => {
  it("POSTs the trimmed name and navigates on success", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ id: 7 }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewClientForm />);
    fireEvent.change(nameInput(), { target: { value: "  City of Riverdale  " } });
    submitForm();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/clients");
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      name: "City of Riverdale",
    });
    expect(routerPush).toHaveBeenCalledWith("/clients");
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("blocks submit and shows a required error when the name is empty", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 201 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewClientForm />);
    submitForm();

    expect(await screen.findByText("Client name is required")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("surfaces the server error detail on a failed create", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: "A client with that name exists" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewClientForm />);
    fireEvent.change(nameInput(), { target: { value: "Dup" } });
    submitForm();

    expect(await screen.findByText("A client with that name exists")).toBeInTheDocument();
    expect(routerPush).not.toHaveBeenCalled();
  });
});
