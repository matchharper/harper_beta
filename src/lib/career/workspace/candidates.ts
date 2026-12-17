/**
 * A goal's search history as the workspace shows it (docs/career-recommendation-speed-design-ko.md 3.2).
 * - `readCandidatePool`: every option `talent_matching_candidates` keeps for a search, each with where it stands
 *   with the person: not yet recommended (best score first), recommended (newest first, with their reaction), or a
 *   posting closed since it was evaluated. `candidates.md` is built from it when Harper reads it.
 * - `readPoolCounts`: the counts the starting input's goal line shows, without reading the options.
 * Company facts come from the company cards the adapter attaches, so they are not repeated here.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { db } from "./deps";
import { RECENT_POSTING_OPERATION } from "../matching/recentPostingOperation";
import { formatDay, formatTime } from "./paths";
import { getLocalizedRoleSummaryContent } from "@/lib/companyRoles/summary";
import { seniorityText } from "@/lib/companyRoles/seniority";
import { companyStandingFacts, rankByCompany, readCompanyStanding, type CompanyStanding } from "../matching/companyStanding";

type Row = Record<string, any>;
export type PoolStanding = "open" | "recommended" | "closed";
/** Which option a line is, for readers that add to it (matching/candidatePool's option lines). */
export type PoolOptionRef = { roleId: string | null; companyWorkspaceId: string | null; number: number; score: number | null; angles: string[]; companyName: string };
export type PoolOption = { text: string; companyWorkspaceId: string | null; standing: PoolStanding; ref?: PoolOptionRef;
  /**
   * For an option not yet recommended, listed one company per entry: a line on the company's place in the list and its
   * other options not yet recommended (companyStanding.ts). It follows whatever detail the option shows.
   */
  company?: string };

/** PostgREST returns at most 1,000 rows a request; a search can hold more options than that. */
const PAGE = 1000;
/** IDs per `in` filter, so a request's URL stays well inside server limits. */
const CHUNK = 150;
const CLOSED_STATUSES = new Set(["expired", "closed", "inactive", "archived", "ended"]);

async function allPages(query: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: { message?: string } | null }>) {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

async function inChunks(ids: string[], read: (chunk: string[]) => PromiseLike<{ data: Row[] | null; error: { message?: string } | null }>) {
  const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, index) => ids.slice(index * CHUNK, (index + 1) * CHUNK));
  const results = await Promise.all(chunks.map(read));
  const failed = results.find(result => result.error);
  if (failed?.error) throw new Error(failed.error.message);
  return results.flatMap(result => result.data ?? []);
}

function payText(role: Row) {
  const low = Number(role.salary_min), high = Number(role.salary_max);
  if (!Number.isFinite(low) && !Number.isFinite(high)) return "";
  const amount = (value: number) => value.toLocaleString("en-US");
  const range = Number.isFinite(low) && Number.isFinite(high) && low !== high ? `${amount(low)}–${amount(high)}`
    : amount(Number.isFinite(low) ? low : high);
  return [`pay ${range}`, role.salary_currency, role.salary_period ? `per ${role.salary_period}` : "",
    role.salary_is_predicted ? "(estimated)" : ""].filter(Boolean).join(" ");
}

function isClosed(role: Row | undefined, now: number) {
  if (!role) return false;
  return role.is_expired === true || CLOSED_STATUSES.has(String(role.status ?? "").toLowerCase())
    || (role.expires_at ? new Date(role.expires_at).getTime() <= now : false);
}

const key = (row: Row) => row.role_id ? `role:${row.role_id}` : `company:${row.company_workspace_id}`;

/** An option with its posting and company names, joined by PostgREST so one request per page carries all of it. */
const POOL_COLUMNS = "number,role_id,company_workspace_id,latest_score,angles,updated_at,company:company_workspace(company_name),"
  + "role:company_roles(role_id,name,location_text,seniority_level,salary_min,salary_max,salary_currency,salary_period,salary_is_predicted,posted_at,company_workspace_id,is_expired,expires_at,status,company:company_workspace(company_name))";
