/**
 * RFC 9457 Problem Details error responses.
 *
 * Every API error returns:
 *   { type, title, status, detail?, errors? }
 *
 * `type` is a relative URI identifying the error class — stable
 * identifiers that API consumers can switch on.
 *
 * `errors` is an optional array of field-level validation issues
 * (Zod failures), each with { field, message }.
 */

import { NextResponse } from "next/server";
import type { z } from "zod";

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  errors?: { field: string; message: string }[];
}

function problem(status: number, title: string, detail?: string, type?: string): ProblemDetails {
  return {
    type: type ?? `/errors/${title.toLowerCase().replace(/\s+/g, "-")}`,
    title,
    status,
    ...(detail && { detail }),
  };
}

export function apiError(
  status: number,
  title: string,
  detail?: string,
  type?: string,
): NextResponse<ProblemDetails> {
  return NextResponse.json(problem(status, title, detail, type), { status });
}

// ── Common errors ────────────────────────────────────────────────

export const unauthorized = () => apiError(401, "Unauthorized", "Authentication required.");

export const forbidden = () => apiError(403, "Forbidden", "Insufficient permissions.");

export const notFound = (resource = "Resource") =>
  apiError(404, "Not Found", `${resource} not found.`);

export const conflict = (detail: string) => apiError(409, "Conflict", detail);

export const gone = (detail: string) => apiError(410, "Gone", detail);

export const badRequest = (detail: string) => apiError(400, "Bad Request", detail);

export const tooManyRequests = (retryAfterSeconds: number) =>
  NextResponse.json(problem(429, "Too Many Requests", "Rate limit exceeded. Try again later."), {
    status: 429,
    headers: { "Retry-After": String(retryAfterSeconds) },
  });

// ── Zod validation errors ────────────────────────────────────────

export function zodError(result: z.ZodSafeParseError<unknown>): NextResponse<ProblemDetails> {
  const fieldErrors = result.error.issues.map((issue) => ({
    field: issue.path.length ? issue.path.join(".") : "(root)",
    message: issue.message,
  }));

  return NextResponse.json(
    {
      ...problem(400, "Validation Error", fieldErrors[0]?.message, "/errors/validation"),
      errors: fieldErrors,
    },
    { status: 400 },
  );
}
