"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, FolderOpen, ClipboardList, Building2, Menu, Plus, FileEdit } from "lucide-react";

interface MobileBottomNavProps {
  canUpload: boolean;
  canSeeDashboard: boolean;
  latestDraftId: number | null;
}

export function MobileBottomNav({
  canUpload,
  canSeeDashboard,
  latestDraftId,
}: MobileBottomNavProps) {
  const pathname = usePathname();

  const quickActionHref = latestDraftId ? `/submissions/${latestDraftId}` : "/submissions/new";
  const quickActionLabel = latestDraftId ? "Resume" : "New";
  const quickActionIcon = latestDraftId ? (
    <FileEdit className="w-5 h-5" />
  ) : (
    <Plus className="w-5 h-5" />
  );

  const navItems = [
    ...(canSeeDashboard
      ? [
          {
            href: "/",
            label: "Dashboard",
            icon: <Home className="w-6 h-6" />,
            match: (p: string) => p === "/",
          },
        ]
      : []),
    {
      href: "/submissions",
      label: "Submissions",
      icon: <ClipboardList className="w-6 h-6" />,
      match: (p: string) => p.startsWith("/submissions"),
    },
    ...(!canSeeDashboard
      ? [
          {
            href: "/clients",
            label: "Clients",
            icon: <Building2 className="w-6 h-6" />,
            match: (p: string) => p.startsWith("/clients"),
          },
        ]
      : []),
    {
      href: "/projects",
      label: "Projects",
      icon: <FolderOpen className="w-6 h-6" />,
      match: (p: string) => p.startsWith("/projects"),
    },
    {
      href: "#menu",
      label: "More",
      icon: <Menu className="w-6 h-6" />,
      match: () => false,
      isMenuToggle: true,
    },
  ];

  // Split nav items to insert the quick action in the middle
  const midpoint = Math.ceil(navItems.length / 2);
  const leftItems = navItems.slice(0, midpoint);
  const rightItems = navItems.slice(midpoint);

  const renderItem = (item: (typeof navItems)[number]) => {
    const isActive = item.match(pathname);
    const isMenuToggle = "isMenuToggle" in item && item.isMenuToggle;

    if (isMenuToggle) {
      return (
        <button
          key={item.href}
          type="button"
          className="flex flex-col items-center justify-center flex-1 h-full min-w-0 px-1 text-gray-500 hover:text-gray-700 active:text-gray-900 active:bg-gray-100 transition-colors mobile-menu-toggle"
          aria-label="Open menu"
        >
          {item.icon}
          <span className="text-[10px] xs:text-xs mt-0.5 truncate max-w-full">{item.label}</span>
        </button>
      );
    }

    return (
      <Link
        key={item.href}
        href={item.href}
        className={`flex flex-col items-center justify-center flex-1 h-full min-w-0 px-1 transition-colors ${
          isActive
            ? "text-[#1e3a5f] active:bg-blue-50"
            : "text-gray-500 hover:text-gray-700 active:text-gray-900 active:bg-gray-100"
        }`}
      >
        {item.icon}
        <span className="text-[10px] xs:text-xs mt-0.5 truncate max-w-full">{item.label}</span>
      </Link>
    );
  };

  return (
    <>
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 z-40 safe-area-pb">
        <div className="flex items-center justify-around h-16 px-1">
          {leftItems.map(renderItem)}

          {/* Quick create/resume FAB */}
          {canUpload && (
            <Link
              href={quickActionHref}
              className="flex flex-col items-center justify-center -mt-5 mx-1"
            >
              <div className="w-12 h-12 rounded-full bg-[#1e3a5f] text-white flex items-center justify-center shadow-lg active:bg-[#2d5a8a] transition-colors">
                {quickActionIcon}
              </div>
              <span className="text-[10px] mt-0.5 text-gray-500">{quickActionLabel}</span>
            </Link>
          )}

          {rightItems.map(renderItem)}
        </div>
      </nav>
    </>
  );
}