/**
 * The first page also carries each posting's stored summary, so the options read first say what the role is without
 * a read of the posting; the rest of a large pool stays light.
 */
const HEAD_COLUMNS = POOL_COLUMNS.replace("role:company_roles(role_id,name,", "role:company_roles(role_id,name,summary,");
/** The best options come back on their own small page, so what follows from them can start before the rest arrives. */
const HEAD = 100;
/** The best options read when the first page settles too few companies for a request for more (readLeadingOpenOptions). */
const WIDE_HEAD = 1000;

/**
 * Every option of a search in score order. The count comes back before the first full page, so the other pages are
 * requested together rather than one after another; a page still full at the end is followed as before.
 */
function readPool(admin: TalentAdminClient, args: { userId: string; matchingId: string }) {
  const filtered = (select: string, options?: { count: "exact"; head: true }) => db(admin, "talent_matching_candidates")
    .select(select, options).eq("matching_id", args.matchingId).eq("talent_id", args.userId);
  const ranged = (from: number, to: number, columns = POOL_COLUMNS) => filtered(columns)
    .order("latest_score", { ascending: false, nullsFirst: false }).order("number").range(from, to);
  const read = async (from: number, size: number, columns = POOL_COLUMNS) => {
    const { data, error } = await ranged(from, from + size - 1, columns);
    if (error) throw new Error(error.message);
    return (data ?? []) as Row[];
  };
  const head = read(0, HEAD, HEAD_COLUMNS);
  const counted = filtered("number", { count: "exact", head: true });
  const rows = (async () => {
    const { count, error } = await counted;
    if (error) throw new Error(error.message);
    const rest: Array<Promise<Row[]>> = [];
    for (let from = HEAD; from < (count ?? 0); from += PAGE) rest.push(read(from, PAGE));
    const pages = await Promise.all([head, ...rest]);
    const all = pages.flat();
    const done = all.length;
    if (pages.at(-1)!.length === (pages.length === 1 ? HEAD : PAGE)) all.push(...await allPages((from, to) => ranged(done + from, done + to)));
    return all;
  })();
  // Whoever awaits `rows` hears a failure of the first page; `head` alone must not report it again.
  head.catch(() => undefined);
  return { head, rows };
}

/** A posting's stored summary in the conversation's language (else the other one), on one line. */
function postingSummary(summary: unknown, locale?: string | null) {
  const first = String(locale ?? "").toLowerCase().startsWith("en") ? "en" : "ko";
  const text = getLocalizedRoleSummaryContent(summary, first) ?? getLocalizedRoleSummaryContent(summary, first === "ko" ? "en" : "ko");
  return text ? text.replace(/\s*\n\s*/g, " ") : "";
}

