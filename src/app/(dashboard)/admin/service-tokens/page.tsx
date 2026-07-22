import { redirect } from "next/navigation";
import { isAdminRole } from "@/lib/auth/guards";
import { requireSessionUser } from "@/lib/auth/server-session";
import { PageHeader } from "@/components/ui/page-header";
import prisma from "@/lib/db";
import { ServiceTokensClient } from "./service-tokens-client";

export default async function ServiceTokensPage() {
  const user = await requireSessionUser();

  if (!isAdminRole(user.role)) {
    redirect("/admin/users");
  }

  const tokens = await prisma.serviceToken.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      lastUsedAt: true,
      expiresAt: true,
      active: true,
      createdAt: true,
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Service Tokens"
        subtitle={
          <>
            API tokens for companion app integrations (e.g. truck PCs). Each token is shown once on
            creation.{" "}
            <a href="/admin/api-docs" target="_blank" className="text-blue-600 hover:underline">
              View API Reference
            </a>
          </>
        }
      />
      <ServiceTokensClient tokens={tokens} />
    </div>
  );
}
