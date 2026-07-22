/**
 * Truck section behavior across the RHF migration. The default-truck
 * select auto-saves on change: it PATCHes { truckId } to /api/profile,
 * shows a brief checkmark on success, and reverts the select to its
 * initial value with a "Failed to save" message on failure. fetch is
 * stubbed so the request contract, the success checkmark, and the failure
 * revert are observable.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { TruckSection } from "@/app/(dashboard)/profile/truck-section";

const trucks = [
  { id: 1, name: "Truck 1" },
  { id: 2, name: "Truck 2" },
];

describe("TruckSection", () => {
  it("PATCHes the selected truck id and shows the saved checkmark", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(
      <TruckSection initialTruckId={null} trucks={trucks} />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "1" } });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/profile");
    const opts = fetchMock.mock.calls[0]?.[1];
    expect(opts?.method).toBe("PATCH");
    expect(JSON.parse((opts?.body as string) ?? "{}")).toEqual({ truckId: 1 });
    expect(screen.getByRole("combobox")).toHaveValue("1");
    await vi.waitFor(() => expect(container.querySelector(".lucide-check")).toBeTruthy());
  });

  it("sends null when reset to None", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<TruckSection initialTruckId={2} trucks={trucks} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      truckId: null,
    });
  });

  it("reverts the select and shows an error when the save fails", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 500 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<TruckSection initialTruckId={null} trucks={trucks} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "2" } });

    expect(await screen.findByText("Failed to save")).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("");
  });
});
