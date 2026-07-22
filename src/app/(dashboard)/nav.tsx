"use client";

import Image from "next/image";
import { isAdminRole, isOperatorRole } from "@/lib/auth/guards";
import { UserRole } from "@/lib/enum-metadata";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/client";
import { useState, useRef, useEffect, useCallback } from "react";
import { MobileBottomNav } from "@/components/mobile-bottom-nav";
import { ChevronDown, User, LogOut, Settings, Building2, Bug } from "lucide-react";
import { useDebugConsoleEnabled } from "@/components/debug-console";

interface NavProps {
  user: {
    name: string;
    role: UserRole;
  };
  latestDraftId: number | null;
  appName: string;
  logoSrc: string;
}

// Get core navigation items based on role
function getCoreNavItems(canSeeDashboard: boolean, canUpload: boolean) {
  const items: { href: string; label: string }[] = [];
  if (canSeeDashboard) {
    items.push({ href: "/", label: "Dashboard" });
  }
  if (canUpload) {
    items.push({ href: "/submissions", label: "Submissions" });
  }
  return items;
}

// Browse items visible to all users
const browseNavItems = [
  { href: "/projects", label: "Projects" },
  { href: "/clients", label: "Clients" },
];

// Management items for admin/manager only
const managementNavItems = [{ href: "/admin", label: "Manage" }];

