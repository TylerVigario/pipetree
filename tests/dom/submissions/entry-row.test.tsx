/**
 * EntryRow — the store-backed list row. Collapsed it shows the entry
 * type label + per-kind summary + "Saved <time>" + edit/move/delete
 * controls; expanded (when the store's `editingEntryId` matches and the
 * row is view-only) it swaps in the read-only DetailFrame.
 *
 * Tests cover: collapsed render, edit-open dispatch via the store,
 * delete callback, the view-only detail swap, and the editable-gated
 * move/delete controls. The row reads `useSubmissionState`, so every
 * render opts into the submission store via `submissionState`.
 *
 * Fixtures are trimmed to the fields the row + its summary read, cast
 * via `as unknown as` per the reducer-test convention.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

// The collapsed row mounts `EntryAttachments`, whose
// `useUploadStatusForScope` reads the resumable-upload IndexedDB queue
// on mount. happy-dom has no IndexedDB, so the real hook throws an
// unhandled rejection. Stub it to an empty scope — upload-queue status
// is orthogonal to the row-rendering behavior under test here.
vi.mock("@/lib/uploads/use-upload-status", () => ({
  useUploadStatusForScope: () => [],
  useUploadStatus: () => ({ activeCount: 0, items: [] }),
}));

import { EntryRow } from "@/app/(dashboard)/submissions/[id]/entry-row";
import { EntryType } from "@/lib/enum-metadata";
import type { LoadedEntry } from "@/lib/submissions/entries/load";

const noteEntry = (id: number, text = "watch for gas line"): LoadedEntry =>
  ({
    kind: "note",
    text,
    entry: {
      id,
      entryType: EntryType.note,
      notes: null,
      updatedAt: new Date("2026-01-01T15:30:00Z"),
      attachments: [],
    },
  }) as unknown as LoadedEntry;

function baseArgs(over: Record<string, unknown> = {}) {
  return {
    entry: noteEntry(11),
    idx: 0,
    isLast: false,
    editable: true,
    categoryRequirementsByEntryType: {},
    submissionId: 1,
    projectLocation: null,
    projectId: 1,
    timeZone: "America/Los_Angeles",
    siblingAccessPointIds: [],
    draftSaving: false,
    recentlyArrived: false,
    moveEntry: vi.fn(),
    setPendingDeleteId: vi.fn(),
    updateEntry: vi.fn(),
    startLateralFromTap: vi.fn(),
    startBranchInspection: vi.fn(),
    ...over,
  };
}

describe("EntryRow", () => {
  it("renders the entry-type label and the per-kind summary when collapsed", () => {
    const args = baseArgs();

    renderWithProviders(<EntryRow {...args} />, { submissionState: {} });
    expect(screen.getByText("Note")).toBeInTheDocument();
    expect(screen.getByText("watch for gas line")).toBeInTheDocument();
    expect(screen.getByText(/^Saved /)).toBeInTheDocument();
  });

  it("dispatches edit-open into the store when the row body is clicked", () => {
    const args = baseArgs();

    const { store } = renderWithProviders(<EntryRow {...args} />, {
      submissionState: {},
    });
    // The summary text lives inside the row's open-edit <button>.
    fireEvent.click(screen.getByText("watch for gas line"));
    expect(store!.getState().editingEntryId).toBe(11);
  });

  it("calls setPendingDeleteId with the entry id when the trash button is clicked", () => {
    const setPendingDeleteId = vi.fn();
    const args = baseArgs({ setPendingDeleteId });

    const { container } = renderWithProviders(<EntryRow {...args} />, {
      submissionState: {},
    });
    // Trash is the last control button in the editable action cluster.
    const buttons = container.querySelectorAll("button");
    fireEvent.click(buttons[buttons.length - 1]);
    expect(setPendingDeleteId).toHaveBeenCalledWith(11);
  });

  it("renders the read-only detail (with a Close button) when editing and view-only", () => {
    const args = baseArgs({ editable: false });
    renderWithProviders(<EntryRow {...args} />, { submissionState: { editingEntryId: 11 } });
    // DetailFrame chrome: title + Close, and the note body.
    expect(screen.getByText("Note")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(screen.getByText("watch for gas line")).toBeInTheDocument();
  });

  it("hides the move/delete controls when the row is not editable", () => {
    const setPendingDeleteId = vi.fn();
    const args = baseArgs({ editable: false, setPendingDeleteId });

    const { container } = renderWithProviders(<EntryRow {...args} />, {
      submissionState: {},
    });
    // No trash control rendered → nothing fires it. The summary text is
    // still present (collapsed, view-only row).
    expect(screen.getByText("watch for gas line")).toBeInTheDocument();
    // Reuse the same "last button" heuristic: it must NOT be the trash
    // (which would call setPendingDeleteId).
    const buttons = container.querySelectorAll("button");
    if (buttons.length) fireEvent.click(buttons[buttons.length - 1]);
    expect(setPendingDeleteId).not.toHaveBeenCalled();
  });
});