/** Each pool row as an option line, with where it stands with the person (their recommendations are read once). */
function optionBuilder(admin: TalentAdminClient, args: { userId: string; timeZone: string; locale?: string | null }, now: number) {
  return Promise.all([
    allPages((from, to) => db(admin, "talent_opportunity_recommendation")
      .select("role_id,company_workspace_id,feedback,recommended_at,created_at").eq("talent_id", args.userId).range(from, to)),
    import("@/lib/externalRecommendationsV2/contract").catch(() => null),
  ]).then(([recommendations, scoring]) => {
    const recommendationOf = new Map<string, Row>(recommendations.map(row => [key(row), row]));
    const score = (value: unknown) => {
      const number = Number(value);
      if (value === null || value === undefined || !Number.isFinite(number)) return "not scored";
      const shown = scoring?.scoreForLlm ? scoring.scoreForLlm(number) : number;
      return `score ${Math.round(shown)}`;
    };
    return (row: Row) => {
      const role: Row | undefined = row.role_id && row.role ? row.role : undefined;
      const companyId = String(role?.company_workspace_id ?? row.company_workspace_id ?? "") || null;
      // The company's name comes joined to whichever of the posting or the option carries its id.
      const companyName = companyId === null ? "" : role?.company_workspace_id ? role.company?.company_name : row.company?.company_name;
      const recommendation = recommendationOf.get(key(row));
      const standing: PoolStanding = recommendation ? "recommended" : isClosed(role, now) ? "closed" : "open";
      const recommendedAt = recommendation ? recommendation.recommended_at ?? recommendation.created_at : null;
      const line = [
        `[${row.number}] ${String(companyName ?? "") || "?"}`,
        row.role_id ? `${role?.name ?? "role"} (role ${row.role_id})` : `the company itself (company ${row.company_workspace_id})`,
        score(row.latest_score),
        row.updated_at ? `scored ${formatDay(row.updated_at, args.timeZone)}` : "",
        Array.isArray(row.angles) && row.angles.length ? row.angles.join("/") : "",
        recommendation ? `recommended ${formatDay(recommendedAt, args.timeZone)}${recommendation.feedback ? ` (${recommendation.feedback})` : ""}` : "",
        recommendation && isClosed(role, now) ? "closed since" : "",
      ].filter(Boolean).join(" · ");
      const detail = role ? [role.location_text, seniorityText(role), role.posted_at ? `posted ${String(role.posted_at).slice(0, 10)}` : "", payText(role)]
        .filter(Boolean).join(" · ") : "";
      // Only rows of the first page carry a summary (HEAD_COLUMNS); the posting line says what the role is.
      const about = standing === "open" ? postingSummary(role?.summary, args.locale) : "";
      const ref: PoolOptionRef = {
        roleId: row.role_id ?? null, companyWorkspaceId: row.role_id ? null : row.company_workspace_id ?? null, number: Number(row.number),
        score: Number.isFinite(Number(row.latest_score)) && row.latest_score !== null ? Number(row.latest_score) : null,
        angles: Array.isArray(row.angles) ? row.angles : [], companyName: String(companyName ?? ""),
      };
      const text = [line, detail, about ? `Posting: ${about}` : ""].filter(Boolean).join("\n");
      return { option: { text, companyWorkspaceId: companyId, standing, ref } as PoolOption, recommendedAt };
    };
  });
}

/** An option's own lines followed by its company line, when it has one. */
export function optionText(option: PoolOption) {
  return option.company ? `${option.text}\n${option.company}` : option.text;
}

/**
 * Options not yet recommended, one entry per company: the company's best option, ordered by its score times the
 * company's weight (companyStanding.ts), with the company's other options named on its company line.
 * `settledBelow`: when only the pool's best rows were read, the lowest score among them. An entry whose weighted score
 * is below it could still be passed by a company outside those rows, so the entries stop before the first such one.
 */
export function byCompany(open: readonly PoolOption[], standing: ReadonlyMap<string, CompanyStanding>, now: Date, settledBelow?: number | null) {
  const groups = rankByCompany(open, { company: option => option.companyWorkspaceId, score: option => option.ref?.score ?? null }, standing, now);
  const firstUnsettled = settledBelow === undefined || settledBelow === null ? -1
    : groups.findIndex(group => group.adjusted === null || group.adjusted < settledBelow);
  return (firstUnsettled < 0 ? groups : groups.slice(0, firstUnsettled)).map(({ lead, more, weight }) => {
    const facts = companyStandingFacts(lead.companyWorkspaceId ? standing.get(lead.companyWorkspaceId) : undefined, weight);
    // The company's name is on the entry's own line; the other options leave it out.
    const others = more.map(option => {
      const line = option.text.split("\n")[0];
      const name = option.ref?.companyName || "?";
      const prefix = /^\[\d+\] /.exec(line)?.[0] ?? "";
      const own = line.startsWith(`${prefix}${name} · `) ? prefix + line.slice(prefix.length + name.length + 3) : line;
      // Its number, title and score are enough here; the rest is on its own entry when it leads.
      return own.replace(/ · scored .*$/, "");
    }).join("; ");
    const line = [facts, others ? `Other options here: ${others}` : ""].filter(Boolean).join(" ");
    return line ? { ...lead, company: line } : lead;
  });
}

