/**
 * Repair request through the EntryForm boundary. Simple two-text-field
 * action kind. Both fields are required (`.min(1)`) in the form schema —
 * mirroring the wire `RepairRequestInput` — so zodResolver now gates empty
 * submits client-side and surfaces per-field errors (the third test).
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getRepairRequestDefaults,
  type RepairRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/repair-request";

function renderRepairRequestForm(initial: RepairRequestForm) {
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

describe("EntryForm — repair request", () => {
  it("auto-saves the updated typed state when the equipment field changes", async () => {
    const { onDraftSave } = renderRepairRequestForm(getRepairRequestDefaults());
    fireEvent.change(screen.getByPlaceholderText("Aries launcher"), {
      target: { value: "ML crawler" },
    });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "repairRequest",
        equipmentAffected: "ML crawler",
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: RepairRequestForm = {
      ...getRepairRequestDefaults(),
      equipmentAffected: "Aries launcher",
      description: "ML cable intermittent signal",
    };
    const { onSubmit } = renderRepairRequestForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "repairRequest",
      repairRequest: {
        equipmentAffected: "Aries launcher",
        description: "ML cable intermittent signal",
      },
    });
  });

  it("blocks submit and surfaces per-field errors when required text is empty", async () => {
    const { onSubmit } = renderRepairRequestForm(getRepairRequestDefaults());
    submitForm();
    // Both fields are required in the schema (matching the wire), so
    // zodResolver gates the empty submit and shows the field errors.
    expect(await screen.findByText("Equipment affected is required")).toBeInTheDocument();
    expect(screen.getByText("Description is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
