/**
 * PasswordStrength — derives a strength label/bar + per-requirement
 * checklist from the `password` prop.
 *
 * Behavior under test: empty input shows no label, a weak password and
 * a fully-valid one produce different labels, the requirement checklist
 * is always present, and the exported `isPasswordValid` agrees with the
 * "all met" state.
 */

import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../helpers/render";
import { isPasswordValid, PasswordStrength } from "@/components/ui/password-strength";

describe("PasswordStrength", () => {
  it("shows no strength label for an empty password", () => {
    renderWithProviders(<PasswordStrength password="" />);
    for (const label of ["Weak", "Fair", "Good", "Strong"]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
  });

  it("labels a single-criterion password Weak", () => {
    renderWithProviders(<PasswordStrength password="a" />);
    expect(screen.getByText("Weak")).toBeInTheDocument();
    expect(screen.queryByText("Strong")).not.toBeInTheDocument();
  });

  it("labels a fully-compliant password Strong", () => {
    renderWithProviders(<PasswordStrength password="Abcdef123!@#" />);
    expect(screen.getByText("Strong")).toBeInTheDocument();
    expect(screen.queryByText("Weak")).not.toBeInTheDocument();
  });

  it("always renders the full requirement checklist", () => {
    renderWithProviders(<PasswordStrength password="abc" />);
    expect(screen.getByText("At least 12 characters")).toBeInTheDocument();
    expect(screen.getByText("Uppercase letter")).toBeInTheDocument();
    expect(screen.getByText("Lowercase letter")).toBeInTheDocument();
    expect(screen.getByText("Number")).toBeInTheDocument();
    expect(screen.getByText("Special character")).toBeInTheDocument();
  });

  it("isPasswordValid agrees with the Strong state", () => {
    expect(isPasswordValid("Abcdef123!@#")).toBe(true);
    expect(isPasswordValid("short")).toBe(false);
  });
});
