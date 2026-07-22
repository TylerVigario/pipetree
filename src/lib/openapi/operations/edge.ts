/**
 * Code-defined OpenAPI for the edge endpoints (Phase B B3c) — the Google
 * Places proxies, the realtime SSE stream, the health probe, and the public
 * branding-logo serve.
 *
 * Places + realtime are session-only (places gate on bare getApiContext —
 * token access there is the bypass, so session-only per the convention;
 * realtime gates on `source === "session"`). Health and the branding logo
 * are public (`security: []`).
 *
 * Places return curated JSON (placeAutocomplete / placeDetails /
 * reverseGeocode contracts); realtime returns an SSE stream (text/event-stream)
 * and health returns a tiny liveness object inlined here (its schema is route-
 * local, not a shared contract). The logo returns raw PNG bytes.
 */

import {
  placeAutocompleteResponseSchema,
  placeDetailsResponseSchema,
  reverseGeocodeResponseSchema,
} from "../../schemas/places";
import { json, ref, errRef, jsonContent, session, pathParam } from "../builders";

const idParam = pathParam("id");
const e400 = errRef("BadRequest");
const e401 = errRef("Unauthorized");
const e403 = errRef("Forbidden");
const e404 = errRef("NotFound");
const badGateway = { description: "Upstream Google API error" };

export const edgeSchemaComponents: Record<string, unknown> = {
  PlaceAutocomplete: json(placeAutocompleteResponseSchema),
  PlaceDetails: json(placeDetailsResponseSchema),
  ReverseGeocode: json(reverseGeocodeResponseSchema),
};

export const edgePaths: Record<string, Record<string, unknown>> = {
  "/api/places/autocomplete": {
    get: {
      tags: ["Places"],
      summary: "Autocomplete address search",
      security: session,
      parameters: [
        { in: "query", name: "input", required: true, schema: { type: "string" } },
        {
          in: "query",
          name: "location",
          schema: { type: "string" },
          description: "lat,lng center",
        },
        { in: "query", name: "radius", schema: { type: "integer" } },
        { in: "query", name: "type", schema: { type: "string", enum: ["address", "city", "any"] } },
      ],
      responses: {
        200: { description: "Autocomplete predictions", ...jsonContent(ref("PlaceAutocomplete")) },
        400: e400,
        401: e401,
        403: e403,
        502: badGateway,
      },
    },
  },
  "/api/places/details": {
    get: {
      tags: ["Places"],
      summary: "Get place location details",
      description: "Reads through the Property cache when `projectId` is supplied.",
      security: session,
      parameters: [
        { in: "query", name: "placeId", required: true, schema: { type: "string" } },
        { in: "query", name: "projectId", schema: { type: "integer" } },
      ],
      responses: {
        200: { description: "Resolved coordinates", ...jsonContent(ref("PlaceDetails")) },
        400: e400,
        401: e401,
        403: e403,
        502: badGateway,
      },
    },
  },
  "/api/places/reverse-geocode": {
    get: {
      tags: ["Places"],
      summary: "Reverse geocode coordinates to city/state",
      security: session,
      parameters: [
        { in: "query", name: "lat", required: true, schema: { type: "number" } },
        { in: "query", name: "lng", required: true, schema: { type: "number" } },
      ],
      responses: {
        200: {
          description: "City/state (null when unresolved)",
          ...jsonContent(ref("ReverseGeocode")),
        },
        400: e400,
        401: e401,
        403: e403,
        502: badGateway,
      },
    },
  },
  "/api/realtime/submissions/{id}": {
    get: {
      tags: ["Realtime"],
      summary: "Subscribe to submission change-stream events (SSE)",
      description: "Session-only. Long-lived text/event-stream of change deltas.",
      security: session,
      parameters: [idParam],
      responses: {
        200: {
          description: "Server-sent event stream",
          content: { "text/event-stream": { schema: { type: "string" } } },
        },
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/health": {
    get: {
      tags: ["Health"],
      summary: "Liveness + readiness probe",
      description: "Public. 200 when the DB is reachable, 503 otherwise.",
      security: [],
      responses: {
        200: {
          description: "Healthy",
          ...jsonContent({
            type: "object",
            required: ["status"],
            properties: { status: { type: "string", enum: ["ok"] } },
          }),
        },
        503: { description: "Unhealthy (database unreachable)" },
      },
    },
  },
  "/api/branding/logo": {
    get: {
      tags: ["Branding"],
      summary: "Serve the configured brand logo",
      description:
        "Public — the chrome logo renders on unauthenticated routes (login, " +
        "forgot, invite, reset) and in emails. PNG bytes, hash-named on disk; " +
        "replacing the logo changes the bytes behind this stable URL.",
      security: [],
      responses: {
        200: {
          description: "Logo PNG",
          content: { "image/png": { schema: { type: "string", format: "binary" } } },
        },
        404: { description: "No logo configured, or the file is missing on disk" },
      },
    },
  },
};
