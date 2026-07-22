/**
 * Branch jetting resolution through the EntryForm boundary. Address-
 * bearing — the serialized payload carries propertyId + lateralId +
 * branchId + passes + result + optional jetting params (PSI / GPM /
 * nozzle head). The serializer has no from/to gate (branches are point-
 * anchored by the lateralId/branchId pair, not an access-point pair); it
 * gates on the address.
 *
 * Submit/serialize tests build a fully-valid `initial` directly (the
 * edit-mode shape) rather than driving the address autocomplete — the
 * form serializer is the unit under test.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getBranchJettingDefaults,
  type BranchJettingForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-jetting";
import { NozzleHead, ResultCode } from "@/lib/enum-metadata";

function renderForm(initial: BranchJettingForm) {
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

describe("EntryForm — branch jetting", () => {
  it("auto-saves the updated typed state when the plug-used flag changes", async () => {
    const { onDraftSave } = renderForm(getBranchJettingDefaults());
    fireEvent.click(screen.getByLabelText("Plug used"));
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "branchJetting",
        plugUsed: true,
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: BranchJettingForm = {
      ...getBranchJettingDefaults(),
      address: { propertyId: 42 },
      lateralId: "L2",
      branchId: "B3",
      passes: 1,
      resultCode: ResultCode.success,
      pressurePsi: 1500,
      flowGpm: 35,
      nozzleHead: NozzleHead.root_cutter,
    };
    const { onSubmit } = renderForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "branchJetting",
      branchJetting: {
        propertyId: 42,
        lateralId: "L2",
        branchId: "B3",
        passes: 1,
        resultCode: ResultCode.success,
        pressurePsi: 1500,
        flowGpm: 35,
        nozzleHead: NozzleHead.root_cutter,
      },
    });
  });

  it("blocks submit and surfaces the FormError when the address is missing", async () => {
    const { onSubmit } = renderForm(getBranchJettingDefaults());
    submitForm();
    expect(await screen.findByText("Address required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