/** The first page of a pool alone, in score order. */
async function readPoolHead(admin: TalentAdminClient, args: { userId: string; matchingId: string }, size = HEAD) {
  const { data, error } = await db(admin, "talent_matching_candidates").select(HEAD_COLUMNS)
    .eq("matching_id", args.matchingId).eq("talent_id", args.userId)
    .order("latest_score", { ascending: false, nullsFirst: false }).order("number").range(0, size - 1);
  if (error) throw new Error(error.message);
  return (data ?? []) as Row[];
}

/**
 * The best options of a search not yet recommended to the person, from the pool's first page only: the start of
 * candidates.md's "not yet recommended" part, for a request whose work is known to be bringing more.
 */
export async function readLeadingOpenOptions(admin: TalentAdminClient, args: { userId: string; matchingId: string; timeZone: string; count: number; locale?: string | null }) {
  const now = Date.now();
  const [rows, build, standing] = await Promise.all([readPoolHead(admin, args), optionBuilder(admin, args, now), readCompanyStanding(admin, args.userId)]);
  const settle = (page: readonly Row[], size: number) =>
    byCompany(page.map(build).filter(item => item.option.standing === "open").map(item => item.option), standing, new Date(now), headFloor(page, size));
  const first = settle(rows, HEAD);
  if (first.length >= args.count || rows.length < HEAD) return first.slice(0, args.count);
  // A few companies with many options can fill the first page; a wider page settles more companies.
  const wider = await readPoolHead(admin, args, WIDE_HEAD);
  return settle(wider, WIDE_HEAD).slice(0, args.count);
}

/** The lowest score of a first page that is not the whole pool: what lies past it scores no higher. */
function headFloor(rows: readonly Row[], size = HEAD) {
  if (rows.length < size) return null;
  const scores = rows.map(row => Number(row.latest_score)).filter(Number.isFinite);
  return scores.length ? Math.min(...scores) : null;
}

/**
 * An option's line followed by what the option lines of a search show about it (the posting's summary, the company's
 * facts, what has passed between the person and the company), in place of its own short detail line.
 */
export function withOptionDetails(option: PoolOption, details: readonly string[]) {
  return details.length ? [option.text.split("\n")[0], ...details, ...option.company ? [option.company] : []].join("\n") : optionText(option);
}

export async function readCandidatePool(admin: TalentAdminClient, args: {
  userId: string;
  matchingId: string;
  timeZone: string;
  locale?: string | null;
  /**
   * Hears the first entries not yet recommended (at most `count`) that the first page settles, so work on them can
   * start while the rest loads. They are the start of the final list; not called when the first page settles none.
   */
  leadingOpen?: { count: number; found: (options: PoolOption[]) => void };
}) {
  const now = Date.now();
  const { head, rows } = readPool(admin, args);
  const context = optionBuilder(admin, args, now);
  const standingRead = readCompanyStanding(admin, args.userId);
  if (args.leadingOpen) {
    const { count, found } = args.leadingOpen;
    // The pool is in score order and the first page is its start, so the first `count` entries the first page
    // settles are those of the whole pool once it settles that many, or once it is the whole pool.
    Promise.all([head, context, standingRead]).then(([first, build, standing]) => {
      const open = byCompany(first.map(build).filter(item => item.option.standing === "open").map(item => item.option), standing, new Date(now), headFloor(first));
      // What the first page settles can be fewer than `count` when a few companies fill it; those start early anyway.
      if (open.length) found(open.slice(0, count));
    }).catch(() => undefined);
  }
  standingRead.catch(() => undefined);
  const [pool, build, standing] = await Promise.all([rows, context, standingRead]);
  const options = pool.map(build);
  const recommendedFirst = options.filter(item => item.option.standing === "recommended")
    .sort((a, b) => String(b.recommendedAt ?? "").localeCompare(String(a.recommendedAt ?? "")));
  return {
    total: pool.length,
    // Not yet recommended goes one company per entry (byCompany); recommended goes newest first; closed ones come last.
    /** Options not yet recommended, the companies' other options included. */
    openOptions: options.filter(item => item.option.standing === "open").length,
    options: [
      ...byCompany(options.filter(item => item.option.standing === "open").map(item => item.option), standing, new Date(now)),
      ...[...recommendedFirst, ...options.filter(item => item.option.standing === "closed")].map(item => item.option),
    ],
  };
}

