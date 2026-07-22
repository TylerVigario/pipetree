import { redirect } from "next/navigation";
import { isAdminRole } from "@/lib/auth/guards";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { requireSessionUser } from "@/lib/auth/server-session";
import { ApiReference } from "./api-reference";

export default async function ApiDocsPage() {
  const user = await requireSessionUser();
  if (!isAdminRole(user.role)) redirect("/");

  const spec = readFileSync(resolve(process.cwd(), "public/docs/openapi.json"), "utf8");

  return <ApiReference spec={spec} />;
}
