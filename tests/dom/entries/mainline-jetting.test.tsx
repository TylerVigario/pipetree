/**
 * Mainline jetting resolution through the EntryForm boundary. Mainline is
 * the project-scoped resolution kind — no Property association, so the
 * serialized payload carries the from/to access-point pair + passes +
 * result + optional jetting params (PSI / GPM / nozzle head).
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
  getMainlineJettingDefaults,
  type MainlineJettingForm,
} from "@/app/(dashboard)/submissions/[id]/entries/mainline-jetting";
import { AccessPointType, NozzleHead, ResultCode } from "@/lib/enum-metadata";

function renderForm(initial: MainlineJettingForm) {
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

describe("EntryForm — mainline jetting", () => {
  it("auto-saves the updated typed state when the plug-used flag changes", async () => {
    const { onDraftSave } = renderForm(getMainlineJettingDefaults());
    fireEvent.click(screen.getByLabelText("Plug used"));
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "mainlineJetting",
        plugUsed: true,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: MainlineJettingForm = {
      ...getMainlineJettingDefaults(),
      fromType: AccessPointType.M,
      fromId: "1",
      toType: AccessPointType.M,
      toId: "2",
      passes: 3,
      resultCode: ResultCode.success,
      pressurePsi: 2500,
      flowGpm: 60,
      nozzleHead: NozzleHead.rotary,
    };
    const { onSubmit } = renderForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "mainlineJetting",
      mainlineJetting: {
        fromType: AccessPointType.M,
        toType: AccessPointType.M,
        passes: 3,
        resultCode: ResultCode.success,
        pressurePsi: 2500,
        flowGpm: 60,
        nozzleHead: NozzleHead.rotary,
      },
    });
  });

  it("blocks submit and surfaces the FormError when the from access point is missing", async () => {
    const { onSubmit } = renderForm(getMainlineJettingDefaults());
    submitForm();
    expect(await screen.findByText("From access point is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
