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
import type { DeskId, WakeStep } from "./store.js";
import { toolList } from "./tools.js";
import { beginWake, endWake, type Harness, type OpenWake } from "./wake.js";

const DIR = path.join(ROOT, ".runtime", "wakes");
const holder = (wakeId: string) => `session:${wakeId}`;

type Saved = { target: string; wakeId: string; desk: DeskId; now: string; eventIds: string[]; root: string; linked: string[]; snapshot: [string, string][]; steps: WakeStep[] };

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
  view: { root: s.root, desk: s.desk, linked: new Set(s.linked), snapshot: new Map(s.snapshot) },
});

// Takes one due desk and returns everything the session should read, or null.
export async function next(h: Harness, target: string, withGuides = true) {
  for (const [desk] of dueByDesk(await h.store.pending(), h.clock.now())) {
    const claim = `opening:${process.pid}`;
    if (!(await h.store.claimDesk(desk, claim, config.session.leaseMinutes))) continue;
    await h.store.closeBrokenWakes(desk);
    const events = dueByDesk(await h.store.pendingFor(desk), h.clock.now()).get(desk);
    if (!events) {
      await h.store.releaseDesk(desk, claim);
      continue;
    }
    const w = await beginWake(h, desk, events, "claude-code session", (id) => path.join(path.dirname(stateFile(called(target, id))), "files"));
    await h.store.passDesk(desk, claim, holder(w.wakeId), config.session.leaseMinutes);
    save({ target, wakeId: w.wakeId, desk, now: w.now.toISOString(), eventIds: w.eventIds, root: w.view.root, linked: [...w.view.linked], snapshot: [...w.view.snapshot], steps: [] });
    const session = fs.readFileSync(path.join(DESK_SRC, "SESSION.md"), "utf8").trim();
    return [...(withGuides ? [w.system, "---", session, "---"] : []), ...(h.world.sources ? [`This setting is invented, and so is everyone in it. Use this instead of the web and of Harper's people data, and nothing next to it.\n\n${h.world.sources}`] : []), `Wake id: ${called(target, w.wakeId)}`, w.prompt].join("\n\n");
  }
  return null;
}

async function held(h: Harness, s: Saved) {
  if (!(await h.store.deskHeldBy(s.desk, holder(s.wakeId)))) throw new Error(`Wake ${s.wakeId} took longer than its ${config.session.leaseMinutes} minutes and the desk was given up. Its events are still waiting; \`next\` opens them again.`);
  await h.store.claimDesk(s.desk, holder(s.wakeId), config.session.leaseMinutes);
}

const sessionTools = (h: Harness, w: OpenWake) =>
  toolList({ store: h.store, view: w.view, desk: w.desk, wakeId: w.wakeId, clock: h.clock, world: h.world });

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
  await saveView(h.store, w.view, s.now, s.wakeId);
  const r = await t.handler(parsed.data);
  const text = r.content.map((c) => c.text).join("\n");
  s.steps.push({ type: "tool", name: `mcp__harper__${name}`, input: parsed.data }, { type: "result", name: `mcp__harper__${name}`, text: text.slice(0, 4000), error: r.isError || undefined });
  s.snapshot = [...w.view.snapshot];
  save(s);
  return { error: Boolean(r.isError), text };
}

export async function finish(h: Harness, s: Saved, conclusion: string) {
  await held(h, s);
  const w = opened(s);
  for (const file of fs.readdirSync(s.root, { recursive: true }) as string[]) {
    const full = path.join(s.root, file);
    const long = fs.statSync(full).isFile() ? tooLong(file, fs.readFileSync(full, "utf8").length) : null;
    if (long) throw new Error(`The wake is still open. ${long}`);
  }
  if (!conclusion.trim()) throw new Error("The wake is still open: write its conclusion for the team on standard input.");
  await endWake(h, w, { steps: s.steps, final: conclusion.trim() });
  await h.store.releaseDesk(s.desk, holder(s.wakeId));
  closeView(w.view);
  fs.rmSync(path.dirname(stateFile(called(s.target, s.wakeId))), { recursive: true, force: true });
}

const ASK = "Work as Harper, the AI headhunter. In the folder `headhunter` of this repository run `npm run -s hh -- next` and follow what it prints. When that wake is done, run it again, and keep going until it says nothing is due. Don't change or commit anything in the repository.";

// Claude Code bills whatever it is given: with an API key in its environment, or signed in to the
// Console, the same command would be paid by the token. A session starts only on a claude.ai plan.
function planEnv() {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_PROFILE", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"]) delete env[name];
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
export async function launch(how: "routine" | "local") {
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
  await signedInToPlan(bin, env);
  const tools = ["Bash(npm run -s hh -- next:*)", "Bash(npm run -s hh -- do:*)", "Bash(npm run -s hh -- done:*)", "Bash(npm run -s hh -- tools:*)", "Bash(npm run -s hh -- sql:*)", "Read", "Glob", "Grep", "Write", "Edit", "WebSearch", "WebFetch", "Task"];
  const child = spawn(bin, ["-p", ASK, ...(process.env.HEADHUNTER_CLAUDE_MODEL ? ["--model", process.env.HEADHUNTER_CLAUDE_MODEL] : []), "--allowedTools", ...tools], { cwd: ROOT, env, stdio: ["ignore", "inherit", "inherit"] });
  const code = await new Promise<number | null>((resolve, reject) => child.on("error", reject).on("exit", resolve));
  if (code) throw new Error(`The Claude Code session on this machine ended with code ${code}; its output is in the runner's log. If it says to log in, run \`claude\` here and use /login.`);
  return "The session ended.";
}
export const SESSION_PROMPT = ASK;
