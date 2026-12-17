/**
 * candidates.md read through the pool reader that joins postings and companies to each page and loads the pages
 * together: every window of the file is the same text the previous reader (separate role and company queries,
 * pages one after another) gave. The previous reader is kept below as the reference.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { WorkspaceDeps, WorkspaceScope } from "./types";

process.env.OPENAI_API_KEY ||= "test-openai-key";
process.env.OPENROUTER_API_KEY ||= "test-openrouter-key";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";

const workspace = import("./index");
const candidates = import("./candidates");
const paths = import("./paths");

type Row = Record<string, any>;
const USER = "00000000-0000-4000-a000-000000000001";
const OTHER_USER = "00000000-0000-4000-a000-000000000009";
const MATCHING = "00000000-0000-4000-b000-000000000001";
const OTHER_MATCHING = "00000000-0000-4000-b000-000000000002";
const GOAL = "00000000-0000-4000-c000-000000000001";

// ── A PostgREST stand-in: filters, numeric ordering, ranges, exact counts and embedded rows ─────────────────────

/** The column an embedded table is joined by, on both sides. */
const JOIN_KEY: Record<string, string> = { company_workspace: "company_workspace_id", company_roles: "role_id" };

type Field = { name: string } | { alias: string; table: string; fields: Field[] };

function parseSelect(text: string): Field[] {
  const fields: Field[] = [];
  let depth = 0, current = "";
  const flush = () => {
    const part = current.trim();
    current = "";
    if (!part) return;
    const embed = /^(\w+):(\w+)(?:!\w+)?\(([\s\S]*)\)$/.exec(part);
    fields.push(embed ? { alias: embed[1], table: embed[2], fields: parseSelect(embed[3]) } : { name: part });
  };
  for (const char of text) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) { flush(); continue; }
    current += char;
  }
  flush();
  return fields;
}

class PostgrestFake {
  readonly requests: Array<{ table: string; select: string; rows: number; settledAt: number }> = [];
  private clock = 0;
  constructor(readonly tables: Record<string, Row[]>) {}
  from(table: string) { return new FakeRequest(this, table); }
  asClient() { return this as unknown as TalentAdminClient; }
  settle(entry: { table: string; select: string; rows: number }) { this.requests.push({ ...entry, settledAt: ++this.clock }); }
  /** Order in which things finished, shared with the card renderer below. */
  tick() { return ++this.clock; }

  project(row: Row, fields: Field[]): Row {
    const out: Row = {};
    for (const field of fields) {
      if ("name" in field) { out[field.name] = row[field.name] ?? null; continue; }
      const keyColumn = JOIN_KEY[field.table];
      const target = row[keyColumn] == null ? undefined : (this.tables[field.table] ?? []).find(other => other[keyColumn] === row[keyColumn]);
      out[field.alias] = target ? this.project(target, field.fields) : null;
    }
    return out;
  }
}

class FakeRequest implements PromiseLike<{ data: Row[] | null; error: null; count?: number }> {
  private filters: Array<(row: Row) => boolean> = [];
  private orders: Array<{ column: string; ascending: boolean; nullsFirst: boolean }> = [];
  private window?: [number, number];
  private columns = "*";
  private options: { count?: string; head?: boolean } = {};
  constructor(private readonly fake: PostgrestFake, private readonly table: string) {}
  select(columns: string, options?: { count?: string; head?: boolean }) { this.columns = columns; this.options = options ?? {}; return this; }
  eq(column: string, value: unknown) { this.filters.push(row => String(row[column]) === String(value)); return this; }
  in(column: string, values: unknown[]) { const set = new Set(values.map(String)); this.filters.push(row => set.has(String(row[column]))); return this; }
  is(column: string, value: null) { this.filters.push(row => row[column] == value); return this; }
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) {
    const ascending = options?.ascending !== false;
    this.orders.push({ column, ascending, nullsFirst: options?.nullsFirst ?? !ascending });
    return this;
  }
  range(from: number, to: number) { this.window = [from, to]; return this; }
  limit(count: number) { this.window = [0, count - 1]; return this; }

  private run() {
    const matched = (this.fake.tables[this.table] ?? []).filter(row => this.filters.every(filter => filter(row)));
    matched.sort((a, b) => {
      for (const { column, ascending, nullsFirst } of this.orders) {
        const left = a[column], right = b[column];
        if (left == null || right == null) {
          if (left == null && right == null) continue;
          return (left == null) === nullsFirst ? -1 : 1;
        }
        const result = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right));
        if (result) return ascending ? result : -result;
      }
      return 0;
    });
    const page = this.window ? matched.slice(this.window[0], this.window[1] + 1) : matched;
    const fields = parseSelect(this.columns);
    const data = this.options.head ? null : page.map(row => this.fake.project(row, fields));
    return { data, error: null, ...(this.options.count === "exact" ? { count: matched.length } : {}) } as { data: Row[] | null; error: null; count?: number };
  }

  then<A, B = never>(resolve?: ((value: { data: Row[] | null; error: null; count?: number }) => A | PromiseLike<A>) | null, reject?: ((reason: unknown) => B | PromiseLike<B>) | null) {
    const result = this.run();
    // A larger answer takes longer, as over the network: a 100-row page settles before a 1,000-row one.
    const delay = 1 + Math.ceil((result.data?.length ?? 0) / 50);
    return new Promise<typeof result>(done => setTimeout(() => {
      this.fake.settle({ table: this.table, select: this.columns, rows: result.data?.length ?? 0 });
      done(result);
    }, delay)).then(resolve, reject);
  }
}

