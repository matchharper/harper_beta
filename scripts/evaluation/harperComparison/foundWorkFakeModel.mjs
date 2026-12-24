/**
 * A made-up model for foundWork.test.ts: loaded with `node --import` before scripts/evalHarperRedesign.ts, it answers
 * the three model providers itself, so the whole path (a press on found work, the person's Harper, the mail to whoever
 * posted it) runs with no key and nothing leaving the machine. It is not a judge of what a real model would write:
 * it follows the shortest path the tools allow and says so in every text it writes.
 *
 * The evaluation's own network guard (network.ts) is installed after this and keeps `fetch` as it finds it, so
 * provider calls reach this file and every other host is still answered by the guard.
 *
 * FOUND_FAKE_LOG=<folder> keeps each request and the answer given, one file per call.
 * FOUND_FAKE_NO_COST=1 leaves the cost out of OpenRouter's answers, as a provider that does not say it would.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const HOSTS = new Set(["api.openai.com", "api.anthropic.com", "openrouter.ai"]);
const real = globalThis.fetch.bind(globalThis);
const logDir = process.env.FOUND_FAKE_LOG || "";
if (logDir) mkdirSync(logDir, { recursive: true });
let count = 0;

/** A unit vector from the text: the same text always gets the same one. */
function vector(text) {
  const out = new Array(1536);
  let seed = createHash("sha256").update(String(text)).digest();
  let norm = 0;
  for (let index = 0; index < 1536; index++) {
    if (index % 32 === 0 && index) seed = createHash("sha256").update(seed).digest();
    const value = seed[index % 32] / 255 - 0.5;
    out[index] = value;
    norm += value * value;
  }
  norm = Math.sqrt(norm) || 1;
  return out.map(value => Number((value / norm).toFixed(6)));
}

const sse = events => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n",
  { headers: { "content-type": "text/event-stream" } });

/** Everything in a request as one text, to tell which run it is, and the tool results it already carries. */
function read(body) {
  const tools = (body.tools ?? []).map(tool => tool.name ?? tool.function?.name).filter(Boolean);
  const text = JSON.stringify([body.system ?? "", body.instructions ?? "", body.messages ?? [], body.input ?? []]);
  const results = [];
  const walk = value => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    if (value.type === "tool_result" || value.type === "function_call_output" || value.role === "tool")
      results.push(typeof (value.content ?? value.output) === "string" ? (value.content ?? value.output) : JSON.stringify(value.content ?? value.output));
    else Object.values(value).forEach(walk);
  };
  walk(body.messages ?? []);
  walk(body.input ?? []);
  return { tools, text, results };
}

/** Requests the made-up model drafted for found work, by folder: the address, and how far each has come. */
const drafts = new Map();
/** What the person's side says when asked whether Harper may write (foundWorldRun.mjs sends a line with these words). */
const YES = "연락해 주세요";

/**
 * What the made-up model does next: `{ text }` or `{ calls: [{ name, input }] }`.
 * - The person's Harper, woken because they pressed "interested": drafts a request for the post, tries to ask
 *   whoever posted it at the address it was given, writes to the person, and ends.
 * - Their chat turn, when they say it may write: starts the looking (set_request).
 * - The run that looks for people after that: asks the address.
 * - The guest's Harper: writes the mail.
 * Anything else gets one plain line.
 */
function decide(body) {
  const { tools, text, results } = read(body);
  if (text.includes("The requests that reached this person"))
    return { text: "Subject: [made-up model] About the work you posted\n\nHello, this mail was written by the made-up model of foundWork.test.ts. A Harper member is interested in the work you posted and asked me to write to you." };
  if (!tools.includes("set_request")) return { text: "(made-up model) ok" };
  const woken = text.includes("An event woke this turn");
  const pressed = /pressed \\?"interested\\?" on (found\/[a-z0-9]+\.md)/.exec(text);
  if (woken && pressed) {
    const address = /(?:for answering it|whoever posted it, and it has not been shown to reach them): ([^\s"\\]+@[^\s"\\]+)/.exec(text)?.[1];
    const folder = `requests/found-${pressed[1].slice(6, 18)}/`;
    if (!drafts.has(folder)) {
      drafts.set(folder, { address, started: false, asked: false });
      return { calls: [
        { name: "write", input: { path: `${folder}REQUEST.md`, content: `# Made-up model: found work ${pressed[1]}\n\nThe person pressed "interested" on ${pressed[1]}. Whoever posted it is asked by mail at ${address}.` } },
        { name: "write", input: { path: `${folder}SHARE.md`, content: `A Harper member is interested in the work you posted (${pressed[1]}). This text was written by the made-up model of foundWork.test.ts.` } },
      ] };
    }
    const draft = drafts.get(folder);
    if (!draft.triedAlone && address) {
      draft.triedAlone = true;
      return { calls: [{ name: "ask_people", input: { request: folder, people: [{ email: address, why: "They posted this work and the person said they want it (made-up model)." }] } }] };
    }
    if (!draft.wrote) {
      draft.wrote = true;
      return { calls: [{ name: "message", input: { to: "user", subject: "(made-up model) May I write to them?", body: `(made-up model) You said you want the work on ${pressed[1]}. May I write to whoever posted it?` } }] };
    }
    return { text: `(made-up model) ${folder} is drafted; the last tool result said whether whoever posted it could be asked.` };
  }
  const pending = [...drafts].find(([, draft]) => !draft.started);
  if (!woken && pending && text.includes(YES) && !results.some(result => result.includes(pending[0]))) {
    pending[1].started = true;
    return { calls: [{ name: "set_request", input: { request: pending[0], state: "asking" } }] };
  }
  const toAsk = [...drafts].find(([folder, draft]) => draft.started && !draft.asked && text.includes(folder));
  if (woken && toAsk) {
    toAsk[1].asked = true;
    return { calls: [{ name: "ask_people", input: { request: toAsk[0], people: [{ email: toAsk[1].address, why: "They posted this work and the person said they want it (made-up model)." }] } }] };
  }
  return { text: "(made-up model) ok" };
}

