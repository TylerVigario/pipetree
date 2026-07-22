/**
 * Aggregator for the bespoke (hand-authored) code-defined OpenAPI clusters
 * (Phase B). Each cluster module exports `<cluster>Paths` +
 * `<cluster>SchemaComponents`; this rolls them into one paths object + one
 * components map for code-spec.ts. The generated entry-factory operations
 * (entry-operations.ts) are aggregated separately in code-spec.ts.
 */

import { clientsTrucksPaths, clientsTrucksSchemaComponents } from "./clients-trucks";
import { submissionPaths, submissionSchemaComponents } from "./submissions";
import { projectPaths, projectSchemaComponents } from "./projects";
import { userPaths, userSchemaComponents } from "./users";
import { authPaths, authSchemaComponents } from "./auth";
import { platformPaths, platformSchemaComponents } from "./platform";
import { attachmentPaths, attachmentSchemaComponents } from "./attachments";
import { pmActionPaths, pmActionSchemaComponents } from "./pm-actions";
import { edgePaths, edgeSchemaComponents } from "./edge";
import { shareLinkPaths, shareLinkSchemaComponents } from "./share-links";

export const bespokePaths: Record<string, Record<string, unknown>> = {
  ...clientsTrucksPaths,
  ...submissionPaths,
  ...projectPaths,
  ...userPaths,
  ...authPaths,
  ...platformPaths,
  ...attachmentPaths,
  ...pmActionPaths,
  ...edgePaths,
  ...shareLinkPaths,
};

export const bespokeSchemaComponents: Record<string, unknown> = {
  ...clientsTrucksSchemaComponents,
  ...submissionSchemaComponents,
  ...projectSchemaComponents,
  ...userSchemaComponents,
  ...authSchemaComponents,
  ...platformSchemaComponents,
  ...attachmentSchemaComponents,
  ...pmActionSchemaComponents,
  ...edgeSchemaComponents,
  ...shareLinkSchemaComponents,
};
