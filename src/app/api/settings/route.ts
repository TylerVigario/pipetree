import { withApiContext, policies } from "@/lib/api/with-api-context";
import { apiError, zodError } from "@/lib/api-error";
import prisma from "@/lib/db";
import { invalidateBrandCache } from "@/lib/brand";
import { respond } from "@/lib/api/respond";
import { updateSettingsSchema, settingsResponseSchema } from "@/lib/schemas/settings";

export const GET = withApiContext(policies.admin, async () => {
  try {
    const settings = await prisma.settings.findUniqueOrThrow({ where: { id: 1 } });
    return respond(settingsResponseSchema, settings);
  } catch (error) {
    console.error("Error fetching settings:", error);
    return apiError(500, "Internal Error", "Failed to fetch settings");
  }
});

export const PATCH = withApiContext(policies.admin, async ({ request }) => {
  const body: unknown = await request.json().catch(() => null);
  const result = updateSettingsSchema.safeParse(body);
  if (!result.success) return zodError(result);

  try {
    const settings = await prisma.settings.update({
      where: { id: 1 },
      data: result.data,
    });

    // Invalidate the brand cache whenever brand fields could have
    // changed. The check is cheap and over-invalidating on a
    // cutoff-time-only edit is harmless (brand re-fetches from a
    // 60s-revalidate cache anyway).
    const touchedBrand =
      "appName" in result.data ||
      "appShortName" in result.data ||
      "appOwner" in result.data ||
      "logoFile" in result.data;
    if (touchedBrand) {
      invalidateBrandCache();
    }

    return respond(settingsResponseSchema, settings);
  } catch (error) {
    console.error("Error updating settings:", error);
    return apiError(500, "Internal Error", "Failed to update settings");
  }
});
