/**
 * ConflictModal — per-field conflict resolution after a 409. Verifies it
 * lists every conflicting field (label-mapped, with theirs/mine values),
 * seeds picks to "mine", lets a row flip to "theirs", honors the
 * take-all / keep-all footer shortcuts, and reports the chosen picks to
 * `onResolve` on Save.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { ConflictModal } from "@/app/(dashboard)/submissions/[id]/conflict-modal";
import type { FieldConflict } from "@/lib/submissions/patches";

const conflicts: FieldConflict[] = [
  { field: "distance", clientFrom: 40, serverNow: 42 },
  { field: "notes", clientFrom: null, serverNow: "clean run" },
];

const pendingPatches = {
  distance: { from: 40, to: 50 },
  notes: { from: null, to: "my note" },
};

function renderModal() {
  const onResolve = vi.fn();
  renderWithProviders(
    <ConflictModal
      open
      conflicts={conflicts}
      labels={{ distance: "Distance", notes: "Notes" }}
      pendingPatches={pendingPatches}
      onResolve={onResolve}
    />,
  );
  return { onResolve };
}

describe("ConflictModal", () => {
  it("renders nothing while closed", () => {
    const { container } = renderWithProviders(
      <ConflictModal
        open={false}
        conflicts={conflicts}
        pendingPatches={pendingPatches}
        onResolve={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("lists each conflicting field with its mapped label and both sides", () => {
    renderModal();
    expect(screen.getByText("Distance")).toBeInTheDocument();
    expect(screen.getByText("Notes")).toBeInTheDocument();
    // Theirs = server value; Mine = the pending patch's `to`.
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("50")).toBeInTheDocument();
    expect(screen.getByText("clean run")).toBeInTheDocument();
    expect(screen.getByText("my note")).toBeInTheDocument();
  });

  it("seeds every row to 'mine' and resolves with that default", () => {
    const { onResolve } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Save selection" }));
    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith({ distance: "mine", notes: "mine" });
  });

  it("flips a single row to 'theirs' and reports the mixed picks", () => {
    const { onResolve } = renderModal();
    // Two radios per field, named pick-<field>; the first is "theirs".
    const theirsForDistance = screen.getAllByRole("radio", { name: /Theirs:/ })[0];
    fireEvent.click(theirsForDistance);
    fireEvent.click(screen.getByRole("button", { name: "Save selection" }));
    expect(onResolve).toHaveBeenCalledWith({ distance: "theirs", notes: "mine" });
  });

  it("take-all-theirs and keep-all-mine flip every row at once", () => {
    const { onResolve } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Take all theirs" }));
    fireEvent.click(screen.getByRole("button", { name: "Save selection" }));
    expect(onResolve).toHaveBeenLastCalledWith({ distance: "theirs", notes: "theirs" });

    fireEvent.click(screen.getByRole("button", { name: "Keep all mine" }));
    fireEvent.click(screen.getByRole("button", { name: "Save selection" }));
    expect(onResolve).toHaveBeenLastCalledWith({ distance: "mine", notes: "mine" });
  });
});
