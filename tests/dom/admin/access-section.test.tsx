/**
 * Access section of the admin user-detail page. Holds role (radios), active
 * (checkbox), and truck assignment (select), and PATCHes them to
 * /api/users/[id]. Truck only applies to operators — flipping role away from
 * operator nulls the truck in the payload. Role/active are only sent when the
 * caller can edit privileged fields. next/navigation + fetch are mocked so the
 * request contract, the not-dirty disable, and the privileged-field gating are
 * observable without a router context or backend.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh, push: vi.fn() }),
}));

import { AccessSection } from "@/app/(dashboard)/admin/users/[id]/access-section";

const TRUCKS = [
  { id: 3, name: "Truck 3", friendlyName: null },
  { id: 4, name: "Truck 4", friendlyName: "Big Blue" },
];

function renderSection(
  over: {
    initial?: { role: string; active: boolean; truckId: number | null };
    canEditPrivileged?: boolean;
  } = {},
) {
  return renderWithProviders(
    <AccessSection
      userId={7}
      callerId={99}
      initial={over.initial ?? { role: "operator", active: true, truckId: 3 }}
      trucks={TRUCKS}
      canEditPrivileged={over.canEditPrivileged ?? true}
    />,
  );
}

function ok() {
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 200 })));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  routerRefresh.mockReset();
});

describe("AccessSection", () => {
  it("PATCHes the changed truck (with role + active) and refreshes on success", async () => {
    const fetchMock = ok();
    renderSection();

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /Save access/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/users/7");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "PATCH" });
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      truckId: 4,
      role: "operator",
      active: true,
    });

    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    await vi.waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
  });

  it("nulls the truck in the payload when role flips away from operator", async () => {
    const fetchMock = ok();
    renderSection();

    fireEvent.click(screen.getByRole("radio", { name: /Admin/ }));
    // Truck select is gone once role is no longer operator.
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Save access/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      truckId: null,
      role: "admin",
      active: true,
    });
  });

  it("disables Save until a field is dirty", () => {
    ok();
    renderSection();

    expect(screen.getByRole("button", { name: /Save access/ })).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "4" } });
    expect(screen.getByRole("button", { name: /Save access/ })).toBeEnabled();
  });

  it("omits role + active from the payload when the caller can't edit privileged fields", async () => {
    const fetchMock = ok();
    renderSection({ canEditPrivileged: false });

    expect(screen.getByText("Only admins can change role.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Admin/ })).toBeDisabled();

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /Save access/ }));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      truckId: 4,
    });
  });

  it("surfaces the server error detail on a failed save", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: "Truck unavailable" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderSection();

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /Save access/ }));

    expect(await screen.findByText("Truck unavailable")).toBeInTheDocument();
    expect(routerRefresh).not.toHaveBeenCalled();
  });
});
