/**
 * ProjectCombobox — search-or-create combobox over a project list (prop, no
 * network). Project names are upper-cased; substring matches list directly and
 * fuzzy near-misses (Levenshtein) appear under a "Similar" header. Picking an
 * existing project fires `onChange(name, id)`; the create affordance uppercases
 * the typed name and fires `onChange(NAME, null)`.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ProjectCombobox, type ProjectOption } from "@/components/ui/project-combobox";

const projects: ProjectOption[] = [
  { id: 1, name: "MAIN STREET REHAB" },
  { id: 2, name: "OAK AVENUE LINING" },
  { id: 3, name: "PINE COURT REPAIR" },
];

describe("ProjectCombobox", () => {
  it("lists substring matches as the user types", () => {
    render(<ProjectCombobox projects={projects} value="" onChange={() => {}} />);
    fireEvent.focus(screen.getByRole("combobox"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "oak" } });
    expect(screen.getByRole("button", { name: /OAK AVENUE LINING/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /PINE COURT REPAIR/ })).not.toBeInTheDocument();
  });

  it("fires onChange with name + id when an existing project is picked", () => {
    const onChange = vi.fn();
    render(<ProjectCombobox projects={projects} value="" onChange={onChange} />);
    fireEvent.focus(screen.getByRole("combobox"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "main" } });
    fireEvent.click(screen.getByRole("button", { name: /MAIN STREET REHAB/ }));
    expect(onChange).toHaveBeenCalledWith("MAIN STREET REHAB", 1);
  });

  it("surfaces fuzzy near-misses under a Similar header", () => {
    render(<ProjectCombobox projects={projects} value="" onChange={() => {}} />);
    fireEvent.focus(screen.getByRole("combobox"));
    // "rehob" is a 1-edit typo of "REHAB" — not a substring match, so the whole
    // name lands in the Similar group rather than the direct matches.
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "main street rehob" } });
    expect(screen.getByText("Similar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /MAIN STREET REHAB/ })).toBeInTheDocument();
  });

  it("offers an uppercased create affordance and fires onChange(NAME, null)", () => {
    const onChange = vi.fn();
    render(<ProjectCombobox projects={projects} value="" onChange={onChange} />);
    fireEvent.focus(screen.getByRole("combobox"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "elm drive" } });
    fireEvent.click(screen.getByRole("button", { name: /Use .*ELM DRIVE.* as new project/ }));
    expect(onChange).toHaveBeenCalledWith("ELM DRIVE", null);
  });

  it("shows the selected value summary when closed", () => {
    render(<ProjectCombobox projects={projects} value="MAIN STREET REHAB" onChange={() => {}} />);
    expect(screen.getByText(/Selected:/)).toBeInTheDocument();
    expect(screen.getByText("MAIN STREET REHAB")).toBeInTheDocument();
  });
});
