/**
 * Upload black box — crash-surviving lifecycle journal + sentinel.
 *
 * Why this exists: the one upload failure mode Sentry cannot see is
 * renderer death (iOS memory-pressure kill, Android tab discard, OS
 * eviction). No JS runs at kill time, so no exception, no event, no
 * breadcrumb upload — the crash is invisible. The pattern here is the
 * classic flight-recorder: write every lifecycle transition
 * SYNCHRONOUSLY to localStorage (IndexedDB writes are async and lose
 * the tail at kill), arm a sentinel while uploads are in flight, and
 * on next boot classify any sentinel left armed by a dead tab:
 *
 *   - `pagehide` fired before death        → clean exit (navigation /
 *     close mid-upload — expected, resume handles it; not captured)
 *   - no `pagehide`, last seen **hidden**  → background eviction
 *     (`upload.evicted-hidden`, warning — normal-ish OS behavior,
 *     trend-level signal)
 *   - no `pagehide`, last seen **visible** → the page died under the
 *     operator's thumb (`upload.crash-detected`, error — THE crash
 *     class this module exists to expose)
 *
 * Every capture carries the journal tail, so the Sentry event shows
 * the exact last checkpoint before death (phase, pathway, progress,
 * visibility) instead of nothing at all.
 *
 * Structure: pure core (ring append, classification, detection) +
 * thin DOM shell (localStorage, listeners, Sentry). The core is
 * unit-tested without jsdom — same pattern as `clampUploadProgress`.
 *
 * Multi-tab: the sentinel is a map keyed by per-load tab id, and
 * entries with a fresh heartbeat are left alone, so a live sibling
 * tab is never misreported. localStorage read-modify-write races
 * between tabs can drop a beat — acceptable for diagnostics; the
 * field PWA is effectively single-tab.
 *
 * See docs/platform/resumable-uploads.md "Crash forensics".
 */

import * as Sentry from "@sentry/nextjs";

const JOURNAL_KEY = "pipetree.uploads.journal";
const SENTINEL_KEY = "pipetree.uploads.sentinel";

/** Ring-buffer cap. ~120 entries × ~120 chars ≈ 15 KB — well inside
 *  localStorage budgets, big enough to hold a full upload's
 *  transition history plus the per-chunk ticks of a 100-chunk file. */
const JOURNAL_CAP = 120;

/** Journal entries included on a capture. Smaller than the cap so the
 *  Sentry payload stays readable; the tail is what matters. */
const CAPTURE_TAIL = 60;

/** A sentinel entry whose heartbeat is older than this belongs to a
 *  dead context. Heartbeats refresh every BEAT_INTERVAL_MS while the
 *  runner is active and on every journal write; 60s tolerates timer
 *  throttling in backgrounded tabs without misclassifying live ones. */
const STALE_MS = 60_000;
const BEAT_INTERVAL_MS = 10_000;

export interface JournalEntry {
  /** epoch ms */
  t: number;
  /** tab id (per page load) */
  tab: string;
  /** event name (`emit.uploading`, `bgfetch.start`, `vis.hidden`, …) */
  e: string;
  /** `document.visibilityState` at write time */
  v: string;
  /** `navigator.onLine` at write time */
  o: boolean;
  /** compact event data (small scalars only) */
  d?: Record<string, unknown>;
}

export interface SentinelEntry {
  tab: string;
  armedAt: number;
  lastBeatAt: number;
  /** visibility at last beat — the death-classification signal */
  vis: string;
  online: boolean;
  /** in-flight row count at last arm */
  active: number;
  /** `pagehide` fired — the context exited cleanly */
  cleanExit: boolean;
  /** JS heap at last beat, MB (Chrome-only `performance.memory`;
   *  absent on Safari and in old persisted entries) — the memory
   *  trajectory is the prime suspect in foreground OOM kills. */
  heapMB?: number;
  /** Heap ceiling the browser reported at last beat, MB. */
  heapLimitMB?: number;
}

export type DeathKind = "crash-visible" | "evicted-hidden" | "clean-exit";

/**
 * One journal entry as a single line, relative to the sentinel's
 * arming instant. Pre-stringified BEFORE handing to Sentry — nested
 * objects inside `contexts` get flattened to the literal "[Object]"
 * by the SDK's normalizeDepth, which silently destroyed every journal
 * tail the detector ever captured in prod. Primitive strings survive
 * normalization at any depth.
 */
