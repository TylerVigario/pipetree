/**
 * `recordEvent()` — the canonical write to the audit `Event` table.
 *
 * One row, one call. Per docs/platform/audit.md. The contract is:
 *
 *   await recordEvent({
 *     action,             // EventAction enum value
 *     target,             // { type: EventTargetType, id: number }
 *     actor,              // { source, userId, tokenId }
 *     request,            // { requestId, ip, userAgent } — null for system
 *     payload,            // action-specific JSONB (see audit.md "Payload conventions")
 *     payloadVersion?,    // defaults to 1; bump when an action's payload shape evolves
 *     client?,            // optional Prisma client / transaction client
 *   });
 *
 * Two helpers in this module materialise the actor + request bundle
 * for the two callsite shapes:
 *
 *   - `currentContext(ctx)` for HTTP request handlers — pulls
 *     `actor` from the resolved `ApiContext` argument, `request`
 *     from `getRequestContext()` (which reads the proxy-stamped
 *     headers). Spread into the recordEvent call.
 *   - `systemContext()` for CLI subcommands and background jobs — returns
 *     `{ actor: { source: 'system', userId: null, tokenId: null },
 *        request: { requestId: null, ip: null, userAgent: null } }`.
 *
 * Sub-PR 8 tightened the signature: `payload` is now typed by
 * `EventPayload<A>` (inferred from `EventPayloadSchemas[action]`)
 * and validated at runtime via `schema.parse(payload)` before
 * insert. Writers MUST construct payloads matching the action's
 * declared shape; type errors and runtime parse failures surface at
 * the call site instead of silently landing malformed rows that
 * readers can't parse.
 *
 * Adding a new EventAction value requires landing its schema entry
 * in `payload-schemas.ts` first — otherwise the writer's call won't
 * type-check (action arg is constrained to `RecordableAction =
 * keyof typeof EventPayloadSchemas`).
 */

import { Prisma } from "@generated/prisma/client";
import prisma from "@/lib/db";
import { EventActorSource, EventTargetType } from "@/lib/enum-metadata";
import type { ApiContext } from "@/lib/auth/api-auth";
import { newEventId } from "./typeid";
import {
  getRequestContext,
  requestContextFromHeaders,
  type RequestContext,
} from "./request-context";
import { EventPayloadSchemas, type EventPayload } from "./payload-schemas";

type Client = typeof prisma | Prisma.TransactionClient;

/**
 * Who authenticated the request that produced this event. `userId` is
 * the resolved data-owner user id (set for both session AND service-
 * token rows where the token resolved a target operator). `tokenId` is
 * the authenticating service-token id (set only for `source =
 * service_token`). Both null for `source = system`.
 */
export interface EventActor {
  source: EventActorSource;
  userId: number | null;
  tokenId: number | null;
}

/**
 * Per-HTTP-request context — populated by `currentContext` from
 * `getRequestContext()`. All-nulls for system actors via
 * `systemContext()`. Mirrors the `Event` columns directly.
 */
export interface EventRequestContext {
  requestId: string | null;
  ip: string | null;
  userAgent: string | null;
}

/**
 * Action values that have a payload schema entry today. Sub-PR 8
 * tightened `recordEvent` to accept only these; passing an action
 * without a `EventPayloadSchemas[action]` entry is a type error.
 * New writers must land the action's schema first (in
 * `payload-schemas.ts`), then the writer.
 */
export type RecordableAction = keyof typeof EventPayloadSchemas;

export interface RecordEventArgs<A extends RecordableAction = RecordableAction> {
  /** Optional Prisma client / transaction client. Defaults to the
   *  process-level singleton; pass a `Prisma.TransactionClient` when
   *  the event must commit atomically with the business write. */
  client?: Client;
  action: A;
  target: { type: EventTargetType; id: number };
  actor: EventActor;
  request: EventRequestContext;
  /** Action-specific JSONB payload — inferred from
   *  `EventPayloadSchemas[action]`. See docs/platform/audit.md
   *  "Payload conventions" for the per-family shape (`{after}` /
   *  `{before, after}` / `{before}` / `{}` / state-machine). The
   *  schema is invoked at write time (`schema.parse(payload)`) so
   *  invalid payloads fail loud at the call site, not silently in
   *  the JSONB column. */
  payload: EventPayload<A>;
  /** Schema version of `payload`. Defaults to 1; bump when a given
   *  action's payload shape evolves (readers branch on
   *  `(action, payloadVersion)`). */
  payloadVersion?: number;
}

/**
 * Insert one row into the `Event` audit table. Generates the TypeID
 * (`evt_01h...`) at the application layer; the DB has no default.
 *
 * The payload is JSON-round-tripped before insert so writers can pass
 * Prisma result objects (which contain `Date` instances on
 * `createdAt` / `updatedAt` / similar columns) without each callsite
 * pre-serialising. `Date.prototype.toJSON` returns the ISO string —
 * the canonical JSONB representation — and the round-trip coerces
 * the whole object graph in one place. The audit contract is "this
 * row IS the audit JSON"; centralising the coercion at the bridge
 * keeps writers honest about the contract without scattering
 * JSON-safety discipline across every callsite.
 *
 * No return value — the audit row is fire-and-forget from the
 * writer's perspective. Readers look it up by `(targetType,
 * targetId, recordedAt)` or by `requestId` for correlation.
 */
