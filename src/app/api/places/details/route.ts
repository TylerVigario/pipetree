import { apiError, badRequest } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { prisma } from "@/lib/db";
import { respond } from "@/lib/api/respond";
import { placeDetailsResponseSchema } from "@/lib/schemas/places";

const API_KEY = process.env.GOOGLE_MAPS_API_KEY;

export const GET = withApiContext(policies.session, async ({ request }) => {
  const placeId = request.nextUrl.searchParams.get("placeId");
  if (!placeId) {
    return badRequest("placeId is required");
  }

  const projectIdParam = request.nextUrl.searchParams.get("projectId");
  const projectId = projectIdParam ? Number(projectIdParam) : null;
  if (projectIdParam !== null && (!Number.isInteger(projectId) || projectId! <= 0)) {
    return badRequest("projectId must be a positive integer");
  }

  if (projectId !== null) {
    const cached = await prisma.property.findUnique({
      where: { projectId_placeId: { projectId, placeId } },
      select: { latitude: true, longitude: true },
    });
    if (cached) {
      return respond(placeDetailsResponseSchema, { lat: cached.latitude, lng: cached.longitude });
    }
  }

  if (!API_KEY) {
    return apiError(500, "Internal Error", "Google Maps API key not configured");
  }

  try {
    // Close the autocomplete session (billed once per session) by passing the
    // same token the type-ahead used. Only reached on a cache miss — repeat
    // addresses are served from the Property table above with no Google call.
    const sessionToken = request.nextUrl.searchParams.get("sessionToken");
    const url = new URL(`https://places.googleapis.com/v1/places/${placeId}`);
    if (sessionToken) url.searchParams.set("sessionToken", sessionToken);

    const res = await fetch(url, {
      headers: {
        "X-Goog-Api-Key": API_KEY,
        "X-Goog-FieldMask": "location",
      },
    });

    if (!res.ok) {
      return apiError(502, "Bad Gateway", "Google API error");
    }

    const data = (await res.json()) as {
      location?: { latitude: number; longitude: number };
    };

    return respond(placeDetailsResponseSchema, {
      lat: data.location?.latitude ?? 36.7378,
      lng: data.location?.longitude ?? -119.7871,
    });
  } catch {
    return apiError(502, "Bad Gateway", "Failed to fetch details");
  }
});
