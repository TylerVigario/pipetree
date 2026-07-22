/**
 * Admin add-user modal behavior through the RHF migration. Field state
 * lives in react-hook-form; UI state (server error, async availability
 * results, the "initials manually edited" latch) stays in `useState`.
 *
 * The form POSTs the assembled user to /api/users and, on success, closes
 * the modal (`onClose`) and revalidates via Next's `useRouter().refresh()`.
 * It also debounce-fetches /api/users/check-availability while the operator
 * types. Both next/navigation and fetch are mocked so the request contract,
 * the role-driven conditional fields, the collision/format guard, and the
 * server-error surface are observable without a router context or backend.
 *
 * Inputs aren't label-associated, so fields are queried by placeholder.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerPush = vi.fn();
const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, refresh: routerRefresh }),
}));

import { UserModal } from "@/app/(dashboard)/admin/users/user-modal";

const TRUCKS = [{ id: 1, name: "Truck 1", friendlyName: null }];

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Stub fetch: GET /check-availability echoes `available: true` for every
 * asked field (so the debounced poll settles instead of looping on a new
 * results object), and POST /api/users yields a fresh response per call.
 */
function installFetch(onPost: () => Response) {
  const fetchMock = vi.fn<typeof fetch>((input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/users/check-availability")) {
      const params = new URL(url, "http://localhost").searchParams;
      const body: Record<string, { available: boolean }> = {};
      for (const key of ["username", "email", "initials"]) {
        if (params.has(key)) body[key] = { available: true };
      }
      return Promise.resolve(jsonResponse(body, 200));
    }
    return Promise.resolve(onPost());
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const username = () => screen.getByPlaceholderText("jsmith");
const firstName = () => screen.getByPlaceholderText("John");
const lastName = () => screen.getByPlaceholderText("Smith");
const email = () => screen.getByPlaceholderText("jsmith@example.com");
const form = () => username().closest("form")!;

const onClose = vi.fn();

afterEach(() => {
  routerPush.mockReset();
  routerRefresh.mockReset();
  onClose.mockReset();
});

describe("UserModal", () => {
  it("renders the create-mode fields and an editable role select for admins", () => {
    renderWithProviders(<UserModal open onClose={onClose} trucks={TRUCKS} isAdmin />);

    expect(screen.getByText("Add New User")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add User" })).toBeInTheDocument();
    expect(username()).toBeInTheDocument();
    expect(firstName()).toBeInTheDocument();
    expect(email()).toBeInTheDocument();
    // Admin gets the role <select> (its options are the only place
    // "Manager" appears).
    expect(screen.getByRole("option", { name: "Manager" })).toBeInTheDocument();
  });

  it("renders the role read-only (no select) for non-admins", () => {
    renderWithProviders(<UserModal open onClose={onClose} trucks={TRUCKS} isAdmin={false} />);

    expect(screen.queryByRole("option", { name: "Manager" })).not.toBeInTheDocument();
    const roleField = screen.getByDisplayValue("Operator");
    expect(roleField).toBeDisabled();
  });

  it("swaps the truck select for the notifications checkbox as the role changes", () => {
    renderWithProviders(<UserModal open onClose={onClose} trucks={TRUCKS} isAdmin />);

    // Operator (default): truck select shown, notifications hidden.
    expect(screen.getByRole("option", { name: "None" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    const roleSelect = screen.getByRole("option", { name: "Manager" }).closest("select")!;
    fireEvent.change(roleSelect, { target: { value: "manager" } });

    // Manager (PM+): notifications shown, truck select hidden.
    expect(screen.getByRole("checkbox")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "None" })).not.toBeInTheDocument();
  });

  it("POSTs the assembled user (auto-derived initials included), then closes and refreshes", async () => {
    const fetchMock = installFetch(() => jsonResponse({ id: 1 }, 201));
    renderWithProviders(<UserModal open onClose={onClose} trucks={TRUCKS} isAdmin />);

    fireEvent.change(username(), { target: { value: "jsmith" } });
    fireEvent.change(firstName(), { target: { value: "John" } });
    fireEvent.change(lastName(), { target: { value: "Smith" } });
    fireEvent.change(email(), { target: { value: "jsmith@example.com" } });
    fireEvent.submit(form());

    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true),
    );
    const postCall = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(postCall[0]).toBe("/api/users");
    expect(JSON.parse(postCall[1]!.body as string)).toEqual({
      username: "jsmith",
      firstName: "John",
      lastName: "Smith",
      email: "jsmith@example.com",
      role: "operator",
      initials: "JS", // auto-computed from John + Smith
      truckId: null,
      notifyNewSubmissions: true,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("surfaces the server error detail and stays open on a failed create", async () => {
    installFetch(() => jsonResponse({ detail: "That username is already taken" }, 409));
    renderWithProviders(<UserModal open onClose={onClose} trucks={TRUCKS} isAdmin />);

    fireEvent.change(username(), { target: { value: "jsmith" } });
    fireEvent.submit(form());

    expect(await screen.findByText("That username is already taken")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(routerRefresh).not.toHaveBeenCalled();
  });

  it("flags a malformed email and disables submit", () => {
    renderWithProviders(<UserModal open onClose={onClose} trucks={TRUCKS} isAdmin />);

    fireEvent.change(email(), { target: { value: "a@b" } });

    expect(screen.getByText("Not a valid email format.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add User" })).toBeDisabled();
  });
});
