/**
 * Lateral cleanout install through the EntryForm boundary.
 * Address-bearing action kind: the serializer requires only a
 * propertyId (depth is `optionalNumber`; installLocation / materials
 * are HTML-required only), so the submit test builds a fully-valid
 * `initial` directly (the edit-mode shape) rather than driving the
 * Google address autocomplete.
 *
 * The only JS gate is the address, so the third test asserts the
 * address gate blocks submit.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getLateralCleanoutInstallDefaults,
  type LateralCleanoutInstallForm,
} from "@/app/(dashboard)/submissions/[id]/entries/lateral-cleanout-install";

function renderLateralCleanoutInstallForm(initial: LateralCleanoutInstallForm) {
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

describe("EntryForm — lateral cleanout install", () => {
  it("auto-saves the updated typed state when the depth field changes", async () => {
    const { onDraftSave } = renderLateralCleanoutInstallForm(getLateralCleanoutInstallDefaults());
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "42" } });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "lateralCleanoutInstall",
        depth: 42,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: LateralCleanoutInstallForm = {
      ...getLateralCleanoutInstallDefaults(),
      address: { propertyId: 42 },
      lateralId: "L3",
      installLocation: "Front yard",
      depth: 36,
      materials: "3' 4\" Sch-40 PVC",
    };
    const { onSubmit } = renderLateralCleanoutInstallForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "lateralCleanoutInstall",
      lateralCleanoutInstall: {
        propertyId: 42,
        lateralId: "L3",
        installLocation: "Front yard",
        depth: 36,
        materials: "3' 4\" Sch-40 PVC",
      },
    });
  });

  it("blocks submit and surfaces the FormError when the address is missing", async () => {
    const initial: LateralCleanoutInstallForm = {
      ...getLateralCleanoutInstallDefaults(),
      installLocation: "Front yard",
      materials: "3' 4\" Sch-40 PVC",
    };
    const { onSubmit } = renderLateralCleanoutInstallForm(initial);
    submitForm();
    expect(await screen.findByText("Address required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