/**
 * How many options a search evaluated, how many of them were recommended to the person, and when it last searched.
 * Counts only, so the starting input pays a few counting queries rather than the options themselves.
 */
export async function readPoolCounts(admin: TalentAdminClient, args: { userId: string; matchingId: string; timeZone: string }) {
  const pool = () => db(admin, "talent_matching_candidates").select("number", { count: "exact", head: true })
    .eq("matching_id", args.matchingId).eq("talent_id", args.userId);
  const [{ count, error }, recommendations, lastRun] = await Promise.all([
    pool(),
    allPages((from, to) => db(admin, "talent_opportunity_recommendation").select("role_id,company_workspace_id")
      .eq("talent_id", args.userId).range(from, to)),
    db(admin, "external_recommendation_runs").select("created_at,brief:input_snapshot->search_brief").eq("matching_id", args.matchingId).eq("talent_id", args.userId)
      .order("created_at", { ascending: false }).limit(1),
  ]);
  if (error) throw new Error(error.message);
  const roleIds = [...new Set(recommendations.flatMap(row => row.role_id ? [String(row.role_id)] : []))];
  const companyIds = [...new Set(recommendations.flatMap(row => !row.role_id && row.company_workspace_id ? [String(row.company_workspace_id)] : []))];
  const counted = async (ids: string[], column: string) => {
    const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, index) => ids.slice(index * CHUNK, (index + 1) * CHUNK));
    const results = await Promise.all(chunks.map(chunk => {
      const query = pool().in(column, chunk);
      return column === "company_workspace_id" ? query.is("role_id", null) : query;
    }));
    const failed = results.find(result => result.error);
    if (failed?.error) throw new Error(failed.error.message);
    return results.reduce((sum, result) => sum + (result.count ?? 0), 0);
  };
  const [recommendedRoles, recommendedCompanies] = await Promise.all([counted(roleIds, "role_id"), counted(companyIds, "company_workspace_id")]);
  const evaluated = count ?? 0;
  const recommended = recommendedRoles + recommendedCompanies;
  const latest = (lastRun.data ?? [])[0] as Row | undefined;
  return {
    evaluated, recommended, notYet: Math.max(0, evaluated - recommended),
    lastSearch: latest?.created_at ? formatTime(latest.created_at, args.timeZone) : null,
    /** The brief the latest search scored against. */
    lastBrief: latest?.brief ?? null,
  };
}

// ── Conditions ──────────────────────────────────────────────────────────────────

type BriefRow = { ref?: number | null; label?: string | null; content?: string | null; updatedAt?: string | null };
const briefKey = (row: BriefRow) => `${(row.label ?? "").trim()}\u0000${String(row.content ?? "").replace(/\s+/g, " ").trim()}`;
const briefName = (row: BriefRow) => `[${row.ref ?? "?"}] ${row.label?.trim() || "Career criteria"}`;

/**
 * Where the person's search brief now differs from the one a search scored against (a run's input_snapshot keeps it).
 * Each search scores against the brief as it stands when it runs, so a difference means options scored before then
 * were judged by earlier conditions. Null when there is no brief to compare.
 */
