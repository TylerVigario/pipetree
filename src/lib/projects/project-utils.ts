/**
 * Fuzzy project name matching utilities.
 * Used to suggest close alternatives when an operator types something
 * that doesn't exactly match an existing project.
 */

/** Normalize a project name for fuzzy comparison */
function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[-_\s]+/g, "") // collapse dashes, underscores, spaces
    .replace(/[^a-z0-9]/g, ""); // strip anything else
}

/** Levenshtein distance between two strings */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

/**
 * Returns projects that are "close" to the query but not exact substring matches.
 * Threshold: normalized edit distance ≤ 3, or one string contains the other after normalization.
 */
export function getSimilarProjects<T extends { name: string }>(
  query: string,
  projects: T[],
  alreadyMatched: T[],
): T[] {
  if (!query.trim()) return [];

  const normalizedQuery = normalize(query);
  if (normalizedQuery.length < 2) return [];

  const matchedSet = new Set(alreadyMatched.map((p) => p.name));

  return projects.filter((p) => {
    if (matchedSet.has(p.name)) return false;

    const normalizedName = normalize(p.name);

    // Contains match after normalization
    if (normalizedName.includes(normalizedQuery) || normalizedQuery.includes(normalizedName))
      return true;

    // Edit distance threshold — scale with length
    const threshold = Math.min(3, Math.floor(normalizedQuery.length / 3));
    if (levenshtein(normalizedQuery, normalizedName) <= threshold) return true;

    return false;
  });
}
