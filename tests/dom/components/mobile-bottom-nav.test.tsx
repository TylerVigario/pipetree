/**
 * MobileBottomNav derives its link set from the caller's capabilities
 * (canSeeDashboard swaps Dashboard for Clients; canUpload gates the
 * center quick-action) and marks the active item from usePathname.
 * next/navigation is mocked so the pathname is controllable per test.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";

let pathname = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
}));

import { MobileBottomNav } from "@/components/mobile-bottom-nav";

afterEach(() => {
  pathname = "/";
});

describe("MobileBottomNav", () => {
  it("shows the Dashboard link (not Clients) when canSeeDashboard is true", () => {
    renderWithProviders(<MobileBottomNav canUpload canSeeDashboard latestDraftId={null} />);
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.queryByText("Clients")).not.toBeInTheDocument();
  });

  it("swaps Dashboard for Clients when canSeeDashboard is false", () => {
    renderWithProviders(<MobileBottomNav canUpload canSeeDashboard={false} latestDraftId={null} />);
    expect(screen.getByText("Clients")).toBeInTheDocument();
    expect(screen.queryByText("Dashboard")).not.toBeInTheDocument();
  });

  it("renders the quick-action as Resume pointing at the latest draft when one exists", () => {
    renderWithProviders(<MobileBottomNav canUpload canSeeDashboard latestDraftId={77} />);
    const resume = screen.getByRole("link", { name: /Resume/ });
    expect(resume).toHaveAttribute("href", "/submissions/77");
  });

  it("renders the quick-action as New when there is no draft, and hides it without upload rights", () => {
    const { unmount } = renderWithProviders(
      <MobileBottomNav canUpload canSeeDashboard latestDraftId={null} />,
    );
    expect(screen.getByRole("link", { name: /New/ })).toHaveAttribute("href", "/submissions/new");
    unmount();

    renderWithProviders(<MobileBottomNav canUpload={false} canSeeDashboard latestDraftId={null} />);
    expect(screen.queryByText("New")).not.toBeInTheDocument();
  });

  it("applies the active style to the link matching the current pathname", () => {
    pathname = "/projects/5";
    renderWithProviders(<MobileBottomNav canUpload canSeeDashboard latestDraftId={null} />);
    // Projects matches via startsWith("/projects") → active navy color.
    const projects = screen.getByRole("link", { name: /Projects/ });
    expect(projects.className).toContain("text-[#1e3a5f]");
    // Submissions doesn't match → muted color.
    const submissions = screen.getByRole("link", { name: /Submissions/ });
    expect(submissions.className).toContain("text-gray-500");
  });
});
