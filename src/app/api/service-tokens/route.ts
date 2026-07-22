import { withApiContext, policies } from "@/lib/api/with-api-context";
import { zodError } from "@/lib/api-error";
import prisma from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { randomBytes } from "crypto";
import { respond } from "@/lib/api/respond";
import {
  createServiceTokenSchema,
  serviceTokenListResponseSchema,
  serviceTokenCreatedSchema,
} from "@/lib/schemas/service-token";

export const GET = withApiContext(policies.admin, async () => {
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

  return respond(serviceTokenListResponseSchema, tokens);
});

export const POST = withApiContext(policies.admin, async ({ request }) => {
  const body: unknown = await request.json().catch(() => null);
  const result = createServiceTokenSchema.safeParse(body);
  if (!result.success) return zodError(result);

  const { name, expiresAt } = result.data;

  // Generate token: vst_ + 32 random bytes as hex
  const rawToken = "vst_" + randomBytes(32).toString("hex");
  const keyPrefix = rawToken.slice(0, 12);
  const keyHash = await hashPassword(rawToken);

  const token = await prisma.serviceToken.create({
    data: {
      name,
      keyHash,
      keyPrefix,
      expiresAt: expiresAt ? new Date(expiresAt) : null,
    },
  });

  return respond(
    serviceTokenCreatedSchema,
    {
      id: token.id,
      name: token.name,
      keyPrefix: token.keyPrefix,
      token: rawToken, // Only returned once
      createdAt: token.createdAt,
    },
    { status: 201 },
  );
});
