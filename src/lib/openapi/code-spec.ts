/**
 * Code-defined OpenAPI fragments — the zod-native source for the whole spec
 * (Phase B). `generateOpenAPISpec` uses `codePaths` as the entire `paths`
 * object; there is no `@openapi` JSDoc or `swagger-jsdoc` anymore.
 *
 * Component schemas come straight from the Phase-A zod contracts via
 * `z.toJSONSchema`, so the spec can't drift from the wire shape.
 *
 * This module is a pure aggregator: the bespoke per-cluster operations
 * (operations/) and the programmatically-generated entry-factory operations
 * (entry-operations.ts).
 */

import { bespokePaths, bespokeSchemaComponents } from "./operations";
import { entryPaths, entrySchemaComponents } from "./entry-operations";

export const codeSchemaComponents: Record<string, unknown> = {
  ...bespokeSchemaComponents,
  ...entrySchemaComponents,
};

export const codePaths: Record<string, Record<string, unknown>> = {
  ...bespokePaths,
  ...entryPaths,
};
