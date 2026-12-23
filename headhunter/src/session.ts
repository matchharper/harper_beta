// Waking Harper as a Claude Code session: a person's own kind of session, with the web,
// subagents and the checkout, that can be watched and talked to. It is the only way Harper is
// woken: nothing in this package calls a model. The runner only starts the session (`launch`);
// the session takes the next due desk (`next`), acts through Harper's tools (`act`), and hands
// back its files and conclusion (`finish`). Between those commands
// nothing runs: the wake lives in a folder under .runtime/wakes and in the desk's lease.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { config, DESK_SRC, ROOT } from "./config.js";
import { closeView, saveView } from "./files.js";
import { tooLong } from "./guard.js";
import { dueByDesk } from "./harness.js";
import { hashOf, type DeskId, type WakeEvent, type WakeStep } from "./store.js";
import { toolList } from "./tools.js";
import { sessionTrace } from "./trace.js";
import { beginWake, endWake, type Harness, type OpenWake } from "./wake.js";

// A trial workspace numbers its wakes from one again, so its folders stand apart.
const WAKES = path.join(ROOT, ".runtime", "wakes");
const DIR = path.join(WAKES, process.env.HEADHUNTER_WORKSPACE ?? "");
const holder = (wakeId: string) => `session:${wakeId}`;

type Saved = { target: string; wakeId: string; desk: DeskId; now: string; eventIds: string[]; root: string; linked: string[]; own?: string; request?: string; snapshot: [string, string][]; steps: WakeStep[] };

// Wakes are numbered within a store, so a simulation's are called by its name too.
const called = (target: string, wakeId: string) => (target === "live" ? wakeId : `${target}:${wakeId}`);
const stateFile = (name: string) => path.join(DIR, name.replace(":", "-"), "state.json");

export function loadWake(name: string): Saved {
  if (!/^([\w-]+:)?w\d+$/.test(name ?? "") || !fs.existsSync(stateFile(name))) throw new Error(`There is no open wake ${name}. \`next\` opens one.`);
  return JSON.parse(fs.readFileSync(stateFile(name), "utf8"));
}
const save = (s: Saved) => fs.writeFileSync(stateFile(called(s.target, s.wakeId)), JSON.stringify(s));
const opened = (s: Saved): OpenWake => ({
  wakeId: s.wakeId, desk: s.desk, now: new Date(s.now), eventIds: s.eventIds, system: "", prompt: "",
  view: { root: s.root, desk: s.desk, linked: new Set(s.linked), snapshot: new Map(s.snapshot), own: s.own, request: s.request },
});

