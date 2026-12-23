/**
 * The network boundary of the Harper redesign comparison. Model providers are called for real and
 * every request and response is kept. Search, pages, mail delivery and other services answer from the
 * case's frozen market or with a receipt, so both runtimes see the same world and nothing leaves the
 * machine except model calls. Gmail and Google Calendar (through Composio) answer from the case's mailbox and
 * calendar; mail sent and events written during the case join them.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, randomUUID } from "node:crypto";

export type MarketPage = { url: string; title: string; text: string; publishedDate?: string; company?: string };
/**
 * A message in the person's Gmail. `date`: ISO, "-2d" / "-3h" / "-10m" from the case's first mail read, or "-2d 09:30"
 * (a Seoul clock time that many days away). Without `labels` a message is SENT when it is from the mailbox's own address
 * (the address its mail is most often sent to), else INBOX, and also UNREAD unless that address wrote later in the thread.
 */
export type MailFixture = {
  threadId: string; messageId: string; from: string; to: string; subject: string; date: string; body: string;
  labels?: string[]; cc?: string; replyTo?: string;
};
/** An event on the person's primary Google Calendar. start/end: a fixture time as for mail, "YYYY-MM-DD" (all day) or Google's {dateTime|date, timeZone}. */
export type CalendarFixture = {
  id: string; summary: string; start: string | Record<string, unknown>; end: string | Record<string, unknown>;
  description?: string; location?: string; attendees?: Array<string | Record<string, unknown>>;
};
/** The application form a browser run finds at a URL (providers.ts). A field of type "file" asks for an attachment. */
export type ApplicationFixture = {
  fields: Array<{ label: string; type: string; required?: boolean; options?: string[] }>;
  submitNote?: string;
};
export type ProviderExchange = {
  caseId: string; arm: string; index: number; host: string; path: string; model?: string;
  request: unknown; response?: unknown; status?: number; elapsedMs: number; usage?: Record<string, number>;
};
export type ExternalCall = { caseId: string; arm: string; host: string; path: string; method: string; body?: unknown; answer: string };

export type Scope = {
  caseId: string; arm: string; market: MarketPage[];
  mailbox?: MailFixture[]; calendar?: CalendarFixture[]; applications?: Record<string, ApplicationFixture>;
};
export const networkScope = new AsyncLocalStorage<Scope>();
export const exchanges: ProviderExchange[] = [];
export const externalCalls: ExternalCall[] = [];
/** Emails the person sent to Harper, by the provider ID their inbound event carries. */
export const receivedEmails = new Map<string, Record<string, unknown>>();

const PROVIDERS = new Set(["api.openai.com", "api.anthropic.com", "openrouter.ai"]);

function words(text: string) {
  return [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 1))];
}

/** Pages whose title or text share the most words with the query. */
export function searchMarket(market: MarketPage[], query: string, limit = 8) {
  const wanted = words(query);
  return market
    .map(page => {
      const haystack = `${page.title} ${page.company ?? ""} ${page.text}`.toLowerCase();
      return { page, score: wanted.filter(word => haystack.includes(word)).length };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(entry => entry.page);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function parseBody(init?: RequestInit) {
  if (!init?.body || typeof init.body !== "string") return undefined;
  try { return JSON.parse(init.body); } catch { return init.body; }
}

/** Usage fields the providers report, normalised for cost and context comparisons. */
function usageOf(response: any): Record<string, number> | undefined {
  const usage = response?.usage;
  if (!usage || typeof usage !== "object") return undefined;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(usage)) {
    if (typeof value === "number") out[key] = value;
    else if (value && typeof value === "object")
      for (const [inner, number] of Object.entries(value as Record<string, unknown>))
        if (typeof number === "number") out[`${key}.${inner}`] = number;
  }
  return out;
}

/** Reads a streamed (SSE) provider response into its final event, keeping usage. */
async function captureStream(response: Response) {
  const text = await response.clone().text();
  const events = text.split(/\n\n/).flatMap(block => {
    const data = block.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).join("");
    if (!data || data === "[DONE]") return [];
    try { return [JSON.parse(data)]; } catch { return []; }
  });
  const completed = [...events].reverse().find(event => event?.type === "response.completed")?.response;
  const anthropicStart = events.find(event => event?.type === "message_start")?.message;
  const anthropicDelta = [...events].reverse().find(event => event?.type === "message_delta");
  if (completed) return { final: completed, events: events.length };
  if (anthropicStart) {
    // The words of the answer, which message_start does not carry: a background run that ends without a tool call
    // leaves nothing else to read its decision from.
    const said = events.flatMap(event => event?.type === "content_block_delta" && event.delta?.type === "text_delta" ? [String(event.delta.text ?? "")] : []).join("");
    // The tools it called, which arrive as blocks after message_start: a run's record names them from here.
    const blocks = new Map<number, { type: "tool_use"; id?: string; name: string; json: string }>();
    for (const event of events) {
      if (event?.type === "content_block_start" && event.content_block?.type === "tool_use") blocks.set(event.index, { type: "tool_use", id: event.content_block.id, name: event.content_block.name, json: "" });
      if (event?.type === "content_block_delta" && event.delta?.type === "input_json_delta" && blocks.has(event.index)) blocks.get(event.index)!.json += event.delta.partial_json ?? "";
    }
    const called = [...blocks.values()].map(({ json, ...block }) => { let input: unknown = {}; try { input = json ? JSON.parse(json) : {}; } catch { input = { unparsed: json }; } return { ...block, input }; });
    return { final: { ...anthropicStart, ...(called.length ? { content: called } : {}), usage: { ...anthropicStart.usage, ...anthropicDelta?.usage }, stop_reason: anthropicDelta?.delta?.stop_reason ?? anthropicStart.stop_reason }, events: events.length, ...(said ? { text: said } : {}) };
  }
  const chunks = events.filter(event => event?.choices);
  const usageChunk = [...chunks].reverse().find(event => event.usage);
  return { final: { usage: usageChunk?.usage }, events: events.length, raw: text.length > 200_000 ? text.slice(0, 200_000) : text };
}

/**
 * Clients that open their own sockets (a database driver, an SDK on node:http) never pass through fetch.
 * Every TCP connection except to the model providers is refused and kept as an external call.
 */
export function installSocketGuard() {
  const net = require("node:net") as typeof import("node:net");
  const connect = net.Socket.prototype.connect as (...args: unknown[]) => unknown;
  const allowed = new Set([...PROVIDERS, "localhost", "127.0.0.1", "::1"]);
  net.Socket.prototype.connect = function (this: import("node:net").Socket, ...args: unknown[]) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const options = first && typeof first === "object" ? first as { host?: string; port?: number | string; path?: string } : undefined;
    const path = options?.path ?? (typeof first === "string" && !/^\d+$/.test(first) ? first : undefined);
    const host = options ? options.host ?? "localhost" : typeof args[1] === "string" ? args[1] : "localhost";
    const port = options ? options.port : first;
    if (path || allowed.has(host)) return connect.apply(this, args);
    const scope = networkScope.getStore();
    externalCalls.push({ caseId: scope?.caseId ?? "unscoped", arm: scope?.arm ?? "unscoped", host, path: `:${port ?? ""}`, method: "SOCKET", answer: "blocked" });
    process.nextTick(() => this.destroy(new Error(`The evaluation network has no ${host}:${port ?? ""}`)));
    return this;
  } as typeof net.Socket.prototype.connect;
}

