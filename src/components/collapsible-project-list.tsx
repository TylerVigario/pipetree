"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp } from "lucide-react";

interface Project {
  id: number;
  name: string;
}

interface CollapsibleProjectListProps {
  projects: Project[];
  initialCount?: number;
}

export function CollapsibleProjectList({
  projects,
  initialCount = 4,
}: CollapsibleProjectListProps) {
  const [isExpanded, setIsExpanded] = useState(false);

  if (projects.length === 0) return null;

  const visibleProjects = isExpanded ? projects : projects.slice(0, initialCount);
  const hasMore = projects.length > initialCount;

  return (
    <div className="mt-6">
      <div className="text-sm font-medium text-gray-700 mb-2">Projects worked on:</div>
      <div className="flex flex-wrap gap-2">
        {visibleProjects.map((p) => (
          <Link
            key={p.id}
            href={`/projects/${p.id}`}
            className="px-3 py-1 bg-blue-50 text-blue-700 rounded-full text-sm hover:bg-blue-100"
          >
            {p.name}
          </Link>
        ))}
      </div>
      {hasMore && (
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          className="mt-2 flex items-center gap-1 text-sm text-blue-600 hover:text-blue-800 transition-colors"
        >
          {isExpanded ? (
            <>
              <ChevronUp className="w-4 h-4" />
              Show less
            </>
          ) : (
            <>
              <ChevronDown className="w-4 h-4" />
              Show all {projects.length} projects
            </>
          )}
        </button>
      )}
    </div>
  );
}
