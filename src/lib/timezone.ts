/**
 * Timezone utilities. Single operating zone per deployment, operator-set via
 * the `APP_TIMEZONE` env var (an IANA name, e.g. `America/New_York`); defaults
 * to `America/Los_Angeles` (the reference deployment). Per-tenant zones are a
 * future multi-tenant concern — this is the single-zone, no-longer-hardcoded
 * step. Uses date-fns with @date-fns/tz so behavior is independent of the
 * server's system timezone. Server-only (no client import).
 */

import { TZDate } from "@date-fns/tz";
import {
  format,
  startOfDay,
  startOfWeek as dateFnsStartOfWeek,
  startOfMonth as dateFnsStartOfMonth,
  endOfDay,
  differenceInDays,
  parse,
} from "date-fns";

const DEFAULT_TIMEZONE = "America/Los_Angeles";

/** True if `tz` is a valid IANA timezone name. Used here for the env default
 *  fallback and by runtime-config to fail fast on a misconfigured value. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// Read once at module load. An invalid `APP_TIMEZONE` is rejected at server
// startup by `validateRuntimeConfig` (fail-fast with a clear message); the
// fallback here keeps `next build` — which never sets it — config-free.
const configured = process.env.APP_TIMEZONE?.trim();
export const TIMEZONE = configured && isValidTimeZone(configured) ? configured : DEFAULT_TIMEZONE;

/**
 * Get the current time in Pacific timezone
 */
export function now(): TZDate {
  return new TZDate(new Date(), TIMEZONE);
}

/**
 * Get today at midnight in Pacific timezone
 */
export function getToday(): TZDate {
  return startOfDay(now());
}

/**
 * Get today as YYYY-MM-DD string in Pacific timezone
 */
export function getTodayString(): string {
  return format(now(), "yyyy-MM-dd");
}

/**
 * Get the start of a specific day (midnight) in Pacific timezone
 */
export function getStartOfDay(date: Date): TZDate {
  const tzDate = new TZDate(date, TIMEZONE);
  return startOfDay(tzDate);
}

/**
 * Get current year and month in Pacific timezone
 */
export function getCurrentMonth(): { year: number; month: number } {
  const current = now();
  return {
    year: current.getFullYear(),
    month: current.getMonth() + 1,
  };
}

/**
 * Format a date for display in Pacific timezone
 */
export function formatDate(date: Date, options: Intl.DateTimeFormatOptions = {}): string {
  return date.toLocaleDateString("en-US", {
    timeZone: TIMEZONE,
    ...options,
  });
}

/**
 * Format a time for display in Pacific timezone
 */
export function formatTime(date: Date, options: Intl.DateTimeFormatOptions = {}): string {
  return date.toLocaleTimeString("en-US", {
    timeZone: TIMEZONE,
    ...options,
  });
}

/**
 * Format a date as YYYY-MM-DD string in Pacific timezone
 */
export function toDateString(date: Date): string {
  const tzDate = new TZDate(date, TIMEZONE);
  return format(tzDate, "yyyy-MM-dd");
}

/**
 * Display a **calendar day** — an `@db.Date` value, which Prisma hands back as a
 * `Date` at UTC midnight. Formatted in UTC so the day shows as itself with no
 * zone shift: a work day is the same day for everyone. Use this for
 * `workDate`, never `formatDate` (which renders in the operating zone and would
 * shift a UTC-midnight value to the previous day).
 */
export function formatCalendarDate(date: Date, options: Intl.DateTimeFormatOptions = {}): string {
  return date.toLocaleDateString("en-US", { timeZone: "UTC", ...options });
}

/** A calendar day as `YYYY-MM-DD` — the zone-free string form of an `@db.Date`
 *  value (its UTC date part). Use for `workDate`, not `toDateString`. */
export function toCalendarDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Project an operating-zone instant onto its calendar day as a UTC-midnight
 * `Date` — the comparable form for `@db.Date` columns like `workDate`.
 * `getToday()` / `getStartOfWeek()` return operating-zone instants (LA-midnight);
 * comparing those against a UTC-midnight `@db.Date` is off by the zone offset,
 * so window bounds for calendar-day comparisons run through this first.
 */
export function toCalendarBoundary(date: Date): Date {
  return new Date(`${toDateString(date)}T00:00:00.000Z`);
}

/** Shift a calendar-day `Date` by whole days, staying at UTC midnight
 *  (independent of the server's system zone). For deriving calendar-day window
 *  bounds (week buckets, N-days-ago) without drifting off midnight. */
export function addCalendarDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

/**
 * Get first day of a month at midnight in Pacific timezone
 */
export function getFirstDayOfMonth(year: number, month: number): TZDate {
  return new TZDate(year, month - 1, 1, 0, 0, 0, 0, TIMEZONE);
}

/**
 * Get last day of a month at end of day in Pacific timezone
 */
