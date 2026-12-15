import { daysFrom, iso, type FeedDraft } from "../types";

/**
 * Luma's public event listings (the pages lu.ma/discover shows), read without a key or a model.
 * - discover/bootstrap-page lists the cities Luma has a page for;
 * - discover/get-paginated-events lists one city's upcoming events;
 * - calendar/get-items lists one organizer's upcoming events;
 * - url resolves an event's short link, which is how an event another source links to is read.
 * A city's page shows what Luma features there, about 50 at most (Seoul 8 on 2026-12-14), so the organizers seen
 * in a country are read as well: their events reach the list before Luma features them.
 */
const API = "https://api.lu.ma";
/** Luma answers a browser's user agent; the default fetch one is refused. */
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const REQUEST_MS = 15_000;
/** Luma refuses (403) when requests arrive close together: 6 at a time lost 8 of 87 city pages, and a second run
 * minutes later 38 (2026-12-14). Two at a time with a pause between is about a minute for the whole run. */
const PARALLEL = 2;
const PAUSE_MS = 400;
/** Events further ahead than this are left for a later day's collection. */
export const LUMA_AHEAD_DAYS = 60;
/** Organizers read per run beyond the city pages: those seen in these countries. */
const CALENDAR_COUNTRIES = new Set(["KR"]);
const MAX_CALENDARS = 60;

type LumaEntry = {
  api_id?: string;
  event?: {
    api_id?: string; name?: string; start_at?: string; end_at?: string; timezone?: string; url?: string;
    location_type?: string; visibility?: string; calendar_api_id?: string; cover_url?: string;
    geo_address_info?: { city?: string | null; region?: string | null; city_state?: string | null; country_code?: string | null; address?: string | null } | null;
  };
  calendar?: { api_id?: string; name?: string } | null;
  hosts?: { name?: string | null }[] | null;
  guest_count?: number | null;
  ticket_info?: { is_free?: boolean; is_sold_out?: boolean; require_approval?: boolean } | null;
};

export type LumaFetch = (path: string, params: Record<string, string>) => Promise<any>;

const lumaFetch: LumaFetch = async (path, params) => {
  // Luma turns away some requests when many arrive together; one later try gets through.
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_MS),
    });
    if (response.ok) return response.json();
    await response.body?.cancel();
    if (attempt >= 2 || ![403, 429].includes(response.status) && response.status < 500) throw new Error(`Luma ${path} answered ${response.status}`);
    await new Promise(resolve => setTimeout(resolve, 4000 * (attempt + 1)));
  }
};

const failures: string[] = [];
async function inParts<T, R>(items: T[], run: (item: T) => Promise<R>) {
  const results: (R | null)[] = [];
  for (let start = 0; start < items.length; start += PARALLEL) {
    if (start) await new Promise(resolve => setTimeout(resolve, PAUSE_MS));
    results.push(...await Promise.all(items.slice(start, start + PARALLEL).map(item => run(item).catch(error => {
      failures.push(error instanceof Error ? error.message : String(error));
      return null;
    }))));
  }
  return results;
}

