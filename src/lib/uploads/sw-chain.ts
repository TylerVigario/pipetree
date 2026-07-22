/**
 * Service-worker queue chaining — keeps a multi-photo BATCH moving
 * while the page is frozen.
 *
 * Background Fetch carries the chunks of the *registered* upload
 * through lock/pocket, and the SW finalizes it — but starting the
 * NEXT row was the page runner's job, and frozen JS can't run it.
 * Field report (2026-06-12): batch of photos, pocket the phone —
 * upload 1 completes in the background, uploads 2..N sit `pending`
 * until the operator foregrounds. This module is the SW-side chain
 * step: after a registration finishes (success OR failure), pick the
 * next pending row from the shared IDB queue, init/probe it, and
 * register its Background Fetch — so the batch drains serially in
 * the background exactly like it does in the foreground.
 *
 * Coordination with the page runner (no shared lock — a FROZEN page
 * can hold the Web Lock indefinitely, so blocking on it would defeat
 * the whole point):
 *  - The chain step SKIPS when any window client is visible — a live
 *    page advances its own queue (cleanupSiblingRow kicks it).
 *  - `backgroundFetch.fetch()` throws on a duplicate id, so two
 *    racers can't double-register a row.
 *  - Worst-case double /init (visibility flips mid-chain) makes an
 *    orphan session the 24h sweep GCs — annoying, not corrupting.
 *
 * Deliberately self-contained: imports db.ts (plain IDB) + constants
 * only. Importing queue.ts would drag the page bundle (Sentry page
 * SDK, black-box DOM shell) into the service worker build. Errors
 * never throw out — chaining is best-effort; the page runner remains
 * the authority on resume.
 */

import { listItems, putItem } from "./db";
import { CLIENT_CHUNK_SIZE } from "./constants";
import type { UploadQueueItem } from "./types";

/** Pick the row the chain step should start next: oldest `pending`.
 *  Only `pending` qualifies — `uploading`/`completing` rows belong to
 *  a runner pass (or its resume fast-path), `pending_auth` waits for
 *  re-login, `failed` waits for the operator. Pure for testability. */
export function selectNextChainable(rows: UploadQueueItem[]): UploadQueueItem | undefined {
  return rows.filter((r) => r.status === "pending").sort((a, b) => a.createdAt - b.createdAt)[0];
}

/** Direct-complete hops per chain step. A row whose chunks all landed
 *  (prior pass died pre-/complete) registers nothing, so no completion
 *  event re-enters the chain — the loop keeps the batch draining past
 *  such rows. Real registrations `return` out; ten finalize-only rows
 *  in one step means something upstream is wrong, so stop. */
const MAX_DIRECT_COMPLETES_PER_STEP = 10;

/** Mirror of sw.ts's complete broadcast — lets a page that wakes
 *  mid-step recover the Attachment without an extra GET. Local copy
 *  keeps this module page-bundle-free (see header). */
function broadcastComplete(uploadId: string, attachment: Record<string, unknown>): void {
  try {
    const channel = new BroadcastChannel("pipetree-uploads");
    channel.postMessage({ type: "complete", uploadId, attachment });
    channel.close();
  } catch {
    // BroadcastChannel unsupported — the page recovers via probe.
  }
}

interface SwScope {
  clients: Clients;
  registration: ServiceWorkerRegistration;
}

/** Run one chain step. Called from the SW's backgroundfetchsuccess /
 *  backgroundfetchfail handlers (inside waitUntil) after the
 *  broadcast. Returns quietly on any obstacle — the page runner
 *  picks everything up on next foreground. */
