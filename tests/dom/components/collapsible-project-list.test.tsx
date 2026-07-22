/**
 * CollapsibleProjectList shows up to `initialCount` project chips and a
 * toggle to expand/collapse the rest. Tests pin the slice math, the
 * toggle's visibility flip, the no-toggle case when everything already
 * fits, and the null render on an empty list.
 */

import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { CollapsibleProjectList } from "@/components/collapsible-project-list";

function projects(n: number) {
  return Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `Project ${i + 1}` }));
}

describe("CollapsibleProjectList", () => {
  it("renders nothing when the project list is empty", () => {
    const { container } = renderWithProviders(<CollapsibleProjectList projects={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows only the first initialCount projects collapsed", () => {
    renderWithProviders(<CollapsibleProjectList projects={projects(6)} initialCount={2} />);
    expect(screen.getByText("Project 1")).toBeInTheDocument();
    expect(screen.getByText("Project 2")).toBeInTheDocument();
    expect(screen.queryByText("Project 3")).not.toBeInTheDocument();
  });

  it("reveals the remaining projects when expanded and re-hides them on collapse", () => {
    renderWithProviders(<CollapsibleProjectList projects={projects(6)} initialCount={2} />);
    fireEvent.click(screen.getByRole("button", { name: /Show all 6 projects/ }));
    expect(screen.getByText("Project 6")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Show less/ }));
    expect(screen.queryByText("Project 6")).not.toBeInTheDocument();
  });

  it("omits the toggle when the list fits within initialCount", () => {
    renderWithProviders(<CollapsibleProjectList projects={projects(3)} initialCount={4} />);
    expect(screen.getByText("Project 3")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