function toDraft(entry: LumaEntry, place: { slug: string; name: string } | null, now: Date): FeedDraft | null {
  const event = entry.event;
  const start = iso(event?.start_at);
  if (!event?.api_id || !event.name?.trim() || !event.url || !start) return null;
  if (event.visibility && event.visibility !== "public") return null;
  const startTime = Date.parse(start);
  if (startTime < now.getTime() || startTime > now.getTime() + LUMA_AHEAD_DAYS * 86_400_000) return null;
  const geo = event.geo_address_info ?? null;
  const online = event.location_type !== "offline" && !geo?.country_code;
  return {
    kind: "meet",
    source: "luma",
    sourceKey: event.api_id,
    url: `https://luma.com/${event.url}`,
    title: event.name.trim(),
    body: null,
    imageUrl: event.cover_url ?? null,
    countries: geo?.country_code ? [geo.country_code.toUpperCase()] : null,
    location: online ? null : geo?.city_state ?? geo?.region ?? geo?.address ?? place?.name ?? null,
    startsAt: start,
    endsAt: iso(event.end_at),
    expiresAt: iso(event.end_at) ?? daysFrom(new Date(startTime), 0.25),
    facts: {
      online,
      host: entry.calendar?.name ?? entry.hosts?.map(host => host.name).filter(Boolean).slice(0, 3).join(", ") ?? null,
      hosts: entry.hosts?.map(host => host.name).filter(Boolean).slice(0, 5) ?? [],
      calendarId: event.calendar_api_id ?? entry.calendar?.api_id ?? null,
      place: place?.slug ?? null,
      placeName: place?.name ?? null,
      city: geo?.city ?? geo?.region ?? null,
      timezone: event.timezone ?? null,
      guests: entry.guest_count ?? null,
      free: entry.ticket_info?.is_free ?? null,
      soldOut: entry.ticket_info?.is_sold_out ?? null,
      approval: entry.ticket_info?.require_approval ?? null,
    },
  };
}

/** Every city page's upcoming events, then the upcoming events of organizers seen in CALENDAR_COUNTRIES. */
export async function collectLuma(args: {
  now: Date;
  /** Organizers already known from earlier runs' saved items. */
  knownCalendarIds?: string[];
  /** Luma links other sources gave (short link slugs): their events and organizers are read too. */
  linkedSlugs?: string[];
  fetchLuma?: LumaFetch;
}) {
  const get = args.fetchLuma ?? lumaFetch;
  const boot = await get("discover/bootstrap-page", {});
  const places = ((boot?.places ?? []) as any[]).map(row => row?.place ?? row)
    .filter(place => place?.api_id && place?.slug) as { api_id: string; slug: string; name: string }[];
  const drafts = new Map<string, FeedDraft>();
  const calendars = new Set(args.knownCalendarIds ?? []);
  const keep = (entry: LumaEntry, place: { slug: string; name: string } | null) => {
    const draft = toDraft(entry, place, args.now);
    if (!draft) return;
    // A city page's event keeps its city; the same event read again through its organizer does not lose it.
    const earlier = drafts.get(draft.sourceKey);
    drafts.set(draft.sourceKey, earlier?.facts?.place ? earlier : draft);
    const calendarId = draft.facts?.calendarId;
    if (typeof calendarId === "string" && draft.countries?.some(code => CALENDAR_COUNTRIES.has(code))) calendars.add(calendarId);
  };
  const cityPages = await inParts(places, async place => {
    let cursor: string | undefined;
    for (let page = 0; page < 3; page += 1) {
      const data = await get("discover/get-paginated-events", {
        discover_place_api_id: place.api_id, pagination_limit: "50", ...(cursor ? { pagination_cursor: cursor } : {}),
      });
      for (const entry of (data?.entries ?? []) as LumaEntry[]) keep(entry, place);
      if (!data?.has_more || !data?.next_cursor) break;
      cursor = data.next_cursor;
    }
    return true;
  });
  await inParts([...new Set(args.linkedSlugs ?? [])].slice(0, MAX_CALENDARS), async slug => {
    const data = await get("url", { url: slug });
    const event = data?.data?.event ?? data?.event;
    if (event) keep({ ...(data?.data ?? data), event } as LumaEntry, null);
    return true;
  });
  const calendarsRead = [...calendars].slice(0, MAX_CALENDARS);
  await inParts(calendarsRead, async calendarId => {
    const data = await get("calendar/get-items", { calendar_api_id: calendarId, period: "future", pagination_limit: "20" });
    for (const entry of (data?.entries ?? []) as LumaEntry[]) keep(entry, null);
    return true;
  });
  return {
    drafts: [...drafts.values()],
    report: { places: places.length, placesFailed: cityPages.filter(done => !done).length, calendars: calendarsRead.length, failures: [...new Set(failures.splice(0))].slice(0, 5) },
  };
}
