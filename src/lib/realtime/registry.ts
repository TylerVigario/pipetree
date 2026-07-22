/**
 * In-process realtime pub/sub registry, keyed by channel.
 *
 * The fanout primitive from `docs/platform/realtime.md` "Architecture".
 * Pure data structure — no Next, no DB, no transport coupling. The
 * SSE route handler at `src/app/api/realtime/submissions/[id]/route.ts`
 * is what owns real subscriber streams; this module only manages set
 * membership and broadcast fan-out.
 *
 * Single-process scope by design. Multi-instance fanout (Postgres
 * LISTEN/NOTIFY) is out of scope — see the spec's "Out of scope"
 * section.
 */

export type ChannelKey = `submission:${number}` | `project:${number}` | `address:${number}`;

/**
 * Minimal shape the registry needs from a connection. SSE route
 * handlers wrap a `ReadableStreamDefaultController` in an object that
 * satisfies this; keeping the interface narrow lets the registry stay
 * testable and transport-agnostic.
 */
export interface Connection {
  send(payload: string): void;
  on(event: "close", listener: () => void): void;
}

const subscribers = new Map<ChannelKey, Set<Connection>>();

export function subscribe(channel: ChannelKey, conn: Connection): void {
  let set = subscribers.get(channel);
  if (!set) {
    set = new Set();
    subscribers.set(channel, set);
  }
  set.add(conn);

  conn.on("close", () => {
    const current = subscribers.get(channel);
    if (!current) return;
    current.delete(conn);
    if (current.size === 0) subscribers.delete(channel);
  });
}

export function broadcast(channel: ChannelKey, payload: unknown): void {
  const set = subscribers.get(channel);
  if (!set) return;
  const serialized = JSON.stringify(payload);
  for (const conn of set) {
    try {
      conn.send(serialized);
    } catch {
      // A failed send is the conn's problem; its close handler will
      // clean up. Swallow here so one bad conn doesn't poison the
      // broadcast for everyone else.
    }
  }
}

/**
 * Subscriber count for a channel. For tests and operational
 * debugging only — broadcast call sites must not condition on this
 * value.
 */
export function channelSize(channel: ChannelKey): number {
  return subscribers.get(channel)?.size ?? 0;
}
