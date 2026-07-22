/**
 * Branch cleanout request through the EntryForm boundary.
 * Address-bearing action kind: the serializer requires a propertyId
 * AND a numeric depth (`requireNumber`), so the submit test builds a
 * fully-valid `initial` directly (the edit-mode shape) rather than
 * driving the Google address autocomplete.
 *
 * The validation test exercises the depth gate specifically — a valid
 * address with an empty depth surfaces the "Depth is required"
 * FormError.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getBranchCleanoutRequestDefaults,
  type BranchCleanoutRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-cleanout-request";
import { SurfaceType } from "@/lib/enum-metadata";

function renderBranchCleanoutRequestForm(initial: BranchCleanoutRequestForm) {
  const onSubmit = vi.fn();
  const onDraftSave = vi.fn();
  renderWithProviders(
    <EntryForm
      initial={initial}
      onSubmit={onSubmit}
      onCancel={vi.fn()}
      onDraftSave={onDraftSave}
      submitLabel="Save"
      projectId={1}
    />,
    { submissionState: {} },
  );
  return { onSubmit, onDraftSave };
}

/** Submit via the form's submit event, NOT a click on the button —
 *  clicking runs happy-dom's HTML5 constraint validation first, which
 *  swallows the submit when required DOM inputs are empty. The JS
 *  serialize / FormError path is the unit under test. */
function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
}

describe("EntryForm — branch cleanout request", () => {
  it("auto-saves the updated typed state when the surface type changes", async () => {
    const { onDraftSave } = renderBranchCleanoutRequestForm(getBranchCleanoutRequestDefaults());
    const [surfaceSelect] = screen.getAllByRole("combobox");
    fireEvent.change(surfaceSelect, { target: { value: SurfaceType.landscaping } });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "branchCleanoutRequest",
        surfaceType: SurfaceType.landscaping,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: BranchCleanoutRequestForm = {
      ...getBranchCleanoutRequestDefaults(),
      address: { propertyId: 42 },
      lateralId: "L3",
      branchId: "B2",
      lateralDepth: 48,
      surfaceType: SurfaceType.concrete,
      reason: "Branch blockage, needs cleanout",
    };
    const { onSubmit } = renderBranchCleanoutRequestForm(initial);
    submitForm();
    // RHF's handleSubmit resolves asynchronously, so the onSubmit callback
    // lands on a later tick than the fireEvent.submit.
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "branchCleanoutRequest",
      branchCleanoutRequest: {
        propertyId: 42,
        lateralId: "L3",
        branchId: "B2",
        lateralDepth: 48,
        surfaceType: SurfaceType.concrete,
        reason: "Branch blockage, needs cleanout",
      },
    });
  });

  it("blocks submit and surfaces the FormError when the depth is missing", async () => {
    const initial: BranchCleanoutRequestForm = {
      ...getBranchCleanoutRequestDefaults(),
      address: { propertyId: 42 },
      reason: "Branch blockage, needs cleanout",
    };
    const { onSubmit } = renderBranchCleanoutRequestForm(initial);
    submitForm();
    expect(await screen.findByText("Depth is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
