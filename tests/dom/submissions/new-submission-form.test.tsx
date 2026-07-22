/**
 * New-submission (NewDailyForm) behavior through the RHF migration. The
 * form carries a wide field surface (work date, truck, project picker,
 * and — for brand-new projects — client + location), persists a
 * sessionStorage draft, and on submit either creates the project chain
 * first or posts straight to /api/submissions. These tests pin the
 * existing-project happy path, the new-project pin guard, the 409
 * "already exists" redirect, and the server-error surface. LocationPicker
 * is stubbed (Maps SDK); next/navigation + fetch are mocked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerPush = vi.fn();
const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, refresh: routerRefresh }),
}));

vi.mock("@/components/ui/location-picker", () => ({
  LocationPicker: ({
    open,
    onConfirm,
  }: {
    open: boolean;
    onConfirm: (r: { lat: number; lng: number; radiusMeters: number }) => void;
  }) =>
    open ? (
      <button
        type="button"
        onClick={() => onConfirm({ lat: 36.7, lng: -119.7, radiusMeters: 804.672 })}
      >
        mock-confirm-location
      </button>
    ) : null,
}));

import { NewDailyForm } from "@/app/(dashboard)/submissions/new/new-submission-form";

const PROJECTS = [{ id: 11, name: "RIVERDALE", active: true }];
const TRUCKS = [{ id: 5, name: "Truck 5", friendlyName: null }];
const BASE = {
  projects: PROJECTS,
  clients: [] as { id: number; name: string }[],
  trucks: TRUCKS,
  initialDate: "2026-06-25",
  currentUserId: 3,
};

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** URL-routed fetch with an overridable /api/submissions response. */
function routedFetch(submissions?: Response | (() => Response)) {
  return vi.fn<typeof fetch>((input) => {
    const url = urlOf(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.includes("/api/submissions")) {
      const r = typeof submissions === "function" ? submissions() : submissions;
      return Promise.resolve(r ?? json({ id: 77 }, 201));
    }
    if (url.includes("/api/places/reverse-geocode")) {
      return Promise.resolve(json({ city: "Riverdale", state: "CA" }));
    }
    if (url.includes("/api/projects")) return Promise.resolve(json({ id: 50 }, 201));
    if (url.includes("/api/clients")) return Promise.resolve(json({ id: 9 }, 201));
    return Promise.resolve(json([]));
  });
}

function submissionCall(fetchMock: ReturnType<typeof routedFetch>) {
  return fetchMock.mock.calls.find(
    (c) => urlOf(c[0]).includes("/api/submissions") && c[1]?.method === "POST",
  );
}

function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: /Start Submission/ }).closest("form")!);
}
function selectExistingProject(name: string) {
  fireEvent.focus(screen.getByPlaceholderText("Search or create project..."));
  fireEvent.click(screen.getByText(name));
}
function typeNewProject(name: string) {
  const input = screen.getByPlaceholderText("Search or create project...");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: name } });
  fireEvent.click(screen.getByText(new RegExp(`Use .*as new project`)));
}

beforeEach(() => {
  sessionStorage.clear();
});
afterEach(() => {
  routerPush.mockReset();
  routerRefresh.mockReset();
  sessionStorage.clear();
});

describe("NewDailyForm", () => {
  it("POSTs an existing-project submission and navigates to it", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewDailyForm {...BASE} />);
    selectExistingProject("RIVERDALE");
    submitForm();

    await vi.waitFor(() => expect(submissionCall(fetchMock)).toBeTruthy());
    const body = JSON.parse((submissionCall(fetchMock)?.[1]?.body as string) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      workDate: "2026-06-25",
      projectId: 11,
      truckId: 5,
      userId: 3,
    });
    expect(body.projectName).toBeUndefined();
    await vi.waitFor(() => expect(routerPush).toHaveBeenCalledWith("/submissions/77"));
  });

  it("guards a new project against submitting without a pin", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewDailyForm {...BASE} />);
    typeNewProject("new place");
    submitForm();

    expect(
      await screen.findByText("Please set the project location on the map"),
    ).toBeInTheDocument();
    expect(submissionCall(fetchMock)).toBeFalsy();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("redirects to the existing submission on a 409 conflict", async () => {
    const fetchMock = routedFetch(
      () =>
        new Response(JSON.stringify({ id: 99 }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewDailyForm {...BASE} />);
    selectExistingProject("RIVERDALE");
    submitForm();

    await vi.waitFor(() => expect(routerPush).toHaveBeenCalledWith("/submissions/99"));
  });

  it("surfaces the server error detail on a failed create", async () => {
    const fetchMock = routedFetch(
      () =>
        new Response(JSON.stringify({ detail: "Truck already dispatched" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewDailyForm {...BASE} />);
    selectExistingProject("RIVERDALE");
    submitForm();

    expect(await screen.findByText("Truck already dispatched")).toBeInTheDocument();
    expect(routerPush).not.toHaveBeenCalled();
  });
});