export function briefDifference(scored: unknown, current: readonly BriefRow[]) {
  const holder = scored && typeof scored === "object" && !Array.isArray(scored) ? scored as Row : null;
  const rows = Array.isArray(scored) ? scored : holder?.brief ?? holder?.searchBrief;
  if (!Array.isArray(rows)) return null;
  const before = new Map<string, BriefRow>(rows.map((row: Row, index: number) => [String(row.ref ?? `#${index}`), row]));
  const after = new Map<string, BriefRow>(current.map((row, index) => [String(row.ref ?? `#${index}`), row]));
  const changes: string[] = [];
  let latest: string | null = null;
  const touch = (row: BriefRow) => { if (row.updatedAt && (!latest || row.updatedAt > latest)) latest = row.updatedAt; };
  for (const [ref, row] of after) {
    const old = before.get(ref);
    if (!old) { changes.push(`added ${briefName(row)}`); touch(row); }
    else if (briefKey(old) !== briefKey(row)) { changes.push(`edited ${briefName(row)}`); touch(row); }
  }
  for (const [ref, row] of before) if (!after.has(ref)) changes.push(`removed ${briefName(row)}`);
  return { changes, latest: latest as string | null };
}

// ── Searches ─────────────────────────────────────────────────────────────────────

const quoted = (values: unknown, limit = 6) => {
  const list = (Array.isArray(values) ? values : []).map(value => String(value ?? "").trim()).filter(Boolean);
  return list.length ? `${list.slice(0, limit).map(value => `"${value}"`).join(", ")}${list.length > limit ? ` +${list.length - limit}` : ""}` : "";
};

