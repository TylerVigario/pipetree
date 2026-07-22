import { PageHeader } from "@/components/ui/page-header";
import prisma from "@/lib/db";
import { NewProjectForm } from "./new-project-form";

export default async function NewProjectPage() {
  const clients = await prisma.client.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  return (
    <div className="space-y-6">
      <PageHeader title="New Project" backHref="/projects" backLabel="Projects" />
      <NewProjectForm clients={clients} />
    </div>
  );
}
