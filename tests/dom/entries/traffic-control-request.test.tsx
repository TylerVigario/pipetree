/**
 * Traffic control request through the EntryForm boundary. Single
 * access-point action kind whose serializer throws when no access type
 * is picked.
 *
 * Submit/serialize tests build a fully-valid `initial` directly (the
 * edit-mode shape) — the form serializer is the unit under test, not
 * the AccessPointInput suggestion machinery.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { EntryForm } from "@/app/(dashboard)/submissions/[id]/entry-form";
import {
  getTrafficControlRequestDefaults,
  type TrafficControlRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/traffic-control-request";
import { AccessPointType } from "@/lib/enum-metadata";

function renderTrafficControlForm(initial: TrafficControlRequestForm) {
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

describe("EntryForm — traffic control request", () => {
  it("auto-saves the updated typed state when the reason field changes", async () => {
    const { onDraftSave } = renderTrafficControlForm(getTrafficControlRequestDefaults());
    fireEvent.change(screen.getByPlaceholderText("Lane closure needed for setup"), {
      target: { value: "Flagger needed at MH 12" },
    });
    await vi.waitFor(() =>
      expect(onDraftSave.mock.calls.at(-1)?.[0]).toMatchObject({
        kind: "trafficControlRequest",
        reason: "Flagger needed at MH 12",
      }),
    );
  });

  it("submits a serialized payload from a complete initial", async () => {
    const initial: TrafficControlRequestForm = {
      ...getTrafficControlRequestDefaults(),
      accessType: AccessPointType.M,
      accessId: "M1",
      reason: "Lane closure for setup",
    };
    const { onSubmit } = renderTrafficControlForm(initial);
    submitForm();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      kind: "trafficControlRequest",
      trafficControlRequest: {
        accessType: AccessPointType.M,
        accessId: "M1",
        reason: "Lane closure for setup",
      },
    });
  });

  it("blocks submit and surfaces the FormError when the access point is missing", async () => {
    const { onSubmit } = renderTrafficControlForm(getTrafficControlRequestDefaults());
    submitForm();
    expect(await screen.findByText("Access point is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
