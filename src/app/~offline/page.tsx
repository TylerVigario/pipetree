import type { Metadata } from "next";
import Link from "next/link";
import { getBrand } from "@/lib/brand";

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand();
  return { title: `Offline · ${brand.appName}` };
}

export default async function OfflinePage() {
  const brand = await getBrand();
  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 px-6">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-gray-200">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-8 w-8 text-gray-500"
            aria-hidden
          >
            <line x1="1" y1="1" x2="23" y2="23" />
            <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
            <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
            <path d="M10.71 5.05A16 16 0 0 1 22.58 9" />
            <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
            <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
            <line x1="12" y1="20" x2="12.01" y2="20" />
          </svg>
        </div>
        <h1 className="text-2xl font-semibold text-gray-900">You&rsquo;re offline</h1>
        <p className="mt-3 text-sm text-gray-600">
          {brand.appName} needs a connection to load this page. Check your signal and try again —
          your draft entries are saved locally and will sync when you&rsquo;re back online.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center justify-center rounded-md bg-[#1e3a5f] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#2a4d7a]"
        >
          Try again
        </Link>
      </div>
    </main>
  );
}
