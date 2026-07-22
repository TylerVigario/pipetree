import { Minus, TrendingDown, TrendingUp } from "lucide-react";

interface WeekTrendProps {
  weeks: {
    label: string;
    sewerFt: number;
    stormFt: number;
    lateralFt: number;
    isCurrent: boolean;
  }[];
  thisWeekTotal: number;
  lastWeekTotal: number;
  topOperators: {
    id: number;
    initials: string;
    name: string;
    totalFt: number;
  }[];
}

export function WeekTrend({ weeks, thisWeekTotal, lastWeekTotal, topOperators }: WeekTrendProps) {
  const maxTotal = Math.max(0, ...weeks.map((w) => w.sewerFt + w.stormFt + w.lateralFt));
  const hasData = maxTotal > 0;
  const topMax = topOperators.length > 0 ? Math.max(...topOperators.map((o) => o.totalFt)) : 0;

  // WoW delta
  let delta: { icon: "up" | "down" | "flat" | "new" | null; text: string; color: string } = {
    icon: null,
    text: "",
    color: "",
  };
  if (lastWeekTotal === 0 && thisWeekTotal > 0) {
    delta = { icon: "new", text: "new", color: "text-emerald-600" };
  } else if (lastWeekTotal === 0 && thisWeekTotal === 0) {
    delta = { icon: null, text: "", color: "" };
  } else if (thisWeekTotal > lastWeekTotal) {
    const pct = Math.round(((thisWeekTotal - lastWeekTotal) / lastWeekTotal) * 100);
    delta = { icon: "up", text: `+${pct}%`, color: "text-emerald-600" };
  } else if (thisWeekTotal < lastWeekTotal) {
    const pct = Math.round(((lastWeekTotal - thisWeekTotal) / lastWeekTotal) * 100);
    delta = { icon: "down", text: `-${pct}%`, color: "text-red-600" };
  } else {
    delta = { icon: "flat", text: "flat", color: "text-gray-500" };
  }

  return (
    <div className="bg-white rounded-lg shadow p-4 sm:p-6">
      {/* Header */}
      <div className="text-xs text-gray-500 uppercase tracking-wide">This Week</div>
      <div className="flex items-baseline gap-3 mt-1">
        <div className="text-3xl font-bold text-gray-900">{thisWeekTotal.toLocaleString()} ft</div>
        {delta.icon && (
          <div className={`flex items-center gap-1 text-sm font-medium ${delta.color}`}>
            {delta.icon === "up" && <TrendingUp className="w-4 h-4" />}
            {delta.icon === "new" && <TrendingUp className="w-4 h-4" />}
            {delta.icon === "down" && <TrendingDown className="w-4 h-4" />}
            {delta.icon === "flat" && <Minus className="w-4 h-4" />}
            <span>{delta.text}</span>
          </div>
        )}
      </div>
      <div className="text-xs text-gray-500 mt-0.5">
        vs {lastWeekTotal.toLocaleString()} ft last week
      </div>

      {/* Bar chart — 3-segment stack: sewer (bottom) / storm / lateral (top).
          Stack order is bottom-up in CSS, so the first div in `flex-col` is the
          top of the bar. Lateral goes first so sewer lands on the baseline. */}
      {hasData ? (
        <div className="flex items-end gap-2 h-32 mt-4">
          {weeks.map((week) => {
            const total = week.sewerFt + week.stormFt + week.lateralFt;
            const pctOfMax = maxTotal > 0 ? (total / maxTotal) * 100 : 0;
            const sewerPct = total > 0 ? (week.sewerFt / total) * 100 : 0;
            const stormPct = total > 0 ? (week.stormFt / total) * 100 : 0;
            const lateralPct = total > 0 ? (week.lateralFt / total) * 100 : 0;
            return (
              <div key={week.label} className="flex-1 flex flex-col items-center h-full">
                <div className="w-full flex-1 flex flex-col justify-end">
                  <div
                    className={`w-full flex flex-col justify-end rounded-sm overflow-hidden ${
                      week.isCurrent ? "ring-2 ring-slate-300" : ""
                    }`}
                    style={{ height: `${pctOfMax}%` }}
                  >
                    <div className="bg-[#7a5ba3] w-full" style={{ height: `${lateralPct}%` }} />
                    <div className="bg-sky-600 w-full" style={{ height: `${stormPct}%` }} />
                    <div className="bg-emerald-600 w-full" style={{ height: `${sewerPct}%` }} />
                  </div>
                </div>
                <div className="text-[10px] text-gray-500 mt-1 truncate w-full text-center">
                  {week.label}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="h-32 mt-4 flex items-center justify-center text-sm text-gray-400">
          Not enough data yet
        </div>
      )}

      {/* Legend — compact, matches the three stack segments */}
      {hasData && (
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-gray-500 mt-2">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-sm bg-emerald-600 shrink-0" /> Sewer
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-sm bg-sky-600 shrink-0" /> Storm
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-sm bg-[#7a5ba3] shrink-0" /> Lateral
          </span>
        </div>
      )}

      {/* Operators strip */}
      {topOperators.length > 0 && (
        <div className="mt-4">
          <div className="text-xs text-gray-500 uppercase tracking-wide">
            Top Operators This Week
          </div>
          <div className="flex gap-3 mt-2 overflow-x-auto">
            {topOperators.map((op) => (
              <div key={op.id} className="shrink-0 p-2 rounded" title={op.name}>
                <div className="font-mono font-bold text-sm text-gray-900">{op.initials}</div>
                <div className="w-16 h-1 bg-gray-100 rounded mt-1">
                  <div
                    className="h-full bg-emerald-600 rounded"
                    style={{ width: topMax > 0 ? `${(op.totalFt / topMax) * 100}%` : "0%" }}
                  />
                </div>
                <div className="text-[10px] text-gray-500 mt-1">
                  {op.totalFt.toLocaleString()} ft
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
