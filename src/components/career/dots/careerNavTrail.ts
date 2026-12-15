type HistoryEntries = {
  currentEntry?: { index: number } | null;
  entries?: () => { url?: string | null }[];
};

/**
 * The /career path one step back in this tab's history, or null when there is no such step (the page was opened
 * directly, or the step before it is outside /career). Read from the browser's own list of history entries
 * (the Navigation API), so it stays true across reloads and across pushes, replaces and back/forward moves.
 * A browser without that list gives null, and the back button falls back to the page's parent.
 */
export function previousCareerPath() {
  if (typeof window === "undefined") return null;
  const navigation = (window as Window & { navigation?: HistoryEntries }).navigation;
  const index = navigation?.currentEntry?.index;
  if (!navigation?.entries || typeof index !== "number" || index < 1) return null;
  const url = navigation.entries()[index - 1]?.url;
  if (!url) return null;
  const previous = new URL(url, window.location.href);
  if (previous.origin !== window.location.origin) return null;
  const path = previous.pathname + previous.search;
  return /^\/career(?:[/?#]|$)/.test(path) ? path : null;
}
