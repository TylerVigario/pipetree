import { headers } from "next/headers";
import { isOperatorRole } from "@/lib/auth/guards";
import { requireSessionUser } from "@/lib/auth/server-session";
import { auth } from "@/lib/auth/server";
import prisma from "@/lib/db";
import { describeUserAgent } from "@/lib/auth/user-agent";
import { PageHeader } from "@/components/ui/page-header";
import { IdentitySection } from "./identity-section";
import { TruckSection } from "./truck-section";
import { PasswordSection } from "./password-section";
import { NotificationsSection } from "./notifications-section";
import { SessionsList, type SessionRow } from "./sessions-list";

function displayableIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const trimmed = ip.trim();
  if (!trimmed) return null;
  if (trimmed === "::" || trimmed === "::1" || trimmed === "0.0.0.0") return null;
  if (/^0+(:0+){7}$/.test(trimmed)) return null;
  if (/^0+(:0+){6}:0*1$/.test(trimmed)) return null;
  if (/^127\./.test(trimmed)) return null;
  if (/^::ffff:127\./i.test(trimmed)) return null;
  return trimmed;
}

export default async function ProfilePage() {
  const user = await requireSessionUser();

  const isOperator = isOperatorRole(user.role);

  const h = await headers();
  const [trucks, sessions, currentSession] = await Promise.all([
    isOperator
      ? prisma.truck.findMany({
          where: { active: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    auth.api.listSessions({ headers: h }),
    auth.api.getSession({ headers: h }),
  ]);
  const currentToken = currentSession?.session.token ?? null;

  const sessionRows: SessionRow[] = sessions
    .map((s) => ({
      id: Number(s.id),
      deviceLabel: describeUserAgent(s.userAgent),
      ipAddress: displayableIp(s.ipAddress),
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
      isCurrent: s.token === currentToken,
    }))
    .sort((a, b) => {
      if (a.isCurrent && !b.isCurrent) return -1;
      if (!a.isCurrent && b.isCurrent) return 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });

  return (
    <div className="space-y-6">
      <PageHeader title="Your Profile" subtitle="Manage your account settings and preferences." />

      <IdentitySection
        initial={{
          username: user.username,
          role: user.role,
          firstName: user.firstName,
          lastName: user.lastName,
          initials: user.initials,
          email: user.email,
        }}
      />

      {isOperator && <TruckSection initialTruckId={user.truckId} trucks={trucks} />}

      <PasswordSection />

      <NotificationsSection
        initial={{
          role: user.role,
          notifyNewSubmissions: user.notifyNewSubmissions,
          notifyReminders: user.notifyReminders,
        }}
      />

      <SessionsList sessions={sessionRows} />
    </div>
  );
}
