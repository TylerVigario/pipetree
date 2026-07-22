/**
 * Lateral cleaning through the EntryForm boundary. Address-bearing
 * action kind: serializer requires a propertyId, so the submit test
 * builds a fully-valid `initial` directly (the edit-mode shape) rather
 * than driving the Google address autocomplete.
 *
 * `serializeLateralCleaning` has no JS field gate beyond the address
 * (cleaningMethod / resultCode default to valid enum members), so the
 * third test asserts a minimal-data submit succeeds rather than a
 * blocked one.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getLateralCleaningDefaults,
  type LateralCleaningForm,
} from "@/app/(dashboard)/submissions/[id]/entries/lateral-cleaning";
import { CleaningMethod, ResultCode } from "@/lib/enum-metadata";

function renderLateralCleaningForm(initial: LateralCleaningForm) {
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

describe("EntryForm — lateral cleaning", () => {
  it("auto-saves the updated typed state when the cleaning method changes", async () => {
    const { onDraftSave } = renderLateralCleaningForm(getLateralCleaningDefaults());
    const [methodSelect] = screen.getAllByRole("combobox");
    fireEvent.change(methodSelect, { target: { value: CleaningMethod.flex_shaft } });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "lateralCleaning",
        cleaningMethod: CleaningMethod.flex_shaft,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: LateralCleaningForm = {
      ...getLateralCleaningDefaults(),
      address: { propertyId: 42 },
      lateralId: "L3",
      cleaningMethod: CleaningMethod.powered_rodder,
      resultCode: ResultCode.success,
    };
    const { onSubmit } = renderLateralCleaningForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "lateralCleaning",
      lateralCleaning: {
        propertyId: 42,
        lateralId: "L3",
        cleaningMethod: CleaningMethod.powered_rodder,
        resultCode: ResultCode.success,
      },
    });
  });

  it("blocks submit and surfaces the FormError when the address is missing", async () => {
    const { onSubmit } = renderLateralCleaningForm(getLateralCleaningDefaults());
    submitForm();
    expect(await screen.findByText("Address required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