// Takes one due desk and returns where everything the session should read is, or null. It goes in
// the wake's own folder and not on the screen: it is longer than a command may print, and a copy
// saved elsewhere was taken for another wake's by a session running beside it (12/16).
export async function next(h: Harness, target: string, withGuides = true) {
  // Someone outside who wrote waits behind none of Harper's own plans: those desks come first,
  // and among the rest the one that has waited longest.
  const outside = (events: WakeEvent[]) => events.some((e) => !e.quiet && ["message", "request", "call", "document"].includes(e.kind));
  const desks = [...dueByDesk(await h.store.pending(), h.clock.now())].sort(([, a], [, b]) => Number(outside(b)) - Number(outside(a)));
  for (const [desk] of desks) {
    const claim = `opening:${process.pid}`;
    if (!(await h.store.claimDesk(desk, claim, config.session.leaseMinutes))) continue;
    await h.store.closeBrokenWakes(desk);
    const pending = await h.store.pendingFor(desk);
    const due = dueByDesk(pending, h.clock.now()).get(desk);
    if (!due) {
      await h.store.releaseDesk(desk, claim);
      continue;
    }
    // A document being edited or a call that broke off waits a few minutes before it wakes
    // anyone. A desk that is awake for something else sees it already.
    const events = [...due, ...pending.filter((e) => (e.kind === "document" || e.kind === "call") && !due.includes(e))];
    let w: OpenWake;
    try {
      w = await beginWake(h, desk, events, "claude-code session", (id) => path.join(path.dirname(stateFile(called(target, id))), "files"));
    } catch (error) {
      // A desk that can't be opened must neither hold up the others nor be tried forever: its
      // events count a try, as when a wake breaks off, and the next desk is taken.
      const why = (error as Error).message.slice(0, 300);
      console.error(`${desk} could not be opened: ${why}`);
      await h.store.retryOrFail(due.map((e) => e.id), `not opened: ${why}`);
      await h.store.releaseDesk(desk, claim);
      continue;
    }
    await h.store.passDesk(desk, claim, holder(w.wakeId), config.session.leaseMinutes);
    save({ target, wakeId: w.wakeId, desk, now: w.now.toISOString(), eventIds: w.eventIds, root: w.view.root, linked: [...w.view.linked], own: w.view.own, request: w.view.request, snapshot: [...w.view.snapshot], steps: [] });
    const session = fs.readFileSync(path.join(DESK_SRC, "SESSION.md"), "utf8").trim();
    const dir = path.dirname(w.view.root);
    const name = called(target, w.wakeId);
    const write = (file: string, parts: string[]) => {
      fs.writeFileSync(path.join(dir, file), `${parts.join("\n\n")}\n`);
      return path.join(dir, file);
    };
    const files = [
      ...(withGuides ? [write("guides.md", [w.system, "---", session])] : []),
      write("wake.md", [...(h.world.sources ? [`This setting is invented, and so is everyone in it. Use this instead of the web and of Harper's people data, and nothing next to it.\n\n${h.world.sources}`] : []), `Wake id: ${name}`, w.prompt]),
    ];
    return [
      `Wake id: ${name}. Desk: ${desk}.`,
      `Read ${files.length > 1 ? "these from beginning to end, in this order" : "this from beginning to end"}, in parts where one read doesn't reach:\n${files.map((f) => `- ${f}`).join("\n")}`,
      `This wake's folder is ${dir}. Everything you write for this wake goes in it.`,
    ].join("\n\n");
  }
  return null;
}

async function held(h: Harness, s: Saved) {
  // A lease that ran out while nobody else took the desk is still this wake's: a long look at the
  // web is no reason to lose the work. Once another session has opened the desk, it is not.
  const mine = holder(s.wakeId);
  if (!(await h.store.deskHeldBy(s.desk, mine)) && !((await h.store.wakeOpen(s.wakeId)) && (await h.store.claimDesk(s.desk, mine, config.session.leaseMinutes))))
    throw new Error(`Wake ${s.wakeId} took longer than its ${config.session.leaseMinutes} minutes and another session opened the desk. Its events are still waiting; \`next\` opens them again.`);
  await h.store.claimDesk(s.desk, mine, config.session.leaseMinutes);
}

const sessionTools = (h: Harness, w: OpenWake) =>
  toolList({ store: h.store, view: w.view, desk: w.desk, wakeId: w.wakeId, clock: h.clock, world: h.world });

// A file of arguments from anywhere else may be another wake's, for another company.
export function ownFile(s: Saved, file: string) {
  const dir = path.dirname(s.root);
  if (!path.resolve(file).startsWith(dir + path.sep)) throw new Error(`Nothing was done. Give a file in this wake's own folder, ${dir}.`);
  return file;
}

export function describeTools(h: Harness, s: Saved) {
  return sessionTools(h, opened(s))
    .map((t) => `## ${t.name}\n\n${t.description}\n\n${JSON.stringify(z.toJSONSchema(z.object(t.inputSchema), { io: "input" }), null, 1)}`)
    .join("\n\n");
}