export function getLastDayOfMonth(year: number, month: number): TZDate {
  // Create first of next month, then go back one day
  const firstOfNext = new TZDate(year, month, 1, 0, 0, 0, 0, TIMEZONE);
  return endOfDay(new TZDate(firstOfNext.getTime() - 1, TIMEZONE));
}

/**
 * Parse a YYYY-MM-DD string into a Date at midnight in Pacific timezone
 */
export function parseLocalDate(dateString: string): TZDate {
  const parsed = parse(dateString, "yyyy-MM-dd", new Date());
  return new TZDate(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate(),
    0,
    0,
    0,
    0,
    TIMEZONE,
  );
}

/**
 * Parse a YYYY-MM-DD string into a Date at end of day in Pacific timezone
 */
export function parseLocalDateEnd(dateString: string): TZDate {
  const parsed = parse(dateString, "yyyy-MM-dd", new Date());
  return new TZDate(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate(),
    23,
    59,
    59,
    999,
    TIMEZONE,
  );
}

/**
 * Parse a YYYY-MM-DD string into a calendar-day `Date` at UTC midnight — the
 * value an `@db.Date` column round-trips losslessly (Prisma reads + writes
 * `@db.Date` as UTC-midnight, and `calendarDay` emits its UTC date part). Use
 * this for the work day and for date-range bounds against an `@db.Date` column;
 * never anchor a calendar day to a wall-clock zone.
 */
export function parseCalendarDate(dateString: string): Date {
  return new Date(`${dateString}T00:00:00.000Z`);
}

/**
 * Parse a date string (YYYY-MM-DD) and time string (HH:mm) into a Date in Pacific timezone
 */
export function parseLocalDateTime(dateString: string, timeString: string): TZDate {
  const [year, month, day] = dateString.split("-").map(Number);
  const [hours, minutes] = timeString.split(":").map(Number);
  return new TZDate(year, month - 1, day, hours, minutes, 0, 0, TIMEZONE);
}

/**
 * Combine a calendar work-day (`YYYY-MM-DD`) and a wall-clock time (`HH:mm`) in
 * the operating zone into the UTC instant they denote, as a native `Date`.
 *
 * This is the *write* side of the operator-time contract: the operator enters
 * a civil time-of-day and the work-day is known, but only the server
 * authoritatively knows the operating zone (`APP_TIMEZONE`). So the client
 * sends the wall-clock pieces and the server resolves them here into the
 * canonical instant for storage. Returns a `Date` (not a `TZDate`) precisely so
 * callers can't trip on `TZDate.toISOString()`, which emits a zoned offset
 * string rather than the UTC instant. Server-side only — relies on the module
 * `TIMEZONE`, which is the real `APP_TIMEZONE` on the server (on the client it
 * would silently be the default). Inverse of `formatInstantTimeInput`.
 */
export function localDateTimeToInstant(dateString: string, timeString: string): Date {
  assertServerZone("localDateTimeToInstant");
  return new Date(parseLocalDateTime(dateString, timeString).getTime());
}

/** Fail fast if a civil-time -> instant conversion is attempted in the browser.
 *  These helpers resolve the operating zone from the module-level `TIMEZONE`,
 *  which is the real `APP_TIMEZONE` only on the server; in a client bundle it
 *  is the default, so running them there silently produces a wrong instant —
 *  the exact bug class this contract exists to prevent. The client must send
 *  civil time and let the server convert. */
function assertServerZone(name: string): void {
  if (typeof window !== "undefined") {
    throw new Error(
      `${name} is server-only: it resolves APP_TIMEZONE, which the browser ` +
        `bundle lacks (it would fall back to the default zone). Send the civil ` +
        `time to the server and convert it there.`,
    );
  }
}

/**
 * Resolve a `<input type="datetime-local">` value (`YYYY-MM-DDTHH:mm`, no zone)
 * to the UTC instant it denotes in the operating zone, as a native `Date`.
 * Server-side counterpart of `localDateTimeToInstant` for fields the operator
 * enters as a full local date+time (e.g. a scheduled return). Inverse of
 * `formatInstantDateTimeInput`.
 */
export function localDateTimeStringToInstant(localDateTime: string): Date {
  assertServerZone("localDateTimeStringToInstant");
  const [datePart, timePart = "00:00"] = localDateTime.split("T");
  return localDateTimeToInstant(datePart, timePart);
}

/** Wall-clock `HH:mm` of an instant in `timeZone` — for hydrating a
 *  `<input type="time">` from a stored instant. The zone is passed explicitly
 *  (never the module `TIMEZONE`) so this is correct when called from the client,
 *  where the module value would be the default. Inverse of
 *  `localDateTimeToInstant`. */
