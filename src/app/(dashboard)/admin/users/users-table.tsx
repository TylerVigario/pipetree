"use client";

import { useRouter } from "next/navigation";
import { isAdminRole, isOperatorRole } from "@/lib/auth/guards";
import { UserRole } from "@/lib/enum-metadata";
import type { UserWithTruck } from "@/types/api";
import { getDisplayName } from "@/lib/name-utils";

interface UsersTableProps {
  users: UserWithTruck[];
  trucks: { id: number; name: string; friendlyName: string | null }[];
  currentUserId: number;
  isAdmin: boolean;
}

export function UsersTable({ users, currentUserId }: UsersTableProps) {
  const router = useRouter();

  return (
    <div className="space-y-4">
      {/* Desktop table */}
      <div className="hidden md:block bg-white rounded-lg border border-gray-200 overflow-hidden">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                User
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                Email
              </th>
              <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                Role
              </th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {users.map((user) => (
              <tr
                key={user.id}
                onClick={() => router.push(`/admin/users/${user.id}`)}
                className={`cursor-pointer hover:bg-gray-50 transition-colors ${!user.active ? "bg-gray-50" : ""} ${user.id === currentUserId ? "bg-blue-50 hover:bg-blue-50/80" : ""}`}
              >
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`h-9 w-9 rounded-full flex items-center justify-center text-sm font-medium shrink-0 ${
                        !user.active
                          ? "bg-gray-200 text-gray-500"
                          : isAdminRole(user.role)
                            ? "bg-purple-100 text-purple-800"
                            : user.role === UserRole.manager
                              ? "bg-blue-100 text-blue-800"
                              : isOperatorRole(user.role)
                                ? "bg-amber-100 text-amber-800"
                                : "bg-gray-100 text-gray-600"
                      }`}
                    >
                      {user.initials}
                    </div>
                    <div className={`min-w-0 ${!user.active ? "opacity-60" : ""}`}>
                      <div className="font-medium text-gray-900 truncate">
                        {getDisplayName(user)}
                        {user.id === currentUserId && (
                          <span className="ml-1.5 text-xs text-blue-600 font-normal">(you)</span>
                        )}
                      </div>
                      <div className="text-sm text-gray-500 font-mono">{user.username}</div>
                    </div>
                  </div>
                </td>
                <td className={`px-4 py-3 ${!user.active ? "opacity-60" : ""}`}>
                  <span className="text-sm text-gray-600 truncate block max-w-[200px]">
                    {user.email}
                  </span>
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex px-2 py-1 text-xs font-medium rounded-full capitalize ${
                        !user.active
                          ? "bg-gray-100 text-gray-500"
                          : isAdminRole(user.role)
                            ? "bg-purple-100 text-purple-800"
                            : user.role === UserRole.manager
                              ? "bg-blue-100 text-blue-800"
                              : isOperatorRole(user.role)
                                ? "bg-amber-100 text-amber-800"
                                : "bg-gray-100 text-gray-600"
                      }`}
                    >
                      {user.role}
                    </span>
                    {!user.active &&
                      (user.onboardedAt ? (
                        <span className="text-xs text-gray-400 italic">Inactive</span>
                      ) : (
                        <span className="text-xs px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">
                          Pending invite
                        </span>
                      ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <div className="md:hidden space-y-2">
        {users.map((user) => (
          <div
            key={user.id}
            onClick={() => router.push(`/admin/users/${user.id}`)}
            className={`bg-white rounded-lg border border-gray-200 p-4 cursor-pointer active:bg-gray-50 transition-colors ${!user.active ? "bg-gray-50" : ""} ${user.id === currentUserId ? "border-blue-300 bg-blue-50/50" : ""}`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`h-10 w-10 rounded-full flex items-center justify-center text-sm font-medium shrink-0 ${
                  !user.active
                    ? "bg-gray-200 text-gray-500"
                    : isAdminRole(user.role)
                      ? "bg-purple-100 text-purple-800"
                      : user.role === UserRole.manager
                        ? "bg-blue-100 text-blue-800"
                        : isOperatorRole(user.role)
                          ? "bg-amber-100 text-amber-800"
                          : "bg-gray-100 text-gray-600"
                }`}
              >
                {user.initials}
              </div>
              <div className={`min-w-0 flex-1 ${!user.active ? "opacity-60" : ""}`}>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium text-gray-900">{getDisplayName(user)}</span>
                  {user.id === currentUserId && (
                    <span className="text-xs text-blue-600">(you)</span>
                  )}
                  <span
                    className={`inline-flex px-1.5 py-0.5 text-xs font-medium rounded-full capitalize ${
                      !user.active
                        ? "bg-gray-100 text-gray-500"
                        : isAdminRole(user.role)
                          ? "bg-purple-100 text-purple-800"
                          : user.role === UserRole.manager
                            ? "bg-blue-100 text-blue-800"
                            : isOperatorRole(user.role)
                              ? "bg-amber-100 text-amber-800"
                              : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    {user.role}
                  </span>
                  {!user.active &&
                    (user.onboardedAt ? (
                      <span className="text-xs text-gray-400 italic">Inactive</span>
                    ) : (
                      <span className="text-xs px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">
                        Pending invite
                      </span>
                    ))}
                </div>
                <div className="text-sm text-gray-500 font-mono">{user.username}</div>
              </div>
              <svg
                className="w-5 h-5 text-gray-400 shrink-0"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
