import { apiError, badRequest } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { respond } from "@/lib/api/respond";
import { placeAutocompleteResponseSchema } from "@/lib/schemas/places";

const API_KEY = process.env.GOOGLE_MAPS_API_KEY;

export const GET = withApiContext(policies.session, async ({ request }) => {
  if (!API_KEY) {
    return apiError(500, "Internal Error", "Google Maps API key not configured");
  }

  const { searchParams } = request.nextUrl;
  const input = searchParams.get("input");
  if (!input) {
    return badRequest("input is required");
  }

  const location = searchParams.get("location");
  const lat = location?.split(",")[0] ?? "36.7378";
  const lng = location?.split(",")[1] ?? "-119.7871";
  const radius = Math.min(Number(searchParams.get("radius") ?? "10000"), 50000);
  const type = searchParams.get("type");
  // Places (New) session token — billed once per session (these autocomplete
  // requests + the final Place Details call) when threaded through both legs.
  const sessionToken = searchParams.get("sessionToken");

  try {
    // Bias toward the project area for ranking — never *restrict* to it.
    // Operators don't reliably pin the project center precisely or size the
    // radius to the job's spread, and a hard `locationRestriction` then
    // silently returns ZERO for any address outside the circle (leaving the
    // field showing only cached / manual-pin properties — no error). A real
    // case: project 136's pin sat ~1.4 mi from its actual Bernard/Powers Dr
    // addresses with the default 0.5 mi radius, so Google address search
    // returned nothing and operators pinned everything by hand. `locationBias`
    // prefers nearby results without excluding the real ones. Address search
    // biases by the project radius; city / free search biases broad.
    const isAddressSearch = !type || type === "address";
    const locationParam = {
      locationBias: {
        circle: {
          center: { latitude: Number(lat), longitude: Number(lng) },
          radius: isAddressSearch ? radius : 50000,
        },
      },
    };

    const requestBody = JSON.stringify({
      input,
      ...(type === "any"
        ? {}
        : {
            includedPrimaryTypes:
              type === "city"
                ? ["locality", "administrative_area_level_3"]
                : ["street_address", "subpremise"],
          }),
      includedRegionCodes: ["us"],
      ...(sessionToken ? { sessionToken } : {}),
      ...locationParam,
    });

    const fetchWithTimeout = () =>
      fetch("https://places.googleapis.com/v1/places:autocomplete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": API_KEY,
        },
        body: requestBody,
        signal: AbortSignal.timeout(5000),
      });

    let res = await fetchWithTimeout();
    // Retry once on timeout or server error
    if (!res.ok && res.status >= 500) {
      res = await fetchWithTimeout();
    }

    if (!res.ok) {
      const err = await res.text();
      console.error("[Places API]", res.status, err);
      return apiError(502, "Bad Gateway", "Google API error");
    }

    const data = (await res.json()) as {
      suggestions?: {
        placePrediction?: {
          placeId: string;
          text: { text: string };
          structuredFormat?: {
            mainText: { text: string };
            secondaryText: { text: string };
          };
        };
      }[];
    };

    // Map to the format the client expects
    const predictions = (data.suggestions ?? [])
      .filter((s) => s.placePrediction)
      .map((s) => ({
        place_id: s.placePrediction!.placeId,
        description: s.placePrediction!.text.text,
        structured_formatting: {
          main_text:
            s.placePrediction!.structuredFormat?.mainText.text ?? s.placePrediction!.text.text,
          secondary_text: s.placePrediction!.structuredFormat?.secondaryText.text ?? "",
        },
      }));

    return respond(placeAutocompleteResponseSchema, { predictions });
  } catch {
    return apiError(502, "Bad Gateway", "Failed to fetch from Google");
  }
});
