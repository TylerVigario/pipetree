import { z } from "zod";

/**
 * Typed temporal wire helpers. The three temporal concepts each have a
 * distinct wire format; these encode the Date → wire-string conversion in the
 * response contracts so the spec documents the real shape and `respond()`
 * emits it.
 *
 * Each takes the `Date` Prisma hands back (input stays exactly `Date`, so the
 * SameShape proofs against the Prisma row still hold) and pipes to an ISO
 * string schema — so `z.toJSONSchema(schema, { io: "output" })` renders a typed
 * string (`date-time` / `date`), not the `{}` an unrepresentable `z.date()`
 * produced.
 *
 * `instant` — an exact moment (TIMESTAMP / `@db.Timestamptz`) → ISO 8601 UTC
 * (`2026-04-12T18:30:00.000Z`).
 *
 * `calendarDay` — a date with no time (the work day) → `YYYY-MM-DD`. Now backed
 * by an `@db.Date` column, which Prisma hands back as a JS `Date` at UTC
 * midnight — so the calendar day is the UTC date part, taken with no zone
 * conversion (formatting it in the work zone would shift it to the prior day).
 */
export const instant = z
  .date()
  .transform((d) => d.toISOString())
  .pipe(z.iso.datetime());

export const calendarDay = z
  .date()
  .transform((d) => d.toISOString().slice(0, 10))
  .pipe(z.iso.date());
