"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ClipboardX } from "lucide-react";
import * as Sentry from "@sentry/nextjs";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Next catches this boundary BEFORE Sentry's auto-capture, so
    // manual capture is required — without it, errors that hit the
    // segment-level boundary are invisible to Sentry. The `digest`
    // hash on server-side errors lets us correlate this client event
    // with the matching server log entry.
    Sentry.captureException(error);
    console.error(error);
  }, [error]);

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center px-4">
      <div className="text-center max-w-md">
        {/* Error icon */}
        <div className="mb-6 relative inline-block">
          <ClipboardX className="w-32 h-32 text-gray-300" strokeWidth={1} />
        </div>

        <h1 className="text-4xl font-bold text-red-600 mb-2">Oops!</h1>
        <h2 className="text-xl font-semibold text-gray-700 mb-4">Something went wrong</h2>
        <p className="text-gray-500 mb-8">
          The app hit a snag harder than a truck hitting a pothole. Don&apos;t worry, this
          one&apos;s on us, not your daily report.
        </p>

        <div className="space-y-3">
          <button
            onClick={() => reset()}
            className="w-full px-6 py-3 bg-[#1e3a5f] text-white rounded-lg hover:bg-[#2d5a8a] transition-colors font-medium"
          >
            Try Again
          </button>
          <Link
            href="/"
            className="inline-block w-full px-6 py-3 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
          >
            Back to Dashboard
          </Link>
        </div>

        {error.digest && <p className="mt-8 text-xs text-gray-400">Error ID: {error.digest}</p>}
      </div>
    </div>
  );
}
