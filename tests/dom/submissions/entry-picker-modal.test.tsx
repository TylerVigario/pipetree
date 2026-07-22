/**
 * EntryPickerModal — kind-selection modal. Verifies the static grouped
 * view renders every group, the search box filters by label, picking a
 * card fires `onSelect` with the matching `EntryType`, and the close
 * affordances (button + Escape) fire `onClose`.
 *
 * The component has no `open` prop — the parent conditionally mounts it,
 * so a render IS the "open" state.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryPickerModal } from "@/app/(dashboard)/submissions/[id]/entry-picker-modal";
import { EntryType } from "@/lib/enum-metadata";

function renderPicker() {
  const onClose = vi.fn();
  const onSelect = vi.fn();
  renderWithProviders(<EntryPickerModal onClose={onClose} onSelect={onSelect} />);
  return { onClose, onSelect };
}

describe("EntryPickerModal", () => {
  it("renders the four static kind groups when search is empty", () => {
    renderPicker();
    for (const group of ["Inspection", "Request", "Resolution", "Note"]) {
      expect(screen.getByRole("heading", { name: group })).toBeInTheDocument();
    }
    // A representative card from each group is present.
    expect(screen.getByText("Mainline Inspection")).toBeInTheDocument();
    expect(screen.getByText("Repair Request")).toBeInTheDocument();
  });

  it("filters the card list (and drops the group headings) on search", () => {
    renderPicker();
    fireEvent.change(screen.getByLabelText("Search entry types"), {
      target: { value: "cleanout" },
    });
    // Group sections collapse into a flat filtered grid.
    expect(screen.queryByRole("heading", { name: "Inspection" })).not.toBeInTheDocument();
    expect(screen.getByText("Lateral Cleanout Request")).toBeInTheDocument();
    expect(screen.getByText("Branch Cleanout Install")).toBeInTheDocument();
    // A non-matching label is gone.
    expect(screen.queryByText("Mainline Inspection")).not.toBeInTheDocument();
  });

  it("shows an empty-state message when nothing matches", () => {
    renderPicker();
    fireEvent.change(screen.getByLabelText("Search entry types"), {
      target: { value: "zzzznope" },
    });
    expect(screen.getByText(/No entries match/)).toBeInTheDocument();
  });

  it("fires onSelect with the EntryType when a card is clicked", () => {
    const { onSelect } = renderPicker();
    fireEvent.click(screen.getByText("Lateral Inspection"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(EntryType.lateral_inspection);
  });

  it("fires onSelect via Enter when the filter narrows to a single match", () => {
    const { onSelect } = renderPicker();
    const input = screen.getByLabelText("Search entry types");
    fireEvent.change(input, { target: { value: "TC Request" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(EntryType.traffic_control_request);
  });

  it("fires onClose from the close button and the Escape key", () => {
    const { onClose } = renderPicker();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
