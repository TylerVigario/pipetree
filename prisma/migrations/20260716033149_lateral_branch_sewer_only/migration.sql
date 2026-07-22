-- One-shot data migration, no schema change: correct storm rows on the
-- four lateral/branch kinds that carry a pipeSystem. Laterals are
-- sewer-only; these rows were minted by a carryforward bug — a prior
-- mainline's `storm` overwrote the pinned sewer default through a form
-- field that renders no picker, so no operator ever chose storm. The
-- zod schemas now pin these kinds to `sewer`; this brings existing
-- rows onto the same invariant. (6 rows in prod at authoring time,
-- all LateralInspection.)
UPDATE "LateralInspection" SET "pipeSystem" = 'sewer' WHERE "pipeSystem" = 'storm';
UPDATE "BranchInspection" SET "pipeSystem" = 'sewer' WHERE "pipeSystem" = 'storm';
UPDATE "LateralJettingRequest" SET "pipeSystem" = 'sewer' WHERE "pipeSystem" = 'storm';
UPDATE "BranchJettingRequest" SET "pipeSystem" = 'sewer' WHERE "pipeSystem" = 'storm';
