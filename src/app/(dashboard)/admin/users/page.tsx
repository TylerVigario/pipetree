import { redirect } from "next/navigation";
import { isAdminRole, isPmPlusRole } from "@/lib/auth/guards";
import { requireSessionUser } from "@/lib/auth/server-session";
import prisma from "@/lib/db";
import { UsersTable } from "./users-table";
import { UserActions } from "./user-actions";
import { PageHeader } from "@/components/ui/page-header";
import type { UserWithTruck } from "@/types/api";

export default async function AdminUsersPage() {
  const user = await requireSessionUser();

  // Only admin and manager can view/manage users
  if (!isPmPlusRole(user.role)) {
    redirect("/");
  }

  const isAdmin = isAdminRole(user.role);

  const [usersData, trucks] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ active: "desc" }, { lastName: "asc" }, { firstName: "asc" }],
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
    prisma.truck.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, friendlyName: true },
    }),
  ]);

  // Cast role to UserRole (database values are validated)
  const users = usersData as UserWithTruck[];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manage Users"
        subtitle="Add, edit, or deactivate users who can access the dashboard."
        count={users.length}
        actions={<UserActions trucks={trucks} isAdmin={isAdmin} />}
      />

      <UsersTable users={users} trucks={trucks} currentUserId={user.id} isAdmin={isAdmin} />
    </div>
  );
}
