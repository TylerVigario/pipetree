/**
 * `pipetree uploads:trace <id>` — render an upload's end-to-end
 * timeline: the client's milestone journey (shipped with /complete,
 * persisted as UploadTrace.clientTrace) merged with the server's
 * markers, oldest-first, one line per event. The console-readable
 * answer to "what happened to this upload?" — durable for 30 days
 * (uploads:sweep prunes), no Sentry required.
 *
 * `<id>` accepts a full uploadId (UUID), a unique uploadId prefix,
 * or a numeric attachment id. Per-chunk timing isn't here by design
 * — that lives in the reverse proxy's access log; the trace carries
 * the client's decisions.
 */

import type { Command } from "commander";
import prisma from "@/lib/db";
import type { UploadTrace } from "@generated/prisma/client";

export function register(program: Command): void {
  program
    .command("uploads:trace")
    .argument("<id>", "uploadId (or unique prefix), or numeric attachment id")
    .description(
      "Render an upload's end-to-end trace (client milestones + server markers). Traces are written at /complete and pruned after 30 days.",
    )
    .action(async (id: string) => {
      try {
        await run(id);
      } finally {
        await prisma.$disconnect();
      }
    });
}

interface TraceLine {
  t: number;
  side: "client" | "server";
  e: string;
  d?: Record<string, unknown>;
}

async function run(id: string): Promise<void> {
  const row = await findTrace(id);
  if (!row) {
    process.stderr.write(
      `No trace for "${id}". Traces exist for uploads finalized on v2.119+ and are pruned after 30 days; SW-finalized uploads carry server markers only.\n`,
    );
    process.exitCode = 1;
    return;
  }

  const server = (row.serverTrace ?? {}) as Record<string, unknown>;
  const client = Array.isArray(row.clientTrace) ? (row.clientTrace as unknown as TraceLine[]) : [];

  process.stdout.write(`upload   ${row.uploadId}\n`);
  process.stdout.write(
    `file     ${str(server.fileType)} ${fmtBytes(server.fileSize)} in ${str(server.totalChunks)} chunks\n`,
  );
  // Scope target: pre-scope traces lack the fields — render
  // only what's recorded.
  const target =
    server.scope === "entry" || server.scope === "draft"
      ? ` → ${str(server.scope)} ${str(server.scopeId)}`
      : server.scope === "submission"
        ? " → submission-level"
        : "";
  process.stdout.write(
    `result   attachment ${row.attachmentId ?? "?"} on submission ${row.submissionId}${target}; finalized by ${str(server.finalizedBy)}; saveAttachment ${str(server.saveAttachmentMs)}ms\n`,
  );
  if (row.clientTabId) process.stdout.write(`tab      ${row.clientTabId}\n`);
  if (row.clientUserAgent) process.stdout.write(`agent    ${row.clientUserAgent}\n`);
  process.stdout.write("\n");

  const lines: TraceLine[] = client.map((c) => ({
    t: c.t,
    side: "client",
    e: c.e,
    d: c.d,
  }));

  // Client timestamps come from the phone's clock, server markers
  // from the server's — a skewed phone renders causally-impossible
  // orderings ("complete → attachment" before the client's
  // "complete.request"). Clamp server markers into their known
  // causal windows for display and report the detected skew, rather
  // than letting a 150ms clock difference tell a false story.
  let skewMs = 0;
  const clampAfter = (t: number, predecessor: TraceLine | undefined): number => {
    if (predecessor && t < predecessor.t) {
      skewMs = Math.max(skewMs, predecessor.t - t);
      return predecessor.t + 1;
    }
    return t;
  };
  if (typeof server.initAt === "string") {
    // Causally: the session row is created during the client's init
    // call, i.e. after `enqueue` (and before the client logs `init`,
    // but the lower bound is the one a skewed clock violates).
    const enqueue = lines.find((l) => l.e === "enqueue");
    lines.push({
      t: clampAfter(Date.parse(server.initAt), enqueue),
      side: "server",
      e: "session created",
    });
  }
  if (typeof server.completedAt === "string") {
    // Causally: finalize happens after the client sends the request.
    const completeReq = lines.find((l) => l.e === "complete.request");
    lines.push({
      t: clampAfter(Date.parse(server.completedAt), completeReq),
      side: "server",
      e: "complete → attachment",
      d: { chunks: `${str(server.receivedChunks)}/${str(server.totalChunks)}` },
    });
  }
  lines.sort((a, b) => a.t - b.t);

  let prev: number | null = null;
  for (const line of lines) {
    // Flag gaps — a multi-minute hole between milestones is usually
    // the story (backgrounded/frozen pathway).
    if (prev !== null && line.t - prev > 60_000) {
      process.stdout.write(`         …… ${fmtGap(line.t - prev)} gap\n`);
    }
    prev = line.t;
    const ts = new Date(line.t).toISOString().slice(11, 23);
    const data = line.d ? `  ${JSON.stringify(line.d)}` : "";
    process.stdout.write(`${ts}  ${line.side.padEnd(6)}  ${line.e}${data}\n`);
  }
  if (lines.length === 0) {
    process.stdout.write("(no timeline events — bodyless finalize with no server markers)\n");
  }
  if (skewMs > 0) {
    process.stdout.write(
      `\n⚠ client clock ≈${skewMs}ms ahead of server — server markers clamped to causal order\n`,
    );
  }
}

async function findTrace(id: string): Promise<UploadTrace | null> {
  // All-digit input tries attachment-id first but FALLS THROUGH to
  // the uploadId-prefix search on a miss — UUIDs are hex, so a
  // numeric-only prefix like "123" is perfectly legal and must not
  // be shadowed by the attachment lookup.
  if (/^\d+$/.test(id)) {
    const byAttachment = await prisma.uploadTrace.findFirst({
      where: { attachmentId: Number(id) },
    });
    if (byAttachment) return byAttachment;
  }
  const matches = await prisma.uploadTrace.findMany({
    where: { uploadId: { startsWith: id } },
    take: 2,
  });
  if (matches.length > 1) {
    process.stderr.write(`Prefix "${id}" is ambiguous — give more characters.\n`);
    return null;
  }
  return matches[0] ?? null;
}

/** Render a JSON-sourced scalar; non-scalars (shouldn't occur) and
 *  absent values print "?". Keeps no-base-to-string honest. */
function str(v: unknown): string {
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "?";
}

function fmtBytes(v: unknown): string {
  if (typeof v !== "number") return "?";
  if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)}MB`;
  if (v >= 1024) return `${Math.round(v / 1024)}KB`;
  return `${v}B`;
}

function fmtGap(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min >= 60) return `${Math.floor(min / 60)}h${min % 60}m`;
  // floor, not round — 1m59.6s must render 1m59s, never "1m60s".
  return `${min}m${Math.floor((ms % 60_000) / 1000)}s`;
}