/** One line per search of this goal, newest first: when, what it asked, what it found and what was recommended from it. */
export async function readSearchHistory(admin: TalentAdminClient, args: {
  userId: string; matchingId: string; timeZone: string; limit?: number;
  /** The person's search brief now; a search that scored against a different one says so. */
  currentBrief?: readonly BriefRow[] | null;
}) {
  const [runs, pool, recommendations] = await Promise.all([
    db(admin, "external_recommendation_runs")
      .select("id,created_at,status,request,metrics->ledger,candidate_role_ids,candidate_company_workspace_ids,brief:input_snapshot->search_brief")
      .eq("matching_id", args.matchingId).eq("talent_id", args.userId)
      // The search that opens a periodic run is told in that run's input, not here.
      .or(`operation_id.is.null,operation_id.not.like.${RECENT_POSTING_OPERATION}*`)
      .order("created_at", { ascending: false }).limit(args.limit ?? 30),
    allPages((from, to) => db(admin, "talent_matching_candidates").select("first_run_id,role_id,company_workspace_id")
      .eq("matching_id", args.matchingId).eq("talent_id", args.userId).range(from, to)),
    allPages((from, to) => db(admin, "talent_opportunity_recommendation").select("role_id,company_workspace_id")
      .eq("talent_id", args.userId).range(from, to)),
  ]);
  if (runs.error) throw new Error(runs.error.message);
  const rows: Row[] = runs.data ?? [];
  const recommended = new Set(recommendations.map(key));
  // An option belongs to the search that first found it; what was recommended from a search is counted there.
  const fromRun = new Map<string, number>();
  for (const row of pool) if (row.first_run_id && recommended.has(key(row))) fromRun.set(String(row.first_run_id), (fromRun.get(String(row.first_run_id)) ?? 0) + 1);
  const namedIds = new Set<string>();
  for (const run of rows) {
    const angles = run.request?.angles && typeof run.request.angles === "object" ? run.request.angles as Record<string, string[]> : {};
    for (const [id, kinds] of Object.entries(angles)) if (Array.isArray(kinds) && kinds.includes("named")) namedIds.add(id);
    for (const id of Array.isArray(run.request?.companyWorkspaceIds) ? run.request.companyWorkspaceIds : []) namedIds.add(String(id));
  }
  const names = new Map<string, string>((await inChunks([...namedIds], chunk => db(admin, "company_workspace")
    .select("company_workspace_id,company_name").in("company_workspace_id", chunk)))
    .map(row => [String(row.company_workspace_id), String(row.company_name ?? "")]));
  const companyList = (ids: string[]) => quoted(ids.map(id => names.get(id) || id));
  const lines = rows.map(run => {
    const request: Row = run.request ?? {};
    const plan: Row = request.plan ?? {};
    const angles = request.angles && typeof request.angles === "object" ? Object.entries(request.angles as Record<string, string[]>) : [];
    const byAngle = (angle: string) => angles.filter(([, kinds]) => Array.isArray(kinds) && kinds.includes(angle)).map(([id]) => id);
    const asked = [
      Array.isArray(plan.roleTitles) && plan.roleTitles.length ? `postings titled ${quoted(plan.roleTitles)}${Array.isArray(plan.countries) && plan.countries.length
        ? ` in ${plan.countries.map((country: Row) => country?.countryCode ?? country).filter(Boolean).join(", ")}` : ""}` : "",
      Array.isArray(plan.ftsKeywords) && plan.ftsKeywords.length ? `words ${plan.ftsKeywords.map((entry: Row) => (entry?.terms ?? []).join("|")).filter(Boolean).join("; ")}` : "",
      Array.isArray(request.companyWorkspaceIds) && request.companyWorkspaceIds.length ? `at ${companyList(request.companyWorkspaceIds.map(String))}` : "",
      typeof request.titleHint === "string" && byAngle("about").length
        ? `companies doing "${request.titleHint.length > 160 ? `${request.titleHint.slice(0, 160).trimEnd()}…` : request.titleHint}"` : "",
      byAngle("like").length ? `${byAngle("like").length} companies like ones they liked` : "",
      byAngle("named").length ? `named ${companyList(byAngle("named"))}` : "",
      Array.isArray(request.roleIds) && request.roleIds.length ? `${request.roleIds.length} chosen role${request.roleIds.length === 1 ? "" : "s"}` : "",
    ].filter(Boolean).join(" · ") || "earlier search";
    const ledger: Row | null = run.ledger ?? null;
    const evaluated = Number(ledger?.evaluated ?? ((run.candidate_role_ids ?? []).length + (run.candidate_company_workspace_ids ?? []).length));
    const found = [
      `${evaluated.toLocaleString("en-US")} evaluated`,
      ledger?.fresh !== undefined ? `${Number(ledger.fresh).toLocaleString("en-US")} new to this goal` : "",
      ledger?.bestNew?.rank ? `best new ranked #${ledger.bestNew.rank} of ${Number(ledger.bestNew.of).toLocaleString("en-US")}` : "",
      fromRun.get(String(run.id)) ? `${fromRun.get(String(run.id))} recommended from it` : "",
      run.status && run.status !== "completed" ? String(run.status) : "",
    ].filter(Boolean).join(", ");
    const earlier = args.currentBrief ? briefDifference(run.brief, args.currentBrief) : null;
    return `- ${formatTime(run.created_at, args.timeZone)} · ${asked} → ${found}${earlier?.changes.length ? " · scored against an earlier brief" : ""}`;
  });
  return { lines, latestBrief: rows[0]?.brief ?? null };
}

// ── Search ───────────────────────────────────────────────────────────────────────

export type PoolMatch = { matchingId: string; companyWorkspaceId: string | null; text: string; date: string | null; score: number };

/**
 * Options of the person's searches whose company or role title holds the words: where Harper has already looked at
 * a company or posting for them, with its score and where it stands with the person.
 */
