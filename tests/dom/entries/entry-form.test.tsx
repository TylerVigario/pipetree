/**
 * EntryForm draft-autosave seam. Exemplar for store-backed editor
 * components, and the contract the RHF migration (PR2) must preserve:
 *   - no draft-save on initial mount,
 *   - editing a field drives onDraftSave with the updated typed state,
 *   - submitting emits the serialized typed wire payload.
 *
 * Asserts OBSERVABLE behavior (not the useState-vs-RHF mechanism) so the
 * net stays green across the form-layer migration.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import { getNoteDefaults } from "@/app/(dashboard)/submissions/[id]/entries/note";

function renderNoteForm(over: Record<string, unknown> = {}) {
  const onSubmit = vi.fn();
  const onDraftSave = vi.fn();
  const onCancel = vi.fn();
  renderWithProviders(
    <EntryForm
      initial={getNoteDefaults()}
      onSubmit={onSubmit}
      onCancel={onCancel}
      onDraftSave={onDraftSave}
      submitLabel="Save"
      projectId={1}
      {...over}
    />,
    { submissionState: {} },
  );
  return { onSubmit, onDraftSave, onCancel };
}

describe("EntryForm — draft autosave seam", () => {
  it("does not auto-save on initial mount", () => {
    const { onDraftSave } = renderNoteForm();
    expect(onDraftSave).not.toHaveBeenCalled();
  });

  it("auto-saves the updated typed state when a field changes", async () => {
    const { onDraftSave } = renderNoteForm();
    fireEvent.change(screen.getByPlaceholderText("Free-form note..."), {
      target: { value: "broken main at 120ft" },
    });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "note",
        text: "broken main at 120ft",
      }),
    );
  });

  it("submits the serialized typed wire payload", async () => {
    const { onSubmit } = renderNoteForm();
    fireEvent.change(screen.getByPlaceholderText("Free-form note..."), {
      target: { value: "note text" },
    });
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);
    // RHF's handleSubmit resolves asynchronously.
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      kind: "note",
      notes: null,
      note: { text: "note text" },
    });
  });
});
