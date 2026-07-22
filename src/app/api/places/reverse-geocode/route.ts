import { apiError, badRequest } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { respond } from "@/lib/api/respond";
import { reverseGeocodeResponseSchema } from "@/lib/schemas/places";

const API_KEY = process.env.GOOGLE_MAPS_API_KEY;

export const GET = withApiContext(policies.session, async ({ request }) => {
  if (!API_KEY) {
    return apiError(500, "Internal Error", "Google Maps API key not configured");
  }

  const lat = request.nextUrl.searchParams.get("lat");
  const lng = request.nextUrl.searchParams.get("lng");
  if (!lat || !lng) {
    return badRequest("lat and lng are required");
  }

  try {
    // No `result_type` filter — that previously pinned us to results
    // typed exactly `locality`, and a cross-street selection (or any
    // coordinate in an unincorporated area / on a county boundary)
    // can resolve to a point with no locality component, returning
    // an empty results[] and a confusing "Could not determine city"
    // error in the form. Pulling all results lets us fall back
    // hierarchically through the AddressComponent tree.
    const res = await fetch(
      `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${API_KEY}`,
      { signal: AbortSignal.timeout(5000) },
    );

    if (!res.ok) {
      return apiError(502, "Bad Gateway", "Google API error");
    }

    const data = (await res.json()) as {
      results: {
        address_components: {
          long_name: string;
          short_name: string;
          types: string[];
        }[];
      }[];
    };

    if (data.results.length === 0) {
      return respond(reverseGeocodeResponseSchema, { city: null, state: null });
    }

    // Walk ALL results' address_components, taking the first match
    // for each tier. Google orders results most-specific first so the
    // first locality / sublocality / etc. encountered is the closest
    // populated place to the lat/lng.
    //
    // Fallback chain for "city":
    //   locality                       — incorporated city/town
    //   sublocality / sublocality_level_1 — neighborhood-level (NYC, etc.)
    //   administrative_area_level_3    — civil township / minor civil division
    //   administrative_area_level_2    — county (last resort, but always
    //                                     present in US so unincorporated
    //                                     areas still return SOMETHING)
    const CITY_TYPES = [
      "locality",
      "sublocality",
      "sublocality_level_1",
      "administrative_area_level_3",
      "administrative_area_level_2",
    ];
    let city: string | null = null;
    let state: string | null = null;
    for (const result of data.results) {
      if (!city) {
        for (const type of CITY_TYPES) {
          const match = result.address_components.find((c) => c.types.includes(type));
          if (match) {
            city = match.long_name;
            break;
          }
        }
      }
      if (!state) {
        const match = result.address_components.find((c) =>
          c.types.includes("administrative_area_level_1"),
        );
        if (match) state = match.short_name;
      }
      if (city && state) break;
    }

    return respond(reverseGeocodeResponseSchema, { city, state });
  } catch {
    return apiError(502, "Bad Gateway", "Failed to reverse geocode");
  }
});
