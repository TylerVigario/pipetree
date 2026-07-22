/**
 * Truck add/edit/(de)activate flows across the RHF migration. The add and
 * edit modals hold name + friendlyName in react-hook-form; isOpen /
 * isDeactivating / loading / error stay UI state. The save action POSTs (add)
 * or PATCHes (edit); the toggle action PATCHes `active`. Both refresh the
 * router on success. next/navigation + fetch are mocked so each button's
 * request contract, disabled guard, and failure surface are observable.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerRefresh = vi.fn();
const routerPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh, push: routerPush }),
}));

import { TruckActions } from "@/app/(dashboard)/admin/trucks/truck-actions";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const TRUCK = { id: 12, name: "T-101", friendlyName: "Big Blue", active: true, operatorCount: 2 };

afterEach(() => {
  routerRefresh.mockReset();
  routerPush.mockReset();
});

describe("TruckActions", () => {
  it("POSTs a new truck from the add modal and refreshes", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(jsonResponse({ id: 99 }, 201)));
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<TruckActions mode="add" />);
    fireEvent.click(screen.getByRole("button", { name: /Add Truck/ }));

    fireEvent.change(screen.getByLabelText(/Truck Name/), { target: { value: "  T-205  " } });
    fireEvent.change(screen.getByLabelText(/Friendly Name/), { target: { value: "  Red Rig  " } });

    // Two "Add Truck" buttons exist once the modal is open (trigger + submit);
    // the submit is the modal's, which is last in the DOM.
    fireEvent.click(screen.getAllByRole("button", { name: /Add Truck/ }).at(-1)!);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/trucks");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      name: "T-205",
      friendlyName: "Red Rig",
    });
    await vi.waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
  });

  it("PATCHes the existing truck from the edit modal and refreshes", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(jsonResponse({ id: 12 })));
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<TruckActions mode="edit" truck={TRUCK} />);
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));

    // Pre-filled from the truck.
    expect(screen.getByLabelText(/Truck Name/)).toHaveValue("T-101");
    fireEvent.change(screen.getByLabelText(/Friendly Name/), { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/trucks/12");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("PATCH");
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      name: "T-101",
      friendlyName: null,
    });
    await vi.waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
  });

  it("disables the save button until a truck name is entered", () => {
    renderWithProviders(<TruckActions mode="add" />);
    fireEvent.click(screen.getByRole("button", { name: /Add Truck/ }));

    const save = screen.getAllByRole("button", { name: /Add Truck/ }).at(-1)!;
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Truck Name/), { target: { value: "T-9" } });
    expect(save).not.toBeDisabled();
  });

  it("surfaces the server error detail when the save fails", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse({ detail: "A truck named T-205 already exists" }, 409)),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<TruckActions mode="add" />);
    fireEvent.click(screen.getByRole("button", { name: /Add Truck/ }));
    fireEvent.change(screen.getByLabelText(/Truck Name/), { target: { value: "T-205" } });
    fireEvent.click(screen.getAllByRole("button", { name: /Add Truck/ }).at(-1)!);

    expect(await screen.findByText("A truck named T-205 already exists")).toBeInTheDocument();
    expect(routerRefresh).not.toHaveBeenCalled();
  });

  it("PATCHes active:false through the deactivate confirmation and refreshes", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(jsonResponse({ id: 12 })));
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<TruckActions mode="edit" truck={TRUCK} />);
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.click(screen.getByRole("button", { name: /Deactivate Truck/ }));

    // Confirmation modal: the destructive confirm button reads "Deactivate".
    fireEvent.click(screen.getByRole("button", { name: /^Deactivate$/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/trucks/12");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("PATCH");
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      active: false,
    });
    await vi.waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
  });
});
