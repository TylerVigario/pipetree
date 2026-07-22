import Link from "next/link";
import { AlertTriangle, Wrench, UserX, type LucideIcon } from "lucide-react";

interface NeedsAttentionProps {
  flaggedInspections: {
    total: number;
    questionable: number;
    unsuccessful: number;
  };
  actionItems: {
    total: number;
    jetting: number;
    cleanout: number;
    trafficControl: number;
    repair: number;
  };
  missingOperators: {
    count: number;
    initials: string[];
  };
}

interface ItemProps {
  icon: LucideIcon;
  label: string;
  count: number;
  subtext: string;
  borderClass: string;
  href?: string;
}

function Item({ icon: Icon, label, count, subtext, borderClass, href }: ItemProps) {
  const content = (
    <div className="flex items-center gap-2 min-w-0">
      <Icon className="h-4 w-4 text-gray-600 shrink-0" />
      <span className="font-medium text-gray-900 text-sm">{label}</span>
      <span className="ml-auto text-lg font-bold text-gray-900 tabular-nums shrink-0">{count}</span>
    </div>
  );

  const cls = `border-l-4 ${borderClass} px-3 py-2 hover:bg-gray-50 transition-colors block`;

  return href ? (
    <Link href={href} className={cls}>
      {content}
      <p className="text-xs text-gray-500 mt-0.5 truncate">{subtext}</p>
    </Link>
  ) : (
    <div className={cls}>
      {content}
      <p className="text-xs text-gray-500 mt-0.5 truncate">{subtext}</p>
    </div>
  );
}

function formatActionSubtext(a: NeedsAttentionProps["actionItems"]): string {
  const parts: string[] = [];
  if (a.jetting > 0) parts.push(`${a.jetting} jetting`);
  if (a.cleanout > 0) parts.push(`${a.cleanout} cleanout`);
  if (a.trafficControl > 0) parts.push(`${a.trafficControl} traffic`);
  if (a.repair > 0) parts.push(`${a.repair} repair`);
  return parts.join(" · ");
}

function formatInitials(initials: string[]): string {
  if (initials.length <= 4) return initials.join(", ");
  return `${initials.slice(0, 4).join(", ")} +${initials.length - 4} more`;
}

export default function NeedsAttention({
  flaggedInspections,
  actionItems,
  missingOperators,
}: NeedsAttentionProps) {
  const totalCount = flaggedInspections.total + actionItems.total + missingOperators.count;

  if (totalCount === 0) return null;

  const items: ItemProps[] = [];
  if (flaggedInspections.total > 0) {
    items.push({
      icon: AlertTriangle,
      label: "Flagged",
      count: flaggedInspections.total,
      subtext: `${flaggedInspections.questionable} questionable · ${flaggedInspections.unsuccessful} unsuccessful`,
      borderClass: "border-amber-500",
      href: "/submissions?status=submitted",
    });
  }
  if (actionItems.total > 0) {
    items.push({
      icon: Wrench,
      label: "Action Items",
      count: actionItems.total,
      subtext: formatActionSubtext(actionItems),
      borderClass: "border-orange-500",
      href: "/submissions",
    });
  }
  if (missingOperators.count > 0) {
    items.push({
      icon: UserX,
      label: "Missing Today",
      count: missingOperators.count,
      subtext: formatInitials(missingOperators.initials),
      borderClass: "border-red-500",
    });
  }

  return (
    <>
      {/* Mobile: single card with stacked items */}
      <div className="bg-white rounded-lg shadow divide-y divide-gray-100 sm:hidden">
        {items.map((item) => (
          <Item key={item.label} {...item} />
        ))}
      </div>

      {/* Desktop: grid of cards */}
      <section className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {items.map((item) => (
          <div
            key={item.label}
            className={`bg-white rounded-lg shadow p-4 border-l-4 ${item.borderClass} hover:shadow-md transition-shadow`}
          >
            {item.href ? (
              <Link href={item.href} className="block">
                <div className="flex items-center gap-2">
                  <item.icon className="h-5 w-5 text-gray-700" />
                  <span className="font-medium text-gray-900">{item.label}</span>
                  <span className="ml-auto text-2xl font-bold text-gray-900">{item.count}</span>
                </div>
                <p className="mt-1 text-sm text-gray-600">{item.subtext}</p>
              </Link>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <item.icon className="h-5 w-5 text-gray-700" />
                  <span className="font-medium text-gray-900">{item.label}</span>
                  <span className="ml-auto text-2xl font-bold text-gray-900">{item.count}</span>
                </div>
                <p className="mt-1 text-sm text-gray-600">{item.subtext}</p>
              </>
            )}
          </div>
        ))}
      </section>
    </>
  );
}
