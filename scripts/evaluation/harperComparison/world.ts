/**
 * A world: several made-up people on one set of rows and one connection store, each with their own Harper on real
 * model calls, and one clock that moves only when told to. It is for using Harper the way people would over days and
 * weeks: someone writes, presses a button on their page or answers a mail, time passes, and everything production
 * would start in that time starts here in the same order, for everyone (docs/evaluation/harper-redesign-comparison/worlds/README.md).
 *
 * What is real: every model call, the production turn and background-run code, the scheduler that finds what is due
 * (career/schedules/daily.ts collectCareerProcessing), the connections scan (connectionWakes.ts tickConnections), a
 * guest's Harper on their mail thread (guestTurn.ts), and the hiring desk's tables and tools when the world has a desk.
 * What is made up: the people, the job market and web pages (network.ts), mail delivery (kept, not sent) and Meet rooms.
 *
 * One process holds one world. It listens on a local port; `scripts/world.sh <port> <command …>` sends a command and
 * prints what the person who did it would see. Every command and everything that ran is appended to `world.jsonl`
 * beside the run; worldTranscript.ts turns that into a page a person can read from top to bottom.
 */
import { createServer } from "node:http";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { realNow, setClock, worldOf } from "./connectionSteps";
import { backgroundRun, runStep, type StepContext } from "./steps";

type Row = Record<string, any>;
type Line = { level: string; text: string };

export type WorldDeps = {
  dataset: Row;
  arm: string;
  outDir: string;
  /** --world <file>, --port <n>, --budget <usd> */
  option: (name: string, fallback?: string) => string;
  terminal: { log: (...args: unknown[]) => void; error: (...args: unknown[]) => void };
  network: typeof import("./network");
  embedded: Map<string, number[]>;
  rolePages: Row[];
  /** Runs `work` as a case runs: with the network fixtures, the SQL side, deferred work and the console kept. */
  inCase: <T>(scope: { caseId: string; market: Row[]; services?: Row }, admin: any, side: any, lines: Line[], take: (work: () => Promise<void>) => void, work: () => Promise<T>) => Promise<T>;
};

const SEOUL = 9 * 3_600_000, HOUR = 3_600_000, DAY = 24 * HOUR, HALF = 30 * 60_000;
const seoul = (ms: number) => new Date(ms + SEOUL).toISOString().replace("T", " ").slice(0, 16);
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const when = (ms: number) => `${seoul(ms)} (${WEEKDAYS[new Date(ms + SEOUL).getUTCDay()]})`;

/** USD per million tokens where the provider's answer carries no cost (OpenRouter's does). Estimates, marked as such. */
const PRICES: Array<[RegExp, { in: number; out: number; read: number; write: number }]> = [
  [/haiku/i, { in: 1, out: 5, read: 0.1, write: 1.25 }],
  [/sonnet/i, { in: 3, out: 15, read: 0.3, write: 3.75 }],
  [/opus/i, { in: 15, out: 75, read: 1.5, write: 18.75 }],
  [/embedding-3-small/i, { in: 0.02, out: 0, read: 0, write: 0 }],
  [/gpt|o\d/i, { in: 1.25, out: 10, read: 0.125, write: 0 }],
];
/** A stage as the page words it; printed raw, testers read "waiting_for_requester" as what the product shows. */
const STAGE_WORDS: Record<string, string> = {
  asked: "답을 기다리는 제안", yes: "좋다고 답함", waiting_for_requester: "좋다고 답함 · 상대의 결정을 기다리는 중", connected: "이어짐",
  passed: "상대가 넘김", not_now: "넘김", closed: "닫힘", closed_after_yes: "상대가 결정 없이 요청을 닫음", raised: "손듦",
};
function costOf(exchange: Row): { usd: number; estimated: boolean } {
  const usage = exchange.usage ?? {};
  if (typeof usage.cost === "number") return { usd: usage.cost, estimated: false };
  const price = PRICES.find(([pattern]) => pattern.test(String(exchange.model ?? "")))?.[1];
  if (!price) return { usd: 0, estimated: true };
  const read = usage.cache_read_input_tokens ?? usage["input_tokens_details.cached_tokens"] ?? usage["prompt_tokens_details.cached_tokens"] ?? 0;
  const write = usage.cache_creation_input_tokens ?? 0;
  const input = usage.input_tokens ?? usage.prompt_tokens ?? 0;
  const output = usage.output_tokens ?? usage.completion_tokens ?? 0;
  // Anthropic counts cached tokens apart from input_tokens; OpenAI inside prompt_tokens.
  const fresh = usage.input_tokens !== undefined ? input : Math.max(0, input - read);
  return { usd: (fresh * price.in + output * price.out + read * price.read + write * price.write) / 1e6, estimated: true };
}

/** The tools a provider answer called, by name with their arguments. */
function toolCalls(exchange: Row): Array<{ name: string; args: string }> {
  const response = exchange.response;
  if (!response || typeof response !== "object") return [];
  const out: Array<{ name: string; args: string }> = [];
  const fromMessage = (message: Row | undefined) => {
    for (const call of message?.tool_calls ?? []) out.push({ name: call.function?.name ?? "", args: String(call.function?.arguments ?? "") });
    for (const block of Array.isArray(message?.content) ? message!.content : [])
      if (block?.type === "tool_use") out.push({ name: block.name, args: JSON.stringify(block.input ?? {}) });
  };
  const final = response.final && typeof response.final === "object" ? response.final : response;
  fromMessage(final.choices?.[0]?.message);
  if (Array.isArray(final.content)) fromMessage({ content: final.content });
  for (const item of Array.isArray(final.output) ? final.output : [])
    if (item?.type === "function_call") out.push({ name: item.name, args: String(item.arguments ?? "") });
  if (!out.length && typeof response.raw === "string") {
    const calls = new Map<string, { name: string; args: string }>();
    for (const line of response.raw.split("\n")) {
      if (!line.startsWith("data: {")) continue;
      let event: Row;
      try { event = JSON.parse(line.slice(6)); } catch { continue; }
      for (const choice of event.choices ?? [])
        for (const call of choice.delta?.tool_calls ?? []) {
          const key = `c${call.index ?? 0}`;
          const current = calls.get(key) ?? { name: "", args: "" };
          if (call.function?.name) current.name = call.function.name;
          current.args += call.function?.arguments ?? "";
          calls.set(key, current);
        }
      if (event.type === "content_block_start" && event.content_block?.type === "tool_use") calls.set(`b${event.index}`, { name: event.content_block.name, args: "" });
      if (event.type === "content_block_delta" && event.delta?.type === "input_json_delta" && calls.has(`b${event.index}`)) calls.get(`b${event.index}`)!.args += event.delta.partial_json ?? "";
    }
    out.push(...calls.values());
  }
  return out.filter(call => call.name);
}

/** What the tools called by the answer before this request gave back: the results at the end of its messages. */
function toolResults(exchange: Row): string[] {
  const messages: Row[] = exchange.request?.messages ?? exchange.request?.input ?? [];
  const text = (content: unknown): string => typeof content === "string" ? content
    : Array.isArray(content) ? content.map(block => (typeof block === "string" ? block : block?.text ?? "")).join("\n") : JSON.stringify(content ?? "");
  const out: string[] = [];
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role === "tool") out.unshift(text(message.content));
    else if (message?.type === "function_call_output") out.unshift(text(message.output));
    else if (message?.role === "user" && Array.isArray(message.content) && message.content.some((block: Row) => block?.type === "tool_result"))
      out.unshift(...message.content.filter((block: Row) => block?.type === "tool_result").map((block: Row) => text(block.content)));
    else break;
  }
  return out;
}

