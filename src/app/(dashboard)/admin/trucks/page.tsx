import prisma from "@/lib/db";
import { isAdminRole, isPmPlusRole } from "@/lib/auth/guards";
import { redirect } from "next/navigation";
import { requireSessionUser } from "@/lib/auth/server-session";
import { TruckActions } from "./truck-actions";

export default async function AdminTrucksPage() {
  const user = await requireSessionUser();
  if (!isPmPlusRole(user.role)) {
    redirect("/");
  }

  const isAdmin = isAdminRole(user.role);

  const trucks = await prisma.truck.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
    include: {
      _count: { select: { users: true } },
      users: {
        where: { active: true },
        select: { initials: true },
        orderBy: { initials: "asc" },
      },
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Trucks</h2>
          <p className="text-sm text-gray-500">
            {trucks.filter((t) => t.active).length} active · {trucks.length} total
          </p>
        </div>
        {isAdmin && <TruckActions mode="add" />}
      </div>

      <div className="bg-white rounded-lg shadow overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-left">
              <th className="px-4 py-2.5 font-medium text-gray-600">Name</th>
              <th className="px-4 py-2.5 font-medium text-gray-600 hidden sm:table-cell">
                Friendly Name
              </th>
              <th className="px-4 py-2.5 font-medium text-gray-600">Operators</th>
              <th className="px-4 py-2.5 font-medium text-gray-600">Status</th>
              {isAdmin && <th className="px-4 py-2.5 w-10" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {trucks.map((truck) => (
              <tr key={truck.id} className={truck.active ? "" : "opacity-50"}>
                <td className="px-4 py-2.5 font-medium text-gray-900">{truck.name}</td>
                <td className="px-4 py-2.5 text-gray-500 hidden sm:table-cell">
                  {truck.friendlyName || <span className="italic text-gray-300">—</span>}
                </td>
                <td className="px-4 py-2.5">
                  {truck.users.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {truck.users.map((u) => (
                        <span
                          key={u.initials}
                          className="text-xs font-mono bg-gray-100 text-gray-700 px-1.5 py-0.5 rounded"
                        >
                          {u.initials}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-xs text-gray-400">None</span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  <span
                    className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                      truck.active ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"
                    }`}
                  >
                    {truck.active ? "Active" : "Inactive"}
                  </span>
                </td>
                {isAdmin && (
                  <td className="px-4 py-2.5 text-right">
                    <TruckActions
                      mode="edit"
                      truck={{
                        id: truck.id,
                        name: truck.name,
                        friendlyName: truck.friendlyName,
                        active: truck.active,
                        operatorCount: truck._count.users,
                      }}
                    />
                  </td>
                )}
              </tr>
            ))}
            {trucks.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-gray-400">
                  No trucks configured. Add one to get started.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
