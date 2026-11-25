/**
 * Things worth passing on, from the shared pool (prototype, 2026-11-25): events, sign-ups, company news,
 * industry news, and the events a company has hosted. The pool is gathered once per field (topic) and company
 * and read by everyone those fit, so its cost grows with fields and companies, not people.
 *
 * What fits a person is decided where the pool is gathered, once per item: a model rates how much each item is
 * worth to people in each field (3 most want it, 2 useful), and code ties items to the companies they name.
 * Here code only reads those facts: an item reaches a person through a company they follow, saved or applied
 * to, or through their field; an in-person event also has to be in their area. It drops what is past, closed
 * or past its deadline, and passes at most FEED_ITEMS_SHOWN items, closest ties first. The rest are counted.
 * Whether an item is worth telling this person is Harper's call; every line describes the item, not them.
 *
 * Tables: career_shared_items (one row per item) and career_shared_topics (a field and its members). Neither
 * exists in production yet; without them this reads nothing.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { formatLlmDateTime, PROMPT_TIME_ZONE } from "@/lib/llm/promptDateTime";

type Row = Record<string, any>;

/** Items passed to one run. A run with 45 Seoul events buried the few that fit (test 2026-11-25). */
export const FEED_ITEMS_SHOWN = 10;

export type SharedFeedScope = {
  userId: string;
  /** Workspaces of the companies the person follows, saved or applied to. */
  companyWorkspaceIds: string[];
  now: Date;
};