// ── The previous reader, unchanged, as the reference ─────────────────────────────────────────────────────────────

async function previousReadCandidatePool(admin: TalentAdminClient, args: { userId: string; matchingId: string; timeZone: string }) {
  const { formatDay } = await paths;
  const db = (table: string) => admin.from(table as never) as any;
  const PAGE = 1000, CHUNK = 150;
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
  const [pool, recommendations, scoring] = await Promise.all([
    allPages((from, to) => db("talent_matching_candidates")
      .select("number,role_id,company_workspace_id,latest_score,angles,updated_at")
      .eq("matching_id", args.matchingId).eq("talent_id", args.userId)
      .order("latest_score", { ascending: false, nullsFirst: false }).order("number").range(from, to)),
    allPages((from, to) => db("talent_opportunity_recommendation")
      .select("role_id,company_workspace_id,feedback,recommended_at,created_at").eq("talent_id", args.userId).range(from, to)),
    import("@/lib/externalRecommendationsV2/contract").catch(() => null),
  ]);
  const roleIds = [...new Set(pool.flatMap(row => row.role_id ? [String(row.role_id)] : []))];
  const roles = await inChunks(roleIds, chunk => db("company_roles")
    .select("role_id,name,location_text,salary_min,salary_max,salary_currency,salary_period,salary_is_predicted,posted_at,company_workspace_id,is_expired,expires_at,status")
    .in("role_id", chunk));
  const roleOf = new Map<string, Row>(roles.map(role => [String(role.role_id), role]));
  const companyIds = [...new Set([
    ...pool.flatMap(row => row.company_workspace_id ? [String(row.company_workspace_id)] : []),
    ...roles.flatMap(role => role.company_workspace_id ? [String(role.company_workspace_id)] : []),
  ])];
  const companies = await inChunks(companyIds, chunk => db("company_workspace").select("company_workspace_id,company_name").in("company_workspace_id", chunk));
  const nameOf = new Map<string, string>(companies.map(row => [String(row.company_workspace_id), String(row.company_name ?? "")]));
  const recommendationOf = new Map<string, Row>(recommendations.map(row => [key(row), row]));
  const score = (value: unknown) => {
    const number = Number(value);
    if (value === null || value === undefined || !Number.isFinite(number)) return "not scored";
    const shown = scoring?.scoreForLlm ? scoring.scoreForLlm(number) : number;
    return `score ${Math.round(shown)}`;
  };
  const now = Date.now();
  const options = pool.map(row => {
    const role = row.role_id ? roleOf.get(String(row.role_id)) : undefined;
    const companyId = String(role?.company_workspace_id ?? row.company_workspace_id ?? "") || null;
    const recommendation = recommendationOf.get(key(row));
    const standing = recommendation ? "recommended" : isClosed(role, now) ? "closed" : "open";
    const recommendedAt = recommendation ? recommendation.recommended_at ?? recommendation.created_at : null;
    const head = [
      `[${row.number}] ${(companyId && nameOf.get(companyId)) || "?"}`,
      row.role_id ? `${role?.name ?? "role"} (role ${row.role_id})` : `the company itself (company ${row.company_workspace_id})`,
      score(row.latest_score),
      row.updated_at ? `scored ${formatDay(row.updated_at, args.timeZone)}` : "",
      Array.isArray(row.angles) && row.angles.length ? row.angles.join("/") : "",
      recommendation ? `recommended ${formatDay(recommendedAt, args.timeZone)}${recommendation.feedback ? ` (${recommendation.feedback})` : ""}` : "",
      recommendation && isClosed(role, now) ? "closed since" : "",
    ].filter(Boolean).join(" · ");
    const detail = role ? [role.location_text, role.posted_at ? `posted ${String(role.posted_at).slice(0, 10)}` : "", payText(role)]
      .filter(Boolean).join(" · ") : "";
    const scored = row.latest_score !== null && Number.isFinite(Number(row.latest_score)) ? Number(row.latest_score) : null;
    return { option: { text: detail ? `${head}\n${detail}` : head, companyWorkspaceId: companyId, standing: standing as "open" | "recommended" | "closed",
      ref: { score: scored, companyName: String((companyId && nameOf.get(companyId)) || "") } as never }, recommendedAt };
  });
  const recommendedFirst = options.filter(item => item.option.standing === "recommended")
    .sort((a, b) => String(b.recommendedAt ?? "").localeCompare(String(a.recommendedAt ?? "")));
  // Not yet recommended goes one company per entry, by the same rule as the reader (companyStanding.ts).
  const [{ byCompany }, { readCompanyStanding }] = await Promise.all([candidates, import("../matching/companyStanding")]);
  const standingOf = await readCompanyStanding(admin, args.userId);
  const strip = <T extends { ref?: unknown }>({ ref: _ref, ...option }: T) => option;
  return {
    total: pool.length,
    openOptions: options.filter(item => item.option.standing === "open").length,
    options: [
      ...byCompany(options.filter(item => item.option.standing === "open").map(item => item.option), standingOf, new Date(now)),
      ...recommendedFirst.map(item => item.option),
      ...options.filter(item => item.option.standing === "closed").map(item => item.option),
    ].map(strip),
  };
}

