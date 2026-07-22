import { Skeleton } from "@/components/ui/skeleton";

export default function ProjectsLoading() {
  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex items-center gap-3">
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-6 w-12 rounded-full" />
      </div>

      {/* Search + Sort */}
      <div className="bg-white p-4 rounded-lg shadow">
        <div className="flex flex-col sm:flex-row gap-4 items-end justify-between">
          <Skeleton className="h-10 w-full sm:max-w-sm" />
          <div className="flex rounded-md shadow-sm shrink-0 w-full sm:w-auto">
            <Skeleton className="h-10 flex-1 sm:w-20 rounded-l-md" />
            <Skeleton className="h-10 flex-1 sm:w-24" />
            <Skeleton className="h-10 flex-1 sm:w-14 rounded-r-md" />
          </div>
        </div>
      </div>

      {/* Project Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 9 }).map((_, i) => (
          <div key={i} className="bg-white p-4 rounded-lg shadow flex flex-col h-full">
            <Skeleton className="h-5 w-36 mb-1" />
            <Skeleton className="h-4 w-20 mb-3" />
            <div className="mt-auto pt-3 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-4 w-20" />
              </div>
              <Skeleton className="h-4 w-14" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