const CLOSED = new Set(["sold_out", "closed"]);
const CAPITAL_AREA = /seoul|서울|seongnam|성남|pangyo|판교|bundang|분당|gyeonggi|경기|incheon|인천/i;
const areaOf = (text: unknown) => (CAPITAL_AREA.test(String(text ?? "")) ? "capital" : String(text ?? "").split(/[,(]/)[0]?.trim().toLowerCase() || null);

/** Pages often give a local time without an offset; events in the pool are in Korea unless stated. */
const withOffset = (value: unknown) => {
  const text = String(value ?? "");
  return /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(text) ? `${text}+09:00` : text;
};
const at = (value: unknown) => Date.parse(withOffset(value));
const when = (value: unknown) => formatLlmDateTime(withOffset(value));

function itemLine(item: Row, companyNames: Map<string, string>, fieldKeys: string[]): string {
  // What people in their field get from it, written where the pool was gathered (field level, not about this person).
  const why = fieldKeys.map(key => item.field_why?.[key]).find(Boolean);
  const time = item.starts_at ? when(item.starts_at) : item.published_at ? `published ${String(item.published_at).slice(0, 10)}` : "";
  const theirs = (Array.isArray(item.units) ? item.units : [])
    .filter((unit: string) => unit.startsWith("company:")).map((unit: string) => companyNames.get(unit.slice(8))).filter(Boolean);
  const parts = [
    `[${String(item.kind).replace("_", " ")}]`, time, item.title,
    item.kind === "event" || item.kind === "signup" ? (item.online ? "online" : item.place) : null,
    item.registration && item.registration !== "unknown" ? `registration ${item.registration}${item.require_approval ? " (host approval)" : ""}` : null,
    item.deadline ? `apply by ${when(item.deadline)}` : null,
    item.audience ? `for: ${item.audience}` : null,
    Array.isArray(item.host_companies) && item.host_companies.length ? `with ${item.host_companies.slice(0, 4).join(", ")}` : null,
    theirs.length ? `about a company they saved or applied to: ${theirs.join(", ")}` : null,
  ].filter(Boolean);
  return `- ${parts.join(" · ")}\n  ${item.summary}${why ? ` For people in their field: ${why}` : ""}${item.url ? ` (${item.url})` : ""}`;
}

export async function readSharedFeed(admin: TalentAdminClient, scope: SharedFeedScope): Promise<string[]> {
  const db = admin as any;
  const [items, topics, user] = await Promise.all([
    db.from("career_shared_items").select("*"),
    db.from("career_shared_topics").select("*"),
    db.from("talent_users").select("location,current_location").eq("user_id", scope.userId).maybeSingle(),
  ]);
  // The pool is a prototype; where its tables do not exist the run has nothing from it.
  if (items.error || !Array.isArray(items.data) || !items.data.length) return [];
  const companies = new Set(scope.companyWorkspaceIds.map(id => `company:${id}`));
  const fields = new Map<string, string>();
  for (const topic of topics.data ?? [])
    if (Array.isArray(topic.members) && topic.members.includes(scope.userId)) fields.set(`topic:${topic.key}`, topic.label);
  const areas = new Set([user.data?.current_location, user.data?.location].map(areaOf).filter(Boolean));
  const now = scope.now.getTime();
  const seen = new Set<string>();
  // Closest tie first: a company they follow or saved, then an item made for their field, then one useful to it.
  const tieOf = (item: Row) => {
    const units: string[] = Array.isArray(item.units) ? item.units : [];
    if (units.some(unit => companies.has(unit))) return 0;
    // fields: field key → how much the item is worth to people in that field (3 most, 2 useful), set where it was gathered.
    const fit = item.fields && typeof item.fields === "object" ? item.fields : {};
    const values = units.filter(unit => fields.has(unit)).map(unit => Number(fit[unit.slice(6)]) || 0);
    if (values.some(value => value >= 3)) return 1;
    return values.some(value => value >= 2) ? 2 : null;
  };
  const fitting = (items.data as Row[]).flatMap(item => {
    const tie = tieOf(item);
    if (tie === null) return [];
    if (item.expires_at && at(item.expires_at) <= now) return [];
    if (item.deadline && at(item.deadline) <= now) return [];
    if ((item.kind === "event" || item.kind === "signup") && item.starts_at && at(item.starts_at) <= now && !item.deadline) return [];
    if (CLOSED.has(item.registration)) return [];
    if (item.kind === "event" && !item.online && areas.size && !areas.has(areaOf(`${item.place ?? ""} ${item.city ?? ""}`))) return [];
    // One event listed on two sites ("AI Freaks x Builders Meetup" and "…Meetup, Seoul") is one item.
    const key = `${String(item.title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 18)}|${String(item.starts_at ?? item.published_at ?? "").slice(0, 10)}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ item, tie }];
  });
  if (!fitting.length) return [];
  // Within a tie the kinds take turns (news newest first, events soonest first), so one kind does not fill
  // every place: an AI engineer's ten places all went to news before (test 2026-11-25).
  const order = (row: { item: Row }) => row.item.published_at ? -at(row.item.published_at) : at(row.item.starts_at ?? row.item.deadline ?? "") || Infinity;
  const kindOf = (item: Row) => /news/.test(item.kind) ? "news" : item.kind === "host_history" ? "history" : "event";
  const ranked: Row[] = [];
  for (const tie of [0, 1, 2]) {
    const groups = ["news", "event", "history"].map(kind => fitting.filter(row => row.tie === tie && kindOf(row.item) === kind).sort((a, b) => order(a) - order(b)));
    for (let turn = 0; groups.some(group => group.length > turn); turn++)
      for (const group of groups) if (group[turn]) ranked.push(group[turn].item);
  }
  const shown = ranked.slice(0, FEED_ITEMS_SHOWN);
  const rest = ranked.slice(FEED_ITEMS_SHOWN);
  const companyNames = new Map<string, string>();
  const workspaceIds = [...new Set(shown.flatMap(item => (item.units ?? []).filter((u: string) => u.startsWith("company:")).map((u: string) => u.slice(8))))];
  if (workspaceIds.length) {
    const names = await db.from("company_workspace").select("company_workspace_id,company_name").in("company_workspace_id", workspaceIds);
    for (const row of names.data ?? []) companyNames.set(row.company_workspace_id, row.company_name);
  }
  const gathered = fitting.map(row => row.item.gathered_at).filter(Boolean).sort().at(-1);
  const count = (kind: (item: Row) => boolean, label: string) => { const n = rest.filter(kind).length; return n ? `${n} ${label}` : ""; };
  const more = [count(item => /news/.test(item.kind), "news"), count(item => item.kind === "event" || item.kind === "signup", "events or sign-ups"),
    count(item => item.kind === "host_history", "company event histories")].filter(Boolean).join(", ");
  return [
    [`## Worth passing on (times: ${PROMPT_TIME_ZONE})`,
      `From Harper's shared pool for ${fields.size ? `their field (${[...fields.values()].join("; ")}) and ` : ""}the companies they follow, saved or applied to${gathered ? `, gathered ${when(gathered)}` : ""}. Each line describes the item, not this person; past, closed and expired items are left out. The ${shown.length} with the closest tie to them come first${more ? `; ${more} more in the pool are not listed` : ""}.`].join("\n"),
    shown.map(item => itemLine(item, companyNames, [...fields.keys()].map(unit => unit.slice(6)))).join("\n"),
  ];
}
