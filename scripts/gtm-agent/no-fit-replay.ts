/**
 * '맞는 공고 없음' replay (GTM #5, 12/2): LinkedIn post and layoff people the agent ended as no_fit (signal in the last
 * 30 days), picked and graded again twice per person:
 *   BEFORE: as before 12/2 (no LinkedIn profile before the pick; only 잘 맞음 postings are mailed);
 *   AFTER:  the profile read first (treg, about $0.001: linkedinProfile.server.ts, the agent's own Idempotency-Key, so
 *           the agent's read of the same person within 24 hours costs nothing), its text in the profile and its place
 *           when theirs is empty; then the same grading counted two ways: 잘 맞음 only, and with 정보 부족 애매
 *           (review.ts postingsToMail factsUnsure, what the agent now does).
 * It answers "how many of these would get a mail now", before the requeue SQL (requeue-no-fit-linkedin-2026-12-02.sql).
 *
 * NOTHING is written or sent (the guard of match-location-replay.ts, plus treg's profile read as the one other paid
 * call): model calls run with previewUsage, the pick with DRY_RUN_SOURCES, people are read in a read-only transaction.
 * The output (results.json, report.md, run.log) holds real names and postings: keep it on the machine.
 *
 * Run (from a worktree at this commit, the main checkout's .env.local, which needs TREG_API_KEY too):
 *   GTM_REPLAY_ENV_FILE=<main checkout>/.env.local GTM_REPLAY_OUT_DIR=<out dir> \
 *     npx tsx --tsconfig scripts/tsconfig.json scripts/gtm-agent/no-fit-replay.ts [<person id> …]
 * Without ids: the newest GTM_REPLAY_LIMIT (default 40) such people. Options (env): GTM_REPLAY_PARALLEL (default 3),
 * GTM_REPLAY_MAX_USD (no new person after the spend reaches it, default 6; about $0.02-0.05 a person),
 * GTM_REPLAY_SELFTEST=1 (only the guard self-test).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const envFile = process.env.GTM_REPLAY_ENV_FILE || ".env.local";
if (existsSync(envFile)) process.loadEnvFile(envFile);
const OUT = process.env.GTM_REPLAY_OUT_DIR || `./output/no-fit-replay/${new Date().toISOString().replace(/[:.]/g, "-")}`;
mkdirSync(OUT, { recursive: true });
const PARALLEL = Math.max(1, Number(process.env.GTM_REPLAY_PARALLEL || 3));
const MAX_USD = Number(process.env.GTM_REPLAY_MAX_USD || 6);
const LIMIT = Math.max(1, Math.min(300, Number(process.env.GTM_REPLAY_LIMIT || 40)));

function log(...parts: unknown[]) {
  const line = `[${new Date().toISOString()}] ${parts.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ")}`;
  console.log(line);
  appendFileSync(`${OUT}/run.log`, `${line}\n`);
}

// ---------------------------------------------------------------- write guard (before any module is loaded)
const READ_RPCS = new Set(["search_external_roles_v2", "search_external_roles_filter_first", "set_timeout_and_execute_raw_sql"]);
const WRITE_OK_HOSTS = new Set(["api.openai.com", "openrouter.ai", "api.anthropic.com"]);
/** The one paid read this replay makes besides the models: treg's LinkedIn profile (POST, nothing written). */
const PROFILE_CALL = "treg.to/call/treg.linkedin.user.profile";
const REFUSED_HOSTS = /(^|\.)(resend\.com|slack\.com|gmail\.googleapis\.com|oauth2\.googleapis\.com)$/i;
const blockedCalls: Array<{ at: string; method: string; target: string }> = [];
const realFetch = globalThis.fetch.bind(globalThis);
let guardCalls = 0;

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  guardCalls += 1;
  const url = new URL(requestUrl(input));
  const method = String(init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
  const target = `${url.hostname}${url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id")}`;
  const block = (status: number, body: string | null) => {
    blockedCalls.push({ at: new Date().toISOString(), method, target });
    return new Response(body, { status, headers: body ? { "content-type": "application/json" } : {} });
  };
  if (REFUSED_HOSTS.test(url.hostname)) {
    blockedCalls.push({ at: new Date().toISOString(), method, target });
    throw new Error(`no-fit-replay: ${url.hostname} is blocked`);
  }
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return realFetch(input, init);
  if (WRITE_OK_HOSTS.has(url.hostname.toLowerCase())) return realFetch(input, init);
  if (`${url.hostname}${url.pathname}` === PROFILE_CALL) return realFetch(input, init);
  const rpc = /\/rest\/v1\/rpc\/([^/?]+)/.exec(url.pathname)?.[1] ?? null;
  if (rpc && READ_RPCS.has(rpc)) {
    if (rpc === "set_timeout_and_execute_raw_sql") {
      let sqlText = "";
      try { sqlText = String(JSON.parse(String(init?.body ?? "{}")).sql_query ?? ""); } catch { sqlText = ""; }
      if (!/^\s*(select|with)\b/i.test(sqlText) || /\b(insert|update|delete|truncate|alter|drop|create|grant)\b/i.test(sqlText.replace(/'[^']*'/g, ""))) {
        return block(400, JSON.stringify({ message: "no-fit-replay: raw sql is not a read", code: "GTM5" }));
      }
    }
    return realFetch(input, init);
  }
  // A table write: answered as done (nothing leaves this process). Any other RPC or host: refused.
  return rpc || !url.pathname.includes("/rest/v1/")
    ? block(400, JSON.stringify({ message: "no-fit-replay: write blocked", code: "GTM5" }))
    : block(201, null);
}) as typeof fetch;