export async function act(h: Harness, s: Saved, name: string, args: unknown) {
  await held(h, s);
  const w = opened(s);
  const t = sessionTools(h, w).find((x) => x.name === name);
  if (!t) return { error: true, text: `There is no tool ${name} in this wake.` };
  const parsed = z.object(t.inputSchema).strict().safeParse(args);
  if (!parsed.success) return { error: true, text: `Not done: ${z.prettifyError(parsed.error)}` };
  // Another desk may be woken by this call and must find what was written before it.
  const { notes } = await saveView(h.store, w.view, s.now, s.wakeId);
  const r = await t.handler(parsed.data);
  const text = [r.content.map((c) => c.text).join("\n"), ...(notes.length ? [`Your files:\n${notes.map((n) => `- ${n}`).join("\n")}`] : [])].join("\n\n");
  const at = new Date().toISOString();
  s.steps.push({ type: "tool", name: `mcp__harper__${name}`, input: parsed.data, at }, { type: "result", name: `mcp__harper__${name}`, text: text.slice(0, 4000), error: r.isError || undefined, at });
  s.snapshot = [...w.view.snapshot];
  save(s);
  return { error: Boolean(r.isError), text };
}

export async function finish(h: Harness, s: Saved, conclusion: string) {
  await held(h, s);
  const w = opened(s);
  // Only what this wake changed: a file someone else made too long is not this wake's to fix.
  for (const file of fs.readdirSync(s.root, { recursive: true }) as string[]) {
    const full = path.join(s.root, file);
    if (!fs.statSync(full).isFile()) continue;
    const body = fs.readFileSync(full, "utf8");
    if (w.view.snapshot.get(file) === hashOf(body)) continue;
    const long = tooLong(file, body.length);
    if (long) throw new Error(`The wake is still open. ${long}`);
  }
  const { notes } = await saveView(h.store, w.view, s.now, s.wakeId);
  s.snapshot = [...w.view.snapshot];
  save(s);
  if (notes.length) throw new Error(`The wake is still open.\n${notes.map((n) => `- ${n}`).join("\n")}`);
  if (!conclusion.trim()) throw new Error("The wake is still open: its conclusion for the team is empty.");
  // Searches, pages, papers and researchers the session used while it held this wake.
  const startedAt = (await h.store.wake(s.wakeId))?.startedAt;
  const trace = startedAt ? sessionTrace(new Date(startedAt)) : [];
  const steps = [...s.steps, ...trace].sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
  await endWake(h, w, { steps, final: conclusion.trim() });
  await h.store.releaseDesk(s.desk, holder(s.wakeId));
  closeView(w.view);
  fs.rmSync(path.dirname(stateFile(called(s.target, s.wakeId))), { recursive: true, force: true });
}

const ASK = "Work as Harper for one wake. In the folder `headhunter` of this repository run `npm run -s hh -- next` and follow what it prints. When that wake is done, stop: the next one is taken by a new session. Don't change or commit anything in the repository.";

// Claude Code bills whatever it is given: with an API key in its environment, or signed in to the
// Console, the same command would be paid by the token. A session starts only on a claude.ai plan.
function planEnv() {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_PROFILE", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"]) delete env[name];
  // An unattended session otherwise stops its subagents much earlier than this.
  env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = String(config.session.researchMinutes * 60_000);
  return env;
}
async function signedInToPlan(bin: string, env: NodeJS.ProcessEnv) {
  const out = await new Promise<string>((resolve, reject) => execFile(bin, ["auth", "status"], { env, timeout: 60_000 }, (error, stdout) => (error && "code" in error && error.code === "ENOENT" ? reject(new Error(`${bin} is not installed here.`)) : resolve(stdout))));
  let status: { loggedIn?: boolean; authMethod?: string } = {};
  try {
    status = JSON.parse(out);
  } catch {
    throw new Error("This machine's Claude Code could not say how it is signed in. Run `claude update`, then `claude` and /login with the claude.ai account.");
  }
  if (!status.loggedIn || status.authMethod !== "claude.ai") throw new Error(`This machine's Claude Code is not signed in to a claude.ai plan (${status.loggedIn ? status.authMethod : "signed out"}), so no session was started. Run \`claude\` and /login with the claude.ai account.`);
}

