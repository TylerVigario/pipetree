/**
 * Branch inspection through the EntryForm boundary. Branch is an
 * address-bearing inspection kind — the serializer requires a resolved
 * propertyId plus from/to access points, distance, and a result.
 *
 * Submit/serialize tests build a fully-valid `initial` directly (the
 * edit-mode shape) rather than driving the Google address autocomplete —
 * the form serializer is the unit under test, not AddressInput.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getBranchInspectionDefaults,
  type BranchInspectionForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-inspection";
import { AccessPointType, ResultCode } from "@/lib/enum-metadata";

function renderBranchForm(initial: BranchInspectionForm) {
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

describe("EntryForm — branch inspection", () => {
  it("auto-saves the updated typed state when the distance field changes", async () => {
    const { onDraftSave } = renderBranchForm(getBranchInspectionDefaults());
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "40" } });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "branchInspection",
        distance: 40,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: BranchInspectionForm = {
      ...getBranchInspectionDefaults(),
      address: { propertyId: 42 },
      toType: AccessPointType.F,
      resultCode: ResultCode.success,
      distance: 60,
    };
    const { onSubmit } = renderBranchForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "branchInspection",
      branchInspection: {
        propertyId: 42,
        fromType: AccessPointType.F,
        toType: AccessPointType.F,
        distance: 60,
        resultCode: ResultCode.success,
      },
    });
  });

  it("blocks submit and surfaces the FormError when result is missing", async () => {
    const { onSubmit } = renderBranchForm(getBranchInspectionDefaults());
    submitForm();
    expect(await screen.findByText("Result is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
