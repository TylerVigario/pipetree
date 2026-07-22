/**
 * Modal + ConfirmModal — open/close gating and dismissal affordances.
 *
 * Behavior under test: children render only when `open`, the backdrop
 * click / Escape key both fire `onClose`, and ConfirmModal wires its
 * confirm/cancel buttons and disables them while `loading`.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../../helpers/render";
import { ConfirmModal, Modal, ModalHeader } from "@/components/ui/modal";

describe("Modal", () => {
  it("renders nothing when closed and the children when open", () => {
    const { rerender } = renderWithProviders(
      <Modal open={false} onClose={vi.fn()}>
        <ModalHeader>Hidden</ModalHeader>
      </Modal>,
    );
    expect(screen.queryByText("Hidden")).not.toBeInTheDocument();
    rerender(
      <Modal open={true} onClose={vi.fn()}>
        <ModalHeader>Visible</ModalHeader>
      </Modal>,
    );
    expect(screen.getByText("Visible")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("fires onClose when the backdrop is clicked", () => {
    const onClose = vi.fn();
    renderWithProviders(
      <Modal open={true} onClose={onClose}>
        <div>body</div>
      </Modal>,
    );
    // The backdrop is the aria-hidden overlay behind the dialog.
    fireEvent.click(document.querySelector('[aria-hidden="true"]')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("fires onClose when Escape is pressed", () => {
    const onClose = vi.fn();
    renderWithProviders(
      <Modal open={true} onClose={onClose}>
        <div>body</div>
      </Modal>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("ConfirmModal", () => {
  it("renders the title/message and wires confirm + cancel", () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    renderWithProviders(
      <ConfirmModal
        open={true}
        onClose={onClose}
        onConfirm={onConfirm}
        title="Delete entry?"
        message="This cannot be undone."
        confirmLabel="Delete"
      />,
    );
    expect(screen.getByText("Delete entry?")).toBeInTheDocument();
    expect(screen.getByText("This cannot be undone.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables the buttons and shows a wait label while loading", () => {
    renderWithProviders(
      <ConfirmModal
        open={true}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="Delete entry?"
        message="This cannot be undone."
        confirmLabel="Delete"
        loading
      />,
    );
    expect(screen.getByRole("button", { name: "Please wait..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });
});
