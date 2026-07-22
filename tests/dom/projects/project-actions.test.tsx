/**
 * ProjectActions — the project header action cluster (Archive/Unarchive
 * toggle + an Edit modal for name / client / location). NOTE: despite the
 * "sidecar action chips" guess in the assignment, this component is the
 * project edit/archive control surface, not a pipe-tree chip strip — the
 * sidecar chips live inside addresses-tab / mainline-tab. Tests cover the
 * archive PATCH, opening the edit modal, and the Save PATCH.
 *
 * It depends on LocationPicker (Google Maps) but only mounts it inside
 * the modal (open=false until the location button is clicked), so the map
 * is never exercised here.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { ProjectActions } from "@/app/(dashboard)/projects/[id]/project-actions";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function renderActions(over: Partial<Parameters<typeof ProjectActions>[0]> = {}) {
  return renderWithProviders(
    <ProjectActions
      projectId={7}
      currentName="Riverdale Sewer"
      currentClientId={3}
      currentClientName="Acme"
      currentLat={40}
      currentLng={-74}
      currentCity="Riverdale"
      currentState="NJ"
      currentHouseNumber={null}
      currentStreetName={null}
      currentAddress={null}
      currentPlaceId={null}
      currentRadius={500}
      locationLocked={false}
      active
      {...over}
    />,
    { mapsApiKey: "test-key" },
  );
}

describe("ProjectActions", () => {
  it("PATCHes active:false and refreshes when an active project is archived", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("{}", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderActions({ active: true });
    fireEvent.click(screen.getByRole("button", { name: /Archive/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/projects/7");
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string) as {
      active?: boolean;
    };
    expect(body).toMatchObject({ active: false });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("shows the Unarchive control for an archived project", () => {
    renderActions({ active: false });
    expect(screen.getByRole("button", { name: /Unarchive/ })).toBeInTheDocument();
  });

  it("opens the edit modal pre-filled with the current name", () => {
    renderActions();
    expect(screen.queryByText("Edit Project")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
    expect(screen.getByText("Edit Project")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Riverdale Sewer")).toBeInTheDocument();
  });

  it("PATCHes the edited name on Save Changes", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("{}", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderActions();
    fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
    fireEvent.change(screen.getByDisplayValue("Riverdale Sewer"), {
      target: { value: "Riverdale Phase 2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          (c) =>
            c[0] === "/api/projects/7" &&
            (c[1] as RequestInit)?.method === "PATCH" &&
            (JSON.parse((c[1] as RequestInit).body as string) as { name?: string }).name ===
              "Riverdale Phase 2",
        ),
      ).toBe(true),
    );
  });
});
