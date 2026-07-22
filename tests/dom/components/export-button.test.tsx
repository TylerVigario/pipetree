/**
 * ExportButton GETs an endpoint, then turns the response into a synthetic
 * anchor-click download (filename from Content-Disposition, falling back
 * to the prop). Tests stub fetch to drive the success path (assert the
 * call + that the flow completes), the server-error path (assert the
 * surfaced message), and the default disabled-while-loading guard.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import ExportButton from "@/components/export-button";

function zipResponse(filename = "proj.zip") {
  return new Response(new Blob(["zip-bytes"]), {
    status: 200,
    headers: {
      "Content-Disposition": `attachment; filename="${filename}"`,
      "content-type": "application/zip",
    },
  });
}

describe("ExportButton", () => {
  it("fetches the configured endpoint when clicked", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(zipResponse()));
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ExportButton endpoint="/api/projects/5/export" />);
    fireEvent.click(screen.getByRole("button"));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/projects/5/export");
  });

  it("surfaces the server-provided error message when the export fails", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: "Project not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ExportButton endpoint="/api/projects/9/export" />);
    fireEvent.click(screen.getByRole("button"));

    expect(await screen.findByText("Project not found")).toBeInTheDocument();
  });

  it("falls back to a status-based message when the error body is unparseable", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response("not json", { status: 500, headers: { "content-type": "text/html" } }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ExportButton endpoint="/api/projects/9/export" />);
    fireEvent.click(screen.getByRole("button"));

    expect(await screen.findByText("Export failed with status 500")).toBeInTheDocument();
  });

  it("disables the button while a request is in flight", async () => {
    let release!: () => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(zipResponse());
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(<ExportButton endpoint="/api/projects/5/export" />);
    const button = screen.getByRole("button");
    fireEvent.click(button);

    await vi.waitFor(() => expect(button).toBeDisabled());
    release();
  });
});
