import { z } from "zod";
import { formatLlmDateTime, formatLlmElapsed } from "@/lib/llm/promptDateTime";
import { runWebSearch, type WebSearchResult } from "@/lib/tools/webSearch";
import { normalizeOpenUrl } from "@/lib/tools/documentCache";
import { runDetached } from "@/lib/server/runDetached";
import {
  databaseError,
  fingerprint,
  requestUuid,
  resourceDb,
  resourceRefSchema,
  type ResourceContext,
} from "../resources/types";

/**
 * Hiring signals: dated public sources saying a company is, or is not, hiring
 * people (a team being built, an office or market entry, funding with hiring
 * plans, a freeze, layoffs). Each check that finds some is one shared
 * company_datas record on the company's workspace: one text over the sources it
 * kept, dated by the latest, read by every Career user. Records written before
 * 2026-11-30 hold one source each. Nothing learned from a user's mail or
 * conversation is written here.
 * (docs/career-agent-harness-ko.md 4.3, 4.4; docs/career-opportunity-signals-design-ko.md 4.2)
 */
export { HIRING_SIGNAL_LABEL } from "./labels";
import { HIRING_SIGNAL_LABEL } from "./labels";
/** A company is looked at again once its last check is this old. A starting value (harness 4.4). */
export const SIGNAL_RECHECK_DAYS = 21;
/** The first check of a company reaches back this far; later checks start one recheck period before the last one. */
export const SIGNAL_FIRST_LOOKBACK_DAYS = 180;
/** Signals shown with a company's facts: the latest ones and the count of the rest. All of them, with sources,
 * are read as the company's "hiring signal" topic. */
export const SIGNALS_SHOWN_WITH_FACTS = 3;
/** The structured answer holds one sentence per kept result plus reasoning. The Anthropic fallback
 * would otherwise use its small default. */
const SIGNAL_EXTRACTION_MAX_OUTPUT_TOKENS = 8_000;
const DAY_MS = 86_400_000;

const signalsSchema = z.object({
  requestedId: z.string(),
  companyRef: resourceRefSchema,
  name: z.string().nullish(),
  website: z.string().nullish(),
  linkedinUrl: z.string().nullish(),
  checkedAt: z.string().nullish(),
  total: z.coerce.number(),
  items: z.array(z.object({
    dataRef: resourceRefSchema,
    date: z.string().nullish(),
    content: z.string(),
    url: z.string().nullish(),
  })),
});
export type CompanySignals = {
  /** The workspace that holds the company's shared research. */
  companyId: string;
  name: string;
  website: string | null;
  linkedinUrl: string | null;
  checkedAt: string | null;
  total: number;
  items: { date: string | null; content: string; url: string | null }[];
};

/** Companies per signal read. The database answers each company on its own; hundreds read as parts at the
 * same time take about a third of one read (2026-11-30: 349 companies 0.78 s, 0.27 s in parts of 50). */
const SIGNAL_PART = 50;

/** Each requested company's signal record: when it was last checked, how many signals, the latest few. */
export async function readCompanySignals(admin: ResourceContext["admin"], workspaceIds: readonly string[],
  limit = SIGNALS_SHOWN_WITH_FACTS, signal?: AbortSignal) {
  const result = new Map<string, CompanySignals>();
  const ids = [...new Set(workspaceIds.filter(Boolean))];
  if (!ids.length) return result;
  const parts: string[][] = [];
  for (let i = 0; i < ids.length; i += SIGNAL_PART) parts.push(ids.slice(i, i + SIGNAL_PART));
  const rows = await Promise.all(parts.map(async part => {
    const request = resourceDb(admin).rpc("career_company_signals_v1", { p_workspaces: part, p_limit: limit }) as unknown as
      PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> & { abortSignal?: (signal: AbortSignal) => unknown };
    const response = await (signal && typeof request.abortSignal === "function"
      ? request.abortSignal(signal) as typeof request : request);
    databaseError(response.error);
    return z.array(signalsSchema).parse(response.data ?? []);
  }));
  for (const row of rows.flat()) {
    result.set(row.requestedId, {
      companyId: row.companyRef.id, name: row.name ?? "", website: row.website ?? null,
      linkedinUrl: row.linkedinUrl ?? null, checkedAt: row.checkedAt ?? null, total: row.total,
      items: row.items.map(item => ({ date: item.date ?? null, content: item.content, url: item.url ?? null })),
    });
  }
  return result;
}

