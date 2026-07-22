import Link from "next/link";
import { isAdminRole, isPmPlusRole } from "@/lib/auth/guards";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireSessionUser } from "@/lib/auth/server-session";
import prisma from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { getDisplayName } from "@/lib/name-utils";
import { IdentitySection } from "./identity-section";
import { AccessSection } from "./access-section";
import { NotificationsSection } from "./notifications-section";
import { SecuritySection } from "./security-section";

interface PageProps {
  params: Promise<{ id: string }>;
}

function formatRelative(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} day${diffDay === 1 ? "" : "s"} ago`;
  return date.toLocaleDateString();
}

export default async function AdminUserDetailPage({ params }: PageProps) {
  const caller = await requireSessionUser();
  if (!isPmPlusRole(caller.role)) {
    redirect("/");
  }
  const isAdmin = isAdminRole(caller.role);

  const { id } = await params;
  const userId = Number(id);
  if (!Number.isFinite(userId)) notFound();

  const [user, lastSession, trucks] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
        initials: true,
        truckId: true,
        truck: { select: { id: true, name: true, friendlyName: true } },
        notifyNewSubmissions: true,
        notifyReminders: true,
        active: true,
        onboardedAt: true,
      },
    }),
    prisma.session.findFirst({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
    prisma.truck.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, friendlyName: true },
    }),
  ]);

  if (!user) notFound();

  const displayName = getDisplayName(user);
  const subtitle = !user.onboardedAt
    ? "Pending invite — user hasn't set their password yet."
    : !user.active
      ? "Deactivated. Reactivate from the Access card to let them sign in again."
      : lastSession
        ? `Last active ${formatRelative(lastSession.updatedAt)}`
        : "Never signed in";

  return (
    <div className="space-y-6">
      <Link
        href="/admin/users"
        className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-[#1e3a5f] transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        All users
      </Link>

      <PageHeader title={displayName} subtitle={subtitle} />

      <IdentitySection
        userId={user.id}
        initial={{
          username: user.username,
          firstName: user.firstName,
          lastName: user.lastName,
          initials: user.initials,
          email: user.email,
        }}
      />

      <AccessSection
        userId={user.id}
        callerId={caller.id}
        initial={{
          role: user.role,
          active: user.active,
          truckId: user.truckId,
        }}
        trucks={trucks}
        canEditPrivileged={isAdmin}
      />

      <NotificationsSection
        userId={user.id}
        initial={{
          role: user.role,
          notifyNewSubmissions: user.notifyNewSubmissions,
          notifyReminders: user.notifyReminders,
        }}
      />

      <SecuritySection
        userId={user.id}
        callerId={caller.id}
        email={user.email}
        active={user.active}
        onboardedAt={user.onboardedAt}
      />
    </div>
  );
}