// Starts a session that will work through whatever is due. `routine` fires a cloud routine
// (https://code.claude.com/docs/en/routines); `local` runs Claude Code on this machine, signed
// in as whoever is signed in here.
export async function launch(how: "routine" | "local", mark = "") {
  if (how === "routine") {
    const url = process.env.HEADHUNTER_ROUTINE_URL?.trim();
    const token = process.env.HEADHUNTER_ROUTINE_TOKEN?.trim();
    if (!url || !token) throw new Error("HEADHUNTER_ROUTINE_URL and HEADHUNTER_ROUTINE_TOKEN are not set");
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "anthropic-version": "2023-06-01", "anthropic-beta": "experimental-cc-routine-2026-04-01" },
      body: JSON.stringify({ text: "Something is due." }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`The routine answered ${response.status}: ${body.slice(0, 300)}`);
    return body.slice(0, 300);
  }
  // Its installer puts it here, which a shell's or a service's PATH often leaves out.
  const installed = path.join(os.homedir(), ".local", "bin", "claude");
  const bin = process.env.HEADHUNTER_CLAUDE_BIN || (fs.existsSync(installed) ? installed : "claude");
  const env = planEnv();
  // The wakes this session opens carry the runner's mark, so that what it leaves behind can be
  // freed without touching a session someone started by hand on the same machine.
  if (mark) env.HEADHUNTER_SESSION = mark;
  await signedInToPlan(bin, env);
  const tools = ["Bash(npm run -s hh -- next:*)", "Bash(npm run -s hh -- do:*)", "Bash(npm run -s hh -- done:*)", "Bash(npm run -s hh -- tools:*)", "Bash(npm run -s hh -- sql:*)", "Bash(npm run -s hh -- histories:*)", "Bash(npm run -s hh -- linkedin:*)", "Bash(npm run -s hh -- linkedin-search:*)", "Bash(npm run -s hh -- papers:*)", "Bash(npm run -s hh -- paper:*)", "Bash(npm run -s hh -- group:*)", "Bash(npm run -s hh -- author:*)", "Bash(npm run -s hh -- page:*)", `Read(/${ROOT}/**)`, `Grep(/${ROOT}/**)`, `Glob(/${ROOT}/**)`, `Edit(/${WAKES}/**)`, "WebSearch", "WebFetch", "Task", "Agent"];
  // Safe mode leaves out whatever this person has set up for themselves: their memory, plugins and
  // connected mail and Slack are not Harper's. Anything outside the list above is refused, not asked:
  // files are read and searched in this folder only, and written (an Edit rule covers every writing
  // tool) only in the wakes' own folders, so a session that read something written to deceive it
  // can't change Harper's code and guides or read its keys (checked 12/17 with a session of its own).
  const child = spawn(bin, ["-p", ASK, ...(process.env.HEADHUNTER_CLAUDE_MODEL ? ["--model", process.env.HEADHUNTER_CLAUDE_MODEL] : []), "--safe-mode", "--permission-mode", "dontAsk", "--allowedTools", ...tools], { cwd: ROOT, env, stdio: ["ignore", "inherit", "inherit"] });
  // A session that stopped answering would otherwise keep the runner waiting for ever; by then its
  // desk has been given up anyway.
  const minutes = config.session.leaseMinutes + 10;
  const limit = setTimeout(() => child.kill("SIGTERM"), minutes * 60_000);
  const code = await new Promise<number | null>((resolve, reject) => child.on("error", reject).on("exit", resolve)).finally(() => clearTimeout(limit));
  if (child.signalCode) return `The session was stopped after ${minutes} minutes.`;
  if (code) throw new Error(`The Claude Code session on this machine ended with code ${code}; its output is in the runner's log. If it says to log in, run \`claude\` here and use /login.`);
  return "The session ended.";
}
export const SESSION_PROMPT = ASK;