// ── Fixture ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A deterministic pseudo-random sequence, so a failure reproduces. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const uuid = (kind: string, index: number) => `${kind}0000000-0000-4000-a000-${String(index).padStart(12, "0")}`;

function fixture(options: { size: number; seed: number; recommendedTop?: number }) {
  const next = random(options.seed);
  const companies: Row[] = Array.from({ length: 140 }, (_, index) => ({
    company_workspace_id: uuid("c", index),
    company_name: index % 37 === 0 ? null : `Company ${index}${index % 11 === 0 ? " · 주식회사" : ""}`,
  }));
  const roles: Row[] = [];
  const pool: Row[] = [];
  for (let index = 0; index < options.size; index++) {
    const company = companies[Math.floor(next() * companies.length)].company_workspace_id;
    const kind = next();
    const score = next() < 0.04 ? null : Math.round(next() * 40) / 2 + 60; // many ties, some unscored
    let roleId: string | null = null;
    if (kind < 0.62) {
      roleId = uuid("r", index);
      if (next() > 0.01) roles.push({
        role_id: roleId,
        name: next() < 0.02 ? null : `Engineer ${index}`,
        company_workspace_id: next() < 0.03 ? null : next() < 0.01 ? uuid("c", 9999) : company,
        location_text: next() < 0.3 ? null : next() < 0.5 ? "Seoul, South Korea" : "Remote",
        salary_min: next() < 0.5 ? null : 50_000_000 + Math.round(next() * 10) * 1_000_000,
        salary_max: next() < 0.5 ? null : 90_000_000,
        salary_currency: next() < 0.2 ? null : "KRW",
        salary_period: next() < 0.3 ? null : "year",
        salary_is_predicted: next() < 0.4,
        posted_at: next() < 0.3 ? null : `2026-${String(1 + Math.floor(next() * 11)).padStart(2, "0")}-15T00:00:00Z`,
        is_expired: next() < 0.03,
        status: next() < 0.04 ? "Closed" : next() < 0.5 ? "active" : null,
        expires_at: next() < 0.03 ? "2026-01-01T00:00:00Z" : next() < 0.1 ? "2099-01-01T00:00:00Z" : null,
      });
    }
    pool.push({
      matching_id: MATCHING, talent_id: USER, number: index + 1,
      role_id: roleId, company_workspace_id: roleId ? null : company,
      latest_score: score,
      angles: next() < 0.3 ? [] : next() < 0.5 ? ["postings"] : ["about", "named"],
      updated_at: next() < 0.05 ? null : `2026-11-${String(1 + Math.floor(next() * 29)).padStart(2, "0")}T${String(Math.floor(next() * 24)).padStart(2, "0")}:30:00Z`,
    });
  }
  // Options of another search and another person stay out.
  pool.push({ matching_id: OTHER_MATCHING, talent_id: USER, number: 1, role_id: null, company_workspace_id: companies[1].company_workspace_id, latest_score: 99, angles: [], updated_at: null });
  pool.push({ matching_id: MATCHING, talent_id: OTHER_USER, number: 1, role_id: null, company_workspace_id: companies[2].company_workspace_id, latest_score: 99, angles: [], updated_at: null });
  const recommendations: Row[] = [];
  const sorted = [...pool].filter(row => row.matching_id === MATCHING && row.talent_id === USER)
    .sort((a, b) => (b.latest_score ?? -1) - (a.latest_score ?? -1) || a.number - b.number);
  const recommend = (row: Row, index: number) => recommendations.push({
    talent_id: USER, role_id: row.role_id, company_workspace_id: row.role_id ? null : row.company_workspace_id,
    feedback: index % 3 === 0 ? "like" : index % 3 === 1 ? null : "dislike",
    recommended_at: index % 4 === 0 ? null : `2026-11-${String(1 + (index % 28)).padStart(2, "0")}T09:00:00Z`,
    created_at: `2026-10-${String(1 + (index % 28)).padStart(2, "0")}T09:00:00Z`,
  });
  sorted.slice(0, options.recommendedTop ?? 0).forEach(recommend);
  sorted.filter(() => next() < 0.02).forEach(recommend);
  recommendations.push({ talent_id: OTHER_USER, role_id: sorted[5]?.role_id ?? null, company_workspace_id: sorted[5]?.company_workspace_id ?? null, feedback: "like", recommended_at: null, created_at: "2026-10-01T00:00:00Z" });
  return {
    talent_matching_candidates: pool,
    company_roles: roles,
    company_workspace: companies,
    talent_opportunity_recommendation: recommendations,
    talent_matchings: [{ id: MATCHING, talent_id: USER, title: "Seoul AI roles", description: "", criteria: null, revision: 3, archived_at: null, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-20T00:00:00Z" }],
    talent_notes: [{ id: GOAL, talent_id: USER, kind: "think", title: "Seoul AI roles", content: "Find them.", matching_id: MATCHING, company_workspace_id: null, revision: 2, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-20T00:00:00Z" }],
  } as Record<string, Row[]>;
}

async function reads(tables: Record<string, Row[]>, poolOptions: WorkspaceDeps["poolOptions"] | undefined, windows: Array<{ offset?: number; limit?: number }>, runKind: "chat" | "background" = "chat") {
  const { WorkspaceSession, OffloadStore } = await workspace;
  const fake = new PostgrestFake(structuredClone(tables));
  const cardCalls: Array<{ ids: string[]; startedAt: number }> = [];
  const deps: Partial<WorkspaceDeps> = {
    // What a search result shows under each option; one in four has nothing more to show.
    poolOptionDetails: async (_admin, args) => {
      const heads = args.options.map(option => option.text.split("\n")[0]);
      cardCalls.push({ ids: heads, startedAt: fake.tick() });
      return heads.map(head => Number(/^\[(\d+)\]/.exec(head)?.[1]) % 4 === 3 ? [] : [`Posting: what ${head.slice(0, 12)} is`, `Company facts for ${head.slice(-6)}`]);
    },
    ...(poolOptions ? { poolOptions } : {}),
  };
  const scope: WorkspaceScope = { admin: fake.asClient(), userId: USER, locale: "ko", timeZone: "Asia/Seoul", runKind, provenance: { externalRead: false, sourceRefs: [] }, deps };
  const session = new WorkspaceSession(scope, { offloads: new OffloadStore("reply-1") });
  const texts: string[] = [];
  for (const window of windows) texts.push(await session.read({ path: "goals/seoul-ai-roles--00000000/candidates.md", ...window }));
  return { texts, fake, cardCalls };
}

const WINDOWS = [{ limit: 100 }, { offset: 101, limit: 100 }, { offset: 2_000, limit: 300 }, { offset: 1 }, {}, { offset: 3_500 }];

test("every window of candidates.md is the text the previous reader gave", async () => {
  const tables = fixture({ size: 2_350, seed: 7 });
  const before = await reads(tables, previousReadCandidatePool, WINDOWS);
  const after = await reads(tables, undefined, WINDOWS);
  for (const [index, window] of WINDOWS.entries()) assert.equal(after.texts[index], before.texts[index], `window ${JSON.stringify(window)}`);
  assert.match(after.texts[0], /^goals\/seoul-ai-roles--00000000\/candidates\.md · updated .* · read-only\nlines 1–100 of [\d,]+ · [\d,]+ of [\d,]+ tokens · next offset 101\n/);
  assert.match(after.texts[0], /2,350 options evaluated: [\d,]+ not yet recommended at [\d,]+ companies, [\d,]+ recommended to them, [\d,]+ postings closed since/);

  // Postings and company names arrive with the options: no separate role or company reads, every page asked once.
  const tablesRead = new Set(after.fake.requests.map(request => request.table));
  assert.ok(!tablesRead.has("company_roles") && !tablesRead.has("company_workspace"), [...tablesRead].join(", "));
  const pages = after.fake.requests.filter(request => request.table === "talent_matching_candidates" && request.select !== "number");
  assert.equal(pages.length, WINDOWS.length * 4, "pages 1–100, 101–1,100, 1,101–2,100 and 2,101–2,350 of each read");

  // The leading options are settled by the first page, so their details are read once, before the last page arrives.
  // When a few companies fill the first page, the entries after what it settled are read once the pool is in.
  assert.deepEqual(after.cardCalls.flatMap(call => call.ids), before.cardCalls.flatMap(call => call.ids));
  assert.equal(after.cardCalls.flatMap(call => call.ids).length, 30 * WINDOWS.length);
  assert.match(after.texts[0], /\t  Posting: what \[\d+\]/);
  const lastPage = Math.max(...pages.slice(0, 4).map(request => request.settledAt));
  assert.ok(after.cardCalls[0].startedAt < lastPage, "details start while later pages load");
});

test("background reads, a first page without ten open options, a small pool and an empty one read the same", async () => {
  const windows = [{ limit: 100 }, { offset: 250, limit: 50 }];
  // The best 120 options were all recommended: the first page cannot settle the leading options.
  const crowded = fixture({ size: 1_300, seed: 11, recommendedTop: 120 });
  const before = await reads(crowded, previousReadCandidatePool, windows, "background");
  const after = await reads(crowded, undefined, windows, "background");
  assert.deepEqual(after.texts, before.texts);
  assert.deepEqual(after.cardCalls.flatMap(call => call.ids), before.cardCalls.flatMap(call => call.ids));

  const small = fixture({ size: 37, seed: 3 });
  assert.deepEqual((await reads(small, undefined, [{}, { offset: 5, limit: 10 }])).texts, (await reads(small, previousReadCandidatePool, [{}, { offset: 5, limit: 10 }])).texts);

  // Exactly one full first page: the reader looks once more and finds nothing.
  const exact = fixture({ size: 100, seed: 5 });
  assert.deepEqual((await reads(exact, undefined, [{ limit: 40 }])).texts, (await reads(exact, previousReadCandidatePool, [{ limit: 40 }])).texts);

  const empty = fixture({ size: 0, seed: 1 });
  const none = await reads(empty, undefined, [{}]);
  assert.equal(none.texts[0], (await reads(empty, previousReadCandidatePool, [{}])).texts[0]);
  assert.match(none.texts[0], /No options evaluated for this matching yet\./);
  assert.equal(none.cardCalls.length, 0);
});

test("a pool that grew after it was counted is still read to its end", async () => {
  const { readCandidatePool } = await candidates;
  const tables = fixture({ size: 1_150, seed: 13 });
  const fake = new PostgrestFake(structuredClone(tables));
  // The count answers 900 though 1,150 options exist (rows written between the count and the pages).
  const from = fake.from.bind(fake);
  fake.from = (table: string) => {
    const request = from(table);
    if (table !== "talent_matching_candidates") return request;
    const select = request.select.bind(request);
    request.select = ((columns: string, options?: { count?: string; head?: boolean }) => {
      const query = select(columns, options);
      if (!options?.head) return query;
      const then = query.then.bind(query);
      query.then = ((resolve: any, reject: any) => then((result: any) => resolve({ ...result, count: 900 }), reject)) as typeof query.then;
      return query;
    }) as typeof request.select;
    return request;
  };
  const read = await readCandidatePool(fake.asClient(), { userId: USER, matchingId: MATCHING, timeZone: "Asia/Seoul" });
  const reference = await previousReadCandidatePool(new PostgrestFake(structuredClone(tables)).asClient(), { userId: USER, matchingId: MATCHING, timeZone: "Asia/Seoul" });
  assert.equal(read.total, 1_150);
  // Each option also says which it is (ref), for readers that add to its line; the lines are the previous reader's.
  assert.deepEqual(read.options.map(({ ref: _ref, ...option }) => option), reference.options);
  assert.ok(read.options.every(option => option.ref && Number.isFinite(option.ref.number)));
});
