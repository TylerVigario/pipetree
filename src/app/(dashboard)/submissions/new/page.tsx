import { redirect } from "next/navigation";
import { isEditorRole, isPmPlusRole } from "@/lib/auth/guards";
import { requireSessionUser } from "@/lib/auth/server-session";
import { PageHeader } from "@/components/ui/page-header";
import { getTodayString } from "@/lib/timezone";
import {
  getAllProjects,
  getAllClients,
  getActiveTrucks,
  getActiveOperators,
} from "@/lib/cached-data";
import { NewDailyForm } from "./new-submission-form";

export default async function NewDailyPage() {
  const user = await requireSessionUser();

  if (!isEditorRole(user.role)) {
    redirect("/");
  }

  const isPmPlus = isPmPlusRole(user.role);
  // Fetch operators for everyone now — PMs use the list to pick the
  // owner; everyone uses it for the collaborator multi-select.
  // Previously the list was PM-only because only PMs picked the
  // owner.
  const [projects, clients, trucks, operators] = await Promise.all([
    getAllProjects(),
    getAllClients(),
    getActiveTrucks(),
    getActiveOperators(),
  ]);

  // Add current user to operator list if not already there (PM/admin doing field work)
  const currentUserId = user.id;
  let allOperators = operators;
  if (!operators.some((op) => op.id === currentUserId)) {
    allOperators = [{ id: currentUserId, initials: "", name: user.name }, ...operators];
  }

  return (
    <div className="space-y-6">
      <PageHeader title="New Submission" backHref="/submissions" backLabel="Submissions" />
      <NewDailyForm
        projects={projects}
        clients={clients}
        trucks={trucks}
        initialDate={getTodayString()}
        operators={allOperators}
        isPmPlus={isPmPlus}
        currentUserId={currentUserId}
        defaultTruckId={user.truckId ?? undefined}
      />
    </div>
  );
}
