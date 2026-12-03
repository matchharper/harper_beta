/**
 * Workspace paths: `<slug>--<id8>` names a record by the first eight characters of its id;
 * the slug is a readable label and never part of the identity.
 */
import { createHash } from "node:crypto";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class WorkspacePathError extends Error {}

/** A path as the model wrote it: surrounding quotes, `./` and duplicate slashes removed; `@rev` split off. */
export function normalizePath(raw: unknown): { path: string; folder: boolean; revision: string | null } {
  let text = typeof raw === "string" ? raw.trim() : "";
  text = text.replace(/^["'`]+|["'`]+$/g, "").trim();
  let revision: string | null = null;
  const at = /^(.*[^@\s])@([A-Za-z0-9._-]+)$/.exec(text);
  if (at && !at[2].includes("/")) {
    text = at[1];
    revision = at[2];
  }
  text = text.replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "").replace(/\/{2,}/g, "/");
  if (text === "." || text === "/") text = "";
  if (text.split("/").some(part => part === "..")) throw new WorkspacePathError(`${raw} leaves the workspace.`);
  const folder = text === "" || text.endsWith("/");
  return { path: text, folder, revision };
}

export function asFolder(path: string) {
  return !path || path.endsWith("/") ? path : `${path}/`;
}

/** A short readable label for a path: letters and digits of any script, joined by hyphens. */
export function slugify(title: string, max = 48) {
  const words = String(title ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  const chars = Array.from(words);
  const cut = chars.length > max ? chars.slice(0, max).join("").replace(/-+$/g, "") : words;
  return cut || "untitled";
}

export const id8 = (id: string) => String(id).replace(/-/g, "").slice(0, 8).toLowerCase();

export function recordName(title: string, id: string) {
  return `${slugify(title)}--${id8(id)}`;
}

/** `<slug>--<id8>` (optionally with an extension) → its id prefix, or null for a plain name. */
export function parseRecordName(name: string): { slug: string; id: string | null } {
  const base = name.replace(/\.(md|txt)$/i, "");
  const match = /^(.*?)--([0-9a-f]{8}(?:-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12})?)$/i.exec(base);
  if (match) return { slug: match[1], id: match[2].toLowerCase() };
  if (UUID.test(base)) return { slug: "", id: base.toLowerCase() };
  return { slug: base, id: null };
}

/** The ids that start with an eight-character prefix: an inclusive uuid range for PostgREST. */
export function uuidPrefixRange(prefix: string): [string, string] {
  const hex = prefix.replace(/-/g, "").slice(0, 8).toLowerCase();
  return [`${hex}-0000-0000-0000-000000000000`, `${hex}-ffff-ffff-ffff-ffffffffffff`];
}

export function matchesId(id: string, prefix: string) {
  const value = String(id).toLowerCase();
  const wanted = prefix.toLowerCase();
  return UUID.test(wanted) ? value === wanted : value.replace(/-/g, "").startsWith(wanted.replace(/-/g, ""));
}

export function contentRevision(text: string) {
  return createHash("sha256").update(text).digest("hex").slice(0, 10);
}

/** One formatter per time zone: building one costs far more than formatting, and a file can format thousands of dates. */
const timeFormatters = new Map<string, Intl.DateTimeFormat>();
function timeFormatter(timeZone: string) {
  let formatter = timeFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    timeFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Date and minute in the person's time zone, as the event's `Now:` line shows them. */
export function formatTime(value: string | Date | null | undefined, timeZone: string) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = timeFormatter(timeZone).formatToParts(date);
  } catch {
    return formatTime(date, "Asia/Seoul");
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

export const formatDay = (value: string | Date | null | undefined, timeZone: string) => formatTime(value, timeZone).slice(0, 10);

function zoneOffsetMinutes(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const value = (type: string) => Number(parts.find(part => part.type === type)?.value);
  const asUtc = Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"), value("second"));
  return Math.round((asUtc - instant) / 60_000);
}

/**
 * A local date and time as written in a file ("2026-11-26 14:00") → ISO 8601 with the zone's offset.
 * Values that already carry an offset are returned as ISO; anything unreadable is null.
 */
export function zonedIso(value: string, timeZone: string): string | null {
  const text = value.trim();
  if (!text) return null;
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const parsed = Date.parse(text.replace(" ", "T"));
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (!match) return null;
  const [, y, mo, d, h = "0", mi = "0", s = "0"] = match;
  const guess = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  let offset: number;
  try {
    offset = zoneOffsetMinutes(guess, timeZone);
    offset = zoneOffsetMinutes(guess - offset * 60_000, timeZone);
  } catch {
    return null;
  }
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return `${y}-${mo}-${d}T${h.padStart(2, "0")}:${mi}:${s.padStart(2, "0")}${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** A path's identity in the ledger: a record's `<slug>--<id8>` keeps its id when its title changes, and a note is one note under any folder. */
export function ledgerKey(path: string) {
  const note = /(?:^|\/)notes\/[^/]*?--([0-9a-f]{8})(?:[0-9a-f-]*)?\.md$/i.exec(path);
  if (note) return `notes/--${note[1].toLowerCase()}.md`;
  return path.split("/").map(part => {
    const match = /^.*--([0-9a-f]{8})(?:[0-9a-f-]{28})?(\.[a-z]+)?$/i.exec(part);
    return match ? `--${match[1].toLowerCase()}${match[2] ?? ""}` : part;
  }).join("/");
}