export async function chainNextUpload(scope: SwScope): Promise<void> {
  try {
    for (let hop = 0; hop < MAX_DIRECT_COMPLETES_PER_STEP; hop++) {
      // A visible page advances its own queue; chaining would race
      // its runner on /init (two server sessions for one row).
      // Re-checked per hop — visibility can flip mid-step.
      const windows = await scope.clients.matchAll({ type: "window" });
      if (windows.some((w) => w.visibilityState === "visible")) {
        console.info("[uploads.sw] chain skipped — visible client owns the queue");
        return;
      }

      const rows = await listItems();
      const next = selectNextChainable(rows);
      if (!next) return;

      console.info("[uploads.sw] chaining next upload", {
        localId: next.localId,
        fileName: next.fileName,
      });

      // Resolve the server session: reuse + probe when the row has one,
      // init from scratch when it doesn't (or the old one is gone).
      let uploadId = next.uploadId;
      let chunkSize = next.chunkSize ?? CLIENT_CHUNK_SIZE;
      let received = new Set<number>();
      if (uploadId !== null) {
        const probe = await fetch(`/api/attachments/sessions/${uploadId}`, {
          credentials: "same-origin",
        });
        if (probe.ok) {
          const body = (await probe.json()) as { receivedChunks: number[]; chunkSize: number };
          received = new Set(body.receivedChunks);
          chunkSize = body.chunkSize;
        } else if (probe.status === 404 || probe.status === 410) {
          uploadId = null; // swept/expired — re-init below
        } else {
          return; // 401/5xx — not the SW's fight; page handles on resume
        }
      }
      if (uploadId === null) {
        const totalChunks = Math.ceil(next.fileSize / CLIENT_CHUNK_SIZE);
        const initRes = await fetch("/api/attachments/init", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            scope: next.scope,
            submissionId: next.submissionId,
            scopeId: next.scopeId,
            category: next.category,
            caption: next.caption,
            fileName: next.fileName,
            fileSize: next.fileSize,
            fileType: next.fileType,
            totalChunks,
            chunkSize: CLIENT_CHUNK_SIZE,
            imageMetadata: next.imageMetadata,
          }),
        });
        if (!initRes.ok) {
          console.warn("[uploads.sw] chain init failed", { status: initRes.status });
          return;
        }
        const initBody = (await initRes.json()) as { uploadId: string; chunkSize: number };
        uploadId = initBody.uploadId;
        chunkSize = initBody.chunkSize;
        received = new Set();
      }

      const totalChunks = Math.ceil(next.fileSize / chunkSize);
      const missing: number[] = [];
      for (let n = 0; n < totalChunks; n++) {
        if (!received.has(n)) missing.push(n);
      }

      // Persist the resolved session with the registered flag DOWN —
      // it flips true only once a finalize authority exists (the
      // Background Fetch registration, or the direct /complete call
      // below). A stale `true` makes a resumed page read probe-404 as
      // "completed elsewhere" and delete the row with the file in it.
      const updated: UploadQueueItem = {
        ...next,
        uploadId,
        chunkSize,
        totalChunks,
        chunksUploaded: Array.from(received).sort((a, b) => a - b),
        status: "uploading",
        backgroundFetchRegistered: false,
        updatedAt: Date.now(),
      };
      await putItem(updated);

      if (missing.length === 0) {
        // Everything already landed (prior pass died pre-/complete) —
        // finalize directly. Flip the flag BEFORE the POST: once
        // /complete may have consumed the session, a resuming page's
        // probe-404 must read "completed elsewhere" (recover via
        // parent GET), not "swept" (re-init → duplicate attachment).
        await putItem({ ...updated, backgroundFetchRegistered: true, updatedAt: Date.now() });
        const res = await fetch(`/api/attachments/sessions/${uploadId}/complete`, {
          method: "POST",
          credentials: "same-origin",
        });
        console.info("[uploads.sw] chain direct-complete", { uploadId, status: res.status });
        if (res.ok) {
          const attachment = (await res.json()) as Record<string, unknown>;
          broadcastComplete(uploadId, attachment);
        }
        // res.ok (including the idempotent 200 when a racer finalized first —
        // /complete now returns the REAL attachment by uploadId) already
        // broadcast above. A non-ok is NO LONGER "someone finalized it" (that's
        // a 200 now): it's 404/410 (session gone / expired — nothing to
        // finalize) or a transient. Leave the row (now `uploading`, never
        // re-picked by this loop) for the page runner to re-drive or fail.
        // Keep the batch moving — there's no registration here to fire the
        // next chain step.
        continue;
      }

      const requests = missing.map(
        (n) =>
          new Request(`/api/attachments/sessions/${uploadId}/${n}`, {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: next.file.slice(n * chunkSize, Math.min((n + 1) * chunkSize, next.fileSize)),
            credentials: "same-origin",
          }),
      );
      await scope.registration.backgroundFetch.fetch(uploadId, requests, {
        title: `Uploading ${next.fileName}`,
        icons: [{ sizes: "192x192", src: "/branding/icon-192.png", type: "image/png" }],
        downloadTotal: 0,
      });
      // Registration succeeded — NOW the flag is true. A throw above
      // leaves it false, so the page resumes the row normally instead
      // of misreading probe-404 as completed-elsewhere.
      await putItem({ ...updated, backgroundFetchRegistered: true, updatedAt: Date.now() });
      console.info("[uploads.sw] chain registered", {
        uploadId,
        missing: missing.length,
        totalChunks,
      });
      return; // this registration's completion event chains the next hop
    }
    console.warn("[uploads.sw] chain stopped — direct-complete hop budget exhausted");
  } catch (err) {
    // Best-effort by contract: duplicate-id registration races, IDB
    // hiccups, network loss — the page runner re-drives on resume.
    console.warn("[uploads.sw] chain step failed", err);
  }
}
