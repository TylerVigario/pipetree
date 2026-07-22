/**
 * Branch cleaning through the EntryForm boundary. Address-bearing
 * action kind: serializer requires a propertyId, so the submit test
 * builds a fully-valid `initial` directly (the edit-mode shape) rather
 * than driving the Google address autocomplete.
 *
 * `serializeBranchCleaning` has no JS field gate beyond the address
 * (cleaningMethod / resultCode default to valid enum members), so the
 * third test asserts the address gate blocks submit.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getBranchCleaningDefaults,
  type BranchCleaningForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-cleaning";
import { CleaningMethod, ResultCode } from "@/lib/enum-metadata";

function renderBranchCleaningForm(initial: BranchCleaningForm) {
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

describe("EntryForm — branch cleaning", () => {
  it("auto-saves the updated typed state when the cleaning method changes", async () => {
    const { onDraftSave } = renderBranchCleaningForm(getBranchCleaningDefaults());
    const [methodSelect] = screen.getAllByRole("combobox");
    fireEvent.change(methodSelect, { target: { value: CleaningMethod.manual_rodding } });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "branchCleaning",
        cleaningMethod: CleaningMethod.manual_rodding,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: BranchCleaningForm = {
      ...getBranchCleaningDefaults(),
      address: { propertyId: 42 },
      lateralId: "L3",
      branchId: "B2",
      cleaningMethod: CleaningMethod.flex_shaft,
      resultCode: ResultCode.success,
    };
    const { onSubmit } = renderBranchCleaningForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "branchCleaning",
      branchCleaning: {
        propertyId: 42,
        lateralId: "L3",
        branchId: "B2",
        cleaningMethod: CleaningMethod.flex_shaft,
        resultCode: ResultCode.success,
      },
    });
  });

  it("blocks submit and surfaces the FormError when the address is missing", async () => {
    const { onSubmit } = renderBranchCleaningForm(getBranchCleaningDefaults());
    submitForm();
    expect(await screen.findByText("Address required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
