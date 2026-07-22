/**
 * Identity section of the admin user-detail page. Holds the editable name /
 * initials / email fields and PATCHes only the changed keys to
 * /api/users/[id], surfacing a "Saved." banner and refreshing the router on
 * success. A client-side email-format gate blocks the network call. The
 * initials field force-uppercases its value. next/navigation + fetch are
 * mocked so the request contract, the pre-network guard, and the failure
 * surface are observable without a router context or backend.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh, push: vi.fn() }),
}));

import { IdentitySection } from "@/app/(dashboard)/admin/users/[id]/identity-section";

const INITIAL = {
  username: "jdoe",
  firstName: "Jane",
  lastName: "Doe",
  initials: "JD",
  email: "jane@example.com",
};

function renderSection() {
  return renderWithProviders(<IdentitySection userId={42} initial={INITIAL} />);
}

afterEach(() => {
  routerRefresh.mockReset();
});

describe("IdentitySection", () => {
  it("PATCHes only the changed fields (initials upper-cased) and refreshes on success", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderSection();
    fireEvent.change(screen.getByDisplayValue("Jane"), { target: { value: "Janet" } });
    fireEvent.change(screen.getByDisplayValue("JD"), { target: { value: "xy" } });
    fireEvent.submit(container.querySelector("form")!);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/users/42");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "PATCH" });
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1]?.body as string) ?? "{}")).toEqual({
      firstName: "Janet",
      initials: "XY",
    });

    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    await vi.waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
  });

  it("blocks submit and shows the format error for an invalid email", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderSection();
    fireEvent.change(screen.getByDisplayValue("jane@example.com"), {
      target: { value: "not-an-email" },
    });

    expect(await screen.findByText("Not a valid email format.")).toBeInTheDocument();

    fireEvent.submit(container.querySelector("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(routerRefresh).not.toHaveBeenCalled();
  });

  it("surfaces the server error detail on a failed save", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: "Email already in use" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = renderSection();
    fireEvent.change(screen.getByDisplayValue("Jane"), { target: { value: "Janet" } });
    fireEvent.submit(container.querySelector("form")!);

    expect(await screen.findByText("Email already in use")).toBeInTheDocument();
    expect(routerRefresh).not.toHaveBeenCalled();
  });
});