/** A table insert on both admin clients and a write RPC must be answered by the guard; otherwise nothing runs. */
async function selftest(): Promise<boolean> {
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { getSupabaseAdmin } = await import("@/lib/server/candidateAccess");
  type Client = {
    from: (t: string) => { insert: (v: unknown) => Promise<{ error: { code?: string } | null; status: number }> };
    rpc: (n: string, a: unknown) => Promise<{ error: { code?: string } | null }>;
  };
  const before = guardCalls;
  const insert = await (getTalentSupabaseAdmin() as unknown as Client).from("llm_logs").insert({ source: "gtm_no_fit_replay_selftest" });
  const rpc = await (getTalentSupabaseAdmin() as unknown as Client).rpc("save_external_fit_v2", {});
  const other = await (getSupabaseAdmin() as unknown as Client).from("gtm_agent_people").insert({});
  const passed = guardCalls - before === 3 && blockedCalls.length === 3 && insert.status === 201 && !insert.error
    && rpc.error?.code === "GTM5" && other.status === 201 && !other.error;
  log("selftest", { passed, guardCalls: guardCalls - before, insertStatus: insert.status, rpcError: rpc.error, otherStatus: other.status, blockedCalls });
  blockedCalls.length = 0;
  return passed;
}

// ---------------------------------------------------------------- the replay

type PostingLine = { company: string; title: string; location: string | null; grade?: string | null; doubt?: string | null };
type Outcome = "mail" | "no_fit" | "not_job_seeking" | "grader_failed" | "error";
type Side = { outcome: Outcome; reason: string; picked: PostingLine[]; mailed: PostingLine[]; costUsd: number; error?: string };
type PersonResult = {
  id: string; name: string | null; method: string; location: string | null; profileLocation: string | null; profileRead: boolean;
  before: Side | null; afterStrict: Side | null; afterLenient: Side | null; skipped?: string;
};

function ids(): string[] {
  const fromFile = process.env.GTM_REPLAY_IDS_FILE ? readFileSync(process.env.GTM_REPLAY_IDS_FILE, "utf8").split(/\s+/) : [];
  const all = [...process.argv.slice(2), ...fromFile].map((id) => id.trim()).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  return [...new Set(all)];
}

async function main() {
  if (!(await selftest())) {
    log("SELFTEST FAILED: the write guard did not catch the test writes. Nothing else runs.");
    process.exit(2);
  }
  if (process.env.GTM_REPLAY_SELFTEST) return;
  let list = ids();
  if (!list.length) {
    const { gtmRead } = await import("@/lib/gtmPlays/db.server");
    const rows = await gtmRead((sql) => sql<Array<{ id: string }>>`
      select id from public.gtm_agent_people
      where status = 'no_fit' and source = 'linkedin' and method in ('signal_post', 'layoff_company')
        and coalesce(intent, 'job') = 'job' and giver_kind is null and not is_test
        and signal_at > now() - interval '30 days'
      order by signal_at desc limit ${LIMIT}
    `);
    list = rows.map((row) => row.id);
  }
  if (!list.length) {
    log("nobody to replay");
    return;
  }
  const { withLlmUsageContext } = await import("@/lib/llm/usageContext");
  const preview: Parameters<typeof withLlmUsageContext>[0]["previewUsage"] = [];
  await withLlmUsageContext({ requestId: `gtm-no-fit-replay-${randomUUID()}`, previewUsage: preview }, () => replay(list));
  log("done", { modelCallsPreviewed: preview?.length ?? 0, blockedCalls });
}