export async function searchCandidatePools(admin: TalentAdminClient, args: { userId: string; matchingIds: string[]; query: string; timeZone: string; limit?: number }) {
  const phrase = args.query.toLowerCase().replace(/\s+/g, " ").trim();
  const all = [...new Set(phrase.split(" ").map(word => word.replace(/[%_,()\\*"]/g, "").trim()).filter(Boolean))];
  // Short Latin words ("of", "ai") match nearly every title; they count only when nothing longer was asked.
  const longer = all.filter(word => !/^[a-z0-9]{1,2}$/.test(word));
  const words = (longer.length ? longer : all).slice(0, 4);
  if (!args.matchingIds.length || !words.length) return [] as PoolMatch[];
  const columns = "matching_id,number,role_id,company_workspace_id,latest_score,updated_at";
  const base = (select: string) => db(admin, "talent_matching_candidates").select(select).in("matching_id", args.matchingIds).eq("talent_id", args.userId);
  const found = await Promise.all(words.flatMap(word => [
    base(`${columns},company:company_workspace!inner(company_name)`).ilike("company.company_name", `%${word}%`).limit(40),
    base(`${columns},role:company_roles!inner(name,company_workspace_id,company:company_workspace!inner(company_name))`).ilike("role.company.company_name", `%${word}%`).limit(40),
    base(`${columns},role:company_roles!inner(name,company_workspace_id,company:company_workspace(company_name))`).ilike("role.name", `%${word}%`).limit(40),
  ]));
  const failed = found.find((result: Row) => result.error);
  if (failed?.error) throw new Error(failed.error.message);
  const rows = new Map<string, Row>();
  for (const result of found as Row[]) for (const row of result.data ?? []) rows.set(`${row.matching_id}:${row.number}`, row);
  if (!rows.size) return [] as PoolMatch[];
  const roleIds = [...new Set([...rows.values()].flatMap(row => row.role_id ? [String(row.role_id)] : []))];
  const [recommendations, roles, scoring] = await Promise.all([
    allPages((from, to) => db(admin, "talent_opportunity_recommendation").select("role_id,company_workspace_id,feedback,recommended_at,created_at")
      .eq("talent_id", args.userId).range(from, to)),
    inChunks(roleIds, chunk => db(admin, "company_roles").select("role_id,is_expired,expires_at,status").in("role_id", chunk)),
    import("@/lib/externalRecommendationsV2/contract").catch(() => null),
  ]);
  const recommendationOf = new Map<string, Row>(recommendations.map(row => [key(row), row]));
  const roleOf = new Map<string, Row>(roles.map(role => [String(role.role_id), role]));
  const now = Date.now();
  const matches = [...rows.values()].map(row => {
    const company = row.company?.company_name ?? row.role?.company?.company_name ?? "?";
    const what = row.role_id ? `${row.role?.name ?? "role"} (role ${row.role_id})` : `the company itself (company ${row.company_workspace_id})`;
    const recommendation = recommendationOf.get(key(row));
    const number = Number(row.latest_score);
    const standing = recommendation
      ? `recommended ${formatDay(recommendation.recommended_at ?? recommendation.created_at, args.timeZone)}${recommendation.feedback ? ` (${recommendation.feedback})` : ""}`
      : isClosed(roleOf.get(String(row.role_id)), now) ? "posting closed since" : "not yet recommended";
    const text = [`[${row.number}] ${company}`, what,
      Number.isFinite(number) && row.latest_score !== null ? `score ${Math.round(scoring?.scoreForLlm ? scoring.scoreForLlm(number) : number)}` : "not scored",
      standing].join(" · ");
    const lower = `${company} ${row.role?.name ?? ""}`.toLowerCase();
    const hits = words.filter(word => lower.includes(word)).length;
    const companyWorkspaceId = String(row.company_workspace_id ?? row.role?.company_workspace_id ?? "") || null;
    // The option's own name holding the whole query says more than a line elsewhere that mentions it.
    return { matchingId: String(row.matching_id), companyWorkspaceId, text, date: row.updated_at ?? null, score: hits / words.length + (lower.includes(phrase) ? 1 : 0) };
  });
  return matches.sort((a, b) => b.score - a.score).slice(0, args.limit ?? 20);
}
