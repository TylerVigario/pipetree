import { Skeleton } from "@/components/ui/skeleton";

export default function DashboardLoading() {
  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <Skeleton className="h-8 w-48 mb-2" />
          <Skeleton className="h-5 w-56" />
        </div>
        <Skeleton className="h-10 w-28" />
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-white p-4 sm:p-6 rounded-lg shadow">
            <Skeleton className="h-4 w-16 mb-3" />
            <Skeleton className="h-8 w-20" />
          </div>
        ))}
      </div>

      {/* Missing Operators */}
      <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
        <Skeleton className="h-6 w-56 mb-3" />
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-7 w-24 rounded-full" />
          ))}
        </div>
      </div>

      {/* Two-column: On-time rate + Active Projects */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-lg shadow p-4">
          <div className="flex items-center justify-between">
            <div>
              <Skeleton className="h-4 w-40 mb-2" />
              <Skeleton className="h-8 w-20" />
            </div>
            <Skeleton className="h-16 w-16 rounded-full" />
          </div>
          <Skeleton className="h-3 w-48 mt-2" />
        </div>

        <div className="bg-white rounded-lg shadow p-4">
          <div className="flex items-center justify-between mb-3">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-4 w-14" />
          </div>
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between py-1.5">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-8" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Operator Performance Table */}
      <div className="bg-white rounded-lg shadow p-4">
        <div className="flex items-center justify-between mb-3">
          <Skeleton className="h-4 w-52" />
          <Skeleton className="h-4 w-14" />
        </div>
        <table className="min-w-full">
          <thead>
            <tr className="border-b">
              <th className="text-left py-2">
                <Skeleton className="h-3 w-16" />
              </th>
              <th className="text-right py-2">
                <Skeleton className="h-3 w-20 ml-auto" />
              </th>
              <th className="text-right py-2">
                <Skeleton className="h-3 w-10 ml-auto" />
              </th>
              <th className="text-right py-2">
                <Skeleton className="h-3 w-20 ml-auto" />
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {Array.from({ length: 5 }).map((_, i) => (
              <tr key={i}>
                <td className="py-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-4 w-8" />
                    <Skeleton className="h-4 w-24 hidden sm:block" />
                  </div>
                </td>
                <td className="text-right py-2">
                  <Skeleton className="h-4 w-6 ml-auto" />
                </td>
                <td className="text-right py-2">
                  <Skeleton className="h-4 w-6 ml-auto" />
                </td>
                <td className="text-right py-2">
                  <Skeleton className="h-5 w-12 rounded-full ml-auto" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