export function formatJournalLine(entry: JournalEntry, epochMs: number): string {
  const relSec = (entry.t - epochMs) / 1000;
  const rel = `${relSec >= 0 ? "+" : ""}${relSec.toFixed(1)}`;
  const extra = entry.d !== undefined ? ` ${JSON.stringify(entry.d)}` : "";
  return `${rel}s [${entry.tab}] ${entry.e} vis=${entry.v} online=${entry.o ? 1 : 0}${extra}`;
}

export interface DeathReport {
  kind: DeathKind;
  sentinel: SentinelEntry;
}

// ---------------------------------------------------------------------------
// Pure core
// ---------------------------------------------------------------------------

/** Append `entry` to the serialized ring buffer, enforcing the cap.
 *  Tolerates corrupt/missing prior state by starting fresh. */
export function appendToRing(raw: string | null, entry: JournalEntry, cap: number): string {
  let entries: JournalEntry[];
  try {
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    entries = Array.isArray(parsed) ? (parsed as JournalEntry[]) : [];
  } catch {
    entries = [];
  }
  entries.push(entry);
  if (entries.length > cap) entries = entries.slice(-cap);
  return JSON.stringify(entries);
}

/** Classify how a dead context exited. */
export function classifyDeath(s: SentinelEntry): DeathKind {
  if (s.cleanExit) return "clean-exit";
  return s.vis === "visible" ? "crash-visible" : "evicted-hidden";
}

/** Shape guard for sentinel-map values. Tampered storage, partial
 *  writes, or an older entry shape must be DROPPED, not iterated —
 *  reading `lastBeatAt` off a primitive would throw inside the
 *  detector loop, the outer catch would skip the cleanup write, and
 *  the corrupt entry would re-fail detection on every boot forever. */
function isSentinelEntry(v: unknown): v is SentinelEntry {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const e = v as Partial<SentinelEntry>;
  return (
    typeof e.lastBeatAt === "number" &&
    typeof e.armedAt === "number" &&
    typeof e.vis === "string" &&
    typeof e.cleanExit === "boolean"
  );
}

/** Scan a serialized sentinel map for dead contexts. Returns the
 *  reports to emit and the next serialized map with dead entries
 *  removed (live ones — fresh heartbeat or own tab — are kept;
 *  malformed entries are silently dropped). */
export function detectDeadContexts(
  sentinelRaw: string | null,
  now: number,
  ownTab: string,
): { reports: DeathReport[]; nextRaw: string } {
  let map: Record<string, unknown>;
  try {
    const parsed: unknown = sentinelRaw === null ? {} : JSON.parse(sentinelRaw);
    map =
      parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as typeof map)
        : {};
  } catch {
    map = {};
  }

  const reports: DeathReport[] = [];
  const next: Record<string, SentinelEntry> = {};
  for (const [tab, entry] of Object.entries(map)) {
    if (!isSentinelEntry(entry)) continue; // drop malformed — see guard above
    const stale = now - entry.lastBeatAt > STALE_MS;
    if (tab === ownTab || !stale) {
      next[tab] = entry;
      continue;
    }
    reports.push({ kind: classifyDeath(entry), sentinel: entry });
  }
  return { reports, nextRaw: JSON.stringify(next) };
}

// ---------------------------------------------------------------------------
// DOM shell
// ---------------------------------------------------------------------------

function hasStorage(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage !== undefined;
  } catch {
    // Accessing localStorage itself can throw (privacy mode).
    return false;
  }
}

function makeTabId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID().slice(0, 8);
  }
  return Math.random().toString(36).slice(2, 10);
}

/** Stable for the lifetime of this page load. Also sent to `/init`
 *  as `clientTabId` so server-side `upload.abandoned` events can be
 *  correlated with client journals. */
const tabId = makeTabId();
export function getTabId(): string {
  return tabId;
}

function visState(): string {
  return typeof document !== "undefined" ? document.visibilityState : "unknown";
}

function isOnline(): boolean {
  return typeof navigator !== "undefined" ? navigator.onLine : true;
}

/** Chrome's non-standard `performance.memory` — the only heap signal
 *  available on the platform where the crashes happen (Android
 *  Chrome). Safari returns null; that's fine — iOS deaths correlate
 *  via stage data instead. */
interface PerformanceMemory {
  usedJSHeapSize: number;
  jsHeapSizeLimit: number;
}

function heapSnapshot(): { usedMB: number; limitMB: number } | null {
  if (typeof performance === "undefined") return null;
  const mem = (performance as Performance & { memory?: PerformanceMemory }).memory;
  if (!mem || typeof mem.usedJSHeapSize !== "number") return null;
  return {
    usedMB: Math.round(mem.usedJSHeapSize / 1048576),
    limitMB: Math.round(mem.jsHeapSizeLimit / 1048576),
  };
}

