import "server-only";

import { randomUUID } from "node:crypto";
import { createCompanyRunUsage } from "@/lib/llm/runUsage";
import { withLlmUsageContext } from "@/lib/llm/usageContext";
import { getExaClient } from "@/lib/tools/exaClient";
import { gtmStructuredCall } from "../llm.server";
import {
  EXPLORE_SOURCE, JUDGE_BATCH_MAX, JUDGE_ESTIMATE_USD, PLAN_FAMILIES, JUDGE_SCHEMA, LAYOFF_NEWS_DAYS, LAYOFF_SCHEMA, MAX_QUERIES_PER_ROUND, PLAN_SCHEMA,
  concurrencyLimit, exaSearchCost, exploreExcludeDomains, goalSearchOf, isRegistrySource, judgeBatch, judgePrompt, judgedIntents,
  layoffCompanies, layoffPrompt, normalizeDomainList, normalizeSignalSource, planPrompt, plainPageText, rankSignalPeople, readPage,
  resultFitsStage, searchWindows, signalFoundNote, signalLogEntry, signalLogSample, signalMethod, signalSourceInfo, signalWindows,
  sortVerdicts, sourceOfUrl, sourceSearchCost, stageDomains, urlFingerprint, verdictCounts, wellFormedText, windowDates,
  type LayoffCompany, type LayoffEvent, type PlanFamily, type SignalGoal, type SignalHistoryRun, type SignalJudgement, type SignalLogEntry,
  type SignalMethod, type SignalPlan, type SignalQuery, type SignalSource, type SignalSourceInfo, type SignalStage, type SignalWindow,
  type SignalYield,
} from "./signals";
import type { AgentFoundAs, AgentIntent } from "./channels";
import type { DemandSummary } from "./demand";
import type { AgentGiverKind } from "./types";
import {
  FRESH_POST_MAX_USD, FRESH_POST_PAGE, freshPagingShape, freshPagingStop, freshPostCost, freshPostElements, freshPostSearchUrl,
  readFreshPostPaging, readFreshPosts,
} from "./freshPosts";
import { cleanSummary, storedPersonName } from "./profile";
import { normalizeSignalTuning, signalTuningVersion, type SignalTuning } from "./tuning";
import { TREG_CALL_URL, vendorToken } from "./vendorEmail.server";

/**
 * #5 사람 찾기 for one source (one site), or for the open web (source "explore": no include_domains, the default list,
 * news sites and blocked domains excluded): plan → search the source's own domains → judge every result → look at what
 * each query family yielded → revise (at most tuning.maxRounds), inside the budget (Exa and the model together). With
 * tuning.layoffSearch on, the part the day's split gives it (layoffBudgetUsd) goes to the layoff method: search news sites for recent layoffs,
 * then search the source for people from those companies who say they are looking. Returns the kept people (one per
 * person, those with a public contact first, then the newest signal), each with how it was found, and the plan
 * versions with their reasons.
 *
 * Aimed at the demand (demand.ts, Shaun 11/18): with `demand`, the plans split their queries over the role families
 * Harper has open postings for, and the judge also scores how likely 2 of them fit each seeker (matchScore); people
 * under tuning.minMatchScore are not kept. Each person keeps the query that found them and both scores.
 *
 * Windows (signals.ts signalWindows): one window of maxAgeDays since Shaun 11/18 (the "last 3 days first" window
 * kept almost nobody); the yields keep the window label so the revision sees what each searched. A
 * stage's first plan also reads what earlier runs of the source learned (`history`, from gtm_agent_runs.signal_log),
 * and the result carries this search's own log entry for the next runs.
 *
 * Only new people and new pages (the 11/17 search review: over half of the kept people were found again): pages an
 * earlier run judged (`knownUrls`, fingerprints) are skipped before the judge, people an earlier run found (`known`)
 * are not kept, and the yields count new people only. A round that keeps nobody ends the stage. The judge calls run a
 * few at a time (JUDGE_CONCURRENCY) while the next searches go on: one after another they took most of the time.
 *
 * Bounded (#5 review): with `deadlineAt` the search stops there, whatever step it is in, and returns what it kept so
 * far (stopped "deadline"; a step still running is counted at its estimate). An error part-way returns what was kept
 * too (stopped "error"). Each paid step's cost goes to `onSpend` as soon as it is known (the spend log), so a search
 * cut off later never loses it; `recordedUsd` is how much went there, costUsd the whole.
 *
 * The frame (runSignalSearch) is shared with the sources that do not use the web search (signals.hn.server.ts).
 *
 * Goal searches (signals.ts GOAL_SEARCHES, Shaun 11/23) run through the same frame under their own id
 * ("linkedin_coaching", "linkedin_event", "linkedin_hiring", "linkedin_fresh"): the place's domains, their own goal for the plans, and
 * for the company side its own judge question. The candidate judge also keeps the coaching and event askers whose
 * channel is on (`intents`) and, with `commenters`, the commenters under a post. People who help or hire are kept
 * apart (giverKind set: inserted already excluded, never mailed), not counted as kept, and given to the next plan as
 * rejected examples.
 *
 * 링크드인 최신 글 ("linkedin_fresh", Shaun 11/27) is the same loop with treg's LinkedIn post search in place of Exa
 * (freshPosts.ts): the last FRESH_POST_DAYS, newest first, the author's profile carried with each post. Since 12/2 it reads
 * the whole page (50 posts, judged JUDGE_BATCH_MAX at a time) and a day's run searches it in passes through the day
 * (run.server.ts, tickRules.ts STREAM_PASS_GAP_MS).
 */

