/**
 * ProjectFilter — debounced project search input with a suggestion dropdown.
 * Typing fires `onSearchChange`; the dropdown opens once the input is non-empty
 * and renders one button per suggestion; clicking a suggestion fires `onSelect`
 * with its name. The optional `onEnter` path fires on the Enter key.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ProjectFilter } from "@/components/submissions-filter/project-filter";
import type { Project } from "@/types/api";

const suggestions: Project[] = [
  { id: 1, name: "MAIN STREET REHAB" },
  { id: 2, name: "OAK AVENUE LINING" },
];

describe("ProjectFilter", () => {
  it("fires onSearchChange as the operator types", () => {
    const onSearchChange = vi.fn();
    render(
      <ProjectFilter
        value=""
        suggestions={[]}
        loading={false}
        onSearchChange={onSearchChange}
        onSelect={() => {}}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("Search project..."), {
      target: { value: "oak" },
    });
    expect(onSearchChange).toHaveBeenCalledWith("oak");
  });

  it("renders suggestion buttons once the input has text", () => {
    render(
      <ProjectFilter
        value=""
        suggestions={suggestions}
        loading={false}
        onSearchChange={() => {}}
        onSelect={() => {}}
      />,
    );
    // Dropdown is gated on a non-empty input value — type to open it.
    fireEvent.change(screen.getByPlaceholderText("Search project..."), {
      target: { value: "rehab" },
    });
    expect(screen.getByRole("button", { name: "MAIN STREET REHAB" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OAK AVENUE LINING" })).toBeInTheDocument();
  });

  it("fires onSelect with the picked suggestion name", () => {
    const onSelect = vi.fn();
    render(
      <ProjectFilter
        value=""
        suggestions={suggestions}
        loading={false}
        onSearchChange={() => {}}
        onSelect={onSelect}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("Search project..."), {
      target: { value: "oak" },
    });
    fireEvent.click(screen.getByRole("button", { name: "OAK AVENUE LINING" }));
    expect(onSelect).toHaveBeenCalledWith("OAK AVENUE LINING");
  });

  it("shows a 'Searching...' affordance while loading with no results", () => {
    render(
      <ProjectFilter
        value=""
        suggestions={[]}
        loading
        onSearchChange={() => {}}
        onSelect={() => {}}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("Search project..."), {
      target: { value: "ma" },
    });
    expect(screen.getByText("Searching...")).toBeInTheDocument();
  });

  it("fires onEnter with the current value on the Enter key", () => {
    const onEnter = vi.fn();
    render(
      <ProjectFilter
        value="MAIN"
        suggestions={[]}
        loading={false}
        onSearchChange={() => {}}
        onSelect={() => {}}
        onEnter={onEnter}
      />,
    );
    fireEvent.keyDown(screen.getByPlaceholderText("Search project..."), { key: "Enter" });
    expect(onEnter).toHaveBeenCalledWith("MAIN");
  });
});
