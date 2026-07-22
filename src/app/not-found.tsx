import Link from "next/link";
import { Truck } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center px-4">
      <div className="text-center max-w-md">
        {/* Truck icon with question mark */}
        <div className="mb-6 relative inline-block">
          <Truck className="w-32 h-32 text-gray-300" strokeWidth={1} />
          <span className="absolute top-2 right-2 text-4xl font-bold text-[#1e3a5f]">?</span>
        </div>

        <h1 className="text-6xl font-bold text-[#1e3a5f] mb-2">404</h1>
        <h2 className="text-xl font-semibold text-gray-700 mb-4">This daily went missing</h2>
        <p className="text-gray-500 mb-8">
          Looks like this page took a wrong turn at the job site. Maybe it&apos;s still in
          someone&apos;s email outbox?
        </p>

        <div className="space-y-3">
          <Link
            href="/"
            className="inline-block w-full px-6 py-3 bg-[#1e3a5f] text-white rounded-lg hover:bg-[#2d5a8a] transition-colors font-medium"
          >
            Back to Dashboard
          </Link>
          <Link
            href="/calendar"
            className="inline-block w-full px-6 py-3 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
          >
            View Calendar
          </Link>
        </div>

        <p className="mt-8 text-xs text-gray-400">Error Code: DAILY_NOT_FOUND_404</p>
      </div>
    </div>
  );
}