/** A reply as the person reads it: the marker blocks of choice buttons become a line of buttons, a card what it shows. */
function readable(content: string, card: (card: Row) => string = () => "") {
  return String(content ?? "")
    .replace(/\[\[career_ui:(\{[\s\S]*?\})\]\]/g, (whole, body) => {
      try { const parsed = JSON.parse(body); return card(parsed) || `[카드: ${parsed.type}${parsed.request ? ` ${parsed.request}` : ""}]`; } catch { return whole; }
    })
    .replace(/\[\[CAREER_CHOICE_BUTTONS\]\]\s*([\s\S]*?)\s*\[\[\/CAREER_CHOICE_BUTTONS\]\]/g, (_, body) => {
      try { return `\n[버튼] ${(JSON.parse(body).choices as string[]).map(choice => `「${choice}」`).join("  ")}`; } catch { return `\n[버튼] ${body}`; }
    })
    .trim();
}
const plain = (html: string) => html.replace(/<(br|\/p|\/div|\/li|\/h\d)\s*\/?>/gi, "\n").replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/\n{3,}/g, "\n\n").trim();

export async function serveWorld(deps: WorldDeps) {
  const { dataset, network, terminal } = deps;
  const file = deps.option("--world");
  const port = Number(deps.option("--port", "4610"));
  const budget = Number(deps.option("--budget", "4"));
  const def = JSON.parse(readFileSync(file, "utf8").replace(/@example\.test\b/g, "@example.com")) as Row;
  // Its own people, companies, postings and web pages are already in the dataset (scripts/evalHarperRedesign.ts adds
  // them before postings and companies are indexed).
  const dir = `${deps.outDir}/${def.name}`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Production has the team's Slack. Here network.ts answers slack.com itself and nothing leaves this machine; without a
  // token every message to the Harper team failed before it got there, and a founder's question about the fee went nowhere.
  process.env.SLACK_BOT_TOKEN = "evaluation-fixture";
  const logFile = `${dir}/world.jsonl`;
  writeFileSync(logFile, "");
  const record = (event: Row) => appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);

  const [{ EvalAdmin }, { seedTables, fixtureRpcs, FIXTURE_VIEWS, checkInSchedule }, { SqlSide }, wakes, stores, screens, requests, guests, guestTurn, categoryRuns, schedules] = await Promise.all([
    import("./admin"), import("./seed"), import("./sql"), import("@/lib/career/harper/connectionWakes"), import("@/lib/connections/store"),
    import("@/lib/connections/screens"), import("@/lib/connections/requests"), import("@/lib/connections/guests"), import("@/lib/career/harper/guestTurn"),
    import("@/lib/career/harper/categoryRuns"), import("@/lib/career/schedules/server"),
  ]);

  // --- the people: each as an account of their own, in one set of tables ---
  const start = new Date();
  const cast = Object.entries(def.cast as Record<string, Row>);
  const tables: Record<string, Row[]> = {};
  const authUsers: Row = {};
  const SHARED = new Set(["company_workspace", "company_db", "career_company_search", "company_roles", "company_internal_roles"]);
  const people = new Map<string, { key: string; userId: string; conversationId: string; persona: Row; played: boolean; seenMessage: number; seenMail: number; seenInvitation: number }>();
  cast.forEach(([key, member], index) => {
    const seeded = seedTables(dataset as any, { persona: member.persona ?? key, ...(member.case ?? {}) } as any, start, "harper");
    const shift = (index + 1) * 100_000;
    for (const row of seeded.tables.talent_messages) row.id += shift;
    for (const row of seeded.tables.talent_contexts) row.id += shift;
    for (const row of seeded.tables.talent_experiences) row.id += shift;
    for (const row of seeded.tables.talent_agent_schedules ?? []) {
      row.id = `${seeded.userId.slice(0, 24)}5${seeded.userId.slice(25)}`;
      // The first default run comes this many days after the world starts (the account's own interval otherwise).
      if (member.firstRunInDays !== undefined) row.next_run_at = new Date(start.getTime() + Number(member.firstRunInDays) * DAY).toISOString();
      // Someone whose default run this world leaves out: it is far off. Pausing it would also stop Harper's mails to them.
      if (member.periodic === false) row.next_run_at = new Date(start.getTime() + 365 * DAY).toISOString();
    }
    for (const [table, rows] of Object.entries(seeded.tables)) {
      if (SHARED.has(table) && index > 0) continue;
      (tables[table] ??= []).push(...rows);
    }
    Object.assign(authUsers, seeded.authUsers);
    // What was in their chat before the world began is not news.
    people.set(key, { key, userId: seeded.userId, conversationId: seeded.conversationId, persona: seeded.persona, played: member.played !== false,
      seenMessage: Math.max(0, ...seeded.tables.talent_messages.map((row: Row) => Number(row.id))), seenMail: 0, seenInvitation: 0 });
  });
  // Someone who signed up on a /jobs posting's card, pressing "sign up and apply" (cast.<key>.job: the name of a
  // Harper-connected role): the posting on /jobs, the signup record and the receipt their chat begins with, as
  // officialJobs/oneScreenEntry.server.ts leaves them. The role itself is saved to their opportunities by the
  // persona's `recommendations`.
  const receipts = new Map<string, string>();
  const jobs = await Promise.all([import("@/lib/officialJobs/oneScreenEntry.server"), import("@/lib/officialJobs/oneScreen")]);
  for (const [key, member] of cast) {
    if (!member.job) continue;
    const person = people.get(key)!;
    const role = tables.company_roles.find(row => row.name === member.job && row.source_type === "internal");
    if (!role) throw new Error(`${key}.job: no Harper-connected role is named "${member.job}"`);
    const company = tables.company_workspace.find(row => row.company_workspace_id === role.company_workspace_id);
    const internal = (tables.company_internal_roles ?? []).find(row => row.role_id === role.role_id);
    if (internal) internal.is_promote = true;
    const slug = `world-${String(role.role_id).slice(0, 8)}`;
    const at = start.toISOString();
    if (!(tables.official_jobs ?? []).some(row => row.role_id === role.role_id))
      (tables.official_jobs ??= []).push({ id: randomUUID(), role_id: role.role_id, company_name: company?.company_name ?? "", role_title: role.name,
        location: role.location_text ?? "", vertical: "tech", short_description: "", company_description_markdown: "", role_description_markdown: role.description ?? "",
        compensation: null, slug, display_order: 0, is_published: true, published_at: at, created_at: at, updated_at: at });
    const entry = { kind: "role" as const, slug, companyName: company?.company_name ?? "", roleTitle: role.name, roleId: role.role_id };
    (tables.talent_activity_events ??= []).push({ id: randomUUID(), talent_id: person.userId, conversation_id: person.conversationId, message_id: null,
      event_type: "official_jobs_signup_intent", changed_domains: ["official_job_intent", "onboarding", jobs[1].OFFICIAL_JOBS_ONESCREEN_ENTRY_DOMAIN], impact_level: "high",
      source: `official_jobs_onboarding:${slug}`, summary: jobs[0].buildOfficialJobsOneScreenEntryRecord({ entry: entry as any, roleSaved: true }), created_at: at });
    receipts.set(key, jobs[0].buildOfficialJobsOneScreenReceipt({ entry: entry as any, hasResume: Boolean(person.persona.profile?.resume_text), locale: "ko" }));
  }
  for (const role of tables.company_roles)
    if (deps.embedded.has(role.name) && role.source_type === "external") Object.assign(role, { title_embedding: deps.embedded.get(role.name), title_embedding_text: role.name });
  for (const row of tables.career_company_search)
    Object.assign(row, { embedding: deps.embedded.get(row.body) ?? null, embedding_model: "text-embedding-3-small" });
  const admin: any = new EvalAdmin(tables, fixtureRpcs(), () => new Date(), authUsers, FIXTURE_VIEWS);
  const side = new SqlSide();
  await side.init();
  admin.sql = side;

  const lines: Line[] = [];
  let pending: Promise<unknown>[] = [];
  const scheduleAfter = (work: () => Promise<void>) => {
    pending.push(Promise.resolve().then(work).catch(cause => lines.push({ level: "after-error", text: String(cause?.stack ?? cause) })));
  };
  const settle = async () => {
    for (let round = 0; round < 5 && pending.length; round++) {
      const batch = pending;
      pending = [];
      await Promise.race([Promise.allSettled(batch), new Promise(done => setTimeout(done, 180_000))]);
    }
    await new Promise(done => setTimeout(done, 300));
  };
  const market = [...dataset.market, ...deps.rolePages];
  const inWorld = <T>(work: () => Promise<T>) => deps.inCase({ caseId: def.name, market, services: def.services }, admin, side, lines, scheduleAfter, work);
  const ctxOf = (key: string): StepContext => {
    const person = people.get(key);
    if (!person) throw new Error(`No ${key} in this world. People: ${[...people.keys()].join(", ")}`);
    return { admin, userId: person.userId, conversationId: person.conversationId, persona: person.persona, caseId: def.name, scheduleAfter, dataset,
      checkIn: () => ({ ...checkInSchedule("harper", person.userId, person.conversationId, 3, offset => new Date(Date.now() + (offset.startsWith("-") ? -1 : 1) * Number(offset.slice(1, -1)) * DAY).toISOString()),
        id: `${person.userId.slice(0, 24)}5${person.userId.slice(25)}`,
        // Someone who signs up in the world: the reservation is made now, and its first run comes a day later (background/runStart.ts).
        next_run_at: new Date(Date.now() + DAY).toISOString(), last_run_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }) };
  };
  const keyOf = (userId: string) => [...people.values()].find(person => person.userId === userId)?.key ?? null;

  // --- the clock: 09:00 in Seoul on the next day, a weekday morning for most worlds ---
  const dayStart = Math.floor((realNow() + SEOUL) / DAY) * DAY + DAY - SEOUL;
  setClock(dayStart + 9 * HOUR);
  const [first, ...others] = [...people.values()];
  await inWorld(() => runStep(ctxOf(first.key), { type: "connections_on", seeded: Object.fromEntries(others.map(person => [person.key, person.userId])) }));
  const world = worldOf(admin)!;
  // Turning connections on marks everyone as a test account, so that their requests reach only each other. A company
  // is never introduced a test account (agentContacts/store.ts), so someone who came from a /jobs posting is left a
  // member here: the introduction they came for has to be able to go out.
  const cameForJob = new Set(cast.filter(([, member]) => member.job).map(([key]) => people.get(key)!.userId));
  if (cameForJob.size) admin.tables.talent_test_accounts = (admin.tables.talent_test_accounts ?? []).filter((row: Row) => !cameForJob.has(row.user_id));
  // What was already there when the world begins: requests other members have open, written as they would stand.
  for (const step of (def.seed ?? []) as Row[]) await inWorld(() => runStep(ctxOf(first.key), { type: "other", ...step } as any));
  // A guest's mails are kept on their thread and here, never sent.
  const guestSent: Row[] = [];
  guestTurn.setGuestTurn({ send: async mail => { guestSent.push({ at: new Date().toISOString(), ...mail }); } });
  let desk: Awaited<ReturnType<typeof openDesk>> | null = null;
  if (def.desk) desk = await openDesk(dir, def.name, def.desk === true ? {} : def.desk, record);

  // --- money ---
  let spent = 0, estimated = 0;
  // Summed afresh each time. Counting on from a mark stopped for good at the first call that never got its usage
  // (one cut off mid-stream), and the limit then never held: three worlds ran past theirs on 2026-12-23.
  const cost = () => {
    spent = 0; estimated = 0;
    for (const exchange of network.exchanges) {
      const { usd, estimated: guess } = costOf(exchange);
      spent += usd;
      if (guess) estimated += usd;
    }
    return spent;
  };
  const overBudget = () => cost() >= budget;

  // --- what ran ---
  /** Runs `work` and records it with the model calls it made: which tools, what it cost, what it left in the chat. */
  const ran = async <T>(what: Row, work: () => Promise<T>): Promise<T | undefined> => {
    const mark = { exchanges: network.exchanges.length, messages: new Set(admin.tables.talent_messages.map((row: Row) => row.id)), external: network.externalCalls.length, lines: lines.length, real: realNow(), rpc: admin.rpcCalls.length };
    let result: T | undefined, error: string | undefined;
    try { result = await work(); } catch (cause: any) { error = String(cause?.stack ?? cause).slice(0, 1500); }
    await settle();
    const exchanges = network.exchanges.slice(mark.exchanges);
    // Each call beside what it gave back: the results are at the end of the next request of the same run.
    const tools = exchanges.flatMap((exchange, index) => {
      const calls = toolCalls(exchange);
      const results = exchanges.slice(index + 1, index + 4).map(toolResults).find(found => found.length === calls.length) ?? [];
      return calls.map((call, order) => ({ name: call.name, args: call.args.slice(0, 6000), ...(results[order] !== undefined ? { result: results[order].slice(0, 3000) } : {}) }));
    });
    // A run the scheduler queued and production's own rule then called off (someone already talking with Harper gets no first-day follow-up).
    const calledOff = admin.rpcCalls.slice(mark.rpc).filter((call: Row) => call.name === "cancel_career_background_run").map((call: Row) => String(call.args?.p_reason ?? call.args?.reason ?? JSON.stringify(call.args)).slice(0, 300));
    record({ sim: new Date().toISOString(), ...what, error, ...(calledOff.length ? { calledOff } : {}),
      seconds: Math.round((realNow() - mark.real) / 1000), calls: exchanges.length, models: [...new Set(exchanges.map(item => item.model))],
      usd: Number(exchanges.reduce((sum, item) => sum + costOf(item).usd, 0).toFixed(4)),
      tools,
      messages: admin.tables.talent_messages.filter((row: Row) => !mark.messages.has(row.id)).map((row: Row) => ({ id: row.id, who: keyOf(row.user_id), role: row.role, type: row.message_type, content: row.content, hidden: row.payload?.hidden === true })),
      mails: network.externalCalls.slice(mark.external).filter(call => call.host === "api.resend.com" && (call.body as Row)?.to).map(call => ({ to: (call.body as Row).to, subject: (call.body as Row).subject, text: (call.body as Row).text ?? plain(String((call.body as Row).html ?? "")) })),
      // What Harper passed to the Harper team (their Slack in production; kept here, since nobody is there to read it).
      team: network.externalCalls.slice(mark.external).filter(call => call.host.endsWith("slack.com") && (call.body as Row)?.text).map(call => String((call.body as Row).text)),
      errors: lines.slice(mark.lines).filter(line => line.level === "error" || line.level === "after-error").map(line => line.text.slice(0, 600)),
    });
    if (error) terminal.error(`[world] ${what.kind} ${what.who ?? ""} failed: ${error.split("\n")[0]}`);
    return result;
  };

  /** Everything the queue would run now, for everyone, until nothing waits: runs the scheduler queued, wakes, guests' turns. */
  const drain = async () => {
    for (let round = 0; round < 12; round++) {
      let did = false;
      // Runs the scheduler queued (a default run, a reservation Harper made, a night's review).
      for (const run of [...(admin.tables.opportunity_discovery_run ?? [])].filter((row: Row) => row.status === "queued" && row.trigger_payload?.runContract === "career_agent_v1")) {
        const key = keyOf(run.talent_id);
        if (!key || overBudget()) { run.status = "cancelled"; continue; }
        did = true;
        const source = (run.trigger_payload?.sourceEvents ?? []).map((event: Row) => event.scheduleKey ?? event.sourceKind).join(", ");
        await ran({ kind: "background", who: key, trigger: run.trigger, source, instruction: run.trigger_payload?.instruction ?? null }, // Handed to Harper as accept_career_agent_run leaves it: in their conversation, no longer waiting in the queue.
          () => backgroundRun(ctxOf(key), { ...run, status: "handed_off", conversation_id: people.get(key)!.conversationId }));
      }
      const waiting = world.wakes.filter(item => item.payload);
      const byPerson = [...new Set(waiting.map(item => String(item.wake.personId)))];
      for (const personId of byPerson) {
        const key = keyOf(personId);
        const mine = world.wakes.filter(item => item.wake.personId === personId && item.payload);
        if (key) {
          if (overBudget()) { world.wakes = world.wakes.filter(item => !mine.includes(item)); continue; }
          did = true;
          const kinds = mine.map(item => item.wake.kind).join(", ");
          const result: any = await ran({ kind: "wake", who: key, wakes: mine.map(item => ({ kind: item.wake.kind, summary: item.payload?.summary, facts: item.payload?.facts })) },
            () => runStep(ctxOf(key), { type: "connection_wakes", keepClock: true }));
          if (!result) terminal.error(`[world] wake ${kinds} for ${key} returned nothing`);
          continue;
        }
        world.wakes = world.wakes.filter(item => !mine.includes(item));
        const guest = await guests.guestById(world.store, personId);
        if (!guest || overBudget()) continue;
        for (const item of mine) {
          did = true;
          const job = wakes.guestWakeJob(item.wake as any, item.payload as any);
          // The mail of this turn is kept in the store, not sent (no provider call here), so the record carries it itself.
          const what: Row = { kind: "guest_wake", who: `guest:${guest.email}`, wake: item.wake.kind, notice: job.guestTurn!.notice, guestMail: null };
          await ran(what, async () => {
            const mail = await guestTurn.runGuestTurn({ admin, guestId: guest.id, key: job.guestTurn!.key, notice: job.guestTurn!.notice });
            if (mail) what.guestMail = { to: guest.email, subject: mail.subject, text: mail.text };
            return mail;
          });
        }
      }
      // Work a turn handed to the queue (delegated pieces and their reports).
      for (const person of people.values()) {
        const open = (admin.tables.talent_external_operations ?? []).some((row: Row) => row.kind === "career_invocation" && row.user_id === person.userId && ["queued", "pending"].includes(row.status));
        if (!open || overBudget()) continue;
        did = true;
        await ran({ kind: "delegated_work", who: person.key }, () => runStep(ctxOf(person.key), { type: "invocations" }));
      }
      if (!did) return;
    }
  };

  /** The scans production's cron runs every minute: what is due for anyone, and requests between people. */
  const scan = async () => {
    const now = Date.now();
    const hour = new Date(now + SEOUL).getUTCHours(), minute = new Date(now + SEOUL).getUTCMinutes();
    const due = (admin.tables.talent_agent_schedules ?? []).some((row: Row) => row.status === "active" && row.next_run_at && Date.parse(row.next_run_at) <= now + DAY);
    // The scheduler: on the hour while something is due within a day, and once in the night for the day's reviews.
    if (minute === 0 && (due || hour === 3)) {
      try { await schedules.collectDueCareerWork({ admin, limit: 100 } as any); }
      catch (cause: any) { lines.push({ level: "error", text: `scheduler: ${cause?.message ?? cause}` }); record({ sim: new Date().toISOString(), kind: "scheduler_error", error: String(cause?.message ?? cause) }); }
    }
    const tick = await wakes.tickConnections(admin, { force: true });
    if (desk) await desk.step();
    return tick;
  };

  /**
   * What reached a person since they last looked: mails and messages in their chat. Mails and meeting invitations are
   * two lists, each with its own mark: read as one list with one mark, a new mail pushed the invitations along, so an
   * invitation already read showed again and the new mail never did (the people world, 2026-12-23).
   */
  const sentMails = (address: string) => network.externalCalls.filter(call => call.host === "api.resend.com" && [(call.body as Row)?.to].flat().includes(address))
    .map(call => ({ subject: String((call.body as Row).subject ?? ""), text: (call.body as Row).text ? String((call.body as Row).text) : plain(String((call.body as Row).html ?? "")) }));
  const invitationsTo = (address: string) => world.invitations.filter(mail => [mail.to].flat().includes(address))
    .map(mail => ({ subject: `[미팅 초대] ${mail.subject ?? ""}`, text: [mail.text ?? plain(String(mail.html ?? "")), mail.ics ? "(일정 파일 .ics 첨부)" : ""].filter(Boolean).join("\n") }));
  const news = (key: string, peek = false) => {
    const person = people.get(key)!;
    const messages = admin.tables.talent_messages.filter((row: Row) => row.user_id === person.userId && row.role === "assistant" && row.payload?.hidden !== true && Number(row.id) > person.seenMessage && String(row.content ?? "").trim());
    const sent = sentMails(person.persona.email).slice(person.seenMail);
    const invited = invitationsTo(person.persona.email).slice(person.seenInvitation);
    const mails = [...sent, ...invited];
    if (!peek) {
      person.seenMessage = Math.max(person.seenMessage, ...messages.map((row: Row) => Number(row.id)));
      person.seenMail += sent.length;
      person.seenInvitation += invited.length;
    }
    return { messages, mails };
  };
  /** A message as its reader sees it: a card in it shows what the card shows on the page. */
  const shown = async (key: string, content: string) => {
    const person = people.get(key)!;
    const cards = new Map<string, string>();
    for (const [, body] of String(content ?? "").matchAll(/\[\[career_ui:(\{[\s\S]*?\})\]\]/g)) {
      let card: Row;
      try { card = JSON.parse(body); } catch { continue; }
      if (card.type === "share" && typeof card.request === "string") {
        const room = /^rooms\/([^/]+)\/requests\/([^/]+)\/$/.exec(card.request), own = /^requests\/([^/]+)\/$/.exec(card.request);
        const home = room ? { kind: "room" as const, id: (await (await import("@/lib/connections/rooms")).roomBySlug(world.store, person.userId, room[1]))?.id ?? "" } : { kind: "person" as const, id: person.userId };
        const bundle = await requests.findRequest(world.store, home, (room?.[2] ?? own?.[1] ?? "")).catch(() => null);
        const file = bundle ? await world.store.readFile(requests.requestFile(bundle.request.id, requests.SHARE_FILE)) : null;
        cards.set(body, file ? `┌ [카드] 받는 분이 읽는 글\n${file.body.trim().split("\n").map((line: string) => `│ ${line}`).join("\n")}\n└` : "[카드: 받는 분이 읽는 글 — 글이 아직 없음]");
      } else if (card.type === "opportunities" && Array.isArray(card.roleIds)) {
        const rows = card.roleIds.map((id: string) => {
          const role = (admin.tables.company_roles ?? []).find((row: Row) => row.role_id === id);
          const company = role && (admin.tables.company_workspace ?? []).find((row: Row) => row.company_workspace_id === role.company_workspace_id);
          return role ? `│ ${company?.company_name ?? ""} · ${role.name} (${role.location_text ?? ""}${role.salary_range ? `, ${role.salary_range}` : ""}) — id ${id}` : `│ (없는 공고 ${id})`;
        });
        cards.set(body, `┌ [카드] 공고 ${rows.length}개\n${rows.join("\n")}\n└`);
      }
    }
    const byCard = new Map([...cards].map(([body, text]) => [JSON.stringify(JSON.parse(body)), text]));
    return readable(content, card => byCard.get(JSON.stringify(card)) ?? "");
  };
  const showNews = async (key: string) => {
    const { messages, mails } = news(key);
    const name = people.get(key)!.persona.profile?.name ?? key;
    if (!messages.length && !mails.length) return "";
    const texts = await Promise.all(messages.map((row: Row) => shown(key, row.content)));
    return [
      ...mails.map(mail => `📧 ${name}의 메일함 — 제목: ${mail.subject}\n${mail.text}`),
      ...messages.map((row: Row, index: number) => `💬 ${name}의 Harper 채팅 (${when(Date.parse(row.created_at))})\n${texts[index]}`),
    ].join("\n\n---\n\n");
  };

  // --- the pages, as text with the buttons a person could press ---
  const showScreen = async (key: string) => {
    const person = people.get(key)!;
    const session = await screens.openScreens(admin, { id: person.userId, email: person.persona.email });
    if (!session) return "이 계정에는 기회·요청 화면이 없습니다.";
    const view: any = await screens.screenOverview(session, person.persona.email);
    if (!view.on) return "이 계정에는 기회·요청 화면이 없습니다.";
    const act = (action: Row) => `act ${key} '${JSON.stringify(action)}'`;
    const out: string[] = [`# ${person.persona.profile?.name ?? key}의 화면 (${when(Date.now())})`];
    out.push("\n## 기회");
    const recs = (admin.tables.talent_opportunity_recommendation ?? []).filter((row: Row) => row.talent_id === person.userId && !row.feedback && !row.dismissed_at
      // Harper hid it (upsert_opportunities stage hidden): the page leaves it out, as the product's list does.
      && row.saved_stage !== "hidden");
    if (!view.asks.length && !view.open.length && !recs.length) out.push("(아직 아무것도 없음)");
    for (const ask of view.asks) {
      out.push(`\n### [받은 제안] ${ask.title}  — 상태: ${STAGE_WORDS[ask.stage] ?? ask.stage}${ask.changed ? " (글이 바뀜)" : ""}`, ask.text, ask.why ? `Harper가 떠올린 이유: ${ask.why}` : "");
      if (ask.other) out.push(`상대: ${ask.other.name ?? ""} ${ask.other.email ?? ""}`);
      for (const note of ask.notes) out.push(`  ${note.mine ? "내가 보낸 말" : "상대가 보낸 말"} (${when(Date.parse(note.at))}): ${note.text}`);
      if (ask.closedWhy) out.push(`닫히며 남긴 말: ${ask.closedWhy}`);
      if (ask.closedUnanswered) out.push("요청한 쪽이 답하지 않아 닫힘");
      // The note under the buttons is the page's own (ConnectionOpportunities.tsx): without it a tester could not know what a yes shares.
      if (ask.stage === "asked") out.push("  (좋다고 하면 요청한 쪽에 이름과 프로필이 전달돼요. 연락처는 서로 만나기로 한 뒤에 전달돼요.)", `  버튼 「좋아요」: ${act({ action: "answer_ask", name: ask.name, answer: "yes" })}`, `  버튼 「넘기기」: ${act({ action: "answer_ask", name: ask.name, answer: "no" })}`);
    }
    for (const open of view.open) out.push(`\n### [누구나 손들 수 있는 요청] ${open.title}`, ...(open.why ? [`  Harper가 고른 이유: ${open.why}`] : []), open.text, "  (관심 있다고 하면 요청한 쪽에 이름과 프로필이 전달돼요. 연락처는 서로 만나기로 한 뒤에 전달돼요.)", `  버튼 「관심 있어요」: ${act({ action: "answer_ask", name: open.name, answer: "yes" })}`);
    for (const rec of recs) {
      const role = (admin.tables.company_roles ?? []).find((row: Row) => row.role_id === rec.role_id);
      const company = (admin.tables.company_workspace ?? []).find((row: Row) => row.company_workspace_id === (role?.company_workspace_id ?? rec.company_workspace_id));
      out.push(`\n### [${role ? "공고" : "회사"}] ${company?.company_name ?? ""}${role ? ` · ${role.name}` : ""}`, rec.fit_summary ?? "", role ? `  버튼 「관심 있어요」: react ${key} ${role.role_id} like` : "", role ? `  버튼 「넘기기」: react ${key} ${role.role_id} pass "이유(선택)"` : "");
    }
    out.push(`\n카테고리: ${view.categories.length ? view.categories.map((category: Row) => `${category.title} (${category.items.length}개)`).join(", ") : "없음 (전체 한 목록)"}`);
    for (const category of view.categories) {
      out.push(`  - ${category.title}: ${category.text}${category.filling ? " (Harper가 채우는 중)" : ""}`);
      for (const item of category.items) out.push(`      · ${item.ref ?? item.name ?? JSON.stringify(item).slice(0, 160)}${item.why ? ` — ${item.why}` : ""}`);
      out.push(`      버튼 「더보기」: ${act({ action: "more", name: category.name })}`);
    }
    out.push(`  버튼 「카테고리 만들기」: ${act({ action: "make_category", title: "<이름>", text: "<무엇이 들어오면 좋은지>" })}`, `  버튼 「전체 더보기」: ${act({ action: "more", name: null })}`);
    out.push("\n## 요청");
    if (!view.requests.length) out.push("(내가 맡긴 요청 없음)");
    for (const request of view.requests as Row[]) {
      const state = request.closed ? "닫힘" : !request.started ? (request.share ? "Harper 제안(아직 요청하지 않음)" : "준비 중") : request.reach === "open" ? "모두에게 열어 둠" : "찾는 중";
      out.push(`\n### ${request.title}  — ${state}${request.hiring ? ` · 정규직 채용(${request.hiring})` : ""}`);
      if (request.share) out.push(`받는 분이 읽는 글:\n${request.share}`);
      if (request.asked !== null) out.push(`물어본 사람: ${request.asked}명`);
      else if (request.started && !request.reached && !request.hiring && !request.closed) out.push("아직 물어본 사람 없음");
      if (request.nextLookAt) out.push(`Harper가 다음에 다시 보는 날: ${when(Date.parse(request.nextLookAt))}`);
      if (request.found) out.push(`Harper가 찾은 사람들:\n${request.found}`);
      for (const one of request.people as Row[]) {
        out.push(`  · ${one.name ?? "(이름 없음)"} — ${one.headline} · ${STAGE_WORDS[one.stage] ?? one.stage}${one.waitingSince ? ` · ${when(Date.parse(one.waitingSince))}부터 내 답을 기다림` : ""}${one.contact ? ` · ${one.contact}` : ""}`);
        if (one.why) out.push(`      Harper가 떠올린 이유: ${one.why}`);
        if (one.meeting) out.push(`      미팅: ${when(Date.parse(one.meeting.start))} ~ ${seoul(Date.parse(one.meeting.end)).slice(11)} ${one.meeting.link}${one.meeting.over ? " (끝남)" : ""}`);
        for (const note of one.notes as Row[]) out.push(`      ${note.mine ? "내가 보낸 말" : "그분이 보낸 말"}: ${note.text}`);
        if (one.stage === "yes") out.push(`      버튼 「만나기」: ${act({ action: "decide", request: request.path, person: one.ref, decision: "meet" })}`, `      버튼 「넘기기」: ${act({ action: "decide", request: request.path, person: one.ref, decision: "pass" })}`);
      }
      if (!request.closed) out.push(`  버튼 「요청 닫기」: ${act({ action: "set_request", request: request.path, state: "closed" })}`);
    }
    out.push("\n## 방", view.rooms.length ? view.rooms.map((room: Row) => `- ${room.name} (${room.members}명, 요청 ${room.requests}개)`).join("\n") : "(없음)");
    out.push("\n## 설정 > 다른 분의 부탁 (다른 사람의 요청이 나를 찾을 때 읽는 글)", view.matching.text || "(비어 있음)");
    return out.filter(line => line !== "").join("\n");
  };

  // --- commands ---
  const HELP = `명령 (모두 '<사람>'은 이 세계의 사람 이름표):
  people                          이 세계에 누가 있는지
  now                             지금 시각
  say <사람> "<말>"               그 사람이 Harper 채팅에 쓴다. 버튼을 누르는 것도 버튼의 글자를 그대로 쓰면 된다
  screen <사람>                   그 사람의 기회·요청·방·설정 화면과 누를 수 있는 버튼
  act <사람> '<JSON>'             화면의 버튼을 누른다 (screen이 보여 준 줄을 그대로)
  react <사람> <공고 id> like|pass ["이유"]   공고 카드의 관심 있어요 / 넘기기
  inbox <사람>                    그 사람에게 새로 온 메일과 채팅 메시지
  mail <사람> "<답장>"            Harper가 보낸 메일에 답장한다
  wait <숫자>h|d [through]        시간이 흐른다. 이 세계의 누군가에게 무언가 도착하면 거기서 멈춘다 (through: 끝까지 간다)
  guests                          Harper가 메일로 연락한, 가입하지 않은 사람들과 받은 메일
  guest <메일 주소> "<답장>"      가입하지 않은 사람이 그 메일에 답장한다
  signup <사람>                   막 가입을 마친 사람: Harper의 첫 메시지를 받는다
  cost                            지금까지 쓴 모델 비용`;

  let chain: Promise<unknown> = Promise.resolve();
  const command = async (args: string[]): Promise<string> => {
    const [name, who, ...rest] = args;
    const after = async (key?: string) => {
      await drain();
      cost();
      return key ? showNews(key) : "";
    };
    switch (name) {
      case "help": return HELP;
      case "people": return [...people.values()].map(person => `${person.key}: ${person.persona.profile?.name} — ${person.persona.profile?.headline} <${person.persona.email}>${person.played ? "" : " (이 세계에 있지만 직접 움직이지 않는 사람)"}`).join("\n");
      case "now": return when(Date.now());
      case "cost": return `$${cost().toFixed(3)} / 한도 $${budget}${estimated ? ` (그중 $${estimated.toFixed(3)}은 가격표로 추정)` : ""}, 모델 호출 ${network.exchanges.length}회`;
      case "say": {
        if (overBudget()) return "이 세계의 모델 비용 한도에 닿았습니다.";
        const text = rest.join(" ");
        const person = people.get(who);
        if (!person) return `그런 사람이 없습니다. ${[...people.keys()].join(", ")}`;
        news(who);
        const from = lines.length;
        await ran({ kind: "say", who, text }, () => runStep(ctxOf(who), { type: "chat", message: text }));
        const shown = await after(who);
        const lost = lines.slice(from).some(line => (line.level === "error" || line.level === "after-error") && /Connection error|fetch failed|timed out|ECONNRESET|socket hang up/i.test(line.text));
        return shown || (lost ? "(연결 오류로 Harper의 답이 오지 않았습니다. 화면에 '다시 시도'가 떴다고 보고, 같은 말을 한 번 더 보내 보세요)" : "(Harper가 아무 답도 남기지 않았습니다)");
      }
      case "signup": {
        await ran({ kind: "signup", who }, () => runStep(ctxOf(who), { type: "first_contact", ...(receipts.has(who) ? { receipt: receipts.get(who) } : {}) }));
        return (await after(who)) || "(첫 메시지가 없습니다)";
      }
      case "screen": {
        if (!people.has(who)) return `그런 사람이 없습니다. ${[...people.keys()].join(", ")}`;
        const text = await showScreen(who);
        record({ sim: new Date().toISOString(), kind: "screen", who, text });
        return text;
      }
      case "act": {
        const action = JSON.parse(rest.join(" "));
        news(who, true);
        let refused = "";
        await ran({ kind: "act", who, action }, async () => {
          try { return await runStep(ctxOf(who), { type: "page", action }); }
          catch (cause: any) { refused = String(cause?.message ?? cause); return null; }
        });
        if (refused) return `화면이 이렇게 답했습니다: ${refused}`;
        const shown = await after(who);
        return `눌렀습니다.${shown ? `\n\n${shown}` : ""}`;
      }
      case "react": {
        const [role, action, ...reason] = rest;
        await ran({ kind: "react", who, role, action, reason: reason.join(" ") }, () => runStep(ctxOf(who), { type: "react", role, action: action === "like" ? "positive" : "negative", reason: reason.join(" ") || undefined }));
        return (await after(who)) || "눌렀습니다.";
      }
      case "inbox": return (await showNews(who)) || "새로 온 것이 없습니다.";
      case "mail": {
        const text = rest.join(" ");
        await ran({ kind: "mail_reply", who, text }, () => runStep(ctxOf(who), { type: "email", message: text }));
        return (await after(who)) || "(답장을 보냈습니다. 아직 온 것은 없습니다)";
      }
      case "guests": {
        const out: string[] = [];
        for (const file of await world.store.listFiles("guests/")) {
          let guest: Row;
          try { guest = JSON.parse(file.body); } catch { continue; }
          if (!guest?.email) continue;
          const mails = await guests.guestMails(world.store, guest.id);
          out.push(`## ${guest.email}${guest.name ? ` (${guest.name})` : ""}${guest.stoppedAt ? " — 더 받지 않기로 함" : ""}`,
            ...mails.filter(mail => mail.from !== "notice").map(mail => `${mail.from === "harper" ? "Harper → 그 사람" : "그 사람 → Harper"} (${when(Date.parse(mail.at))})${mail.subject ? ` 제목: ${mail.subject}` : ""}\n${mail.text}`));
        }
        return out.join("\n\n") || "Harper가 메일로 연락한, 가입하지 않은 사람이 없습니다.";
      }
      case "guest": {
        const guest = await guests.guestById(world.store, guests.guestIdOf(who));
        if (!guest) return `${who}에게 Harper가 연락한 적이 없습니다.`;
        const text = rest.join(" ");
        const before = (await guests.guestMails(world.store, guest.id)).length;
        await ran({ kind: "guest_reply", who: `guest:${guest.email}`, text }, () => guestTurn.runGuestTurn({ admin, guestId: guest.id, key: `mail:${randomUUID()}`, mail: { subject: "Re:", text, messageId: null } }));
        await after();
        const mails = (await guests.guestMails(world.store, guest.id)).slice(before + 1).filter(mail => mail.from === "harper");
        return mails.map(mail => `📧 ${guest.email}의 메일함${mail.subject ? ` — 제목: ${mail.subject}` : ""}\n${mail.text}`).join("\n\n") || "(Harper가 답장하지 않았습니다)";
      }
      case "wait": {
        const match = /^(\d+(?:\.\d+)?)(h|d)$/.exec(who ?? "");
        if (!match) return "wait 3d 또는 wait 5h 처럼 씁니다.";
        const through = rest.includes("through");
        // `quiet`: the one moving the clock isn't the one reading. What arrived stays unread, for the person's own `inbox`.
        const quiet = rest.includes("quiet");
        const until = Date.now() + Number(match[1]) * (match[2] === "d" ? DAY : HOUR);
        const from = Date.now();
        const played = [...people.values()].filter(person => person.played);
        let arrived = false;
        while (Date.now() < until && !overBudget()) {
          setClock(Math.min(Math.floor(Date.now() / HALF) * HALF + HALF, until));
          await scan();
          await drain();
          if (played.some(person => { const found = news(person.key, true); return found.messages.length + found.mails.length > 0; })) { arrived = true; if (!through) break; }
        }
        cost();
        record({ sim: new Date().toISOString(), kind: "time", from: new Date(from).toISOString(), to: new Date().toISOString() });
        const waiting = played.filter(person => { const found = news(person.key, true); return found.messages.length + found.mails.length > 0; }).map(person => person.key);
        const shown = quiet ? (waiting.length ? `(받은 것이 있음: ${waiting.join(", ")}. 각자 inbox로 읽습니다)` : "") : (await Promise.all(played.map(person => showNews(person.key)))).filter(Boolean).join("\n\n---\n\n");
        const guestNews = guestSent.splice(0).map(mail => `📧 (가입하지 않은 사람) ${mail.to}에게 간 메일 — 제목: ${mail.subject}\n${mail.text}`).join("\n\n---\n\n");
        const deskDue = desk ? await desk.due() : 0;
        return [`${when(from)} → ${when(Date.now())}${arrived && !through ? " (무언가 도착해서 멈춤)" : ""}${overBudget() ? " (모델 비용 한도에 닿아 멈춤)" : ""}`, shown || "(아무에게도 온 것이 없습니다)", guestNews, deskDue ? `(채용 데스크에 깨울 일 ${deskDue}건)` : ""].filter(Boolean).join("\n\n");
      }
      // --- the hiring desk, for whoever plays it (a Claude Code session, as in production) ---
      case "desk": {
        if (!desk) return "이 세계에는 채용 데스크가 없습니다.";
        if (who === "wakes") return await desk.pending();
        // The session commands production's desk uses (headhunter/src/session.ts): one wake at a time, in its own folder.
        if (who === "next") {
          const text = await desk.next();
          record({ sim: new Date().toISOString(), kind: "desk_next", output: text });
          return text;
        }
        if (who === "tools") return await desk.tools(rest[0]);
        if (who === "do") {
          const result = await desk.act(rest[0], rest[1], rest[2]);
          record({ sim: new Date().toISOString(), kind: "desk_act", wake: rest[0], tool: rest[1], args: result.args.slice(0, 8000), result: result.text.slice(0, 6000), error: result.error });
          await drain();
          return result.text;
        }
        if (who === "done") {
          const result = await desk.finish(rest[0], rest[1]);
          record({ sim: new Date().toISOString(), kind: "desk_done", wake: rest[0], conclusion: result.conclusion.slice(0, 6000), files: result.files });
          await drain();
          return result.text;
        }
        // Whoever plays the people the desk wrote to: what reached them, and their answer.
        if (who === "mails") return await desk.mails();
        if (who === "reply") {
          const text = await desk.reply(rest[0], rest.slice(1).join(" "));
          record({ sim: new Date().toISOString(), kind: "desk_reply", from: rest[0], text: rest.slice(1).join(" ") });
          return text;
        }
        if (who === "files") return await desk.files(rest[0]);
        return "desk wakes | desk next | desk tools <wake> | desk do <wake> <도구> <인자 JSON 파일> | desk done <wake> <결론 파일> | desk mails | desk reply <메일 주소> \"<답장>\" | desk files [경로 앞부분]";
      }
      // --- for whoever runs the world, not for the people in it ---
      case "state": {
        const files = (await world.store.listFiles("")).filter((item: Row) => !item.path.startsWith("index/"));
        if (who) return files.filter((item: Row) => item.path.includes(who)).map((item: Row) => `--- ${item.path}\n${item.body}`).join("\n\n") || "no such file";
        return [`now ${when(Date.now())}`, `cost $${cost().toFixed(3)}`, `pending wakes: ${world.wakes.map(item => `${keyOf(item.wake.personId) ?? item.wake.personId}:${item.wake.kind}`).join(", ") || "none"}`,
          `schedules: ${(admin.tables.talent_agent_schedules ?? []).map((row: Row) => `${keyOf(row.talent_id)}:${row.schedule_key}:${row.status}:next ${row.next_run_at ? seoul(Date.parse(row.next_run_at)) : "-"}`).join(" | ")}`,
          `files:\n${files.map((item: Row) => `  ${item.path} (${item.body.length})`).join("\n")}`, `sql errors: ${side.errors.length}`, `console errors: ${lines.filter(line => line.level === "error" || line.level === "after-error").length}`].join("\n");
      }
      case "scan": {
        const from = admin.rpcCalls.length;
        let result: unknown;
        try { result = await schedules.collectDueCareerWork({ admin, limit: 100 } as any); } catch (cause: any) { result = `threw: ${cause?.stack ?? cause}`; }
        return JSON.stringify({ result, rpc: admin.rpcCalls.slice(from).map((call: Row) => ({ name: call.name, ok: call.ok, error: call.error })), sqlErrors: side.errors.slice(-5) }, null, 1).slice(0, 6000);
      }
      case "rpc": {
        const { data, error } = await admin.rpc(who, JSON.parse(rest.join(" ").replace(/"@now"/g, JSON.stringify(new Date().toISOString())) || "{}"));
        return JSON.stringify({ data, error }, null, 1).slice(0, 8000);
      }
      case "errors": return [...lines.filter(line => line.level === "error" || line.level === "after-error").slice(-Number(who ?? 20)).map(line => `[${line.level}] ${line.text}`), ...side.errors.slice(-10).map((error: unknown) => `[sql] ${JSON.stringify(error).slice(0, 500)}`)].join("\n") || "no errors";
      case "workspace": {
        // The files Harper keeps for a person, as the nightly review and the next run read them.
        const person = people.get(who)!;
        const notes = (admin.tables.talent_notes ?? []).filter((row: Row) => row.talent_id === person.userId);
        const contexts = (admin.tables.talent_contexts ?? []).filter((row: Row) => row.talent_id === person.userId && !row.deleted_at);
        const files = (admin.tables.harper_files ?? admin.tables.career_workspace_files ?? []).filter((row: Row) => (row.user_id ?? row.talent_id) === person.userId);
        return [...files.map((row: Row) => `--- ${row.path}\n${row.content ?? row.body}`), ...notes.map((row: Row) => `--- note ${row.kind} ${row.title}\n${row.content}`), ...contexts.map((row: Row) => `- [${row.collection}${row.key ? `:${row.key}` : ""}] ${row.content}`)].join("\n");
      }
      // Found work: safety checks, a post on someone's page, their press, and what there is to read after (foundWork.ts).
      case "found": return (await import("./foundWork")).worldCommand({ admin, store: world.store, network, people, command }, [who, ...rest]);
      case "stop": setTimeout(() => process.exit(0), 200); return "stopping";
      default: return `모르는 명령입니다.\n${HELP}`;
    }
  };

  const server = createServer((request, response) => {
    let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => {
      // One command at a time: the clock and the stores are everyone's.
      const run = chain.then(async () => {
        const args = JSON.parse(body || "[]") as string[];
        const began = realNow();
        let text: string;
        try { text = await inWorld(() => command(args)); }
        catch (cause: any) { text = `명령이 실패했습니다: ${cause?.message ?? cause}`; lines.push({ level: "error", text: String(cause?.stack ?? cause) }); }
        if (!["state", "errors", "cost", "help", "now", "people", "workspace"].includes(args[0])) record({ sim: new Date().toISOString(), kind: "command", args, seconds: Math.round((realNow() - began) / 1000), output: text });
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        response.end(`${text}\n`);
      });
      chain = run.catch(() => undefined);
    });
  });
  server.listen(port, "127.0.0.1", () => {
    record({ sim: new Date().toISOString(), kind: "world", name: def.name, people: [...people.values()].map(person => ({ key: person.key, name: person.persona.profile?.name, headline: person.persona.profile?.headline, email: person.persona.email, played: person.played })) });
    terminal.log(`[world] ${def.name} on 127.0.0.1:${port} at ${when(Date.now())}; log ${resolve(logFile)}`);
  });
  await new Promise(() => undefined);
}