async function replay(list: string[]) {
  const { readAgentPerson } = await import("@/lib/gtmPlays/agent/store.server");
  const { pickAgentPostings, DRY_RUN_SOURCES } = await import("@/lib/gtmPlays/agent/match.server");
  const { MAX_FITS, MIN_FITS } = await import("@/lib/gtmPlays/agent/match");
  const { reviewAgentPostings } = await import("@/lib/gtmPlays/agent/review.server");
  const { withReviews, postingsToMail } = await import("@/lib/gtmPlays/agent/review");
  const { applicantListCompany } = await import("@/lib/gtmPlays/agent/applicantList");
  const { readLinkedinProfile } = await import("@/lib/gtmPlays/agent/linkedinProfile.server");
  const { isInferredLocation, withLinkedinProfileText } = await import("@/lib/gtmPlays/agent/linkedinProfile");
  const { vendorProfileUrl } = await import("@/lib/gtmPlays/agent/vendorEmail");
  const { vendorToken } = await import("@/lib/gtmPlays/agent/vendorEmail.server");
  type AgentPerson = import("@/lib/gtmPlays/agent/types").AgentPerson;
  type AgentPosting = import("@/lib/gtmPlays/agent/types").AgentPosting;
  const token = vendorToken();
  if (!token) throw new Error("TREG_API_KEY (or TREG_TOKEN) is missing: the AFTER side reads the profile through treg");

  const line = (posting: AgentPosting): PostingLine => ({
    company: posting.companyName, title: posting.title, location: posting.location ?? null,
    grade: posting.review?.grade ?? null, doubt: posting.review?.doubt ?? null,
  });
  let spent = 0;

  // One pick and grading as run.server.ts pickPostings runs it, counted with and without 정보 부족 애매.
  const pickAndGrade = async (person: AgentPerson): Promise<{ strict: Side; lenient: Side }> => {
    let costUsd = 0;
    const both = (side: Side) => ({ strict: side, lenient: side });
    try {
      const excludeCompanyNames = [person.currentCompany, applicantListCompany(person.source)].filter((name): name is string => Boolean(name));
      const match = await pickAgentPostings(person, { excludeCompanyNames }, DRY_RUN_SOURCES);
      costUsd += match.costUsd;
      const picked = match.postings.map(line);
      if (match.notJobSeeking) return both({ outcome: "not_job_seeking", reason: match.reason, picked, mailed: [], costUsd });
      if (match.postings.length < MIN_FITS) return both({ outcome: "no_fit", reason: match.reason, picked, mailed: [], costUsd });
      const review = await reviewAgentPostings({ person, postings: match.postings, texts: match.postingTexts });
      costUsd += review.costUsd;
      if (review.failed) return both({ outcome: "grader_failed", reason: review.failed, picked, mailed: [], costUsd });
      const graded = withReviews(match.postings, review.reviews);
      const gradedLines = graded.map(line);
      const side = (factsUnsure: boolean): Side => {
        const { kept } = postingsToMail(graded, MAX_FITS, { factsUnsure });
        return kept.length < MIN_FITS
          ? { outcome: "no_fit", reason: "grader kept no posting", picked: gradedLines, mailed: [], costUsd }
          : { outcome: "mail", reason: match.reason, picked: gradedLines, mailed: kept.map(line), costUsd };
      };
      return { strict: side(false), lenient: side(true) };
    } catch (error) {
      return both({ outcome: "error", reason: "", picked: [], mailed: [], costUsd, error: error instanceof Error ? error.message : String(error) });
    }
  };

  const results: PersonResult[] = [];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const id = list[next++];
      const empty = { name: null, method: "", location: null, profileLocation: null, profileRead: false, before: null, afterStrict: null, afterLenient: null };
      if (spent >= MAX_USD) {
        results.push({ id, ...empty, skipped: `spend reached $${MAX_USD}` });
        continue;
      }
      const person = await readAgentPerson(id);
      if (!person) {
        results.push({ id, ...empty, skipped: "no such person" });
        continue;
      }
      log("person start", { id, method: person.method, location: person.location });
      const profileUrl = vendorProfileUrl(person);
      const read = profileUrl ? await readLinkedinProfile(profileUrl, token, person.id) : null;
      const placeEmpty = !person.location?.trim() || isInferredLocation(person.location);
      const after: AgentPerson = {
        ...person,
        ...(read?.text ? { profileText: withLinkedinProfileText(person.profileText, read.text) } : {}),
        ...(read?.location && placeEmpty ? { location: read.location } : {}),
      };
      const [before, now] = await Promise.all([pickAndGrade(person), pickAndGrade(after)]);
      const usd = before.strict.costUsd + now.strict.costUsd + (read?.costUsd ?? 0);
      spent += usd;
      results.push({
        id, name: person.name ?? null, method: person.method, location: person.location ?? null, profileLocation: read?.location ?? null,
        profileRead: Boolean(read?.text), before: before.strict, afterStrict: now.strict, afterLenient: now.lenient,
      });
      log("person done", {
        id, before: before.strict.outcome, afterStrict: now.strict.outcome, afterLenient: now.lenient.outcome,
        usd: Number(usd.toFixed(4)), spent: Number(spent.toFixed(4)),
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, worker));

  const order = new Map(list.map((id, index) => [id, index]));
  results.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
  writeFileSync(`${OUT}/report.md`, report(results, spent));
  log("written", { out: OUT, people: results.length, spentUsd: Number(spent.toFixed(4)) });
}

