"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight, X, ImageOff, Printer } from "lucide-react";

interface ImageGalleryProps {
  images: string[];
  downloadUrl?: string;
}

function ImageGalleryInner({ images, downloadUrl }: ImageGalleryProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [failedImages, setFailedImages] = useState<Set<number>>(new Set());

  const handleImageError = (index: number) => {
    setFailedImages((prev) => new Set(prev).add(index));
  };

  if (images.length === 0) {
    return <div className="text-center text-gray-500 py-8">No images available</div>;
  }

  const currentImage = images[currentIndex];

  const goToPrevious = () => {
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : images.length - 1));
  };

  const goToNext = () => {
    setCurrentIndex((prev) => (prev < images.length - 1 ? prev + 1 : 0));
  };

  return (
    <div className="flex flex-col items-center w-full">
      {/* Controls bar - matches PDF viewer style */}
      <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-4 mb-4 p-2 bg-gray-100 rounded-lg w-full max-w-fit">
        {/* Page navigation */}
        <div className="flex items-center gap-2">
          <button
            onClick={goToPrevious}
            disabled={images.length <= 1}
            className="px-2 sm:px-3 py-1 bg-white border border-gray-300 rounded disabled:opacity-50 text-sm"
          >
            <span className="hidden sm:inline">Previous</span>
            <span className="sm:hidden">&larr;</span>
          </button>
          <span className="text-sm whitespace-nowrap">
            {currentIndex + 1} / {images.length}
          </span>
          <button
            onClick={goToNext}
            disabled={images.length <= 1}
            className="px-2 sm:px-3 py-1 bg-white border border-gray-300 rounded disabled:opacity-50 text-sm"
          >
            <span className="hidden sm:inline">Next</span>
            <span className="sm:hidden">&rarr;</span>
          </button>
        </div>

        {/* Print */}
        <button
          onClick={() => {
            const w = window.open("", "_blank");
            if (!w) return;
            const imgTags = images
              .map(
                (src, i) =>
                  `<div style="break-after:page;display:flex;justify-content:center;align-items:center;min-height:100vh;"><img src="${src}" alt="Image ${i + 1}" style="max-width:100%;max-height:100vh;object-fit:contain;" /></div>`,
              )
              .join("");
            w.document.write(
              `<!DOCTYPE html><html><head><title>Print Images</title><style>*{margin:0;padding:0;box-sizing:border-box}@media print{body{margin:0}div{break-after:page;break-inside:avoid}div:last-child{break-after:auto}}</style></head><body>${imgTags}<script>
              const imgs = document.querySelectorAll("img");
              let loaded = 0;
              function check() { if (++loaded >= imgs.length) window.print(); }
              imgs.forEach(img => {
                if (img.complete) check();
                else { img.onload = check; img.onerror = check; }
              });
              window.addEventListener("afterprint", () => window.close());
              <\/script></body></html>`,
            );
            w.document.close();
          }}
          className="px-3 py-1 bg-white border border-gray-300 rounded hover:bg-gray-50 text-sm transition-colors inline-flex items-center gap-1.5"
        >
          <Printer className="w-3.5 h-3.5" />
          Print
        </button>

        {/* Download */}
        {downloadUrl && (
          <a
            href={downloadUrl}
            className="px-3 py-1 bg-[#1e3a5f] text-white rounded hover:bg-[#2d5a8a] text-sm transition-colors"
          >
            Download
          </a>
        )}
      </div>

      {/* Main image display */}
      <div
        className="relative bg-gray-50 border border-gray-200 rounded-lg overflow-hidden cursor-pointer w-full"
        onClick={() => setIsFullscreen(true)}
      >
        <div className="relative w-full" style={{ paddingBottom: "75%" }}>
          {failedImages.has(currentIndex) ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-500">
              <ImageOff className="w-12 h-12 mb-2" />
              <span>Image unavailable</span>
            </div>
          ) : (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={currentImage}
              alt={`Image ${currentIndex + 1} of ${images.length}`}
              className="absolute inset-0 w-full h-full object-contain"
              onError={() => handleImageError(currentIndex)}
            />
          )}
        </div>

        {/* Navigation arrows on image */}
        {images.length > 1 && (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation();
                goToPrevious();
              }}
              className="absolute left-2 top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white p-2 rounded-full transition-colors"
              aria-label="Previous image"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                goToNext();
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white p-2 rounded-full transition-colors"
              aria-label="Next image"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          </>
        )}
      </div>

      {/* Thumbnails */}
      {images.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-2 mt-4 w-full justify-center">
          {images.map((image, index) => (
            <button
              key={index}
              onClick={() => setCurrentIndex(index)}
              className={cn(
                "relative shrink-0 w-16 h-16 rounded-md overflow-hidden border-2 transition-colors",
                index === currentIndex
                  ? "border-[#1e3a5f]"
                  : "border-transparent hover:border-gray-300",
              )}
            >
              {failedImages.has(index) ? (
                <div className="w-full h-full flex items-center justify-center bg-gray-100 text-gray-400">
                  <ImageOff className="w-6 h-6" />
                </div>
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={image}
                  alt={`Thumbnail ${index + 1}`}
                  className="w-full h-full object-cover"
                  onError={() => handleImageError(index)}
                />
              )}
            </button>
          ))}
        </div>
      )}

      {/* Fullscreen modal */}
      {isFullscreen && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center"
          onClick={() => setIsFullscreen(false)}
        >
          <button
            onClick={() => setIsFullscreen(false)}
            className="absolute top-4 right-4 text-white hover:text-gray-300 z-10"
            aria-label="Close fullscreen"
          >
            <X className="w-8 h-8" />
          </button>

          <div
            className="w-full h-full p-4 flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {failedImages.has(currentIndex) ? (
              <div className="flex flex-col items-center justify-center text-gray-400">
                <ImageOff className="w-24 h-24 mb-4" />
                <span className="text-xl">Image unavailable</span>
              </div>
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={currentImage}
                alt={`Image ${currentIndex + 1} of ${images.length}`}
                className="max-w-full max-h-full object-contain"
              />
            )}
          </div>

          {images.length > 1 && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  goToPrevious();
                }}
                className="absolute left-4 top-1/2 -translate-y-1/2 bg-white/20 hover:bg-white/30 text-white p-3 rounded-full transition-colors"
                aria-label="Previous image"
              >
                <ChevronLeft className="w-8 h-8" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  goToNext();
                }}
                className="absolute right-4 top-1/2 -translate-y-1/2 bg-white/20 hover:bg-white/30 text-white p-3 rounded-full transition-colors"
                aria-label="Next image"
              >
                <ChevronRight className="w-8 h-8" />
              </button>
            </>
          )}

          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-black/50 text-white px-4 py-2 rounded-full">
            {currentIndex + 1} / {images.length}
          </div>
        </div>
      )}
    </div>
  );
}

// Export a dynamically loaded version with SSR disabled
export const ImageGallery = dynamic(() => Promise.resolve(ImageGalleryInner), {
  ssr: false,
  loading: () => (
    <div className="bg-gray-50 border border-gray-200 rounded-lg p-8 text-center text-gray-500">
      Loading images...
    </div>
  ),
});