export function Nav({ user, latestDraftId, appName, logoSrc }: NavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const [debugConsoleEnabled, toggleDebugConsole] = useDebugConsoleEnabled();

  const handleSignOut = useCallback(async () => {
    // Two distinct failure surfaces with the same outcome: the user
    // is NOT signed out, so don't navigate to /login as if they were.
    // Navigation-on-failure would falsely advertise a successful
    // sign-out while the session cookie + server-side session row
    // remain valid — a real concern if the operator hands the phone
    // to a coworker or leaves the device unattended on shared turf.
    // Keep them in place so they know to retry. Alert is loud and
    // unmissable, which is the right register for this exceptional
    // case (a toast primitive is out of scope here).
    try {
      const { error } = await authClient.signOut();
      if (error) {
        window.alert("Sign out failed. Please try again.");
        return;
      }
    } catch {
      window.alert("Couldn't reach the server to sign out. Check your connection and try again.");
      return;
    }
    router.push("/login");
    router.refresh();
  }, [router]);

  const isAdmin = isAdminRole(user.role);
  const isManager = user.role === UserRole.manager;
  const isOperator = isOperatorRole(user.role);
  const canReview = isAdmin || isManager;
  const canUpload = isAdmin || isManager || isOperator;
  const canSeeDashboard = isAdmin || isManager;

  const coreNavItems = getCoreNavItems(canSeeDashboard, canUpload);

  // Get initials from user name (e.g., "Tyler Vigario" -> "TV")
  const initials = user.name
    .split(" ")
    .map((word) => word[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  // Close user menu when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Listen for mobile menu toggle from bottom nav
  useEffect(() => {
    function handleMenuToggle(event: MouseEvent) {
      const target = event.target as HTMLElement;
      if (target.closest(".mobile-menu-toggle")) {
        setMobileMenuOpen((prev) => !prev);
      }
    }
    document.addEventListener("click", handleMenuToggle);
    return () => document.removeEventListener("click", handleMenuToggle);
  }, []);

  // Close mobile menu when clicking a nav link
  const handleNavClick = () => {
    setMobileMenuOpen(false);
  };

  // Handle Escape key to close mobile menu
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  // Focus trap for mobile menu
  const handleFocusTrap = useCallback(
    (event: KeyboardEvent) => {
      if (!mobileMenuOpen || event.key !== "Tab" || !mobileMenuRef.current) return;

      const focusableElements = mobileMenuRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement?.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement?.focus();
      }
    },
    [mobileMenuOpen],
  );

  useEffect(() => {
    document.addEventListener("keydown", handleFocusTrap);
    return () => document.removeEventListener("keydown", handleFocusTrap);
  }, [handleFocusTrap]);

  // Focus first element when mobile menu opens
  useEffect(() => {
    if (mobileMenuOpen && mobileMenuRef.current) {
      const firstFocusable = mobileMenuRef.current.querySelector<HTMLElement>(
        "a[href], button:not([disabled])",
      );
      firstFocusable?.focus();
    }
  }, [mobileMenuOpen]);

  return (
    <>
      <nav className="bg-[#1e3a5f] shadow-lg sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16">
            <div className="flex">
              <div className="flex-shrink-0 flex items-center gap-3">
                <Link href="/" className="flex items-center gap-3">
                  <Image
                    src={logoSrc}
                    alt={`${appName} logo`}
                    width={40}
                    height={40}
                    priority
                    className="rounded-full"
                  />
                  <span className="text-lg font-semibold text-white hidden sm:block">
                    {appName}
                  </span>
                </Link>
              </div>
              {/* Desktop nav */}
              <div className="hidden lg:ml-8 lg:flex lg:items-center lg:space-x-1">
                {/* Core navigation */}
                {coreNavItems.map((item) => {
                  const isActive =
                    item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`inline-flex items-center px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                        isActive
                          ? "bg-white/20 text-white"
                          : "text-white/70 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      {item.label}
                    </Link>
                  );
                })}

                {/* Divider */}
                <div className="h-6 w-px bg-white/20 mx-2" />

                {/* Browse navigation */}
                {browseNavItems.map((item) => {
                  const isActive = pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`inline-flex items-center px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                        isActive
                          ? "bg-white/20 text-white"
                          : "text-white/70 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      {item.label}
                    </Link>
                  );
                })}

                {/* Management items (admin/manager only) */}
                {canReview && (
                  <>
                    {/* Divider */}
                    <div className="h-6 w-px bg-white/20 mx-2" />

                    {managementNavItems.map((item) => {
                      const isActive = pathname.startsWith(item.href);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          className={`inline-flex items-center px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                            isActive
                              ? "bg-white/20 text-white"
                              : "text-white/70 hover:text-white hover:bg-white/10"
                          }`}
                        >
                          {item.label}
                        </Link>
                      );
                    })}
                  </>
                )}
              </div>
            </div>

            {/* Desktop user dropdown */}
            <div className="hidden lg:flex items-center" ref={userMenuRef}>
              <div className="relative">
                <button
                  onClick={() => setUserMenuOpen(!userMenuOpen)}
                  className="flex items-center gap-2 p-2 rounded-md text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                  aria-label="User menu"
                >
                  {/* User initials avatar */}
                  <div className="h-8 w-8 rounded-full bg-white/20 flex items-center justify-center text-sm font-medium text-white">
                    {initials}
                  </div>
                  {/* Chevron */}
                  <ChevronDown
                    className={`h-4 w-4 transition-transform ${userMenuOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {/* Dropdown menu */}
                {userMenuOpen && (
                  <div className="absolute right-0 mt-2 w-48 bg-white rounded-md shadow-lg py-1 z-50">
                    {/* User info */}
                    <div className="px-4 py-2 border-b border-gray-100">
                      <p className="text-sm font-medium text-gray-900">{user.name}</p>
                      <p className="text-xs text-gray-500 capitalize">{user.role}</p>
                    </div>

                    {/* Profile link */}
                    <Link
                      href="/profile"
                      onClick={() => setUserMenuOpen(false)}
                      className={`flex items-center gap-2 px-4 py-2 text-sm hover:bg-gray-100 ${
                        pathname === "/profile" ? "text-[#1e3a5f] font-medium" : "text-gray-700"
                      }`}
                    >
                      <User className="h-4 w-4" />
                      Profile
                    </Link>

                    {/* Debug console toggle — on-device devtools
                        panel (eruda). Stays on until toggled off or
                        the 6h auto-expiry fires; see DebugConsole.
                        `aria-pressed` communicates the on/off state
                        to assistive tech — the colored dot is purely
                        decorative reinforcement. */}
                    <button
                      type="button"
                      onClick={toggleDebugConsole}
                      aria-pressed={debugConsoleEnabled}
                      className="flex items-center gap-2 w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-100"
                    >
                      <Bug className="h-4 w-4" />
                      <span className="flex-1 text-left">Debug console</span>
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 rounded-full ${
                          debugConsoleEnabled ? "bg-green-500" : "bg-gray-300"
                        }`}
                      />
                    </button>

                    {/* Sign out */}
                    <button
                      onClick={() => void handleSignOut()}
                      className="flex items-center gap-2 w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-100"
                    >
                      <LogOut className="h-4 w-4" />
                      Sign out
                    </button>

                    {/* Version */}
                    <div className="px-4 py-1.5 border-t border-gray-100 text-[10px] text-gray-400">
                      v{process.env.APP_VERSION}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile/tablet: just show logo, no hamburger (bottom nav handles primary navigation) */}
            <div className="flex items-center lg:hidden">
              {/* User avatar for quick profile access */}
              <Link
                href="/profile"
                className="p-2 rounded-md text-white/70 hover:text-white hover:bg-white/10"
                aria-label="Profile"
              >
                <div className="h-8 w-8 rounded-full bg-white/20 flex items-center justify-center text-sm font-medium text-white">
                  {initials}
                </div>
              </Link>
            </div>
          </div>
        </div>
      </nav>

      {/* Mobile slide-out menu (triggered by bottom nav "More" button) */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-40" onClick={() => setMobileMenuOpen(false)}>
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/50" />

          {/* Slide-out panel - starts below navbar (h-16) */}
          <div
            ref={mobileMenuRef}
            className="absolute right-0 top-16 bottom-16 w-72 bg-white shadow-xl overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
          >
            {/* User info header */}
            <div className="bg-[#1e3a5f] px-4 py-4">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-full bg-white/20 flex items-center justify-center text-base font-medium text-white">
                  {initials}
                </div>
                <div>
                  <p className="text-white font-medium">{user.name}</p>
                  <p className="text-white/70 text-sm capitalize">{user.role}</p>
                </div>
              </div>
            </div>

            {/* Navigation sections */}
            <div className="py-2">
              {/* Browse section */}
              <div className="px-4 py-2">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                  Browse
                </p>
              </div>
              <Link
                href="/clients"
                onClick={handleNavClick}
                className={`flex items-center gap-3 px-4 py-3 text-sm ${
                  pathname.startsWith("/clients")
                    ? "bg-blue-50 text-[#1e3a5f] font-medium border-l-3 border-[#1e3a5f]"
                    : "text-gray-700 hover:bg-gray-50"
                }`}
              >
                <Building2 className="w-5 h-5" />
                Clients
              </Link>

              {/* Management section (admin/manager only) */}
              {canReview && (
                <>
                  <div className="px-4 py-2 mt-2 border-t border-gray-100">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                      Management
                    </p>
                  </div>
                  <Link
                    href="/admin"
                    onClick={handleNavClick}
                    className={`flex items-center gap-3 px-4 py-3 text-sm ${
                      pathname.startsWith("/admin")
                        ? "bg-blue-50 text-[#1e3a5f] font-medium border-l-3 border-[#1e3a5f]"
                        : "text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    <Settings className="w-5 h-5" />
                    Manage
                  </Link>
                </>
              )}

              {/* Account section */}
              <div className="px-4 py-2 mt-2 border-t border-gray-100">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
                  Account
                </p>
              </div>
              <Link
                href="/profile"
                onClick={handleNavClick}
                className={`flex items-center gap-3 px-4 py-3 text-sm ${
                  pathname === "/profile"
                    ? "bg-blue-50 text-[#1e3a5f] font-medium border-l-3 border-[#1e3a5f]"
                    : "text-gray-700 hover:bg-gray-50"
                }`}
              >
                <User className="w-5 h-5" />
                Your Profile
              </Link>
              {/* Debug console toggle — on-device devtools panel
                  (eruda). Stays on until toggled off or the 6h
                  auto-expiry fires; see DebugConsole. `aria-pressed`
                  communicates the on/off state to assistive tech —
                  the colored dot is purely decorative reinforcement. */}
              <button
                type="button"
                onClick={toggleDebugConsole}
                aria-pressed={debugConsoleEnabled}
                className="flex items-center gap-3 w-full px-4 py-3 text-sm text-gray-700 hover:bg-gray-50"
              >
                <Bug className="w-5 h-5" />
                <span className="flex-1 text-left">Debug console</span>
                <span
                  aria-hidden="true"
                  className={`h-2.5 w-2.5 rounded-full ${
                    debugConsoleEnabled ? "bg-green-500" : "bg-gray-300"
                  }`}
                />
              </button>

              <button
                onClick={() => void handleSignOut()}
                className="flex items-center gap-3 w-full px-4 py-3 text-sm text-gray-700 hover:bg-gray-50"
              >
                <LogOut className="w-5 h-5" />
                Sign out
              </button>

              {/* Version */}
              <div className="px-4 py-2 text-[10px] text-gray-400 text-center">
                v{process.env.APP_VERSION}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile bottom navigation */}
      <MobileBottomNav
        canUpload={canUpload}
        canSeeDashboard={canSeeDashboard}
        latestDraftId={latestDraftId}
      />
    </>
  );
}
