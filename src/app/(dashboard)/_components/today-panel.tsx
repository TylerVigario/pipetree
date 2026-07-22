import Link from "next/link";

interface DraftInProgress {
  id: number;
  operatorName: string;
  projectName: string;
  entryCount: number;
}

interface TodayPanelProps {
  dateLabel: string;
  footage: {
    sewerFt: number;
    stormFt: number;
    lateralFt: number;
    totalFt: number;
  };
  counts: {
    laterals: number;
    branches: number;
    addresses: number;
  };
  submitted: number;
  late: number;
  drafts: DraftInProgress[];
}

export function TodayPanel({
  dateLabel,
  footage,
  counts,
  submitted,
  late,
  drafts,
}: TodayPanelProps) {
  const { sewerFt, stormFt, lateralFt, totalFt } = footage;
  const sewerPct = totalFt === 0 ? 0 : (sewerFt / totalFt) * 100;
  const stormPct = totalFt === 0 ? 0 : (stormFt / totalFt) * 100;
  const lateralPct = totalFt === 0 ? 0 : (lateralFt / totalFt) * 100;
  const inProgress = drafts.length;
  const isEmpty = totalFt === 0 && submitted === 0 && inProgress === 0;

  return (
    <div className="bg-white rounded-lg shadow p-3 sm:p-6">
      <div className="text-[10px] sm:text-xs text-gray-500 uppercase tracking-wide">
        TODAY · {dateLabel}
      </div>

      {isEmpty ? (
        <div className="text-center text-gray-400 py-8 text-sm">No activity yet today</div>
      ) : (
        <>
          {/* Mobile: compact 2-column grid */}
          <div className="grid grid-cols-2 gap-3 mt-2 sm:hidden">
            <div>
              <div className="text-xl font-bold text-gray-900 tabular-nums">
                {totalFt.toLocaleString()}{" "}
                <span className="text-sm font-normal text-gray-400">ft</span>
              </div>
              <div className="flex h-1.5 rounded-full overflow-hidden bg-gray-100 mt-1">
                <div className="bg-emerald-600" style={{ width: `${sewerPct}%` }} />
                <div className="bg-sky-600" style={{ width: `${stormPct}%` }} />
                <div className="bg-[#7a5ba3]" style={{ width: `${lateralPct}%` }} />
              </div>
              <div className="flex flex-wrap gap-x-2 text-[10px] text-gray-500 mt-1">
                {sewerFt > 0 && (
                  <span className="flex items-center gap-0.5">
                    <span className="w-1.5 h-1.5 rounded-sm bg-emerald-600" />
                    {Math.round(sewerFt).toLocaleString()}&apos;
                  </span>
                )}
                {stormFt > 0 && (
                  <span className="flex items-center gap-0.5">
                    <span className="w-1.5 h-1.5 rounded-sm bg-sky-600" />
                    {Math.round(stormFt).toLocaleString()}&apos;
                  </span>
                )}
                {lateralFt > 0 && (
                  <span className="flex items-center gap-0.5">
                    <span className="w-1.5 h-1.5 rounded-sm bg-[#7a5ba3]" />
                    {Math.round(lateralFt).toLocaleString()}&apos;
                  </span>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <div>
                <span className="text-xl font-bold text-gray-900">{counts.addresses}</span>
                <span className="text-xs text-gray-500 ml-1">
                  {counts.addresses === 1 ? "address" : "addresses"}
                </span>
              </div>
              <div>
                <span className="text-xl font-bold text-gray-900">{submitted}</span>
                <span className="text-xs text-gray-500 ml-1">
                  {submitted === 1 ? "sub" : "subs"}
                </span>
                {late > 0 && <span className="text-xs text-red-500 ml-1">({late} late)</span>}
                {inProgress > 0 && (
                  <span className="text-xs text-gray-400 ml-1">+{inProgress} wip</span>
                )}
              </div>
            </div>
          </div>

          {/* Desktop: 3-column grid */}
          <div className="hidden sm:grid sm:grid-cols-3 gap-4 mt-3">
            <div>
              <div className="text-3xl font-bold text-gray-900">{totalFt.toLocaleString()} ft</div>
              <div className="text-sm text-gray-600">total inspected</div>
              <div className="flex h-2 rounded-full overflow-hidden bg-gray-100 mt-2">
                <div className="bg-emerald-600" style={{ width: `${sewerPct}%` }} />
                <div className="bg-sky-600" style={{ width: `${stormPct}%` }} />
                <div className="bg-[#7a5ba3]" style={{ width: `${lateralPct}%` }} />
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-600 mt-1">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-sm bg-emerald-600 shrink-0" />
                  Sewer {Math.round(sewerFt).toLocaleString()} ft
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-sm bg-sky-600 shrink-0" />
                  Storm {Math.round(stormFt).toLocaleString()} ft
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-sm bg-[#7a5ba3] shrink-0" />
                  Lateral {Math.round(lateralFt).toLocaleString()} ft
                </span>
              </div>
            </div>

            <div>
              <div className="text-3xl font-bold text-gray-900">
                {counts.addresses.toLocaleString()}
              </div>
              <div className="text-sm text-gray-600">
                {counts.addresses === 1 ? "address touched" : "addresses touched"}
              </div>
              <div className="text-xs text-gray-600 mt-1">
                {counts.laterals.toLocaleString()} {counts.laterals === 1 ? "lateral" : "laterals"}{" "}
                · {counts.branches.toLocaleString()} {counts.branches === 1 ? "branch" : "branches"}
              </div>
            </div>

            <div>
              <div className="text-3xl font-bold text-gray-900">{submitted.toLocaleString()}</div>
              <div className="text-sm text-gray-600">submissions</div>
              <div className="text-xs text-gray-600 mt-1">
                {late > 0 ? `${late.toLocaleString()} late · ` : ""}
                {inProgress.toLocaleString()} in progress
              </div>
            </div>
          </div>

          {drafts.length > 0 && (
            <div className="mt-3 sm:mt-4 pt-3 sm:pt-4 border-t border-gray-100">
              <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-1.5">
                In progress
              </div>
              <div className="space-y-0.5">
                {drafts.map((d) => (
                  <Link
                    key={d.id}
                    href={`/submissions/${d.id}`}
                    className="flex items-center justify-between gap-3 px-2 py-1.5 rounded-md hover:bg-gray-50 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="text-sm font-medium text-gray-900">{d.operatorName}</span>
                      <span className="ml-2 text-xs text-gray-500 truncate">{d.projectName}</span>
                    </div>
                    <span className="text-xs text-gray-400 shrink-0">
                      {d.entryCount} {d.entryCount === 1 ? "entry" : "entries"}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
