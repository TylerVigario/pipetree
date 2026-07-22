/**
 * Lateral inspection through the EntryForm boundary. Exemplar for the
 * address-bearing / required-field entry kinds.
 *
 * Submit/serialize tests build a fully-valid `initial` directly (the
 * edit-mode shape) instead of driving the Google address autocomplete —
 * the form serializer is the unit under test, not AddressInput.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getLateralInspectionDefaults,
  type LateralInspectionForm,
} from "@/app/(dashboard)/submissions/[id]/entries/lateral-inspection";
import { AccessPointType, ResultCode } from "@/lib/enum-metadata";

function renderLateralForm(initial: LateralInspectionForm) {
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

describe("EntryForm — lateral inspection", () => {
  it("auto-saves the updated typed state when the distance field changes", async () => {
    const { onDraftSave } = renderLateralForm(getLateralInspectionDefaults());
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "75" } });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "lateralInspection",
        distance: 75,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: LateralInspectionForm = {
      ...getLateralInspectionDefaults(),
      address: { propertyId: 42 },
      toType: AccessPointType.M,
      resultCode: ResultCode.success,
      distance: 50,
    };
    const { onSubmit } = renderLateralForm(initial);
    submitForm();
    // RHF's handleSubmit resolves asynchronously, so the onSubmit callback
    // lands on a later tick than the fireEvent.submit.
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "lateralInspection",
      lateralInspection: {
        propertyId: 42,
        distance: 50,
        resultCode: ResultCode.success,
        toType: AccessPointType.M,
      },
    });
  });

  it("blocks submit and surfaces the FormError when result is missing", async () => {
    const { onSubmit } = renderLateralForm(getLateralInspectionDefaults());
    submitForm();
    expect(await screen.findByText("Result is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
