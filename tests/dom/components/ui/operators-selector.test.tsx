/**
 * OperatorsSelector — owner + collaborator chip row over a fixed operator list.
 * The owner is the filled chip (PMs can reopen it to reassign via onChangeOwner);
 * collaborators are bordered chips with an X (onRemoveCollaborator); the
 * "+ Add operator" dropdown lists everyone not already owner/collaborator and
 * fires onAddCollaborator. Permission flags gate which controls are interactive.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { OperatorsSelector, type OperatorOption } from "@/components/ui/operators-selector";

const operators: OperatorOption[] = [
  { id: 1, name: "Alice Brown" },
  { id: 2, name: "Carl Davis" },
  { id: 3, name: "Erin Frost" },
];

function renderSelector(over: Partial<ComponentProps<typeof OperatorsSelector>> = {}) {
  const props = {
    operators,
    ownerId: 1,
    collaboratorIds: [] as number[],
    canPickOwner: true,
    canManageCollaborators: true,
    onChangeOwner: vi.fn(),
    onAddCollaborator: vi.fn(),
    onRemoveCollaborator: vi.fn(),
    ...over,
  };
  render(<OperatorsSelector {...props} />);
  return props;
}

describe("OperatorsSelector", () => {
  it("renders the owner chip with the owner's name and badge", () => {
    renderSelector({ ownerId: 2 });
    expect(screen.getByText("Carl Davis")).toBeInTheDocument();
    expect(screen.getByText("owner")).toBeInTheDocument();
  });

  it("reassigns ownership through the owner dropdown", () => {
    const props = renderSelector({ ownerId: 1 });
    fireEvent.click(screen.getByRole("button", { name: /Alice Brown/ }));
    fireEvent.click(screen.getByRole("option", { name: "Erin Frost" }));
    expect(props.onChangeOwner).toHaveBeenCalledWith(3);
  });

  it("adds a collaborator from the add dropdown, excluding owner + existing", () => {
    const props = renderSelector({ ownerId: 1, collaboratorIds: [2] });
    fireEvent.click(screen.getByRole("button", { name: /Add operator/ }));
    // Owner (Alice) and existing collaborator (Carl) are excluded; only Erin.
    expect(screen.getByRole("option", { name: "Erin Frost" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Carl Davis" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Erin Frost" }));
    expect(props.onAddCollaborator).toHaveBeenCalledWith(3);
  });

  it("removes a collaborator via its chip's X control", () => {
    const props = renderSelector({ ownerId: 1, collaboratorIds: [2] });
    fireEvent.click(screen.getByRole("button", { name: "Remove Carl Davis" }));
    expect(props.onRemoveCollaborator).toHaveBeenCalledWith(2);
  });

  it("locks all controls when disabled — no owner dropdown, no add button", () => {
    renderSelector({ ownerId: 1, collaboratorIds: [2], disabled: true });
    // Owner chip is non-interactive (no dropdown opens), add control absent.
    fireEvent.click(screen.getByText("Alice Brown"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add operator/ })).not.toBeInTheDocument();
    // A plain collaborator with no self-remove right shows no X either.
    expect(screen.queryByRole("button", { name: "Remove Carl Davis" })).not.toBeInTheDocument();
  });
});