/** Never checked, or last checked longer ago than the recheck period. Unknown counts as due. */
export function signalsDue(signals: Pick<CompanySignals, "checkedAt"> | undefined, now = Date.now()) {
  const checked = signals?.checkedAt ? Date.parse(signals.checkedAt) : NaN;
  return !(checked >= now - SIGNAL_RECHECK_DAYS * DAY_MS);
}

const day = (value: string) => formatLlmDateTime(value).slice(0, 10);
const site = (url: string | null) => {
  try { return url ? new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "") : ""; }
  catch { return ""; }
};

/** One line: each signal with its date and source site, latest first, and when the company was last checked.
 * The evaluator's line keeps absolute dates only, since it is part of its input fingerprint. The agent's line
 * (`now` given) adds how long ago each signal was, so the agent does not work out the year itself. */
export function formatCompanySignals(signals: CompanySignals | undefined, options: { now?: Date } = {}) {
  if (!signals || (!signals.checkedAt && !signals.total)) return "";
  const asOf = signals.checkedAt ? ` as of ${day(signals.checkedAt)}` : "";
  if (!signals.total) return `no public hiring signal found${asOf}`;
  const earlier = signals.total - signals.items.length;
  const dated = (date: string) => {
    const ago = options.now ? formatLlmElapsed(date, options.now) : "";
    return ago ? `${day(date)} (${ago})` : day(date);
  };
  return `hiring signals${asOf}: ` + [
    ...signals.items.map(item => {
      const content = item.content.replace(/\s+/g, " ").trim(), source = site(item.url);
      // A check's text names its sources itself; a single-source record gets its site here.
      const named = source && content.toLowerCase().includes(source.toLowerCase());
      return [item.date ? dated(item.date) : "undated", content, source && !named ? `(${source})` : ""].filter(Boolean).join(" ");
    }),
    ...(earlier > 0 ? [`+${earlier} earlier`] : []),
  ].join("; ");
}

// ── Checking a company ────────────────────────────────────────────────────────

/** One news search per company. */
const SIGNAL_SEARCH_TERMS = "채용 팀 확장 지사 투자 구조조정 hiring team expansion new office funding layoffs";

export type SignalSource = { number: number; title: string; url: string; publishedDate?: string; highlights: string[] };
/** What one check found: one text over the results it kept, dated by the latest of them. */
export type FoundSignals = { date: string; text: string; results: number[] };
export type SignalExtractor = (input: { company: { name: string; website: string | null; linkedinUrl: string | null };
  sources: SignalSource[]; signal?: AbortSignal }) => Promise<FoundSignals | null>;

const EXTRACTION_INSTRUCTION = [
  "You read web search results about one company and write what they say about its hiring.",
  "A hiring signal is a dated public source saying this company is, or is not, hiring people: for example a team being built or grown, a new office or market entry with hiring, funding with hiring plans, a hiring freeze, or layoffs.",
  "Harper saves your text as one shared record of this check and shows it with its date to every job seeker who considers this company, so it states only what the kept results say about this company.",
  "Leave out results about another organization, results that say nothing about this company's hiring, and results whose publication date you cannot tell.",
  "Give the numbers of the results you kept, the publication date of the latest of them (YYYY-MM-DD: the date listed with the result, otherwise a date the text gives for the post or article), and one text in English: each development with its date and its source site's domain, latest first, a development several results report stated once. When you keep no result, give no numbers and an empty text.",
].join("\n");
const EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    results: { type: "array", items: { type: "integer" } },
    latest_date: { type: "string" },
    text: { type: "string" },
  },
  required: ["results", "latest_date", "text"],
  additionalProperties: false,
};

export function formatSignalSources(company: { name: string; website: string | null; linkedinUrl: string | null }, sources: SignalSource[]) {
  return [
    `Company: ${[company.name, company.website, company.linkedinUrl].filter(Boolean).join(" · ")}`,
    ...sources.map(source => [
      `[${source.number}] ${source.publishedDate ? `published ${day(source.publishedDate)}` : "publication date not given"} · ${source.title}`,
      source.url,
      ...source.highlights.map(text => text.replace(/\s+/g, " ").trim()).filter(Boolean),
    ].join("\n")),
  ].join("\n\n");
}

/** The check's text with the listed results it rests on and a calendar date that is not after today. The date
 * orders a company's signals for every reader, so a malformed or future one would show as its latest. */
