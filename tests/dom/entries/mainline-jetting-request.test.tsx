/**
 * Mainline jetting request through the EntryForm boundary. Mainline is
 * the project-scoped request kind — no Property association, so the
 * serialized payload carries the from/to access-point pair + reason +
 * jetting flags but no propertyId.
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
  getMainlineJettingRequestDefaults,
  type MainlineJettingRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/mainline-jetting-request";
import { AccessPointType } from "@/lib/enum-metadata";

function renderForm(initial: MainlineJettingRequestForm) {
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

describe("EntryForm — mainline jetting request", () => {
  it("auto-saves the updated typed state when the dewatering flag changes", async () => {
    const { onDraftSave } = renderForm(getMainlineJettingRequestDefaults());
    fireEvent.click(screen.getByLabelText("DW"));
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "mainlineJettingRequest",
        dewatering: true,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: MainlineJettingRequestForm = {
      ...getMainlineJettingRequestDefaults(),
      fromType: AccessPointType.M,
      fromId: "1",
      toType: AccessPointType.M,
      toId: "2",
      reason: "Blockage at 120ft",
      plugRequired: true,
    };
    const { onSubmit } = renderForm(initial);
    submitForm();
    // RHF's handleSubmit resolves asynchronously, so the onSubmit callback
    // lands on a later tick than the fireEvent.submit.
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "mainlineJettingRequest",
      mainlineJettingRequest: {
        fromType: AccessPointType.M,
        toType: AccessPointType.M,
        reason: "Blockage at 120ft",
        plugRequired: true,
      },
    });
  });

  it("blocks submit and surfaces the FormError when the from access point is missing", async () => {
    const { onSubmit } = renderForm(getMainlineJettingRequestDefaults());
    submitForm();
    expect(await screen.findByText("From access point is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