export function formatInstantTimeInput(value: Date | string, timeZone: string): string {
  const z = new TZDate(typeof value === "string" ? new Date(value) : value, timeZone);
  return `${String(z.getHours()).padStart(2, "0")}:${String(z.getMinutes()).padStart(2, "0")}`;
}

/** Wall-clock `YYYY-MM-DDTHH:mm` of an instant in `timeZone` — for hydrating a
 *  `<input type="datetime-local">`. Zone passed explicitly (see
 *  `formatInstantTimeInput`). Inverse of `localDateTimeStringToInstant`. */
export function formatInstantDateTimeInput(value: Date | string, timeZone: string): string {
  const z = new TZDate(typeof value === "string" ? new Date(value) : value, timeZone);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${z.getFullYear()}-${p(z.getMonth() + 1)}-${p(z.getDate())}T${p(z.getHours())}:${p(z.getMinutes())}`;
}

/** Human-facing wall-clock label of an instant in `timeZone` (e.g. `7:55 AM`).
 *  Zone passed explicitly so the same formatter is correct on both server and
 *  client — the single display path for an operator time-of-day. */
export function formatInstantTimeLabel(value: Date | string, timeZone: string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
}

/**
 * Get the start of the current week (Sunday at midnight) in Pacific timezone
 */
export function getStartOfWeek(): TZDate {
  return dateFnsStartOfWeek(now(), { weekStartsOn: 0 });
}

/**
 * Get the start of the current month (1st at midnight) in Pacific timezone
 */
export function getStartOfMonth(): TZDate {
  return dateFnsStartOfMonth(now());
}

/**
 * Format a date as relative/friendly time for grouping headers
 * Uses "Today", "Yesterday" for recent, then falls back to "Weekday, Month Day"
 */
export function formatRelativeTime(date: Date): string {
  const today = getToday();
  const targetDate = getStartOfDay(date);
  const diffDays = differenceInDays(today, targetDate);

  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  // Fall back to weekday + date for unique grouping
  return formatDate(date, { weekday: "long", month: "long", day: "numeric" });
}

/**
 * Format a date as compact relative time for inline display
 * Uses "Today", "Yesterday", "X days ago", "Last week", then "Mon, Jan 28"
 */
export function formatRelativeTimeShort(date: Date): string {
  const today = getToday();
  const targetDate = getStartOfDay(date);
  const diffDays = differenceInDays(today, targetDate);

  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;
  if (diffDays < 14) return "Last week";
  if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;

  // For older dates, use compact format "Mon, Jan 28"
  return formatDate(date, { weekday: "short", month: "short", day: "numeric" });
}

/**
 * Parse a time string (HH:mm) into hour and minute numbers.
 */
export function parseTimeString(timeString: string): { hour: number; minute: number } {
  const [hour, minute] = timeString.split(":").map(Number);
  return { hour, minute };
}

/**
 * Check if a log is late based on work date and cutoff time.
 * A log is late if the current time is after the work date's cutoff.
 */
export function isAfterCutoff(
  workDate: Date,
  cutoffHour: number,
  cutoffMinute: number,
  submissionTime?: Date,
): boolean {
  const submission = submissionTime ? new TZDate(submissionTime, TIMEZONE) : now();

  // workDate is a calendar day (`@db.Date` → UTC midnight). Read its date parts
  // in UTC (interpreting it in the operating zone would shift it a day) and
  // build the cutoff at cutoffHour:cutoffMinute on that day in the zone.
  const cutoffTime = new TZDate(
    workDate.getUTCFullYear(),
    workDate.getUTCMonth(),
    workDate.getUTCDate(),
    cutoffHour,
    cutoffMinute,
    0,
    0,
    TIMEZONE,
  );

  // Late if submission time is after the work date's cutoff
  return submission > cutoffTime;
}

/**
 * Derive whether a submission is late from its work-day + submit instant.
 * Replaces the dropped stored `isLate` column: the submit moment
 * (`submittedAt`) is the source of truth, so lateness is computed on read.
 *
 * Late when the submission was filed on a later calendar day than its
 * work-day (a backdated / next-day submit), OR after the cutoff time on the
 * work-day itself. A draft — no `submittedAt` — is never late. This
 * faithfully reproduces what the submit route used to compute and store:
 * `workDate < today` became the day comparison (today === the submit day),
 * and `isAfterCutoff(date, …)` defaulted its submission time to `now()`,
 * which is exactly `submittedAt`.
 */
export function deriveIsLate(
  workDate: Date,
  submittedAt: Date | null,
  cutoffHour: number,
  cutoffMinute: number,
): boolean {
  if (submittedAt === null) return false;
  // workDate is a calendar day (`@db.Date`): its day is the UTC date part.
  // submittedAt is an instant: its day is its date in the operating zone.
  if (toCalendarDateString(workDate) < toDateString(submittedAt)) return true;
  return isAfterCutoff(workDate, cutoffHour, cutoffMinute, submittedAt);
}
