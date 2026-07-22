"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

interface AdminNavProps {
  isAdmin: boolean;
}

export function AdminNav({ isAdmin }: AdminNavProps) {
  const pathname = usePathname();

  const tabs = [
    {
      href: "/admin/users",
      label: "Users",
      match: (p: string) => p.startsWith("/admin/users"),
    },
    {
      href: "/admin/trucks",
      label: "Trucks",
      match: (p: string) => p.startsWith("/admin/trucks"),
    },
    ...(isAdmin
      ? [
          {
            href: "/admin/settings",
            label: "Settings",
            match: (p: string) => p.startsWith("/admin/settings"),
          },
          {
            href: "/admin/audit",
            label: "Audit Log",
            match: (p: string) => p.startsWith("/admin/audit"),
          },
          {
            href: "/admin/service-tokens",
            label: "Service Tokens",
            match: (p: string) => p.startsWith("/admin/service-tokens"),
          },
        ]
      : []),
  ];

  return (
    <div className="mb-6 border-b border-gray-200">
      <nav className="flex gap-6 overflow-x-auto -mb-px" style={{ scrollbarWidth: "none" }}>
        {tabs.map((tab) => {
          const isActive = tab.match(pathname);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`pb-2 px-1 text-sm font-medium border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                isActive
                  ? "text-[#1e3a5f] border-[#1e3a5f]"
                  : "text-gray-500 border-transparent hover:text-gray-700 hover:border-gray-300"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
