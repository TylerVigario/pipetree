import { redirect } from "next/navigation";
import { isAdminRole } from "@/lib/auth/guards";
import { UserRole } from "@/lib/enum-metadata";
import { requireSessionUser } from "@/lib/auth/server-session";
import { AdminNav } from "./admin-nav";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSessionUser();
  const isAdmin = isAdminRole(user.role);
  const isManager = user.role === UserRole.manager;

  // Admin and manager can access admin pages
  if (!isAdmin && !isManager) {
    redirect("/");
  }

  return (
    <div>
      <AdminNav isAdmin={isAdmin} />
      {children}
    </div>
  );
}
