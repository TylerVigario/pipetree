/**
 * New-project form behavior through the RHF migration. Field state lives
 * in react-hook-form; the form resolves a client (selected or created),
 * reverse-geocodes the picked pin to city/state, then POSTs to
 * /api/projects and navigates to the new project on success. The
 * LocationPicker is a Google-Maps-bound modal — it's mocked down to a
 * single "confirm" trigger so the pin-set path is observable without the
 * Maps SDK. next/navigation + fetch are mocked so the pre-network guard,
 * the request contract, and the failure surface are testable.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

const routerPush = vi.fn();
const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, refresh: routerRefresh }),
}));

// LocationPicker pulls in @vis.gl/react-google-maps; stub it to a single
// confirm button that fires onConfirm with a fixed pin result.
vi.mock("@/components/ui/location-picker", () => ({
  LocationPicker: ({
    open,
    onConfirm,
  }: {
    open: boolean;
    onConfirm: (r: {
      lat: number;
      lng: number;
      radiusMeters: number;
      houseNumber?: string;
      streetName?: string;
      address?: string;
      placeId?: string;
    }) => void;
  }) =>
    open ? (
      <button
        type="button"
        onClick={() =>
          onConfirm({
            lat: 36.7,
            lng: -119.7,
            radiusMeters: 804.672,
            houseNumber: "100",
            streetName: "Main St",
            address: "100 Main St",
            placeId: "PID-1",
          })
        }
      >
        mock-confirm-location
      </button>
    ) : null,
}));

import { NewProjectForm } from "@/app/(dashboard)/projects/new/new-project-form";

const CLIENTS = [{ id: 9, name: "City of Riverdale" }];

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** URL-routed fetch: geocode → city/state, clients/projects → ids. */
function routedFetch(over: { projects?: Response | (() => Response) } = {}) {
  return vi.fn<typeof fetch>((input) => {
    const url = urlOf(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.includes("/api/places/reverse-geocode")) {
      return Promise.resolve(json({ city: "Riverdale", state: "CA" }));
    }
    if (url.includes("/api/projects")) {
      const r = typeof over.projects === "function" ? over.projects() : over.projects;
      return Promise.resolve(r ?? json({ id: 42 }, 201));
    }
    if (url.includes("/api/clients")) {
      return Promise.resolve(json({ id: 9 }, 201));
    }
    return Promise.resolve(json([]));
  });
}

function projectCall(fetchMock: ReturnType<typeof routedFetch>) {
  return fetchMock.mock.calls.find((c) => urlOf(c[0]).includes("/api/projects"));
}

function nameInput() {
  return screen.getByLabelText(/Project Name/);
}
function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: /Create Project/ }).closest("form")!);
}
function selectClient(name: string) {
  fireEvent.focus(screen.getByPlaceholderText("Search or create client..."));
  fireEvent.click(screen.getByText(name));
}
function setLocation() {
  fireEvent.click(screen.getByRole("button", { name: /Set project location on map/ }));
  fireEvent.click(screen.getByRole("button", { name: "mock-confirm-location" }));
}

afterEach(() => {
  routerPush.mockReset();
  routerRefresh.mockReset();
});

describe("NewProjectForm", () => {
  it("uppercases the name, resolves client + pin, POSTs the project, and navigates", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewProjectForm clients={CLIENTS} />);
    fireEvent.change(nameInput(), { target: { value: "riverdale tiger block" } });
    selectClient("City of Riverdale");
    setLocation();
    submitForm();

    await vi.waitFor(() => expect(projectCall(fetchMock)).toBeTruthy());
    const body = JSON.parse((projectCall(fetchMock)?.[1]?.body as string) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      name: "RIVERDALE TIGER BLOCK",
      clientId: 9,
      city: "Riverdale",
      state: "CA",
      latitude: 36.7,
      longitude: -119.7,
      radius: 804.672,
      houseNumber: "100",
      streetName: "Main St",
      address: "100 Main St",
      placeId: "PID-1",
    });
    await vi.waitFor(() => expect(routerPush).toHaveBeenCalledWith("/projects/42"));
  });

  it("blocks submit and shows the required-name error when the name is empty", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewProjectForm clients={CLIENTS} />);
    submitForm();

    expect(await screen.findByText("Project name is required")).toBeInTheDocument();
    expect(projectCall(fetchMock)).toBeFalsy();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("requires a pin before submitting", async () => {
    const fetchMock = routedFetch();
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewProjectForm clients={CLIENTS} />);
    fireEvent.change(nameInput(), { target: { value: "no location" } });
    submitForm();

    expect(
      await screen.findByText("Please set the project location on the map"),
    ).toBeInTheDocument();
    expect(projectCall(fetchMock)).toBeFalsy();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("surfaces the server error detail on a failed create", async () => {
    const fetchMock = routedFetch({
      projects: () =>
        new Response(JSON.stringify({ detail: "A project with that name exists" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<NewProjectForm clients={CLIENTS} />);
    fireEvent.change(nameInput(), { target: { value: "dup project" } });
    selectClient("City of Riverdale");
    setLocation();
    submitForm();

    expect(await screen.findByText("A project with that name exists")).toBeInTheDocument();
    expect(routerPush).not.toHaveBeenCalled();
  });
});