export function parseFoundSignals(value: unknown, sources: number, now = Date.now()): FoundSignals | null {
  const parsed = z.object({ results: z.array(z.number().int()), latest_date: z.string(), text: z.string() }).safeParse(value);
  if (!parsed.success) return null;
  const results = [...new Set(parsed.data.results.filter(result => result >= 1 && result <= sources))];
  const date = parsed.data.latest_date.trim();
  const time = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  const valid = Number.isFinite(time) && new Date(time).toISOString().startsWith(date) && time <= now + DAY_MS;
  // The saved record starts with its date; a text that opens with the same date says it once.
  const text = parsed.data.text.replace(/\s+/g, " ").trim().replace(new RegExp(`^${date}\\s*[—–:-]?\\s*`), "");
  return valid && text && results.length ? { date, text, results } : null;
}

const extractWithModel: SignalExtractor = async ({ company, sources, signal }) => {
  const { createChatCompletionWithFallback } = await import("@/lib/llm/llm");
  const { CLAUDE_MODEL, GPT_6_LUNA_MODEL } = await import("@/lib/llm/modelConfig");
  const { response } = await createChatCompletionWithFallback({
    model: GPT_6_LUNA_MODEL,
    fallbackModel: CLAUDE_MODEL,
    openAIResponses: { reasoningEffort: "low" },
    buildRequest: () => ({
      max_tokens: SIGNAL_EXTRACTION_MAX_OUTPUT_TOKENS,
      messages: [
        { role: "system", content: EXTRACTION_INSTRUCTION },
        { role: "user", content: formatSignalSources(company, sources) },
      ],
    }),
    structuredOutput: { name: "hiring_signals", schema: EXTRACTION_SCHEMA },
    debugLabel: "career/company-hiring-signals",
    signal,
  });
  const content = response?.choices?.[0]?.message?.content;
  const text = typeof content === "string" ? content
    : Array.isArray(content) ? content.map((part: { text?: string }) => part?.text ?? "").join("") : "";
  return parseFoundSignals(JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")), sources.length);
};

export type SignalCheckOptions = {
  signal?: AbortSignal;
  search?: typeof runWebSearch;
  extract?: SignalExtractor;
  now?: () => number;
};
export type SignalCheckResult = {
  status: "checked" | "current" | "waited" | "failed" | "unavailable";
  /** After a check: the company's signals as readers see them once the check is saved. */
  signals?: CompanySignals;
  /** After a check: saving its record and its date, which the check does not wait for. */
  saving?: Promise<void>;
};

async function waitForLease(db: ReturnType<typeof resourceDb>, key: string, signal?: AbortSignal) {
  for (;;) {
    signal?.throwIfAborted();
    const pending = await db.from("career_company_summary_leases").select("expires_at").eq("company_key", key).maybeSingle();
    databaseError(pending.error);
    if (!pending.data || Date.parse(pending.data.expires_at) <= Date.now()) return;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
}

/** Pages a company's hiring signals already rest on, so a check reads only pages it has not seen. */
async function recordedSourceUrls(db: ReturnType<typeof resourceDb>, companyId: string) {
  const rows = await db.from("company_datas").select("source_refs").eq("company_workspace_id", companyId).eq("label", HIRING_SIGNAL_LABEL);
  databaseError(rows.error);
  const ids = [...new Set(((rows.data ?? []) as { source_refs: unknown }[]).flatMap(row => Array.isArray(row.source_refs)
    ? (row.source_refs as { kind?: string; id?: string }[]).flatMap(ref => ref?.kind === "observation" && ref.id ? [ref.id] : []) : []))];
  if (!ids.length) return new Set<string>();
  const observed = await db.from("career_public_observations").select("source_url").in("id", ids);
  databaseError(observed.error);
  return new Set(((observed.data ?? []) as { source_url: string | null }[])
    .flatMap(row => row.source_url ? [normalizeOpenUrl(row.source_url)] : []));
}

/**
 * Looks for a company's hiring signals on the web when its last check is older
 * than the recheck period and answers with what it found right away. The record
 * of the check (one text over the pages it kept) and its date are saved after,
 * holding the company's lease until then, so a check that finds nothing is a
 * fact too. One request at a time per company: another request's check is
 * waited for instead of repeated.
 */
export async function checkCompanySignals(context: ResourceContext, workspaceId: string,
  options: SignalCheckOptions = {}): Promise<SignalCheckResult> {
  const { signal, search = runWebSearch, extract = extractWithModel, now = Date.now } = options;
  const db = resourceDb(context.admin);
  const readState = async () => (await readCompanySignals(context.admin, [workspaceId])).get(workspaceId);
  const before = await readState();
  if (!before) return { status: "unavailable" };
  if (!signalsDue(before, now())) return { status: "current" };
  const key = `${HIRING_SIGNAL_LABEL}:company_workspace:${before.companyId}`, owner = crypto.randomUUID();
  const lease = await db.rpc("career_claim_company_summary_v1", { p_key: key, p_owner: owner });
  databaseError(lease.error);
  if (!lease.data) {
    await waitForLease(db, key, signal);
    return { status: "waited" };
  }
  let home = before.companyId;
  const release = async (checked: boolean) => {
    const finish = await db.rpc("career_finish_company_signals_v1", {
      p_key: key, p_owner: owner, p_workspace: home, p_checked: checked,
    });
    databaseError(finish.error);
  };
  let found: FoundSignals | null, kept: (WebSearchResult & { resourceRef: NonNullable<WebSearchResult["resourceRef"]> })[];
  let state: CompanySignals;
  try {
    // Another request may have finished this company between the first read and the lease.
    const current = await readState();
    if (!current || !signalsDue(current, now())) { await release(false); return { status: "current" }; }
    state = current;
    home = state.companyId;
    signal?.throwIfAborted();
    const lastChecked = state.checkedAt ? Date.parse(state.checkedAt) : NaN;
    const since = new Date(Math.max(now() - SIGNAL_FIRST_LOOKBACK_DAYS * DAY_MS,
      Number.isFinite(lastChecked) ? lastChecked - SIGNAL_RECHECK_DAYS * DAY_MS : -Infinity)).toISOString().slice(0, 10);
    const name = state.name || before.name;
    const domain = site(state.website);
    const [searched, recorded] = await Promise.allSettled([
      search({
        admin: context.admin, query: [name, domain, SIGNAL_SEARCH_TERMS].filter(Boolean).join(" "),
        options: { category: "news", startPublishedDate: since }, logging: { attribution: { source: "career/company-hiring-signals" } },
      }),
      recordedSourceUrls(db, home),
    ]);
    if (searched.status === "rejected") {
      signal?.throwIfAborted();
      await release(false);
      return { status: "failed" };
    }
    if (recorded.status === "rejected") throw recorded.reason;
    signal?.throwIfAborted();
    // Only captured public pages can support a shared record.
    const fresh = [...new Map(searched.value.results
      .filter((hit): hit is WebSearchResult & { resourceRef: NonNullable<WebSearchResult["resourceRef"]> } => Boolean(hit.resourceRef?.revision))
      .map(hit => [normalizeOpenUrl(hit.url), hit] as const)).entries()]
      .filter(([url]) => !recorded.value.has(url)).map(([, hit]) => hit);
    found = fresh.length ? await extract({
      company: { name, website: state.website, linkedinUrl: state.linkedinUrl },
      sources: fresh.map((hit, index) => ({ number: index + 1, title: hit.title, url: hit.url,
        publishedDate: hit.publishedDate, highlights: hit.highlights })),
      signal,
    }) : null;
    kept = found ? found.results.flatMap(result => fresh[result - 1] ? [fresh[result - 1]] : []) : [];
  } catch (error) {
    await release(false).catch(() => undefined);
    throw error;
  }
  const checkedAt = new Date(now()).toISOString();
  const item = found && kept.length ? { date: found.date, content: found.text, url: kept[0].url } : null;
  const signals: CompanySignals = item ? {
    ...state, checkedAt, total: state.total + 1,
    items: [item, ...state.items].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, SIGNALS_SHOWN_WITH_FACTS),
  } : { ...state, checkedAt };
  const saving = (async () => {
    let saved = true;
    try {
      if (item) {
        const write = await db.rpc("career_write_company_datum_v1", {
          p_target: { kind: "company_workspace", id: home }, p_label: HIRING_SIGNAL_LABEL,
          p_content: `${item.date} — ${item.content}`,
          p_source_refs: kept.map(hit => ({ kind: "observation", id: hit.resourceRef.revision })),
          p_data_ref: null,
          p_request_id: requestUuid(fingerprint([HIRING_SIGNAL_LABEL, home, ...kept.map(hit => normalizeOpenUrl(hit.url)).sort()])),
        });
        // A source withdrawn since it was captured supports no record; the check is left due.
        saved = !write.error && ["saved", "unchanged"].includes((write.data as { status?: string } | null)?.status ?? "");
      }
    } finally {
      await release(saved);
    }
  })();
  runDetached("company hiring signals", () => saving);
  return { status: "checked", signals, saving };
}
