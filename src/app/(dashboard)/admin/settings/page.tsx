import { redirect } from "next/navigation";
import { isAdminRole } from "@/lib/auth/guards";
import { requireSessionUser } from "@/lib/auth/server-session";
import { PageHeader } from "@/components/ui/page-header";
import { SettingsForm } from "./settings-form";

export default async function SettingsPage() {
  const user = await requireSessionUser();

  // Only admin can access settings
  if (!isAdminRole(user.role)) {
    redirect("/admin/users");
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Settings"
        subtitle="Configure submission cutoff times and defaults."
      />
      <SettingsForm />
    </div>
  );
}