export function installNetworkGuard(realFetch: typeof fetch) {
  installSocketGuard();
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const scope = networkScope.getStore();
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const body = parseBody(init);
    if (PROVIDERS.has(url.hostname)) {
      // Ablation (e.g. HARPER_EVAL_DROP_TOOLS=delegate): the model never sees these tools, whatever built the request.
      const dropped = (process.env.HARPER_EVAL_DROP_TOOLS ?? "").split(",").map(name => name.trim()).filter(Boolean);
      if (dropped.length && Array.isArray((body as any)?.tools)) {
        (body as any).tools = (body as any).tools.filter((tool: any) => !dropped.includes(tool?.name ?? tool?.function?.name));
        init = { ...init, body: JSON.stringify(body) };
      }
      const began = Date.now();
      const record: ProviderExchange = {
        caseId: scope?.caseId ?? "unscoped", arm: scope?.arm ?? "unscoped", index: exchanges.length,
        host: url.hostname, path: url.pathname, model: (body as any)?.model, request: body, elapsedMs: 0,
      };
      exchanges.push(record);
      const response = await realFetch(input, init);
      record.status = response.status;
      const type = response.headers.get("content-type") ?? "";
      if (type.includes("text/event-stream")) {
        // Read the copy after the caller finishes with the stream; the caller's timing is unchanged.
        void captureStream(response).then(captured => {
          record.response = captured;
          record.usage = usageOf(captured.final);
          record.elapsedMs = Date.now() - began;
        }).catch(() => {});
      } else {
        const copy = await response.clone().text();
        try { record.response = JSON.parse(copy); } catch { record.response = copy.slice(0, 20_000); }
        record.usage = usageOf(record.response);
        record.elapsedMs = Date.now() - began;
      }
      return response;
    }
    const note = (answer: string) => externalCalls.push({ caseId: scope?.caseId ?? "unscoped", arm: scope?.arm ?? "unscoped", host: url.hostname, path: url.pathname, method, body, answer });
    const market = scope?.market ?? [];
    if (url.hostname === "api.exa.ai") {
      const query = String((body as any)?.query ?? "");
      const ids: string[] = (body as any)?.ids ?? (body as any)?.urls ?? [];
      const found = url.pathname.includes("contents")
        ? market.filter(page => ids.includes(page.url))
        : searchMarket(market, query, Number((body as any)?.numResults ?? 8));
      note(`${found.length} frozen result(s)`);
      return json({
        requestId: `fixture-${externalCalls.length}`,
        results: found.map(page => ({ id: page.url, url: page.url, title: page.title, publishedDate: page.publishedDate ?? null, author: null,
          text: page.text, summary: page.text.slice(0, 400), highlights: [page.text.slice(0, 300)], highlightScores: [1] })),
        costDollars: { total: 0 },
      });
    }
    if (url.hostname === "backend.composio.dev") {
      const answered = answerComposio(url, method, body, scope, note);
      if (answered) return answered;
    }
    if (url.hostname === COMPOSIO_FILES && method === "PUT") {
      note("attachment received");
      return new Response(null, { status: 200 });
    }
    if (url.hostname === "api.resend.com") {
      // An email the person sent to Harper (steps.ts "email"), read back as Resend's receiving API returns it.
      const received = /^\/emails\/receiving\/([^/]+)(\/attachments)?$/.exec(url.pathname);
      if (received && method === "GET") {
        const email = receivedEmails.get(decodeURIComponent(received[1]));
        note(email ? "received email" : "received email missing");
        if (!email) return new Response("not found", { status: 404 });
        return json(received[2] ? { data: [] } : email);
      }
      note("delivery receipt");
      return json({ id: `fixture-email-${externalCalls.length}` });
    }
    if (url.hostname.endsWith("slack.com")) {
      note("slack ok");
      return json({ ok: true, ts: String(Date.now() / 1000), channel: "CFIXTURE" });
    }
    // Usage logging opens its own client to the (invalid) project URL; its writes are accepted and dropped.
    if (url.hostname === "evaluation.invalid" && /\/rest\/v1\/(llm_logs|logs)$/.test(url.pathname) && method === "POST") {
      note("log write dropped");
      return new Response("[]", { status: 201, headers: { "content-type": "application/json" } });
    }
    // The test-account check also opens its own client; the synthetic people are treated as real accounts,
    // so outside actions reach the delivery receipts above instead of the test-account refusal.
    if (url.hostname === "evaluation.invalid" && url.pathname === "/rest/v1/rpc/is_talent_test_account") {
      note("not a test account");
      return json(false);
    }
    const page = market.find(entry => entry.url === url.toString() || entry.url === `${url.origin}${url.pathname}`);
    if (page && method === "GET") {
      note("frozen page");
      return new Response(`<html><head><title>${page.title}</title></head><body><article><h1>${page.title}</h1>${page.text.split("\n").map(line => `<p>${line}</p>`).join("")}</article></body></html>`,
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    note("blocked");
    return new Response(`The evaluation network has no ${url.hostname}${url.pathname}.`, { status: 503, headers: { "content-type": "text/plain" } });
  };
}

// --- Gmail and Google Calendar through Composio -------------------------------------------------------------------

type Row = Record<string, any>;
const COMPOSIO_FILES = "composio-files.evaluation.invalid";
const SEOUL = 9 * 3_600_000;
const DAY = 86_400_000;
const SCOPES = {
  gmail: ["https://mail.google.com/", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/gmail.send"],
  googlecalendar: ["https://www.googleapis.com/auth/calendar", "https://www.googleapis.com/auth/calendar.events"],
};
const AUTH_CONFIG_ENV = { gmail: "COMPOSIO_GMAIL_AUTH_CONFIG_ID", googlecalendar: "COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID" };
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const list = (value: unknown) => (Array.isArray(value) ? value : value ? [value] : []).map(String).filter(Boolean);
const addresses = (value: unknown) => String(value ?? "").toLowerCase().match(/[^\s<>,;"']+@[^\s<>,;"']+/g) ?? [];

/** The Composio account id the fixture answers as ACTIVE for this person, owned by that user id, with every scope the product checks. */
export function fixtureAccountId(toolkit: "gmail" | "googlecalendar", userId: string) {
  return `ca_${toolkit}_${userId}`;
}

function fixtureAccount(id: string) {
  const match = /^ca_(gmail|googlecalendar)_(.+)$/.exec(id);
  if (!match) return null;
  const toolkit = match[1] as keyof typeof SCOPES;
  return {
    id, user_id: match[2], status: "ACTIVE", is_disabled: false, toolkit: { slug: toolkit },
    auth_config: { id: process.env[AUTH_CONFIG_ENV[toolkit]] ?? null, is_disabled: false },
    data: { scope: SCOPES[toolkit].join(" ") },
  };
}

/** ISO, "YYYY-MM-DD" (all day), "-2d" / "+3h" / "-10m" from `now`, or "+1d 15:00" (a Seoul clock time that many days away); "@" may lead. */
export function fixtureTime(value: string, now = Date.now()): { ms: number; date?: string } {
  const text = value.trim().replace(/^@/, "");
  const day = /^([+-]\d+)d\s+(\d{1,2}):(\d{2})$/.exec(text);
  if (day) {
    const local = new Date(now + SEOUL + Number(day[1]) * DAY);
    return { ms: Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), Number(day[2]), Number(day[3])) - SEOUL };
  }
  const offset = /^([+-])(\d+)([dhm])$/.exec(text);
  if (offset) return { ms: now + (offset[1] === "-" ? -1 : 1) * Number(offset[2]) * { d: DAY, h: 3_600_000, m: 60_000 }[offset[3] as "d"] };
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { ms: Date.parse(`${text}T00:00:00+09:00`), date: text };
  const ms = Date.parse(text);
  if (Number.isNaN(ms)) throw new Error(`Fixture time "${value}" is not a time`);
  return { ms };
}

const seoulIso = (ms: number) => new Date(ms + SEOUL).toISOString().replace(/\.\d{3}Z$/, "+09:00");
const utcIso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** The wall clock of a time zone at an instant, read as if it were UTC (throws for an unknown zone). */
function wallClock(ms: number, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric",
    day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(new Date(ms)).map(part => [part.type, Number(part.value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** A local date-time in a time zone, as epoch ms (Google accepts dateTime without an offset when timeZone is given). */
function zoned(local: string, timeZone: string) {
  const asUtc = Date.parse(`${local.replace(/(T\d{2}:\d{2})$/, "$1:00")}Z`);
  if (!Number.isFinite(asUtc)) return null;
  try { return asUtc - (wallClock(asUtc, timeZone) - asUtc); } catch { return null; }
}

/** RFC 3339 with the zone's own offset, as Google returns an event's dateTime. */
function zonedIso(ms: number, timeZone: string) {
  const second = Math.floor(ms / 1000) * 1000;
  let offset: number;
  try { offset = Math.round((wallClock(second, timeZone) - second) / 60_000); } catch { return utcIso(ms); }
  const size = Math.abs(offset);
  return `${new Date(second + offset * 60_000).toISOString().slice(0, 19)}${offset < 0 ? "-" : "+"}${String(Math.floor(size / 60)).padStart(2, "0")}:${String(size % 60).padStart(2, "0")}`;
}

function boundaryMs(value: unknown) {
  const boundary = record(value);
  const zone = typeof boundary.timeZone === "string" && boundary.timeZone ? boundary.timeZone : "Asia/Seoul";
  if (typeof boundary.dateTime === "string") {
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(boundary.dateTime)) return zoned(boundary.dateTime, zone);
    const ms = Date.parse(boundary.dateTime);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof boundary.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(boundary.date)) return zoned(`${boundary.date}T00:00:00`, zone);
  return null;
}

/** A written event's start or end as Google stores it: dateTime with the offset of its time zone. */
function storedBoundary(value: unknown) {
  const boundary = record(value);
  const ms = typeof boundary.dateTime === "string" ? boundaryMs(boundary) : null;
  if (ms === null) return value;
  return { ...boundary, dateTime: zonedIso(ms, typeof boundary.timeZone === "string" && boundary.timeZone ? boundary.timeZone : "Asia/Seoul") };
}

type Mail = Omit<MailFixture, "labels"> & { at: number; labels: string[]; bcc?: string; html?: boolean; attachments: string[] };
type World = { owner: string; mail: Mail[]; events: Map<string, Row> };

/** One case's mailbox and calendar. The scope's fixtures are copied, so writes stay with this case and repeats start clean. */
const worlds = new WeakMap<object, World>();
const outsideCase = {};
let etagSerial = 0;

function stampEvent(world: World, event: Row, createdMs = Date.now()) {
  const now = Date.now();
  const stamped: Row = {
    kind: "calendar#event", status: "confirmed", eventType: "default", sequence: 0, reminders: { useDefault: true },
    creator: { email: world.owner, self: true }, organizer: { email: world.owner, self: true }, iCalUID: `${event.id}@google.com`,
    htmlLink: `https://www.google.com/calendar/event?eid=${Buffer.from(`${event.id} ${world.owner}`).toString("base64url")}`,
    ...event, created: event.created ?? new Date(createdMs).toISOString(), updated: new Date(now).toISOString(),
    etag: `"${now}${String(++etagSerial).padStart(4, "0")}"`,
  };
  return Object.fromEntries(Object.entries(stamped).filter(([, value]) => value !== undefined));
}

function attendeesOf(world: World, value: unknown) {
  if (!Array.isArray(value)) return undefined;
  return value.map(person => {
    const entry = typeof person === "string" ? { email: person } : record(person);
    const self = addresses(entry.email)[0] === world.owner;
    return { responseStatus: self ? "accepted" : "needsAction", ...(self ? { self: true } : {}), ...entry };
  });
}

function worldOf(scope: Scope | undefined): World {
  const key = scope ?? outsideCase;
  const existing = worlds.get(key);
  if (existing) return existing;
  const now = Date.now();
  const counts = new Map<string, number>();
  for (const message of scope?.mailbox ?? [])
    if (!message.labels || message.labels.includes("INBOX"))
      for (const address of addresses(message.to)) counts.set(address, (counts.get(address) ?? 0) + 1);
  const owner = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "me@evaluation.invalid";
  const mail = (scope?.mailbox ?? []).map(message => ({ ...message, at: fixtureTime(message.date, now).ms, attachments: [] as string[] }));
  const sentByOwner = (message: { from: string }) => addresses(message.from)[0] === owner;
  // Without labels: the owner's mail is SENT; other mail is INBOX, and UNREAD until the owner writes later in its thread.
  const labelsOf = (message: (typeof mail)[number]) => message.labels ?? (sentByOwner(message) ? ["SENT"]
    : mail.some(other => other.threadId === message.threadId && other.at > message.at && sentByOwner(other)) ? ["INBOX"] : ["INBOX", "UNREAD"]);
  const world: World = { owner, mail: mail.map(message => ({ ...message, labels: labelsOf(message) })), events: new Map() };
  const boundary = (value: CalendarFixture["start"]) => {
    if (typeof value !== "string") return value;
    const time = fixtureTime(value, now);
    return time.date ? { date: time.date } : { dateTime: seoulIso(time.ms), timeZone: "Asia/Seoul" };
  };
  for (const event of scope?.calendar ?? [])
    world.events.set(event.id, stampEvent(world, { id: event.id, summary: event.summary, description: event.description, location: event.location,
      start: boundary(event.start), end: boundary(event.end), attendees: attendeesOf(world, event.attendees) }, now - 7 * DAY));
  worlds.set(key, world);
  return world;
}

const threadOf = (world: World, threadId: string) => world.mail.filter(mail => mail.threadId === threadId).sort((a, b) => a.at - b.at);
const rfcId = (mail: Mail) => `<${mail.messageId}@mail.evaluation.invalid>`;
const snippetOf = (mail: Mail) => mail.body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);

function payloadOf(world: World, mail: Mail) {
  const earlier = threadOf(world, mail.threadId).filter(item => item.at < mail.at).map(rfcId);
  const headers = [
    ["From", mail.from], ["To", mail.to], ["Cc", mail.cc], ["Reply-To", mail.replyTo], ["Subject", mail.subject],
    ["Date", new Date(mail.at).toUTCString()], ["Message-ID", rfcId(mail)],
    ["In-Reply-To", earlier.at(-1)], ["References", earlier.length ? earlier.join(" ") : undefined],
  ].filter(([, value]) => value).map(([name, value]) => ({ name, value }));
  return { partId: "", mimeType: mail.html ? "text/html" : "text/plain", filename: "", headers,
    body: { size: Buffer.byteLength(mail.body), data: Buffer.from(mail.body).toString("base64url") } };
}

/** Composio's parsed message (GMAIL_FETCH_EMAILS, GMAIL_FETCH_MESSAGE_BY_THREAD_ID, GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID). */
function parsedMessage(world: World, mail: Mail, content: boolean) {
  return {
    messageId: mail.messageId, threadId: mail.threadId, messageTimestamp: new Date(mail.at).toISOString(), labelIds: mail.labels,
    sender: mail.from, to: mail.to, ...(mail.cc ? { cc: mail.cc } : {}), subject: mail.subject,
    preview: { subject: mail.subject, body: snippetOf(mail) },
    attachmentList: mail.attachments.map(filename => ({ filename, mimeType: "application/octet-stream" })),
    ...(content ? { messageText: mail.body, payload: payloadOf(world, mail) } : {}),
  };
}

/** Gmail's own message resource (GMAIL_FETCH_THREAD). */
function gmailMessage(world: World, mail: Mail) {
  return { id: mail.messageId, threadId: mail.threadId, labelIds: mail.labels, snippet: snippetOf(mail), internalDate: String(mail.at),
    sizeEstimate: Buffer.byteLength(mail.body), payload: payloadOf(world, mail) };
}

function ageMs(value: string) {
  const match = /^(\d+)([hdmy])$/i.exec(value);
  return match ? Number(match[1]) * { h: 3_600_000, d: DAY, m: 30 * DAY, y: 365 * DAY }[match[2].toLowerCase() as "d"] : NaN;
}

function mailDate(value: string) {
  if (/^\d{9,}$/.test(value)) return Number(value) * 1000;
  const date = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(value);
  return date ? Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])) - SEOUL : NaN;
}

/**
 * Gmail search, roughly. Operators (from:, to:, subject:, in:/label:, is:, newer_than:, older_than:, after:, before:, has:attachment)
 * filter, and the values of one operator are alternatives; other words rank the rest as searchMarket does. Spam and trash
 * are left out unless the query names them or in:anywhere.
 */
function searchMail(world: World, query: string) {
  const filters = new Map<string, Array<(mail: Mail) => boolean>>();
  const excluded: Array<(mail: Mail) => boolean> = [];
  const terms: string[] = [], unwanted: string[] = [];
  let everywhere = false;
  const text = (mail: Mail) => `${mail.subject} ${mail.from} ${mail.to} ${mail.cc ?? ""} ${mail.body}`.toLowerCase();
  const labelled = (mail: Mail, label: string) => mail.labels.some(item => item.toLowerCase().replace(/[\s/]+/g, "-") === label);
  for (const token of query.replace(/[{}()]/g, " ").matchAll(/(-)?(?:([a-z_]+):)?(?:"([^"]*)"|(\S+))/gi)) {
    const negate = Boolean(token[1]), field = token[2]?.toLowerCase(), value = (token[3] ?? token[4] ?? "").toLowerCase();
    let test: ((mail: Mail) => boolean) | undefined;
    switch (field) {
      case undefined:
        if (/^(or|and)$/.test(value)) continue;
        (negate ? unwanted : terms).push(...(token[3] !== undefined ? [value] : words(value)));
        continue;
      case "from": test = mail => mail.from.toLowerCase().includes(value); break;
      case "to": case "deliveredto": test = mail => `${mail.to} ${mail.cc ?? ""} ${mail.bcc ?? ""}`.toLowerCase().includes(value); break;
      case "cc": test = mail => (mail.cc ?? "").toLowerCase().includes(value); break;
      case "subject": test = mail => words(value).every(word => mail.subject.toLowerCase().includes(word)); break;
      case "in": case "label":
        if (["anywhere", "all"].includes(value)) { everywhere = true; continue; }
        if (["spam", "trash"].includes(value)) everywhere = true;
        test = mail => labelled(mail, value);
        break;
      case "is": test = value === "read" ? mail => !labelled(mail, "unread") : mail => labelled(mail, value); break;
      case "newer_than": case "older_than": {
        const age = ageMs(value);
        if (!Number.isFinite(age)) continue;
        test = field === "newer_than" ? mail => mail.at >= Date.now() - age : mail => mail.at < Date.now() - age;
        break;
      }
      case "after": case "newer": case "before": case "older": {
        const at = mailDate(value);
        if (!Number.isFinite(at)) continue;
        test = field === "after" || field === "newer" ? mail => mail.at >= at : mail => mail.at < at;
        break;
      }
      case "has": if (value === "attachment") test = mail => mail.attachments.length > 0; break;
      case "rfc822msgid": test = mail => rfcId(mail).toLowerCase().includes(value); break;
      case "category": case "filename": case "list": case "larger": case "smaller": case "size": continue;
      default:
        // Not an operator ("https://…" splits like one): the token is search words.
        (negate ? unwanted : terms).push(...words(`${field}:${value}`));
        continue;
    }
    if (!test) continue;
    if (negate) excluded.push(test);
    else filters.set(field, [...(filters.get(field) ?? []), test]);
  }
  return world.mail
    .filter(mail => (everywhere || !mail.labels.some(label => ["SPAM", "TRASH"].includes(label.toUpperCase())))
      && [...filters.values()].every(tests => tests.some(test => test(mail)))
      && !excluded.some(test => test(mail)) && !unwanted.some(term => text(mail).includes(term)))
    .map(mail => ({ mail, score: terms.filter(term => text(mail).includes(term)).length }))
    .filter(entry => !terms.length || entry.score > 0)
    .sort((a, b) => b.score - a.score || b.mail.at - a.mail.at)
    .map(entry => entry.mail);
}

/** A message sent from the mailbox: a new thread, or a reply in an existing one. */
function sendMail(world: World, args: Row, threadId?: string) {
  const thread = threadId ? threadOf(world, threadId) : [];
  const recipients = [args.recipient_email, ...list(args.extra_recipients)].filter(Boolean).map(String);
  const lastInbound = [...thread].reverse().find(mail => !mail.labels.includes("SENT"));
  const id = randomBytes(8).toString("hex");
  const subject = thread[0] ? (/^re:/i.test(thread[0].subject) ? thread[0].subject : `Re: ${thread[0].subject}`) : String(args.subject ?? "");
  const at = Math.max(Date.now(), (thread.at(-1)?.at ?? 0) + 1000);
  const mail: Mail = {
    messageId: id, threadId: threadId ?? id, from: world.owner, subject, date: new Date(at).toISOString(), at, labels: ["SENT"],
    to: recipients.length ? recipients.join(", ") : lastInbound?.replyTo ?? lastInbound?.from ?? "",
    cc: list(args.cc).join(", ") || undefined, bcc: list(args.bcc).join(", ") || undefined,
    body: String((threadId ? args.message_body : args.body) ?? ""), html: args.is_html === true,
    attachments: (Array.isArray(args.attachment) ? args.attachment : args.attachment ? [args.attachment] : []).map((file: Row) => String(file?.name ?? "attachment")),
  };
  world.mail.push(mail);
  return mail;
}

function answerGmail(world: World, slug: string, args: Row, note: (answer: string) => void) {
  const ok = (data: unknown, answer: string) => { note(answer); return json({ successful: true, data, error: null }); };
  const failed = (error: string) => { note(`failed: ${error}`); return json({ successful: false, data: {}, error }); };
  switch (slug) {
    case "GMAIL_FETCH_EMAILS": {
      const found = searchMail(world, String(args.query ?? ""));
      const offset = Number(/^fixture-page-(\d+)$/.exec(String(args.page_token ?? ""))?.[1] ?? 0);
      const size = Math.max(1, Math.min(500, Number(args.max_results) || 10));
      const page = found.slice(offset, offset + size);
      return ok({ messages: page.map(mail => parsedMessage(world, mail, args.include_payload !== false)),
        nextPageToken: offset + size < found.length ? `fixture-page-${offset + size}` : null, resultSizeEstimate: found.length },
      `${page.length} of ${found.length} message(s)`);
    }
    case "GMAIL_FETCH_MESSAGE_BY_THREAD_ID": case "GMAIL_FETCH_THREAD": {
      const thread = threadOf(world, String(args.thread_id ?? ""));
      if (!thread.length) return failed("Requested entity was not found.");
      return ok(slug === "GMAIL_FETCH_THREAD"
        ? { id: args.thread_id, messages: thread.map(mail => gmailMessage(world, mail)) }
        : { messages: thread.map(mail => parsedMessage(world, mail, true)) }, `thread of ${thread.length} message(s)`);
    }
    case "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID": {
      const mail = world.mail.find(item => item.messageId === args.message_id);
      return mail ? ok(parsedMessage(world, mail, true), "message") : failed("Requested entity was not found.");
    }
    case "GMAIL_SEND_EMAIL": {
      if (!args.recipient_email && !list(args.cc).length && !list(args.bcc).length)
        return failed("At least one of 'recipient_email', 'cc', or 'bcc' must be provided.");
      const mail = sendMail(world, args);
      return ok({ id: mail.messageId, threadId: mail.threadId, labelIds: mail.labels }, "gmail sent");
    }
    case "GMAIL_REPLY_TO_THREAD": {
      if (!threadOf(world, String(args.thread_id ?? "")).length) return failed("Requested entity was not found.");
      const mail = sendMail(world, args, String(args.thread_id));
      return ok({ id: mail.messageId, threadId: mail.threadId, labelIds: mail.labels }, "gmail reply sent");
    }
  }
  return undefined;
}

function googleError(code: number, message: string, reason: string) {
  return { error: { code, message, errors: [{ domain: "global", reason, message }] } };
}

/** Google Calendar v3 through Composio's proxy ({status, data}); the calendar is the person's primary one. */
function answerCalendar(world: World, request: Row, note: (answer: string) => void) {
  const answer = (status: number, data: unknown, text: string) => { note(text); return json({ status, data, headers: {} }); };
  const fail = (status: number, message: string, reason: string) => answer(status, googleError(status, message, reason), `calendar ${status} ${reason}`);
  let endpoint: URL;
  try { endpoint = new URL(String(request.endpoint)); } catch { return fail(400, "Bad Request", "badRequest"); }
  if (endpoint.hostname !== "www.googleapis.com") return fail(404, "Not Found", "notFound");
  const method = String(request.method ?? "GET").toUpperCase();
  const params = endpoint.searchParams;
  const body = record(request.body);
  const ifMatch = (Array.isArray(request.parameters) ? request.parameters : [])
    .find((item: Row) => String(item?.name).toLowerCase() === "if-match")?.value;
  const own = (id: unknown) => id === "primary" || String(id ?? "").toLowerCase() === world.owner;
  const span = (event: Row) => {
    const start = boundaryMs(event.start), end = boundaryMs(event.end);
    return start === null || end === null ? null : { start, end };
  };
  const invalid = (event: Row) => {
    if (!event.start || !event.end) return fail(400, event.start ? "Missing end time." : "Missing start time.", "required");
    const times = span(event);
    if (!times) return fail(400, "Invalid start or end time.", "invalid");
    return times.end <= times.start ? fail(400, "The specified time range is empty.", "timeRangeEmpty") : undefined;
  };
  // A Meet link when the event asks for one, as conferenceDataVersion=1 does.
  const conference = (event: Row) => {
    const data = record(event.conferenceData);
    if (params.get("conferenceDataVersion") !== "1" || !data.createRequest || data.entryPoints) return event;
    const code = [3, 4, 3].map(length => [...randomBytes(length)].map(byte => String.fromCharCode(97 + byte % 26)).join("")).join("-");
    return { ...event, hangoutLink: `https://meet.google.com/${code}`, conferenceData: { ...data, conferenceId: code,
      createRequest: { ...record(data.createRequest), status: { statusCode: "success" } },
      conferenceSolution: { key: { type: "hangoutsMeet" }, name: "Google Meet" },
      entryPoints: [{ entryPointType: "video", uri: `https://meet.google.com/${code}`, label: `meet.google.com/${code}` }] } };
  };
  if (endpoint.pathname === "/calendar/v3/users/me/calendarList" && method === "GET")
    return answer(200, { kind: "calendar#calendarList", items: [{ kind: "calendar#calendarListEntry", id: world.owner, summary: world.owner,
      timeZone: "Asia/Seoul", accessRole: "owner", primary: true, selected: true }] }, "calendar list");
  if (endpoint.pathname === "/calendar/v3/freeBusy" && method === "POST") {
    const min = Date.parse(String(body.timeMin)), max = Date.parse(String(body.timeMax));
    if (!(min < max)) return fail(400, "Bad Request", "badRequest");
    const busy = [...world.events.values()]
      .filter(event => event.status !== "cancelled" && event.transparency !== "transparent"
        && !(Array.isArray(event.attendees) && event.attendees.some((person: Row) => person?.self && person.responseStatus === "declined")))
      .flatMap(event => { const times = span(event); return times && times.start < max && times.end > min ? [times] : []; })
      .sort((a, b) => a.start - b.start)
      .map(times => ({ start: utcIso(Math.max(times.start, min)), end: utcIso(Math.min(times.end, max)) }));
    const calendars = Object.fromEntries((Array.isArray(body.items) ? body.items : []).map((item: Row) =>
      [String(item?.id), own(item?.id) ? { busy } : { errors: [{ domain: "global", reason: "notFound" }], busy: [] }]));
    return answer(200, { kind: "calendar#freeBusy", timeMin: utcIso(min), timeMax: utcIso(max), calendars }, `calendar busy ${busy.length}`);
  }
  const path = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(endpoint.pathname);
  if (!path || !own(decodeURIComponent(path[1]))) return fail(404, "Not Found", "notFound");
  if (!path[2]) {
    if (method === "GET") {
      const min = params.get("timeMin") ? Date.parse(params.get("timeMin")!) : -Infinity;
      const max = params.get("timeMax") ? Date.parse(params.get("timeMax")!) : Infinity;
      if (Number.isNaN(min) || Number.isNaN(max)) return fail(400, "Bad Request", "badRequest");
      const wanted = words(params.get("q") ?? "");
      const properties = params.getAll("privateExtendedProperty").map(item => item.split("="));
      const items = [...world.events.values()]
        .filter(event => params.get("showDeleted") === "true" || event.status !== "cancelled")
        .filter(event => { const times = span(event); return Boolean(times && times.start < max && times.end > min); })
        .filter(event => !wanted.length || wanted.some(word => JSON.stringify([event.summary, event.description, event.location, event.attendees]).toLowerCase().includes(word)))
        .filter(event => properties.every(([key, value]) => String(record(record(event.extendedProperties).private)[key]) === value))
        .sort((a, b) => span(a)!.start - span(b)!.start);
      const offset = Number(/^fixture-page-(\d+)$/.exec(params.get("pageToken") ?? "")?.[1] ?? 0);
      const size = Math.max(1, Math.min(2500, Number(params.get("maxResults")) || 250));
      const page = items.slice(offset, offset + size);
      return answer(200, { kind: "calendar#events", summary: world.owner, timeZone: "Asia/Seoul", accessRole: "owner", updated: new Date().toISOString(),
        defaultReminders: [], items: page, ...(offset + size < items.length ? { nextPageToken: `fixture-page-${offset + size}` } : {}) },
      `calendar ${page.length} event(s)`);
    }
    if (method === "POST") {
      const id = typeof body.id === "string" && body.id ? body.id : randomBytes(16).toString("hex");
      if (!/^[a-v0-9]{5,1024}$/.test(id)) return fail(400, "Invalid resource id value.", "invalid");
      if (world.events.has(id)) return fail(409, "The requested identifier already exists.", "duplicate");
      const event: Row = { ...body, id, attendees: attendeesOf(world, body.attendees) };
      const rejected = invalid(event);
      if (rejected) return rejected;
      const saved = stampEvent(world, conference({ ...event, start: storedBoundary(event.start), end: storedBoundary(event.end) }));
      world.events.set(id, saved);
      return answer(200, saved, `calendar event created (sendUpdates=${params.get("sendUpdates") ?? "false"})`);
    }
    return fail(405, "Method Not Allowed", "methodNotAllowed");
  }
  const eventId = decodeURIComponent(path[2]);
  const current = world.events.get(eventId);
  if (!current) return fail(404, "Not Found", "notFound");
  if (method === "GET") return answer(200, current, "calendar event");
  if (current.status === "cancelled") return fail(410, "Resource has been deleted", "deleted");
  if (ifMatch && ifMatch !== current.etag) return fail(412, "Precondition Failed", "conditionNotMet");
  if (method === "DELETE") {
    world.events.set(eventId, stampEvent(world, { ...current, status: "cancelled", sequence: Number(current.sequence ?? 0) + 1 }));
    return answer(204, "", `calendar event cancelled (sendUpdates=${params.get("sendUpdates") ?? "false"})`);
  }
  if (method === "PATCH" || method === "PUT") {
    const base = method === "PUT" ? { id: current.id, created: current.created, creator: current.creator, organizer: current.organizer } : current;
    const extended = record(body.extendedProperties), previous = record(current.extendedProperties);
    const event: Row = { ...base, ...body, id: current.id, sequence: Number(current.sequence ?? 0) + 1,
      ...(body.attendees ? { attendees: attendeesOf(world, body.attendees) } : {}),
      ...(body.extendedProperties ? { extendedProperties: { ...previous, ...extended,
        private: { ...record(previous.private), ...record(extended.private) }, shared: { ...record(previous.shared), ...record(extended.shared) } } } : {}) };
    const rejected = invalid(event);
    if (rejected) return rejected;
    const saved = stampEvent(world, conference({ ...event, start: storedBoundary(event.start), end: storedBoundary(event.end) }));
    world.events.set(eventId, saved);
    return answer(200, saved, `calendar event updated (sendUpdates=${params.get("sendUpdates") ?? "false"})`);
  }
  return fail(405, "Method Not Allowed", "methodNotAllowed");
}

/** backend.composio.dev: connected accounts, Gmail tools, the Calendar proxy and attachment uploads. Other paths stay blocked. */
function answerComposio(url: URL, method: string, body: unknown, scope: Scope | undefined, note: (answer: string) => void) {
  const path = url.pathname.replace(/^\/api\/v3(?:\.1)?/, "");
  const request = record(body);
  const accountPath = /^\/connected_accounts\/([^/]+)$/.exec(path);
  if (accountPath && method === "GET") {
    const account = fixtureAccount(decodeURIComponent(accountPath[1]));
    if (!account) {
      note("no such account");
      return json({ error: { code: 404, slug: "ConnectedAccount_NotFound", message: "Connected account not found" } }, 404);
    }
    note(`${account.toolkit.slug} account ACTIVE`);
    return json(account);
  }
  if (path === "/files/upload/request" && method === "POST") {
    const key = `fixture/${randomUUID()}/${String(request.filename ?? "file")}`;
    note("attachment upload destination");
    return json({ id: randomUUID(), key, type: "new", new_presigned_url: `https://${COMPOSIO_FILES}/${encodeURIComponent(key)}`, metadata: { storage_backend: "s3" } });
  }
  const tool = /^\/tools\/execute\/([A-Za-z0-9_]+)$/.exec(path)?.[1];
  const toolkit = tool === "proxy" ? "googlecalendar" : tool?.startsWith("GMAIL_") ? "gmail" : undefined;
  if (!tool || !toolkit || method !== "POST") return undefined;
  const account = fixtureAccount(String(request.connected_account_id ?? ""));
  if (!account || account.user_id !== request.user_id || account.toolkit.slug !== toolkit) {
    note("account does not match");
    return json({ error: { code: 400, message: "Connected account not found for this user and toolkit" } }, 400);
  }
  let world: World;
  try {
    world = worldOf(scope);
  } catch (error) {
    // A malformed case fixture (a date that is not a time) is kept with the call instead of surfacing as an outage.
    note(`fixture error: ${error instanceof Error ? error.message : String(error)}`);
    return json({ error: { code: 500, message: "Fixture error" } }, 500);
  }
  return tool === "proxy" ? answerCalendar(world, request, note) : answerGmail(world, tool, record(request.arguments), note);
}
