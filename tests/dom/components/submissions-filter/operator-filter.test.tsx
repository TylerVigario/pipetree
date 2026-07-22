/**
 * OperatorFilter — multi-select dropdown over operator initials. The trigger
 * summarizes the selection ("All operators" / single initials / "N selected");
 * opening reveals a checkbox row per operator that toggles via `onToggle`, plus
 * a "Clear selection" row (only when something is selected) that fires `onClear`.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { OperatorFilter } from "@/components/submissions-filter/operator-filter";

const operators = [
  { id: 1, initials: "AB", name: "Alice Brown" },
  { id: 2, initials: "CD", name: "Carl Davis" },
  { id: 3, initials: "EF", name: "Erin Frost" },
];

describe("OperatorFilter", () => {
  it("summarizes an empty selection as 'All operators'", () => {
    render(
      <OperatorFilter
        operators={operators}
        selectedOperators={[]}
        onToggle={() => {}}
        onClear={() => {}}
      />,
    );
    expect(screen.getByText("All operators")).toBeInTheDocument();
  });

  it("summarizes a multi-selection as a count", () => {
    render(
      <OperatorFilter
        operators={operators}
        selectedOperators={["AB", "CD"]}
        onToggle={() => {}}
        onClear={() => {}}
      />,
    );
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("opens the dropdown and toggles an operator by initials", () => {
    const onToggle = vi.fn();
    render(
      <OperatorFilter
        operators={operators}
        selectedOperators={[]}
        onToggle={onToggle}
        onClear={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /All operators/ }));
    fireEvent.click(screen.getByRole("button", { name: /Carl Davis/ }));
    expect(onToggle).toHaveBeenCalledWith("CD");
  });

  it("renders a checked checkbox for already-selected operators", () => {
    render(
      <OperatorFilter
        operators={operators}
        selectedOperators={["AB"]}
        onToggle={() => {}}
        onClear={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "AB" }));
    const checkboxes = screen.getAllByRole("checkbox");
    // First option (Alice/AB) is selected → checked; others unchecked.
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).not.toBeChecked();
  });

  it("shows 'Clear selection' only when something is selected and fires onClear", () => {
    const onClear = vi.fn();
    render(
      <OperatorFilter
        operators={operators}
        selectedOperators={["AB"]}
        onToggle={() => {}}
        onClear={onClear}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "AB" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
