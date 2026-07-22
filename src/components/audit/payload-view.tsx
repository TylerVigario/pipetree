import type { PayloadDisplay } from "@/lib/audit/format-event";

/** Render the structured payload form. Branches per kind:
 *    - diff:     `<Label>: <strike>before</strike> <strong>after</strong>`,
 *                stacked per changed field.
 *    - snapshot: `<Label>: <value>` stacked per non-null field. Used
 *                for *_created / *_deleted — "create shows all data
 *                rows".
 *    - state:    single line (state-machine actions: "completed",
 *                "from accepted · notes: ...", "3 entries moved").
 *    - empty:    nothing — the action chip alone is the message.
 *
 *  Shared by the submission history view and the admin audit feed —
 *  both surfaces render the same `describeEventPayload(...)` output
 *  with the same visual diff / snapshot semantics. */
export function PayloadView({
  display,
  className = "",
}: {
  display: PayloadDisplay;
  className?: string;
}) {
  if (display.kind === "empty") return null;
  if (display.kind === "state") {
    if (!display.text) return null;
    return <div className={`text-xs text-gray-600 ${className}`}>{display.text}</div>;
  }
  if (display.kind === "snapshot") {
    if (display.entries.length === 0) return null;
    return (
      <dl className={`text-xs ${className} grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5`}>
        {display.entries.map((entry) => (
          <ValueRow
            key={entry.field}
            label={entry.label}
            value={entry.value}
            isLong={entry.isLong}
          />
        ))}
      </dl>
    );
  }
  if (display.entries.length === 0) return null;
  return (
    <dl className={`text-xs ${className} grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5`}>
      {display.entries.map((entry) => (
        <DiffRow
          key={entry.field}
          label={entry.label}
          before={entry.before}
          after={entry.after}
          isLong={entry.isLong}
        />
      ))}
    </dl>
  );
}

function ValueRow({ label, value, isLong }: { label: string; value: string; isLong: boolean }) {
  return (
    <>
      <dt className="text-gray-500 font-medium">{label}</dt>
      <dd
        className={`text-gray-800 ${isLong ? "whitespace-pre-wrap break-words" : "truncate"}`}
        title={isLong ? undefined : value}
      >
        {value}
      </dd>
    </>
  );
}

function DiffRow({
  label,
  before,
  after,
  isLong,
}: {
  label: string;
  before: string;
  after: string;
  isLong: boolean;
}) {
  return (
    <>
      <dt className="text-gray-500 font-medium">{label}</dt>
      <dd className="flex items-baseline gap-2 min-w-0">
        <span
          className={`line-through text-red-700/70 bg-red-50 px-1 rounded ${
            isLong ? "whitespace-pre-wrap break-words" : "truncate"
          }`}
          title={isLong ? undefined : before}
        >
          {before}
        </span>
        <span className="text-gray-300">→</span>
        <span
          className={`text-emerald-800 bg-emerald-50 px-1 rounded font-medium ${
            isLong ? "whitespace-pre-wrap break-words" : "truncate"
          }`}
          title={isLong ? undefined : after}
        >
          {after}
        </span>
      </dd>
    </>
  );
}