/** People rounds after the news step. */
const LAYOFF_PEOPLE_ROUNDS = 2;
const LAYOFF_ARTICLES = 12;
const NEWS_TEXT_CHARS = 1_200;
/** Judge calls one search runs at once. */
export const JUDGE_CONCURRENCY = 3;
/**
 * … and a treg post search (12/2): it judges up to 50 posts a search in batches of JUDGE_BATCH_MAX inside one tick's
 * search time, so more calls go side by side.
 */
export const STREAM_JUDGE_CONCURRENCY = 6;

export type SignalPerson = {
  personKey: string;
  /** Where the person's page was found: a default-list id, else the page's registrable domain ("someone.dev"). */
  source: SignalSource;
  /** How they were found. */
  method: SignalMethod;
  /** The query family that found them (for layoff_company, the company), and the query itself. */
  group: string;
  query: string;
  name: string | null;
  headline: string | null;
  location: string | null;
  currentCompany: string | null;
  profileUrl: string | null;
  /** Only an address the person wrote on the page, near their name (checked against the page text: identifyPerson). */
  email: string | null;
  /** A link the person wrote on the page to their own site, GitHub, portfolio ... (checked against the page text). */
  contactUrl: string | null;
  signalText: string;
  signalUrl: string;
  signalAt: string | null;
  /** The page text the judge read (plain, at most PAGE_TEXT_CHARS): the excerpt part of profile_text (profile.ts). */
  pageText: string | null;
  /** The judge's 2-5 factual sentences about this person from the page (empty: none): the summary part of profile_text. */
  background: string | null;
  language: "ko" | "en";
  /** The judge's job-seeking score (0-100). */
  score: number;
  /** The judge's matchScore (0-100: how likely 2 of Harper's open postings fit them); null without the demand. */
  matchScore: number | null;
  /** The tuning version that found them (tuning.ts). */
  tuningVersion: string;
  /** What the search that found them aims at (a goal search's family; job for every place's own search). */
  aim: SignalGoal;
  /** Why they wrote, as the judge read it; null for a giver and a hiring post. */
  intent: AgentIntent | null;
  /** The page's author, or a commenter on it (a LinkedIn post's comments). */
  foundAs: AgentFoundAs;
  /** Someone who helps or hires (a hiring post kept by the company side: hiring_leader); null for a candidate. */
  giverKind: AgentGiverKind | null;
  /** A hiring_leader's opening: the role title(s) as the post writes them (at most 120 characters); null otherwise. */
  opening: string | null;
  /** The first timeline line (signals.ts signalFoundNote). */
  foundNote: string;
};

export type SignalSearchResult = {
  /** The search's id: a place, the open web, or a goal search ("linkedin_hiring"). */
  source: SignalSource;
  /**
   * The people found: the kept ones (at most maxPeople), then the givers (giverKind set, at most maxPeople), who are
   * inserted already excluded and are not the search's people (`givers` counts them).
   */
  people: SignalPerson[];
  /** Of people, the givers. */
  givers: number;
  costUsd: number;
  /** Of costUsd, what the layoff method spent (from its first step on; 0 without it). */
  layoffCostUsd: number;
  plans: SignalPlan[];
  yields: SignalYield[];
  /** The effective tuning and its version. */
  tuning: SignalTuning;
  tuningVersion: string;
  /** Companies the layoff method looked for (found here or passed in), to pass to the next source of the run. */
  layoffs: LayoffCompany[];
  /** Domains outside the default list where people were kept (most first): /ops #5 offers "기본 목록에 넣기". */
  newDomains: Array<{ domain: string; kept: number }>;
  /** What this search learned, for later runs' first plans (gtm_agent_runs.signal_log[source]). */
  log: SignalLogEntry;
  /** done: it ran its course; deadline: cut off at deadlineAt (partial); error: a step failed (partial, see error). */
  stopped: "done" | "deadline" | "error";
  error: string | null;
  /** How much of costUsd was already passed to onSpend. */
  recordedUsd: number;
  /** Search calls that failed (the search engine or the HN API): their yields say error, not "no results". */
  searchErrors: number;
  /** Targets the judge kept whom an earlier run had found (not kept again). */
  knownPeople: number;
  /** Pages an earlier run had judged (skipped before the judge). */
  knownUrls: number;
};