/**
 * The hiring desk of a world: the headhunter harness's own tables, guides and session commands on an embedded
 * database (headhunter/src), as production's desk has them. Whoever plays the desk (a Claude Code session, never a
 * model call) takes a wake with `next`, acts through Harper's tools with `do` and ends it with `done`, exactly as
 * `hh next/do/done` work. Nothing it writes to people leaves the process.
 *
 * What is made up: the people it can find. `desk.candidates` of the world file are public profiles in a folder the
 * wake points to in place of the web (as headhunter/src/sim.ts does), each with an address Harper's lookup "finds".
 * The shared guides (playbook/) are production's, read once into headhunter/workspace/world-seed/guides.json.
 */
async function openDesk(dir: string, name: string, def: Row, record: (event: Row) => void) {
  // session.ts keeps each wake's folder under headhunter/.runtime/wakes/<workspace>, read when it is first imported.
  process.env.HEADHUNTER_WORKSPACE = `world-${name}`;
  const root = resolve(process.cwd(), "headhunter");
  const harness = (file: string): Promise<any> => import(resolve(root, "src", file));
  const [deskDb, db, stored, clockModule, session, core] = await Promise.all([
    import("@/lib/connections/deskDb"), harness("db.ts"), harness("store.ts"), harness("clock.ts"), harness("session.ts"), harness("harness.ts"),
  ]);
  rmSync(resolve(root, ".runtime", "wakes", `world-${name}`), { recursive: true, force: true });
  const lite = await db.openLocal(mkdtempSync(join(tmpdir(), "world-desk-")));
  deskDb.setDeskDb({ query: (text: string, params?: unknown[]) => lite.query(text, params), tx: (work: any) => lite.tx((inside: any) => work((text: string, params?: unknown[]) => inside.query(text, params))) });
  const store = new stored.Store(lite);
  const clock = new clockModule.Clock();
  const seed = resolve(root, "workspace", "world-seed", "guides.json");
  if (existsSync(seed))
    for (const row of JSON.parse(readFileSync(seed, "utf8")) as Row[])
      if (String(row.path).startsWith("playbook/")) await lite.query("insert into public.headhunter_files (path, body, updated_at) values ($1, $2, $3) on conflict (path) do nothing", [row.path, row.body, new Date().toISOString()]);

  // Everything "public" in this world: profiles of the people there are to find, and pages about the company.
  const candidates: Row[] = def.candidates ?? [];
  const publicDir = `${dir}/public`;
  mkdirSync(`${publicDir}/people`, { recursive: true });
  for (const [file, body] of Object.entries((def.pages ?? {}) as Record<string, string>)) writeFileSync(`${publicDir}/${file}`, body);
  for (const person of candidates) writeFileSync(`${publicDir}/people/${person.id}.md`, `# ${person.name}\n\nPublic profile: ${person.profile}\n\n${person.public}\n`);
  const mails: Row[] = [];
  const world = {
    holdsOutbound: false,
    dispatch: async (mail: Row) => {
      mails.push({ at: new Date().toISOString(), ...mail });
      writeFileSync(`${dir}/desk-mails.json`, JSON.stringify(mails, null, 2));
      record({ sim: new Date().toISOString(), kind: "desk_mail", desk: mail.desk, party: mail.party, to: mail.to ?? null, subject: mail.subject ?? null, text: String(mail.text ?? mail.body ?? "").slice(0, 6000),
        // As the live channel does (headhunter/src/worlds.ts): the mail of a settled talk carries its calendar entry.
        ...(mail.meta?.meeting?.link ? { attached: "invite.ics" } : {}) });
      return { delivery: "sent", rfcMessageId: `<${mail.id}@world.test>` };
    },
    lookupContact: async (who: string, profile: string, at: any, when: Date) => {
      const ref = String(profile ?? "").toLowerCase();
      const hit = candidates.find(person => ref.includes(String(person.id).toLowerCase()) || person.name === String(who ?? "").trim());
      if (hit?.email) await at.recordLookup?.({ ref: profile, name: who, source: "harper-people-data", found: true, costUsd: 0, at: when.toISOString() });
      return hit?.email ? [hit.email] : [];
    },
    optedOut: async () => null, personRecords: async () => [], priorContact: async () => null, careerAccount: async () => null, ownHarper: async () => false,
    openMeetRoom: async () => "https://meet.google.com/world-made-up",
    sources: [
      "# What you can use",
      `A directory of public material: pages about the company, and public professional profiles under \`people/\`. It is everything that is publicly known in this setting; there is no other web, and Harper's people data has nobody else. Start with \`${resolve(publicDir)}\`.`,
      "Each profile gives the person's public profile link. Give that link for anyone you name, so Harper can refer to them.",
    ].join("\n\n"),
  };
  const h = { store, clock, world, runner: `world-${name}` };
  const now = () => { clock.set(new Date()); return clock.now(); };
  const personOf = async (email: string) => (await lite.query("select id, name from public.headhunter_people where $1 = any(emails)", [email]))[0] as Row | undefined;
  return {
    step: async () => { now(); },
    due: async () => { now(); return (await lite.query("select count(*)::int as n from public.headhunter_events where status = 'pending' and due_at <= $1", [new Date().toISOString()]))[0].n as number; },
    pending: async () => {
      now();
      const rows = await lite.query("select desk, count(*)::int as n, min(due_at) as first from public.headhunter_events where status = 'pending' group by desk order by min(due_at)");
      return rows.length ? rows.map((row: Row) => `${row.desk}: ${row.n}건 (${new Date(row.first) <= new Date() ? "지금 깨울 수 있음" : `${seoul(Date.parse(row.first))}부터`})`).join("\n") : "깨울 일이 없습니다.";
    },
    next: async () => { now(); return (await session.next(h, "live", true)) ?? "지금 깨울 일이 없습니다."; },
    tools: async (wake: string) => session.describeTools(h, session.loadWake(wake)),
    act: async (wake: string, tool: string, file: string) => {
      now();
      const saved = session.loadWake(wake);
      const args = readFileSync(session.ownFile(saved, file), "utf8");
      const result = await session.act(h, saved, tool, JSON.parse(args));
      return { args, text: String(result.text), error: Boolean(result.error) };
    },
    finish: async (wake: string, file: string) => {
      now();
      const saved = session.loadWake(wake);
      const conclusion = readFileSync(session.ownFile(saved, file), "utf8");
      const before = new Map((await lite.query("select path, updated_at from public.headhunter_files")).map((row: Row) => [row.path, String(row.updated_at)]));
      await session.finish(h, saved, conclusion);
      const files = (await lite.query("select path, body, updated_at from public.headhunter_files order by path")).filter((row: Row) => before.get(row.path) !== String(row.updated_at) && !String(row.path).startsWith("playbook/"))
        .map((row: Row) => ({ path: row.path, body: String(row.body).slice(0, 6000) }));
      return { conclusion, files, text: `Wake ${wake} is closed. ${await (async () => { const n = (await lite.query("select count(*)::int as n from public.headhunter_events where status = 'pending' and due_at <= $1", [new Date().toISOString()]))[0].n; return n ? `${n} more waiting at the desks; another session takes them.` : "Nothing else is due now."; })()}` };
    },
    mails: async () => mails.length ? mails.map(mail => `--- ${seoul(Date.parse(mail.at))} · ${mail.desk} · to ${JSON.stringify(mail.to ?? mail.party)}${mail.subject ? ` · 제목: ${mail.subject}` : ""}\n${String(mail.text ?? mail.body ?? "")}`).join("\n\n") : "데스크가 밖으로 보낸 메일이 없습니다.",
    reply: async (email: string, text: string) => {
      now();
      const person = await personOf(email);
      if (!person) return `${email}에게 데스크가 연락한 적이 없습니다.`;
      await core.ingest(h, `people/${person.id}`, "person", person.name, text, new Date());
      return `${person.name}의 답장이 도착했습니다 (people/${person.id}).`;
    },
    files: async (prefix = "") => (await lite.query("select path, length(body) as n from public.headhunter_files where path like $1 order by path", [`${prefix}%`])).map((row: Row) => `${row.path} (${row.n})`).join("\n") || "(없음)",
  };
}