/** Write one journal entry. Synchronous on purpose — this must hit
 *  disk before a potential kill. Failures (quota, privacy mode) are
 *  swallowed; the journal is diagnostics, never load-bearing. */
export function journal(event: string, data?: Record<string, unknown>): void {
  if (!hasStorage()) return;
  try {
    // Heap (MB) rides on every entry where the browser exposes it —
    // the post-mortem tail then reads as a memory trajectory, not
    // just a sequence of steps.
    const heap = heapSnapshot();
    const d = heap ? { ...data, h: heap.usedMB } : data;
    const entry: JournalEntry = {
      t: Date.now(),
      tab: tabId,
      e: event,
      v: visState(),
      o: isOnline(),
      ...(d !== undefined ? { d } : {}),
    };
    window.localStorage.setItem(
      JOURNAL_KEY,
      appendToRing(window.localStorage.getItem(JOURNAL_KEY), entry, JOURNAL_CAP),
    );
    // A journal write proves liveness — refresh the heartbeat when
    // armed so long chunk gaps don't read as staleness.
    refreshBeat();
  } catch {
    // Quota / privacy mode / serialization — diagnostics never throw.
  }
}

function readSentinelMap(): Record<string, SentinelEntry> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SENTINEL_KEY) ?? "{}");
    return parsed !== null && typeof parsed === "object"
      ? (parsed as Record<string, SentinelEntry>)
      : {};
  } catch {
    return {};
  }
}

function writeSentinelMap(map: Record<string, SentinelEntry>): void {
  window.localStorage.setItem(SENTINEL_KEY, JSON.stringify(map));
}

let armed = false;
let beatTimer: ReturnType<typeof setInterval> | null = null;

/** Mark this tab as having uploads in flight. Called by the runner on
 *  every loop pass; refreshes the heartbeat + active count. */
export function armSentinel(activeCount: number): void {
  if (!hasStorage()) return;
  try {
    const map = readSentinelMap();
    const prior = map[tabId];
    const heap = heapSnapshot();
    map[tabId] = {
      tab: tabId,
      armedAt: prior?.armedAt ?? Date.now(),
      lastBeatAt: Date.now(),
      vis: visState(),
      online: isOnline(),
      active: activeCount,
      cleanExit: false,
      ...(heap ? { heapMB: heap.usedMB, heapLimitMB: heap.limitMB } : {}),
    };
    writeSentinelMap(map);
    armed = true;
    if (beatTimer === null) {
      beatTimer = setInterval(() => refreshBeat(), BEAT_INTERVAL_MS);
    }
  } catch {
    // Diagnostics never throw.
  }
}

/** The runner went idle — nothing in flight, nothing to report if the
 *  page dies now. */
export function disarmSentinel(): void {
  if (!hasStorage()) return;
  try {
    const map = readSentinelMap();
    delete map[tabId];
    writeSentinelMap(map);
  } catch {
    // Diagnostics never throw.
  }
  armed = false;
  if (beatTimer !== null) {
    clearInterval(beatTimer);
    beatTimer = null;
  }
}

function refreshBeat(): void {
  if (!armed || !hasStorage()) return;
  try {
    const map = readSentinelMap();
    const entry = map[tabId];
    if (!entry) return;
    entry.lastBeatAt = Date.now();
    entry.vis = visState();
    entry.online = isOnline();
    const heap = heapSnapshot();
    if (heap) {
      entry.heapMB = heap.usedMB;
      entry.heapLimitMB = heap.limitMB;
    }
    writeSentinelMap(map);
  } catch {
    // Diagnostics never throw.
  }
}

/** `pagehide` — the context is exiting through a normal browser path
 *  (navigation, close, bfcache freeze). Mark instead of disarm: if
 *  the page is resurrected from bfcache the runner re-arms on the
 *  next pass; if it never comes back, the detector sees `cleanExit`
 *  and skips the capture. */
function markCleanExit(): void {
  if (!hasStorage()) return;
  try {
    const map = readSentinelMap();
    const entry = map[tabId];
    if (!entry) return;
    entry.cleanExit = true;
    entry.lastBeatAt = Date.now();
    writeSentinelMap(map);
  } catch {
    // Diagnostics never throw.
  }
}

/** Read the journal's most recent `n` entries. Used by the boot-time
 *  crash detector and by the runner's frozen-resume capture —
 *  any Sentry event that wants "what led up to this" attaches the
 *  tail. Corrupt/missing journal reads as empty. */
export function readJournalTail(n: number = CAPTURE_TAIL): JournalEntry[] {
  if (!hasStorage()) return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(JOURNAL_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as JournalEntry[]).slice(-n) : [];
  } catch {
    return [];
  }
}

