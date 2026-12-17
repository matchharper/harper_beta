/**
 * The 전체보기 roles tab's filters: where a posting is (its country) and how recently it was posted.
 * Pure, so the page and its tests share it.
 */

/** Days back a posting may have been posted; null is every date. */
export const POSTED_WINDOWS = [3, 7, 14, 30] as const;
export type PostedWindow = (typeof POSTED_WINDOWS)[number] | null;

export type OpportunityFilters = {
  /** Countries to keep (ISO codes, "" for a posting without one); empty keeps every country. */
  countries: ReadonlySet<string>;
  postedWithinDays: PostedWindow;
};

export const NO_FILTERS: OpportunityFilters = { countries: new Set(), postedWithinDays: null };

type Filterable = { countryCode: string | null; postedAt: string | null };

const DAY_MS = 86_400_000;

export const countryKey = (row: Filterable) => row.countryCode?.trim().toUpperCase() || "";

export function activeFilterCount(filters: OpportunityFilters) {
  return (filters.countries.size ? 1 : 0) + (filters.postedWithinDays === null ? 0 : 1);
}

/** A posting with no posting date is left out once a date window is chosen: its date is unknown. */
export function filterOpportunities<T extends Filterable>(rows: readonly T[], filters: OpportunityFilters, now: Date) {
  const since = filters.postedWithinDays === null ? null : now.getTime() - filters.postedWithinDays * DAY_MS;
  return rows.filter((row) => {
    if (filters.countries.size && !filters.countries.has(countryKey(row))) return false;
    if (since === null) return true;
    const posted = row.postedAt ? Date.parse(row.postedAt) : NaN;
    return Number.isFinite(posted) && posted >= since;
  });
}

/** The countries the rows are in, most postings first, so the filter lists what the page can show. */
export function countryOptions(rows: readonly Filterable[]) {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(countryKey(row), (counts.get(countryKey(row)) ?? 0) + 1);
  return [...counts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}
