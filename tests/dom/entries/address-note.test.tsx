/**
 * Address note through the EntryForm boundary. Address-bearing note
 * kind with a required `propertyId` gate in the serializer.
 *
 * The note field is an unlabeled <textarea> (the only textarea the form
 * renders); the address search input shares the `textbox` role, so the
 * note field is selected by its tag among the textboxes.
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
  getAddressNoteDefaults,
  type AddressNoteForm,
} from "@/app/(dashboard)/submissions/[id]/entries/address-note";

function renderAddressNoteForm(initial: AddressNoteForm) {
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

/** The note <textarea> carries no placeholder and shares the `textbox`
 *  role with the address search input — pick it out by tag name. */
function noteTextarea() {
  return screen
    .getAllByRole("textbox")
    .find((el): el is HTMLTextAreaElement => el.tagName === "TEXTAREA")!;
}

/** Submit via the form's submit event, NOT a click on the button —
 *  clicking runs happy-dom's HTML5 constraint validation first, which
 *  swallows the submit when required DOM inputs are empty. The JS
 *  serialize / FormError path is the unit under test. */
function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
}

describe("EntryForm — address note", () => {
  it("auto-saves the updated typed state when the note text changes", async () => {
    const { onDraftSave } = renderAddressNoteForm(getAddressNoteDefaults());
    fireEvent.change(noteTextarea(), { target: { value: "gate code 4821" } });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "addressNote",
        text: "gate code 4821",
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: AddressNoteForm = {
      ...getAddressNoteDefaults(),
      address: { propertyId: 42 },
      text: "gate code 4821",
    };
    const { onSubmit } = renderAddressNoteForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "addressNote",
      addressNote: {
        propertyId: 42,
        text: "gate code 4821",
      },
    });
  });

  it("blocks submit and surfaces the FormError when the address is missing", async () => {
    const initial: AddressNoteForm = { ...getAddressNoteDefaults(), text: "gate code 4821" };
    const { onSubmit } = renderAddressNoteForm(initial);
    submitForm();
    expect(await screen.findByText("Address required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