export type SignalSearchArgs = {
  /**
   * A source id ("explore" for the open web) or a goal search's id ("linkedin_hiring": signals.ts GOAL_SEARCHES);
   * earlier ids ("opentowork") are read as their source.
   */
  source: SignalSource | "opentowork";
  /** The most this search may spend: its part of the day's search budget (budget.ts, the agent's split). */
  budgetUsd: number;
  /**
   * Of budgetUsd, the part for LinkedIn's layoff method (its own option in the day's split; the rest is for the
   * signal rounds, which stop before it). 0 or missing: no layoff method.
   */
  layoffBudgetUsd?: number | null;
  maxPeople: number;
  /** Person keys earlier runs found (the last RECENT_MEMORY_DAYS; any of a person's keys): never kept again. */
  known: ReadonlySet<string>;
  /** Fingerprints (urlFingerprint) of pages earlier runs judged (the last RECENT_MEMORY_DAYS): not judged again. */
  knownUrls?: ReadonlySet<string> | null;
  now?: Date;
  /** The source's tuning from /ops #5; missing fields take the defaults. */
  tuning?: Partial<SignalTuning> | null;
  /** Layoff companies an earlier source found in this run: reused instead of searching the news again. */
  layoffs?: readonly LayoffCompany[] | null;
  /** Never searched or kept (settings-level, /ops #5). */
  blockedDomains?: readonly string[] | null;
  /** What earlier runs of this source learned (newest first): each stage's first plan reads it. */
  history?: readonly SignalHistoryRun[] | null;
  /** What Harper can propose now (demand.ts): the plans aim at it and the judge scores matchability against it. */
  demand?: DemandSummary | null;
  /** When the search must stop (ms since epoch): it returns what it kept by then. */
  deadlineAt?: number | null;
  /** Called with each paid step's cost as soon as it is known (the spend log). */
  onSpend?: ((usd: number) => Promise<void>) | null;
  /**
   * The intents the candidate judge keeps (channels.ts searchedIntents: job seeking always, career help and events
   * while their channel is on); missing: job seeking only, as before. A goal search keeps its own as well.
   */
  intents?: readonly AgentIntent[] | null;
  /** The comment channel is on: commenters under a post (a source with comments) are judged as their own people. */
  commenters?: boolean | null;
};

/** Thrown inside the search when deadlineAt is reached: the search returns what it kept. */
export class SearchCutOff extends Error {}

/** A page to judge, as a search returned it; `author`: whose post it is as the search gave it (treg's post search), see signals.ts identifyPerson. */
export type JudgeInput = { url: string; title?: string | null; text?: string | null; publishedDate?: string | null; author?: string | null };

/** What a source's search works with inside runSignalSearch. */
export type SignalSearchFrame = {
  source: SignalSource;
  info: SignalSourceInfo;
  /** What the search aims at (signals.ts SignalGoal). */
  aim: SignalGoal;
  tuning: SignalTuning;
  now: Date;
  budget: number;
  blocked: string[];
  args: SignalSearchArgs;
  plans: SignalPlan[];
  yields: SignalYield[];
  keptSamples: string[];
  rejectedSamples: string[];
  /** Layoff companies looked for (the judge names them on layoff_people pages). */
  layoffs: LayoffCompany[];
  /** Spent so far (searches and the model, steps cut off not included). */
  spent: () => number;
  /** What was spent when the layoff method started (null before): its cost is what comes after. */
  layoffFrom: number | null;
  /** Room under `cap` for one more search with its judging (judge calls still running counted at their estimate). */
  room: (cap: number) => boolean;
  addSearchUsd: (usd: number) => void;
  /** One paid or slow step, cut off at the deadline (counted at `estimateUsd` then). */
  step: <T>(work: () => Promise<T>, estimateUsd: number) => Promise<T>;
  /** Passes what was spent since the last call to onSpend. */
  flush: () => Promise<void>;
  full: () => boolean;
  /** People kept so far (new ones). */
  keptCount: () => number;
  /** The items new to this search and not judged by an earlier run (now marked seen; known ones counted on the row). */
  freshItems: <T extends { url: string }>(items: readonly T[], row: SignalYield) => T[];
  /** Whether a page was judged by an earlier search (the memory read before this one), without marking it. */
  judgedBefore: (url: string) => boolean;
  /** Judges one batch in the background (JUDGE_CONCURRENCY at once); its outcomes are added to `row` when it ends. */
  judge: (stage: SignalStage, found: { group: string; query: string }, items: readonly JudgeInput[], row: SignalYield) => void;
  /** Waits for every judge call started so far; throws what stopped one (the deadline or an error). */
  settle: () => Promise<void>;
  /** Throws when a judge call in the background failed (so nothing more is searched). */
  check: () => void;
  /** A search call that failed: counted, and its row says error. */
  searchFailed: (row: SignalYield, what: string, error: unknown) => void;
};

/**
 * The shared frame of a source's search: the tuning, the budget and the deadline, the spend passed to onSpend, the
 * judge (pages in, new people out), and the result with its log entry. `body` does the source's own searching.
 */