// ---------------------------------------------------------------- report

const cell = (text: string) => text.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
const postings = (lines: PostingLine[]) => lines.length
  ? lines.map((posting) => `${posting.company} · ${posting.title}${posting.location ? ` (${posting.location})` : ""}${posting.grade ? ` [${posting.grade}${posting.doubt ? `/${posting.doubt}` : ""}]` : ""}`).join("<br>")
  : "—";
const sideCell = (side: Side | null) => {
  if (!side) return "—";
  if (side.outcome === "mail") return `**mail**<br>${postings(side.mailed)}`;
  return `**${side.outcome}** ${cell(side.error ?? side.reason)}`;
};

function report(results: PersonResult[], spent: number): string {
  const ran = results.filter((result) => result.before && result.afterLenient);
  const count = (pick: (result: PersonResult) => boolean) => ran.filter(pick).length;
  const mails = (side: keyof Pick<PersonResult, "before" | "afterStrict" | "afterLenient">) => count((result) => result[side]?.outcome === "mail");
  const lines = [
    "# '맞는 공고 없음' replay (pick + grader, nothing written or sent)",
    "",
    `People: ${results.length} (ran ${ran.length}) · spend $${spent.toFixed(2)} · profile read ${count((result) => result.profileRead)} · place filled from the profile ${count((result) => !result.location?.trim() && Boolean(result.profileLocation))}`,
    "",
    `- BEFORE (no profile, 잘 맞음 only) gets a mail: ${mails("before")}`,
    `- AFTER, profile, 잘 맞음 only: ${mails("afterStrict")}`,
    `- AFTER, profile, with 정보 부족 애매 (what the agent now does): ${mails("afterLenient")}`,
    `- of those, mailed only through 정보 부족 애매: ${count((result) => result.afterLenient?.outcome === "mail" && result.afterStrict?.outcome !== "mail")}`,
    "",
    "| Person | Method | Place (profile) | Picked AFTER (grade/doubt) | BEFORE | AFTER 잘 맞음 | AFTER + 애매 | $ |",
    "|---|---|---|---|---|---|---|---|",
    ...results.map((result) => [
      `${cell(result.name ?? "")} \`${result.id.slice(0, 8)}\``,
      result.method,
      `${cell(result.location ?? "—")}${result.profileLocation ? ` (${cell(result.profileLocation)})` : ""}`,
      result.skipped ? `skipped: ${result.skipped}` : postings(result.afterLenient?.picked ?? []),
      sideCell(result.before), sideCell(result.afterStrict), sideCell(result.afterLenient),
      ((result.before?.costUsd ?? 0) + (result.afterStrict?.costUsd ?? 0)).toFixed(3),
    ].join(" | ")).map((row) => `| ${row} |`),
    "",
    "Read the AFTER + 애매 mails by hand: is each posting one this person could fairly be sent, with what Harper knows?",
    "",
  ];
  return lines.join("\n");
}

main().catch((error) => {
  log("FAILED", error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});
