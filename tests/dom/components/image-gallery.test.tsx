/**
 * ImageGallery is exported via next/dynamic (ssr:false), so the first
 * render is the loading placeholder — tests await the resolved tree with
 * `findBy*` before interacting. Behavior under test: index navigation
 * (bar + on-image arrows, with wrap-around), thumbnail selection, the
 * fullscreen lightbox open/close, and the empty-state guard.
 */

import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../helpers/render";
import { ImageGallery } from "@/components/image-gallery";

describe("ImageGallery", () => {
  it("renders the empty-state message when there are no images", async () => {
    renderWithProviders(<ImageGallery images={[]} />);
    expect(await screen.findByText("No images available")).toBeInTheDocument();
  });

  it("advances the index when the on-image Next arrow is clicked", async () => {
    renderWithProviders(<ImageGallery images={["/a.jpg", "/b.jpg", "/c.jpg"]} />);
    expect(await screen.findByText("1 / 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
  });

  it("wraps from the first image to the last when Previous is clicked at index 0", async () => {
    renderWithProviders(<ImageGallery images={["/a.jpg", "/b.jpg"]} />);
    expect(await screen.findByText("1 / 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous image" }));
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
  });

  it("jumps to the selected thumbnail's index", async () => {
    renderWithProviders(<ImageGallery images={["/a.jpg", "/b.jpg", "/c.jpg"]} />);
    expect(await screen.findByText("1 / 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Thumbnail 3" }));
    expect(screen.getByText("3 / 3")).toBeInTheDocument();
  });

  it("opens the fullscreen lightbox on image click and closes it via the close button", async () => {
    renderWithProviders(<ImageGallery images={["/a.jpg", "/b.jpg"]} />);
    const mainImage = await screen.findByAltText("Image 1 of 2");
    fireEvent.click(mainImage);
    const close = screen.getByLabelText("Close fullscreen");
    expect(close).toBeInTheDocument();
    fireEvent.click(close);
    expect(screen.queryByLabelText("Close fullscreen")).not.toBeInTheDocument();
  });
});
