import { PageHeader } from "@/components/ui/page-header";
import { NewClientForm } from "./new-client-form";

export default function NewClientPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="New Client" backHref="/clients" backLabel="Clients" />
      <NewClientForm />
    </div>
  );
}