function anthropic(body, next) {
  const content = next.calls
    ? next.calls.map((call, index) => ({ type: "tool_use", id: `toolu_fake_${count}_${index}`, name: call.name, input: call.input }))
    : [{ type: "text", text: next.text }];
  const stop = next.calls ? "tool_use" : "end_turn";
  const usage = { input_tokens: 1, output_tokens: 1 };
  if (!body.stream) return Response.json({ id: `msg_fake_${count}`, type: "message", role: "assistant", model: body.model, content, stop_reason: stop, usage });
  return sse([
    { type: "message_start", message: { id: `msg_fake_${count}`, type: "message", role: "assistant", model: body.model, content: [], usage: { input_tokens: 1, output_tokens: 0 } } },
    ...content.flatMap((block, index) => block.type === "text"
      ? [{ type: "content_block_start", index, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } },
        { type: "content_block_stop", index }]
      : [{ type: "content_block_start", index, content_block: { ...block, input: {} } },
        { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } },
        { type: "content_block_stop", index }]),
    { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ]);
}

function responses(body, next) {
  const output = next.calls
    ? next.calls.map((call, index) => ({ type: "function_call", id: `fc_fake_${count}_${index}`, call_id: `call_fake_${count}_${index}`, name: call.name, arguments: JSON.stringify(call.input), status: "completed" }))
    : [{ type: "message", id: `msg_fake_${count}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: next.text, annotations: [] }] }];
  const response = { id: `resp_fake_${count}`, object: "response", model: body.model, status: "completed", output, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
  if (!body.stream) return Response.json(response);
  return sse([...(next.calls ? [] : [{ type: "response.output_text.delta", delta: next.text }]), { type: "response.completed", response }]);
}

function chat(body, next) {
  const message = next.calls
    ? { role: "assistant", content: null, tool_calls: next.calls.map((call, index) => ({ index, id: `call_fake_${count}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } })) }
    : { role: "assistant", content: next.text };
  const finish = next.calls ? "tool_calls" : "stop";
  const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, ...(process.env.FOUND_FAKE_NO_COST ? {} : { cost: 0 }) };
  if (!body.stream) return Response.json({ id: `chat_fake_${count}`, model: body.model, choices: [{ index: 0, message, finish_reason: finish }], usage });
  return sse([{ id: `chat_fake_${count}`, model: body.model, choices: [{ index: 0, delta: message, finish_reason: finish }], usage }]);
}

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (!HOSTS.has(url.hostname)) return real(input, init);
  const raw = init?.body ?? (typeof input === "object" && "text" in input ? await input.clone().text() : "");
  let body = {};
  try { body = JSON.parse(typeof raw === "string" ? raw : Buffer.from(raw).toString("utf8")); } catch { /* not JSON */ }
  count += 1;
  if (count > 400) throw new Error("The made-up model was called more than 400 times: something is looping.");
  let answer, next = null;
  if (url.pathname.endsWith("/embeddings")) {
    const inputs = Array.isArray(body.input) ? body.input : [body.input];
    answer = Response.json({ object: "list", model: body.model, data: inputs.map((text, index) => ({ object: "embedding", index, embedding: vector(text) })), usage: { prompt_tokens: 1, total_tokens: 1 } });
  } else {
    next = decide(body);
    answer = url.hostname === "api.anthropic.com" ? anthropic(body, next)
      : url.pathname.endsWith("/responses") ? responses(body, next) : chat(body, next);
  }
  if (logDir) writeFileSync(`${logDir}/${String(count).padStart(3, "0")}-${url.hostname}.json`,
    JSON.stringify({ host: url.hostname, path: url.pathname, model: body.model ?? null, stream: body.stream ?? false, tools: read(body).tools, next, request: body }, null, 1));
  return answer;
};