export async function recordEvent<A extends RecordableAction>({
  client = prisma,
  action,
  target,
  actor,
  request,
  payload,
  payloadVersion = 1,
}: RecordEventArgs<A>): Promise<void> {
  try {
    // JSON round-trip coerces Dates to ISO strings, strips functions /
    // undefined / symbols, and gives Prisma a JSON-safe value
    // regardless of what the caller passes. The cost is one
    // serialize+parse per audit insert — negligible compared to the
    // DB round-trip, and the canonical representation matches what
    // readers see when they query the JSONB column. Do this BEFORE
    // schema validation so the schema sees the same value the DB will.
    const serialized = JSON.parse(JSON.stringify(payload)) as unknown;

    // Validate against the per-action Zod schema. Throws on mismatch —
    // surfaces writer drift at the call site instead of silently
    // landing malformed rows that readers can't parse. The schema is
    // .strict() on envelope keys (rejects writer typos like `aftre`).
    const validated = EventPayloadSchemas[action].parse(serialized) as Prisma.InputJsonValue;

    await client.event.create({
      data: {
        id: newEventId(),
        action,
        targetType: target.type,
        targetId: target.id,
        actorSource: actor.source,
        actorUserId: actor.userId,
        actorTokenId: actor.tokenId,
        requestId: request.requestId,
        ip: request.ip,
        userAgent: request.userAgent,
        payload: validated,
        payloadVersion,
      },
    });
  } catch (cause) {
    // Wrap so callers running this inside a broader try/catch (e.g.,
    // the entry POST/PATCH handlers that map business-validation
    // failures to 400) can distinguish "audit infrastructure failed"
    // from "client gave us bad input." Audit failures must surface
    // as 5xx — they indicate writer drift or DB / Zod issues, not a
    // client problem. The wrapped error always rolls back the
    // surrounding transaction (callers run recordEvent inside one),
    // so the business write and audit row commit or
    // roll back together.
    throw new RecordEventError(cause);
  }
}

/**
 * Wraps any error thrown from inside `recordEvent` (Zod payload
 * validation failure, DB insert failure) so callers can
 * differentiate audit-infrastructure errors from client-fault
 * errors. Re-throw from any catch block whose 4xx mapping shouldn't
 * apply to audit failures.
 */
export class RecordEventError extends Error {
  constructor(cause: unknown) {
    super("recordEvent failed", { cause });
    this.name = "RecordEventError";
  }
}

/**
 * Materialise the `actor` + `request` bundle for a request-scoped
 * audit emission. Spread the result into a `recordEvent()` call.
 *
 *   const ctx = await getApiContext(request);
 *   await recordEvent({
 *     action: 'submission_entry_created',
 *     target: { type: 'submission_entry', id: entry.id },
 *     payload: { after: entry },
 *     ...(await currentContext(ctx)),
 *   });
 *
 * Read order matches the data flow: actor info comes from
 * `getApiContext` (which the route already calls for auth), request
 * info comes from the proxy-stamped headers. Throws if the proxy
 * didn't run (missing `x-request-id`).
 *
 * Pass `request` when the caller holds its `Request` (every route
 * handler does): the request context is read from `request.headers`
 * directly, with no dependency on the ambient `next/headers` scope.
 * That's what makes the handler unit-testable in process — a
 * constructed `Request` carrying `x-request-id` drives the real audit
 * path with no mocks. Omitted, it falls back to `next/headers` (the
 * not-yet-migrated callers). Once every caller threads `request`, the
 * fallback and `getRequestContext` can be deleted.
 */
export async function currentContext(
  ctx: ApiContext,
  request?: Request,
): Promise<{ actor: EventActor; request: EventRequestContext }> {
  const requestContext = request
    ? requestContextFromHeaders(request.headers)
    : await getRequestContext();
  return {
    actor: {
      source: ctx.source === "session" ? EventActorSource.session : EventActorSource.service_token,
      userId: ctx.userId,
      tokenId: ctx.tokenId,
    },
    request: requestContext,
  };
}

/**
 * The `actor` + `request` bundle for system-actor audit emissions —
 * CLI subcommands invoked by systemd timers, other background workers.
 * No human user, no HTTP request, no IP/UA. The audit row carries
 * `actorSource = system` so the admin filters can separate human +
 * machine + system streams.
 *
 *   await recordEvent({
 *     action: 'submission_locked',
 *     target: { type: 'submission', id: submissionId },
 *     payload: {},
 *     ...systemContext(),
 *   });
 *
 * Synchronous because nothing async to read — purely a value
 * constructor. Returns the same shape every call (a fresh object
 * each time so callers can't mutate a shared one).
 */
export function systemContext(): { actor: EventActor; request: EventRequestContext } {
  return {
    actor: { source: EventActorSource.system, userId: null, tokenId: null },
    request: { requestId: null, ip: null, userAgent: null },
  };
}

/** Re-export for callers who already import from this module. */
export type { RequestContext };
