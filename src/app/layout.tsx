import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SerwistProvider } from "./serwist";
import { ServiceWorkerUpdater } from "./sw-updater";
import { getBrand } from "@/lib/brand";
// UploadResume and PendingUploadsPill moved to (dashboard)/layout.tsx
// so their queue/IDB import chain doesn't hit non-dashboard routes.
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand();
  return {
    applicationName: brand.appName,
    title: brand.appName,
    description: `${brand.appName} field operations platform`,
    // App Router serves the manifest at /manifest.webmanifest via
    // src/app/manifest.ts. Explicit reference here so the <link rel>
    // tag points at the right path even on routes that don't pick it
    // up by convention.
    manifest: "/manifest.webmanifest",
    appleWebApp: {
      capable: true,
      statusBarStyle: "default",
      // Short variant — iOS pins the home-screen icon under this title;
      // home-screen real estate is constrained.
      title: brand.appShortName,
    },
    // Manifest is the source of truth for the full icon set; only the
    // favicon and apple-touch-icon need to be in <head> for browsers
    // that don't read the manifest.
    icons: {
      icon: [
        { url: "/branding/favicon-16x16.png", sizes: "16x16", type: "image/png" },
        { url: "/branding/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      ],
      apple: "/branding/apple-touch-icon.png",
    },
  };
}

export const viewport: Viewport = {
  themeColor: "#1e3a5f",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <SerwistProvider
          swUrl="/sw.js"
          // Dev disables the SW by default — it caches against HMR's
          // un-hashed asset URLs and the precache manifest is empty,
          // so leaving it on causes "edited a file but nothing changes"
          // until you clear caches. Set DEV_SW=1 in .env.local when
          // you need to exercise SW-dependent features (Background
          // Fetch, push, etc.) against a dev server. Server-evaluated
          // here (this layout is an RSC); only the boolean result
          // ships to the client, so no NEXT_PUBLIC_ prefix needed.
          disable={process.env.NODE_ENV === "development" && process.env.DEV_SW !== "1"}
        >
          <ServiceWorkerUpdater />
          {children}
        </SerwistProvider>
      </body>
    </html>
  );
}
