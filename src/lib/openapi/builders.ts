/**
 * Shared building blocks for the code-defined OpenAPI fragments (Phase B).
 * Both the bespoke operations (code-spec.ts) and the generated entry-factory
 * operations (entry-operations.ts) compose from these so the emitted shapes
 * stay identical.
 */

import { z } from "zod";

/**
 * Zod → JSON Schema for a response component. Uses the **output** type so the
 * temporal transforms (`instant` / `calendarDay`: `Date` in → ISO string
 * out) render as their wire string (`date-time` / `date`) rather than the input
 * `Date`. Stripped of the `$schema` dialect key OpenAPI rejects.
 */
export function json(schema: z.ZodType): Record<string, unknown> {
  const j = z.toJSONSchema(schema, {
    io: "output",
    unrepresentable: "any",
  }) as Record<string, unknown>;
  delete j["$schema"];
  return j;
}

export const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
export const errRef = (name: string) => ({ $ref: `#/components/responses/${name}` });
export const jsonContent = (schema: object) => ({ content: { "application/json": { schema } } });
export const arrayOf = (name: string) => ({ type: "array", items: ref(name) });

export const pathParam = (name: string) => ({
  in: "path",
  name,
  required: true,
  schema: { type: "integer" },
});

// Security advertises the *enforced intent*, not the transitional
// bypass-everywhere state of service tokens (docs/platform/service-tokens.md).
// Rule: an operation lists `bearer` iff its handler uses a guard that
// *deliberately* admits service tokens (`canSubmit`, `canAccess*`, the entry
// factory's `policies.authenticated`). Endpoints that only gate on
// `getApiContext`/`policies.session` accept tokens today solely via the bypass
// targeted for removal under `/api/ingest/*`, so they stay session-only.
export const session = [{ session: [] }];
export const sessionOrBearer = [{ session: [] }, { bearer: [] }];
