/**
 * Code-defined OpenAPI for the clients + trucks clusters (Phase B B1).
 * Relocated from code-spec.ts in B3 so every bespoke cluster lives uniformly
 * under operations/ and code-spec.ts is a pure aggregator. Behavior unchanged.
 *
 * Security per the convention (builders.ts): POST /api/clients gates on
 * canSubmit (bearer); everything else is session-only (bare getApiContext or
 * isAdmin/isPmPlus).
 */

import { clientOptionSchema, clientResponseSchema } from "../../schemas/client";
import { truckOptionSchema, truckResponseSchema } from "../../schemas/truck";
import {
  json,
  ref,
  errRef,
  jsonContent,
  arrayOf,
  session,
  sessionOrBearer,
  pathParam,
} from "../builders";

const idParam = pathParam("id");

export const clientsTrucksSchemaComponents: Record<string, unknown> = {
  ClientOption: json(clientOptionSchema),
  ClientResponse: json(clientResponseSchema),
  TruckOption: json(truckOptionSchema),
  TruckResponse: json(truckResponseSchema),
};

export const clientsTrucksPaths: Record<string, Record<string, unknown>> = {
  "/api/clients": {
    get: {
      tags: ["Clients"],
      summary: "List clients",
      security: session,
      parameters: [
        {
          in: "query",
          name: "q",
          schema: { type: "string" },
          description: "Filter by name (case-insensitive contains)",
        },
      ],
      responses: {
        200: { description: "Client options", ...jsonContent(arrayOf("ClientOption")) },
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
      },
    },
    post: {
      tags: ["Clients"],
      summary: "Create a client",
      description:
        "Operator+ or service token (`canSubmit`). Returns the existing client if the name matches.",
      security: sessionOrBearer,
      requestBody: { required: true, ...jsonContent(ref("CreateClient")) },
      responses: {
        201: { description: "Created client", ...jsonContent(ref("ClientResponse")) },
        200: {
          description: "Existing client with the same name",
          ...jsonContent(ref("ClientResponse")),
        },
        400: errRef("BadRequest"),
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
      },
    },
  },
  "/api/clients/{id}": {
    patch: {
      tags: ["Clients"],
      summary: "Update a client",
      description: "PM+ only.",
      security: session,
      parameters: [idParam],
      requestBody: { required: true, ...jsonContent(ref("UpdateClient")) },
      responses: {
        200: { description: "Updated client", ...jsonContent(ref("ClientResponse")) },
        400: errRef("BadRequest"),
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
        404: errRef("NotFound"),
      },
    },
  },
  "/api/trucks": {
    get: {
      tags: ["Trucks"],
      summary: "List active trucks",
      security: session,
      responses: {
        200: { description: "Truck options", ...jsonContent(arrayOf("TruckOption")) },
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
      },
    },
    post: {
      tags: ["Trucks"],
      summary: "Create a truck",
      description: "Admin only. Name must be unique.",
      security: session,
      requestBody: { required: true, ...jsonContent(ref("CreateTruck")) },
      responses: {
        201: { description: "Created truck", ...jsonContent(ref("TruckResponse")) },
        400: errRef("BadRequest"),
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
      },
    },
  },
  "/api/trucks/{id}": {
    get: {
      tags: ["Trucks"],
      summary: "Get a truck by id",
      security: session,
      parameters: [idParam],
      responses: {
        200: { description: "Truck", ...jsonContent(ref("TruckResponse")) },
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
        404: { description: "Truck not found" },
      },
    },
    patch: {
      tags: ["Trucks"],
      summary: "Update a truck",
      description: "Admin only. Deactivating clears the default-truck assignment from users.",
      security: session,
      parameters: [idParam],
      requestBody: { required: true, ...jsonContent(ref("UpdateTruck")) },
      responses: {
        200: { description: "Updated truck", ...jsonContent(ref("TruckResponse")) },
        400: errRef("BadRequest"),
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
        404: { description: "Truck not found" },
      },
    },
    delete: {
      tags: ["Trucks"],
      summary: "Delete a truck",
      description: "Admin only. Fails if the truck has existing submissions.",
      security: session,
      parameters: [idParam],
      responses: {
        204: { description: "Truck deleted (no content)" },
        400: errRef("BadRequest"),
        401: errRef("Unauthorized"),
        403: errRef("Forbidden"),
        404: { description: "Truck not found" },
      },
    },
  },
};
