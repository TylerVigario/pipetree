import { Suspense } from "react";
import { isEditorRole } from "@/lib/auth/guards";
import { requireSessionUser } from "@/lib/auth/server-session";
import prisma from "@/lib/db";
import { SubmissionStatus } from "@/lib/enum-metadata";
import { getBrand } from "@/lib/brand";
import { CLIENT_MAPS_API_KEY } from "@/lib/client-config";
import { Nav } from "./nav";
import { DebugConsole } from "@/components/debug-console";
import { MapsApiKeyProvider } from "@/components/maps-api-key-context";
import { UploadResume } from "../upload-resume";
import { PendingUploadsPill } from "../pending-uploads-pill";
import { SentryUser } from "./sentry-user";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSessionUser();

  // Find latest draft for the current user (for mobile quick-resume button)
  // Brand reads are fast (cached); fetched in parallel with the draft lookup.
  const [latestDraft, brand] = await Promise.all([
    isEditorRole(user.role)
      ? prisma.submission.findFirst({
          where: { userId: user.id, status: SubmissionStatus.draft },
          orderBy: { updatedAt: "desc" },
          select: { id: true },
        })
      : null,
    getBrand(),
  ]);

  return (
    <MapsApiKeyProvider value={CLIENT_MAPS_API_KEY}>
      <div className="min-h-screen bg-gray-50">
        <Nav
          user={{ name: user.name, role: user.role }}
          latestDraftId={latestDraft?.id ?? null}
          appName={brand.appName}
          logoSrc={brand.chromeLogoSrc}
        />
        <main className="max-w-7xl mx-auto py-6 px-4 sm:px-6 lg:px-8 pb-4 lg:pb-18">
          {children}
        </main>
        {/* Spacer for fixed mobile bottom nav — reserves space so content isn't hidden */}
        <div className="lg:hidden h-20" />
        {/* On-device devtools for iOS/mobile debugging. Activates via
          ?debug=1, auto-expires after 6h. See src/components/debug-console.tsx.
          Suspense wrap lets useSearchParams stay in the client subtree
          without opting the whole layout out of static rendering. */}
        <Suspense fallback={null}>
          <DebugConsole />
        </Suspense>
        {/* Upload runner + pending-uploads pill scoped to the dashboard.
          They were in root layout, but their import chain (queue.ts +
          IDB module + lucide icons) was on the critical path of every
          page in the app — including login/forgot/reset that have
          nothing to do with uploads. In dev, that compile cost
          stacked with everything else and blocked hydration on the
          submission editor for ~20s. */}
        <UploadResume />
        <PendingUploadsPill />
        <SentryUser id={user.id} role={user.role} />
      </div>
    </MapsApiKeyProvider>
  );
}
