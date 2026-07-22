/**
 * Identity section behavior across the RHF migration. The three name
 * fields (first / last / initials) hold form state; the Save button is
 * gated on the form being dirty, and a successful PATCH to /api/profile
 * surfaces a "Saved." banner and refreshes the route. next/navigation is
 * mocked and fetch is stubbed so the dirty gate, the request contract,
 * and the success / error surfaces are observable without a router or
 * backend.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh }),
}));

import { IdentitySection } from "@/app/(dashboard)/profile/identity-section";

const initial = {
  username: "jdoe",
  role: "operator",
  firstName: "Jane",
  lastName: "Doe",
  initials: "JD",
  email: "jane@example.com",
};

function fields(container: HTMLElement) {
  const inputs = container.querySelectorAll("input");
  return { firstName: inputs[0], lastName: inputs[1], initials: inputs[2] };
}
function submit(container: HTMLElement) {
  fireEvent.submit(container.querySelector("form")!);
}

afterEach(() => {
  routerRefresh.mockReset();
});

describe("IdentitySection", () => {
  it("hides the Save button until a field is edited", () => {
    const { container } = renderWithProviders(<IdentitySection initial={initial} />);
    expect(screen.queryByRole("button", { name: /Save changes/ })).not.toBeInTheDocument();

    fireEvent.change(fields(container).firstName, { target: { value: "Janet" } });
    expect(screen.getByRole("button", { name: /Save changes/ })).toBeInTheDocument();
  });

  it("PATCHes the edited name fields and surfaces the saved banner", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(<IdentitySection initial={initial} />);
    fireEvent.change(fields(container).firstName, { target: { value: "Janet" } });
    submit(container);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/profile");
    const opts = fetchMock.mock.calls[0]?.[1];
    expect(opts?.method).toBe("PATCH");
    expect(JSON.parse((opts?.body as string) ?? "{}")).toEqual({
      firstName: "Janet",
      lastName: "Doe",
      initials: "JD",
    });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    await vi.waitFor(() => expect(routerRefresh).toHaveBeenCalled());
  });

  it("hides the Save button again after a successful save", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(<IdentitySection initial={initial} />);
    fireEvent.change(fields(container).firstName, { target: { value: "Janet" } });
    expect(screen.getByRole("button", { name: /Save changes/ })).toBeInTheDocument();

    submit(container);

    // reset() re-baselines RHF to the saved values, so isDirty clears and the
    // Save button hides — no lingering button after a successful save.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(screen.queryByRole("button", { name: /Save changes/ })).not.toBeInTheDocument(),
    );
  });

  it("uppercases initials as they are typed", () => {
    const { container } = renderWithProviders(<IdentitySection initial={initial} />);
    fireEvent.change(fields(container).initials, { target: { value: "ab" } });
    expect(fields(container).initials).toHaveValue("AB");
  });

  it("surfaces the server error detail on a failed save", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: "Initials already in use" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderWithProviders(<IdentitySection initial={initial} />);
    fireEvent.change(fields(container).initials, { target: { value: "XY" } });
    submit(container);

    expect(await screen.findByText("Initials already in use")).toBeInTheDocument();
    expect(routerRefresh).not.toHaveBeenCalled();
  });
});