export async function runSignalSearch(args: SignalSearchArgs, body: (frame: SignalSearchFrame) => Promise<void>): Promise<SignalSearchResult> {
  const normalized = goalSearchOf(args.source)?.id ?? normalizeSignalSource(args.source);
  if (!normalized) throw new Error(`unknown signal source: ${String(args.source)}`);
  const source: SignalSource = normalized;
  const info = signalSourceInfo(source);
  const aim: SignalGoal = info.aim ?? "job";
  const intents = judgedIntents(args.intents, aim);
  const comments = Boolean(info.comments) && args.commenters === true;
  const { tuning } = normalizeSignalTuning(args.tuning ?? {}, source);
  const tuningVersion = signalTuningVersion(source, tuning);
  const budget = Math.max(0, args.budgetUsd);
  const now = args.now ?? new Date();
  const totals = createCompanyRunUsage();
  const knownUrls = args.knownUrls ?? new Set<string>();
  let searchUsd = 0;
  /** Judge calls waiting or running, at their estimate (so the budget check does not overrun while they go on). */
  let reservedUsd = 0;
  const spent = () => searchUsd + totals.costUsd;
  const searchCost = sourceSearchCost(source, tuning.resultsPerSearch);
  const seenPages = new Set<string>();
  const judgedPages = new Set<string>();
  const seenKeys = new Set<string>();
  const people = new Map<string, SignalPerson>();
  /** People who help or hire, kept apart (never the search's people: not in full() or keptCount()). */
  const givers = new Map<string, SignalPerson>();
  /** Kept people as the log keeps them (no names). */
  const logSamples: string[] = [];
  let stopped: SignalSearchResult["stopped"] = "done";
  let failure: string | null = null;
  /** Steps still running at the deadline, at their estimate (their real cost comes after the search returned). */
  let cutOffUsd = 0;
  let recordedUsd = 0;
  let searchErrors = 0;
  let knownPeople = 0;
  let knownUrlCount = 0;
  const limit = concurrencyLimit(info.engine === "treg" ? STREAM_JUDGE_CONCURRENCY : JUDGE_CONCURRENCY);
  const pending = new Set<Promise<void>>();
  let broken: unknown = null;

  const flush = async () => {
    const delta = Math.round((spent() - recordedUsd) * 1_000_000) / 1_000_000;
    if (!args.onSpend || delta <= 0) return;
    recordedUsd += delta;
    try {
      await args.onSpend(delta);
    } catch (error) {
      // A lost log line never stops the search.
      console.warn("[gtm-agent:signals] spend", source, error instanceof Error ? error.message : String(error));
    }
  };
  const step = async <T>(work: () => Promise<T>, estimateUsd: number): Promise<T> => {
    const deadline = args.deadlineAt ?? null;
    if (deadline === null) return work();
    const left = deadline - Date.now();
    if (left <= 0) throw new SearchCutOff();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const running = work();
    try {
      return await Promise.race([
        running,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            cutOffUsd += estimateUsd;
            running.catch(() => undefined);
            reject(new SearchCutOff());
          }, left);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const frame: SignalSearchFrame = {
    source, info, aim, tuning, now, budget, blocked: normalizeDomainList(args.blockedDomains ?? []), args,
    plans: [], yields: [], keptSamples: [], rejectedSamples: [], layoffs: [...(args.layoffs ?? [])],
    spent,
    layoffFrom: null,
    room: (cap) => spent() + reservedUsd + searchCost <= cap,
    addSearchUsd: (usd) => { searchUsd += usd; },
    step, flush,
    full: () => people.size >= args.maxPeople,
    keptCount: () => people.size,
    freshItems: (items, row) => items.filter((item) => {
      const print = urlFingerprint(item.url);
      if (seenPages.has(print)) return false;
      seenPages.add(print);
      if (!knownUrls.has(print)) return true;
      row.knownUrls = (row.knownUrls ?? 0) + 1;
      knownUrlCount += 1;
      return false;
    }),
    judgedBefore: (url) => knownUrls.has(urlFingerprint(url)),
    judge: (stage, found, items, row) => {
      // At most JUDGE_BATCH_MAX pages a call (a treg search brings 50): the batches go side by side.
      for (let start = 0; start < items.length; start += JUDGE_BATCH_MAX) {
        const chunk = items.slice(start, start + JUDGE_BATCH_MAX);
        reservedUsd += JUDGE_ESTIMATE_USD;
        const task: Promise<void> = limit(() => (broken ? Promise.resolve() : judgeNow(stage, found, chunk, row)))
          .catch((error) => { broken ??= error; })
          .finally(() => {
            reservedUsd -= JUDGE_ESTIMATE_USD;
            pending.delete(task);
          });
        pending.add(task);
      }
    },
    settle: async () => {
      while (pending.size) await Promise.all([...pending]);
      if (broken) throw broken;
    },
    check: () => {
      if (broken) throw broken;
    },
    searchFailed: (row, what, error) => {
      searchErrors += 1;
      row.error = true;
      console.warn("[gtm-agent:signals]", source, what, row.group, error instanceof Error ? error.message : String(error));
    },
  };

  const demand = args.demand?.postings ? args.demand : null;
  async function judgeNow(stage: SignalStage, found: { group: string; query: string }, items: readonly JudgeInput[], row: SignalYield): Promise<void> {
    const batch = judgeBatch(items, info.textChars);
    const judged = await step(() => gtmStructuredCall<{ results: SignalJudgement[] }>({
      label: "gtm-agent:signals-judge", schemaName: "gtm_agent_signal_judge", schema: JUDGE_SCHEMA as unknown as Record<string, unknown>,
      // Room for the kept people's background sentences too (the rejected ones' stay empty).
      ...judgePrompt(batch, { source, stage, tuning, layoffs: frame.layoffs, now, demand, intents, comments }),
      // Several people may answer for one page (a thread, a post with its commenters).
      maxTokens: info.sharedPages || comments ? 8_000 : 6_000,
    }), JUDGE_ESTIMATE_USD);
    // Remembered as judged only once the answer is back (12/2): a call cut off at the deadline used to mark its pages
    // judged, so no later search ever judged them and their people were lost.
    batch.forEach((page) => judgedPages.add(urlFingerprint(page.url)));
    const sorted = sortVerdicts({
      batch, verdicts: judged.results ?? [], sharedPages: Boolean(info.sharedPages), minScore: tuning.minScore,
      minMatchScore: demand ? tuning.minMatchScore : null, known: args.known, seen: seenKeys, comments, intents, aim,
    });
    for (const { verdict, page, outcome, who, intent, foundAs, giverKind } of sorted) {
      const what = [verdict.kind, intent && intent !== "job" ? intent : "", foundAs === "commenter" ? "commenter" : ""].filter(Boolean).join(", ");
      const sample = `- ${what} · ${verdict.headline || verdict.name} · ${verdict.signal}`.slice(0, 200);
      if (outcome === "rejected" || outcome === "below_score") frame.rejectedSamples.push(sample);
      if (outcome === "low_match") frame.rejectedSamples.push(`${sample} (career unlikely to fit 2 of the open postings)`.slice(0, 220));
      // Not a target either: the next plan reads them as rejected examples (they used to be rejected).
      if (outcome === "giver") frame.rejectedSamples.push(`${sample} (helps or hires: noted apart, not a target)`.slice(0, 220));
      if (outcome === "known") knownPeople += 1;
      if ((outcome !== "kept" && outcome !== "giver") || !page || !who?.key) continue;
      if (outcome === "giver" && givers.size >= args.maxPeople) continue;
      who.keys.forEach((key) => seenKeys.add(key));
      const method = signalMethod(stage, page.url);
      const score = verdict.score;
      // A candidate's posting fit (the judge's, with the demand); a giver or a hiring post has none.
      const matchScore = demand && !giverKind ? scoreOf(verdict.matchScore) : null;
      // A hiring post as written (the company step reads the opening from it); everyone else's signal as the judge put it.
      const post = giverKind === "hiring_leader" && readPage(page.url).kind === "post" ? plainPageText(page.text) : null;
      const opening = giverKind === "hiring_leader" ? verdict.opening?.replace(/\s+/g, " ").trim().slice(0, 120) || null : null;
      (outcome === "giver" ? givers : people).set(who.key, {
        personKey: who.key, source: sourceOfUrl(page.url), method, group: found.group, query: found.query,
        // A nickname or handle is kept as "@handle" (a greeting never uses it); a real name as written.
        name: verdict.nameIsHandle === true ? storedPersonName(verdict.name, true) ?? who.name : who.name,
        headline: verdict.headline || null, location: verdict.location || null,
        currentCompany: verdict.currentCompany || null, profileUrl: who.profileUrl, email: who.email, contactUrl: who.contactUrl,
        signalText: post ?? verdict.signal.slice(0, 600), signalUrl: page.url,
        signalAt: page.publishedDate && Number.isFinite(Date.parse(page.publishedDate)) ? new Date(page.publishedDate).toISOString() : null,
        // A commenter's own words are their signal: the post and the others' comments are not about them.
        pageText: foundAs === "commenter" ? null : plainPageText(page.text),
        background: cleanSummary(verdict.background), language: verdict.language === "en" ? "en" : "ko", score,
        matchScore, tuningVersion, aim, intent, foundAs, giverKind, opening,
        foundNote: signalFoundNote({ aim, method, group: found.group, intent, foundAs, giverKind, score, matchScore }),
      });
      if (outcome === "giver") continue;
      frame.keptSamples.push(sample);
      logSamples.push(signalLogSample(verdict.headline, verdict.signal));
      // No cut here: the batch is judged already, and the end keeps the best of everyone (contact, newest, score).
    }
    const counts = verdictCounts(sorted);
    for (const [field, value] of Object.entries(counts) as Array<[keyof typeof counts, number]>) {
      row[field] = (row[field] ?? 0) + value;
    }
    await flush();
  }

  await withLlmUsageContext(
    { requestId: randomUUID(), careerOrigin: "server", careerCapability: { name: "gtm_agent", step: `signals_${source}` }, companyRunUsage: totals },
    async () => {
      try {
        await body(frame);
        await frame.settle();
      } catch (error) {
        // What was kept so far stays (people, plans, yields, spend); the caller decides whether to try again.
        if (error instanceof SearchCutOff) {
          stopped = "deadline";
        } else {
          stopped = "error";
          failure = (error instanceof Error ? error.message : String(error)).slice(0, 300);
          console.warn("[gtm-agent:signals]", source, "stopped", failure);
        }
        // Judge calls not started yet are dropped; those running end too (at the deadline their steps are cut off as
        // well), and what they keep stays.
        broken ??= error;
        while (pending.size) await Promise.all([...pending]);
      }
      await flush();
    },
  );
  // More than maxPeople only from the last judged batches: those with a contact, then the newest, stay.
  const kept = rankSignalPeople([...people.values()]).slice(0, args.maxPeople);
  const keptGivers = [...givers.values()].slice(0, args.maxPeople);
  const newDomains = new Map<string, number>();
  for (const person of kept) {
    if (!isRegistrySource(person.source)) newDomains.set(person.source, (newDomains.get(person.source) ?? 0) + 1);
  }
  return {
    source, people: [...kept, ...keptGivers], givers: keptGivers.length, costUsd: Number((spent() + cutOffUsd).toFixed(6)),
    layoffCostUsd: frame.layoffFrom === null ? 0 : Number(Math.max(0, spent() + cutOffUsd - frame.layoffFrom).toFixed(6)),
    plans: frame.plans, yields: frame.yields, tuning,
    tuningVersion, layoffs: frame.layoffs, stopped, error: failure, recordedUsd: Number(recordedUsd.toFixed(6)),
    newDomains: [...newDomains].map(([domain, count]) => ({ domain, kept: count })).sort((a, b) => b.kept - a.kept || a.domain.localeCompare(b.domain)),
    log: signalLogEntry({ tuningVersion, plans: frame.plans, yields: frame.yields, keptSamples: logSamples, at: now, judged: judgedPages }),
    searchErrors, knownPeople, knownUrls: knownUrlCount,
  };
}

/** A judge score as kept on the person: a whole number in 0-100, or null when the judge gave none. */
function scoreOf(value: unknown): number | null {
  const score = Number(value);
  return Number.isFinite(score) ? Math.min(100, Math.max(0, Math.round(score))) : null;
}

/** A search result as the judge reads it; `author` only from treg's post search (signals.ts identifyPerson). */
type ExaResult = { url: string; title?: string | null; text?: string | null; publishedDate?: string | null; author?: string | null };
type Article = { id: string; url: string; publishedDate: string | null; text: string; row: SignalYield };

/** A source's search on the web (Exa), plan → search → judge → revise. */
export async function searchSignalPeople(args: SignalSearchArgs): Promise<SignalSearchResult> {
  return runSignalSearch(args, (frame) => webSearch(frame));
}

async function webSearch(frame: SignalSearchFrame): Promise<void> {
  const { source, info, tuning, now, budget, blocked, args } = frame;
  const explore = source === EXPLORE_SOURCE;
  // The layoff method's part of the budget (the day's split); the signal rounds stop before it.
  const layoffBudget = tuning.layoffSearch && source === "linkedin" ? Math.min(budget, Math.max(0, args.layoffBudgetUsd ?? 0)) : 0;
  const layoffSearch = layoffBudget > 0;
  const searchCost = sourceSearchCost(source, tuning.resultsPerSearch);
  const treg = info.engine === "treg";
  const exa = treg ? null : getExaClient();

  /**
   * Plan → search → judge → revise for one stage, while there is room under `cap`. A round that keeps nobody new ends
   * the stage (the next round's plan would revise from nothing).
   */
  async function runStage(stage: SignalStage, rounds: number, cap: number, articles: Article[] = []) {
    // People newest first (the fresh window, then the rest of maxAgeDays); news in one window.
    const newsDays = Math.max(LAYOFF_NEWS_DAYS, tuning.maxAgeDays);
    const windows = stage === "layoff_news" ? signalWindows(newsDays, newsDays) : searchWindows(source, tuning.maxAgeDays);
    const stageYields: SignalYield[] = [];
    let previous: SignalPlan | null = null;
    for (let round = 1; round <= rounds; round += 1) {
      if (frame.full() || !frame.room(cap)) break;
      const prompt = planPrompt({
        source, stage, previous, yields: stageYields, keptSamples: frame.keptSamples.slice(-6), rejectedSamples: frame.rejectedSamples.slice(-6),
        budgetLeftUsd: Math.max(0, cap - frame.spent()), tuning, layoffs: frame.layoffs, history: args.history, demand: args.demand, now,
      });
      const planned = await frame.step(() => gtmStructuredCall<SignalPlan>({
        label: "gtm-agent:signals-plan", schemaName: "gtm_agent_signal_plan", schema: PLAN_SCHEMA as unknown as Record<string, unknown>,
        system: prompt.system, user: prompt.user, maxTokens: 1_500,
      }), searchCost);
      await frame.flush();
      const queries = (planned.queries ?? []).filter((item) => item.query?.trim()).slice(0, MAX_QUERIES_PER_ROUND)
        .map((item): SignalQuery => ({
          query: item.query.trim(), group: item.group?.trim() || "other",
          ...(PLAN_FAMILIES.includes(item.family as PlanFamily) ? { family: item.family as PlanFamily } : {}),
        }));
      previous = { plan: planned.plan, reason: planned.reason ?? null, queries, stage };
      frame.plans.push(previous);
      if (!queries.length) break;

      const keptBefore = frame.keptCount();
      for (const window of windows) {
        for (const query of queries) {
          frame.check();
          if (frame.full() || !frame.room(cap)) break;
          const row = await searchQuery(stage, query, window, round, cap, articles);
          frame.yields.push(row);
          stageYields.push(row);
          await frame.flush();
        }
      }
      // The round's judging ends before its yields are read (the revision, the stop below).
      await frame.settle();
      // One news step: the companies it finds are what the people rounds look for.
      if (stage === "layoff_news") break;
      if (frame.keptCount() === keptBefore) break;
    }
  }

  /** One search on one publication window, its results judged in the background (people) or kept for the layoff step (news). */
  async function searchQuery(stage: SignalStage, query: SignalQuery, window: SignalWindow, round: number, cap: number, articles: Article[]): Promise<SignalYield> {
    const row: SignalYield = {
      stage, window: window.label, round, group: query.group, query: query.query, ...(query.family ? { family: query.family } : {}),
      results: 0, kept: 0, withContact: 0, raw: 0, at: now.toISOString(),
    };
    // treg reads on while most of a page is new (freshPosts.ts freshPostsGoOn), while there is money for one more page with
    // its judging and time left: one more page is one more step's worth.
    const readMore = () => frame.room(cap) && (args.deadlineAt == null || args.deadlineAt - Date.now() > FRESH_POST_TIMEOUT_MS);
    const found = await frame.step(() => (exa ? runSearch(exa, query, {
      domains: stageDomains(source, stage), exclude: stage === "explore" ? exploreExcludeDomains(blocked) : [], ...windowDates(window, now),
      results: tuning.resultsPerSearch, textChars: stage === "layoff_news" ? NEWS_TEXT_CHARS : info.textChars,
    }) : runFreshPostSearch(query, window, { judgedBefore: frame.judgedBefore, readMore })), searchCost).catch((error) => {
      if (error instanceof SearchCutOff) throw error;
      frame.searchFailed(row, `${stage} search`, error);
      // treg's failures in the log too (12/2 20:57: 6 of 8 first pages failed; the message was only in Vercel's log).
      if (!exa) row.pageStop = `failed · ${(error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 180)}`;
      // A treg answer that came back without posts may still have been charged.
      return { results: [] as ExaResult[], costUsd: error instanceof PaidSearchError ? error.costUsd : 0 };
    });
    frame.addSearchUsd(found.costUsd);
    row.raw = found.results.length;
    const pages = (found as { pages?: number }).pages ?? 1;
    if (pages > 1) row.pages = pages;
    const pageStop = (found as { pageStop?: string }).pageStop;
    if (pageStop) row.pageStop = pageStop;
    const fresh = frame.freshItems(found.results.filter((item) => item.url && resultFitsStage(item.url, source, stage, blocked)), row);
    row.results = fresh.length;
    if (stage === "layoff_news") {
      fresh.forEach((item) => articles.push({
        id: String(articles.length), url: item.url, publishedDate: item.publishedDate ?? null, row,
        text: wellFormedText(`${item.title ?? ""}\n${item.text ?? ""}`.replace(/\s+/g, " ").slice(0, NEWS_TEXT_CHARS)),
      }));
    } else if (fresh.length && frame.spent() < cap) {
      frame.judge(stage, query, fresh, row);
    }
    return row;
  }

  async function findLayoffs(articles: Article[]): Promise<LayoffCompany[]> {
    const read = articles.slice(0, LAYOFF_ARTICLES);
    if (!read.length || frame.spent() >= budget) return [];
    const extracted = await frame.step(() => gtmStructuredCall<{ events: LayoffEvent[] }>({
      label: "gtm-agent:signals-layoffs", schemaName: "gtm_agent_signal_layoffs", schema: LAYOFF_SCHEMA as unknown as Record<string, unknown>,
      ...layoffPrompt(read), maxTokens: 2_000,
    }), searchCost);
    await frame.flush();
    const found = layoffCompanies(extracted.events ?? [], read);
    for (const article of read) {
      if (found.some((item) => item.url === article.url)) article.row.kept += 1;
    }
    return found;
  }

  await runStage(explore ? "explore" : "signal", tuning.maxRounds, budget - layoffBudget);
  if (!layoffSearch || frame.full()) return;
  frame.layoffFrom = frame.spent();
  if (frame.layoffs.length) {
    frame.plans.push({ plan: `Layoff companies from an earlier source of this run: ${frame.layoffs.map((item) => item.company).join(", ")}`, reason: null, queries: [], stage: "layoff_news" });
  } else {
    const articles: Article[] = [];
    await runStage("layoff_news", 1, budget, articles);
    frame.layoffs = await findLayoffs(articles);
  }
  if (frame.layoffs.length) await runStage("layoff_people", Math.min(LAYOFF_PEOPLE_ROUNDS, tuning.maxRounds), budget);
}

/** How long one treg post search may take (its vendor usually answers in a few seconds). */
const FRESH_POST_TIMEOUT_MS = 45_000;

/** A search that failed after treg answered: what the answer cost (X-Treg-Cost-Micro) still counts. */
class PaidSearchError extends Error {
  constructor(message: string, readonly costUsd: number) {
    super(message);
  }
}

/**
 * One treg LinkedIn post search (freshPosts.ts): the query's newest posts inside the window, whole pages (Shaun 12/2:
 * a page costs the same however much of it is read; the 검색당 결과 수 setting is for the Exa searches), each post with
 * its author's profile. Reads the next page while less than half of the page just read was judged before
 * (`judgedBefore`; freshPostsGoOn) and `readMore` (money and time left), up to FRESH_POST_MAX_PAGES. The next page is asked
 * for by its number (treg gives no token: 12/2); a post an earlier page of the query already gave is not counted twice,
 * and a page that mostly repeats them stops the query. A failed first page throws (the search goes on with
 * the next query: searchFailed); a failed later page ends the query with the pages read so far (and what it cost).
 */
async function runFreshPostSearch(
  query: SignalQuery, window: SignalWindow, more: { judgedBefore: (url: string) => boolean; readMore: () => boolean },
): Promise<{ results: ExaResult[]; costUsd: number; pages: number; pageStop: string }> {
  const token = vendorToken();
  if (!token) throw new Error("treg 키가 없어요 (Vercel TREG_API_KEY)");
  const results: ExaResult[] = [];
  let costUsd = 0;
  let page = 1;
  let pageToken: string | null = null;
  let stop = "";
  const readUrls = new Set<string>();
  for (;;) {
    let read: { posts: ExaResult[]; costUsd: number; elements: number; paging: ReturnType<typeof readFreshPostPaging>; shape: string };
    try {
      read = await readFreshPostPage(token, query.query, window, page, pageToken);
    } catch (error) {
      if (page === 1) throw error;
      // A later page that failed: the pages read so far count (what the failed one cost too).
      costUsd += error instanceof PaidSearchError ? error.costUsd : 0;
      console.warn("[gtm-agent:signals] treg page", page, error instanceof Error ? error.message : String(error));
      stop = `page_failed(${page}) · ${(error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 140)}`;
      page -= 1;
      break;
    }
    costUsd += read.costUsd;
    const judgedOnPage = read.posts.filter((post) => more.judgedBefore(post.url)).length;
    const repeatedOnPage = read.posts.filter((post) => readUrls.has(urlFingerprint(post.url))).length;
    const newPosts = read.posts.filter((post) => !readUrls.has(urlFingerprint(post.url)));
    newPosts.forEach((post) => readUrls.add(urlFingerprint(post.url)));
    results.push(...newPosts);
    // Why it stops, with the answer's paging as treg gave it (the log: freshPagingShape).
    const why = freshPagingStop({ page, elements: read.elements, posts: read.posts.length, judgedOnPage, repeatedOnPage, paging: read.paging })
      ?? (more.readMore() ? null : "money_or_time");
    if (why) {
      stop = `${why} · p${page} · ${read.shape}`;
      break;
    }
    pageToken = read.paging.token;
    page += 1;
  }
  return { results, costUsd, pages: page, pageStop: stop.slice(0, 200) };
}

/** One page of a treg LinkedIn post search; an answer without posts throws (PaidSearchError: what it cost). */
async function readFreshPostPage(token: string, query: string, window: SignalWindow, page: number, pageToken: string | null) {
  const response = await fetch(freshPostSearchUrl(TREG_CALL_URL, query, window.oldestDays, page, pageToken), {
    method: "GET",
    headers: { "X-Treg-Token": token, "X-Treg-Route-Max-Cost": String(FRESH_POST_MAX_USD) },
    signal: AbortSignal.timeout(FRESH_POST_TIMEOUT_MS),
  });
  const text = await response.text().catch(() => "");
  const costMicro = response.headers.get("x-treg-cost-micro");
  // Not answered (no cost header): nothing was charged.
  const charged = costMicro === null ? 0 : freshPostCost(costMicro);
  if (!response.ok) throw new PaidSearchError(`treg 링크드인 글 검색 ${response.status} · ${text.slice(0, 160)}`, charged);
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    throw new PaidSearchError(`treg 링크드인 글 검색이 JSON이 아닌 답을 줬어요 · ${text.slice(0, 120)}`, charged);
  }
  try {
    return {
      posts: readFreshPosts(body, FRESH_POST_PAGE) as ExaResult[], costUsd: freshPostCost(costMicro),
      elements: freshPostElements(body), paging: readFreshPostPaging(body), shape: freshPagingShape(body),
    };
  } catch (error) {
    throw new PaidSearchError(error instanceof Error ? error.message : String(error), charged);
  }
}

async function runSearch(
  exa: ReturnType<typeof getExaClient>,
  query: SignalQuery,
  options: {
    domains: readonly string[]; exclude: readonly string[]; startPublishedDate: string; endPublishedDate: string | null; results: number;
    textChars: number;
  },
) {
  const response = await (exa as unknown as {
    search: (query: string, options: Record<string, unknown>) => Promise<{ results?: ExaResult[]; costDollars?: { total?: number } }>;
  }).search(query.query, {
    numResults: options.results,
    // Exa takes include or exclude, not both: a source's own domains, or (open web) what to leave out.
    ...(options.domains.length ? { includeDomains: [...options.domains] } : options.exclude.length ? { excludeDomains: [...options.exclude] } : {}),
    // Posts by when they were written; profiles (the signal in their headline) by when they were last read. An
    // older window ends where the newer one begins, so it brings only pages the newer one could not.
    startPublishedDate: options.startPublishedDate,
    ...(options.endPublishedDate ? { endPublishedDate: options.endPublishedDate } : {}),
    type: "auto",
    contents: { text: { maxCharacters: options.textChars } },
  });
  const results = response.results ?? [];
  return { results, costUsd: exaSearchCost(response.costDollars?.total, results.length) };
}
