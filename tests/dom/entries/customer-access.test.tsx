/**
 * Customer access through the EntryForm boundary. Address-bearing
 * action kind with a required `propertyId` gate in the serializer.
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
  getCustomerAccessDefaults,
  type CustomerAccessForm,
} from "@/app/(dashboard)/submissions/[id]/entries/customer-access";
import { AccessOutcome } from "@/lib/enum-metadata";

function renderCustomerAccessForm(initial: CustomerAccessForm) {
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

describe("EntryForm — customer access", () => {
  it("auto-saves the updated typed state when the outcome changes", async () => {
    const { onDraftSave } = renderCustomerAccessForm(getCustomerAccessDefaults());
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: AccessOutcome.denied },
    });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "customerAccess",
        outcome: AccessOutcome.denied,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: CustomerAccessForm = {
      ...getCustomerAccessDefaults(),
      address: { propertyId: 42 },
      attemptTime: "09:30",
      outcome: AccessOutcome.no_answer,
    };
    const { onSubmit } = renderCustomerAccessForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "customerAccess",
      customerAccess: {
        propertyId: 42,
        attemptTime: "09:30",
        outcome: AccessOutcome.no_answer,
      },
    });
  });

  it("blocks submit and surfaces the FormError when the address is missing", async () => {
    const { onSubmit } = renderCustomerAccessForm(getCustomerAccessDefaults());
    submitForm();
    expect(await screen.findByText("Address required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
