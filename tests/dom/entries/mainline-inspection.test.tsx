/**
 * Mainline inspection through the EntryForm boundary. Mainline is the
 * project-scoped inspection kind — no Property association, so the
 * serialized payload carries from/to access points + distance + result
 * but no propertyId.
 *
 * Submit/serialize tests build a fully-valid `initial` directly (the
 * edit-mode shape) rather than driving the access-point pickers — the
 * form serializer is the unit under test.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getMainlineInspectionDefaults,
  type MainlineInspectionForm,
} from "@/app/(dashboard)/submissions/[id]/entries/mainline-inspection";
import { AccessPointType, ResultCode } from "@/lib/enum-metadata";

function renderMainlineForm(initial: MainlineInspectionForm) {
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

describe("EntryForm — mainline inspection", () => {
  it("auto-saves the updated typed state when the distance field changes", async () => {
    const { onDraftSave } = renderMainlineForm(getMainlineInspectionDefaults());
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "120" } });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "mainlineInspection",
        distance: 120,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: MainlineInspectionForm = {
      ...getMainlineInspectionDefaults(),
      fromType: AccessPointType.M,
      toType: AccessPointType.M,
      resultCode: ResultCode.success,
      distance: 200,
    };
    const { onSubmit } = renderMainlineForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "mainlineInspection",
      mainlineInspection: {
        fromType: AccessPointType.M,
        toType: AccessPointType.M,
        distance: 200,
        resultCode: ResultCode.success,
      },
    });
  });

  it("blocks submit and surfaces the FormError when result is missing", async () => {
    const { onSubmit } = renderMainlineForm(getMainlineInspectionDefaults());
    submitForm();
    expect(await screen.findByText("Result is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
