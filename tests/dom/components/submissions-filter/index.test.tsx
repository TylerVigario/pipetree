/**
 * SubmissionsFilter — the assembled filter bar. State lives in `useFilterState`,
 * which reads the applied filter set from `useSearchParams` and writes changes
 * by pushing a new `/submissions?…` URL via `useRouter`. We mock `next/navigation`
 * so the controlled-callback path is exercised end-to-end: a status pick, an
 * operator toggle, and the clear affordance each produce the expected router push.
 *
 * The component renders both a mobile and a desktop tree (hidden via CSS only,
 * so both are in the DOM). We target the desktop OperatorFilter dropdown and the
 * desktop "Clear" button by their distinct names to stay unambiguous.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const push = vi.fn();
let currentParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => currentParams,
}));

// Imported after the mock is registered so the hook binds to the stub.
const { SubmissionsFilter } = await import("@/components/submissions-filter");

const operators = [
  { id: 1, initials: "AB", name: "Alice Brown" },
  { id: 2, initials: "CD", name: "Carl Davis" },
];

beforeEach(() => {
  push.mockClear();
  currentParams = new URLSearchParams();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SubmissionsFilter", () => {
  it("pushes a status filter to the URL when a status is picked", () => {
    render(<SubmissionsFilter operators={operators} />);
    // Both variants render a "Submitted" button (mobile + desktop); either
    // routes through the same changeStatus handler.
    fireEvent.click(screen.getAllByRole("button", { name: "Submitted" })[0]);
    expect(push).toHaveBeenCalledWith("/submissions?status=submitted");
  });

  it("pushes the toggled operator into the URL via the desktop dropdown", () => {
    render(<SubmissionsFilter operators={operators} />);
    fireEvent.click(screen.getByRole("button", { name: /All operators/ }));
    fireEvent.click(screen.getByRole("button", { name: /Carl Davis/ }));
    expect(push).toHaveBeenCalledWith("/submissions?operators=CD");
  });

  it("reflects the applied URL state in the trigger summary", () => {
    currentParams = new URLSearchParams("operators=AB,CD");
    render(<SubmissionsFilter operators={operators} />);
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("renders a Clear affordance when filters are active and resets the URL", () => {
    currentParams = new URLSearchParams("status=draft");
    render(<SubmissionsFilter operators={operators} />);
    // Desktop tree's reset button is labeled "Clear" (mobile's is "Clear filters").
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(push).toHaveBeenLastCalledWith("/submissions");
  });

  it("hides operator controls entirely when no operators are provided", () => {
    render(<SubmissionsFilter operators={[]} />);
    expect(screen.queryByRole("button", { name: /All operators/ })).not.toBeInTheDocument();
    // Status filter is still present.
    expect(within(document.body).getAllByRole("button", { name: "All" }).length).toBeGreaterThan(0);
  });
});