let lifecycleInstalled = false;

/** Install the pagehide / visibilitychange hooks. Idempotent; called
 *  once from `UploadResume`'s mount effect. Visibility transitions
 *  also land in the journal — they're the death-classification signal
 *  and double as "what was the operator doing" context on captures. */
export function installBlackBoxLifecycle(): void {
  if (lifecycleInstalled || typeof window === "undefined") return;
  lifecycleInstalled = true;
  window.addEventListener("pagehide", () => {
    if (armed) journal("page.hide");
    markCleanExit();
  });
  window.addEventListener("pageshow", (e: PageTransitionEvent) => {
    // Resurrected from bfcache mid-upload — un-mark the clean exit so
    // a later kill is classified honestly. The runner's resume kick
    // re-arms anyway; this just closes the gap until that pass.
    if (e.persisted && armed) {
      journal("page.show-bfcache");
      armSentinel(0);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (armed) journal(`vis.${document.visibilityState}`);
    else refreshBeat();
  });
}

/** Boot-time crash detection. Scans the sentinel map for contexts
 *  that died while armed, captures one Sentry event per death with
 *  the journal tail attached, and clears the dead entries. Called
 *  once per page load from `UploadResume`, before the first runner
 *  kick (so this load's own writes don't muddy the prior tail). */
export function runCrashDetector(): void {
  if (!hasStorage()) return;
  try {
    const { reports, nextRaw } = detectDeadContexts(
      window.localStorage.getItem(SENTINEL_KEY),
      Date.now(),
      tabId,
    );
    if (reports.length === 0) {
      window.localStorage.setItem(SENTINEL_KEY, nextRaw);
      return;
    }

    const tail = readJournalTail();

    let captured = 0;
    for (const report of reports) {
      // Clean exits are expected (operator closed the app mid-upload;
      // resume picks the row back up). Journal-only, no capture.
      if (report.kind === "clean-exit") continue;
      captured += 1;
      // The journal ring is shared across tabs; this report's timeline
      // is the DEAD tab's entries only — sibling-tab lines would carry
      // offsets relative to the wrong arming instant and burn
      // CAPTURE_TAIL slots on noise. (Single-tab is the field reality;
      // when siblings do exist, each dead tab gets its own report with
      // its own filtered tail.)
      const tabTail = tail.filter((t) => t.tab === report.sentinel.tab);
      const lastEntry = tabTail.at(-1);
      const deviceMemory =
        typeof navigator !== "undefined"
          ? ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null)
          : null;
      Sentry.captureMessage(
        report.kind === "crash-visible" ? "upload.crash-detected" : "upload.evicted-hidden",
        {
          level: report.kind === "crash-visible" ? "error" : "warning",
          tags: {
            area: "uploads.black-box",
            deathKind: report.kind,
            lastEvent: lastEntry?.e ?? "none",
            visAtDeath: report.sentinel.vis,
            // The two memory facets the OOM hunt pivots on: how big
            // the heap was at the last beat, and how small the device
            // is. Both "n/a" on Safari.
            heapAtLastBeatMB: report.sentinel.heapMB ?? "n/a",
            deviceMemoryGB: deviceMemory ?? "n/a",
          },
          contexts: {
            uploadSentinel: { ...report.sentinel },
            uploadJournal: {
              // Pre-stringified lines — one per entry. Objects nested
              // here get "[Object]"-flattened by normalizeDepth (that
              // bug hid every tail this detector ever captured);
              // strings survive verbatim.
              tail: tabTail
                .slice(-CAPTURE_TAIL)
                .map((e) => formatJournalLine(e, report.sentinel.armedAt)),
            },
          },
          extra: {
            armedForMs: report.sentinel.lastBeatAt - report.sentinel.armedAt,
            activeAtDeath: report.sentinel.active,
          },
        },
      );
    }
    window.localStorage.setItem(SENTINEL_KEY, nextRaw);
    journal("detector.reported", { n: captured });

    // Crash-adjacent replay: this load is the retry-under-the-same-
    // conditions session (same device, same submission, operator
    // trying again). Start a session replay so the NEXT death has
    // footage — the dying session itself can never upload its buffer
    // (a process kill throws no error, and replaysSessionSampleRate
    // is 0 by design). Costs ~one replay per detected crash against
    // the 50/month free quota; quota exhaustion drops data, never
    // bills (no payment source on the org).
    if (captured > 0) {
      try {
        Sentry.getReplay()?.start();
        journal("detector.replay-armed");
      } catch {
        // Already recording or replay unavailable — fine either way.
      }
    }
  } catch {
    // Diagnostics never throw.
  }
}
