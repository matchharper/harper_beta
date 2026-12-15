import fs from "node:fs";
import path from "node:path";
import { Clock, fmt } from "./clock.js";
import { config, loadEnv, ROOT } from "./config.js";
import { applyMigrationTo, connectPostgres, type Db, openLocal } from "./db.js";
import { closePeopleData, queryPeople } from "./data.js";
import { closeView, openView } from "./files.js";
import { ingest, lockDirectory, nextDue, openSearch, runnerName, teamNote, tick } from "./harness.js";
import { deskKind, systemPrompt, wakeMessage } from "./render.js";
import { SimWorld } from "./sim.js";
import { Store, type WakeEvent, type WakeRecord } from "./store.js";
import type { Harness } from "./wake.js";
import { LiveWorld } from "./worlds.js";

loadEnv();
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const has = (name: string) => rest.includes(`--${name}`);
const BOOLEAN_FLAGS = new Set(["fresh", "input", "once", "keep-views"]);
const positional = rest.filter((a, i) => !a.startsWith("--") && !(rest[i - 1]?.startsWith("--") && !BOOLEAN_FLAGS.has(rest[i - 1].slice(2))));

// Where the records live: a simulation's embedded database, or the live one. Live is the
// Postgres in HEADHUNTER_DATABASE_URL, or an embedded one in workspace/live for local use.
async function open(target = "live"): Promise<{ db: Db; dir?: string }> {
  if (target === "live" && process.env.HEADHUNTER_DATABASE_URL) return { db: await connectPostgres(process.env.HEADHUNTER_DATABASE_URL) };
  const dir = path.join(ROOT, "workspace", target === "live" ? "live" : target.startsWith("sim-") ? target : `sim-${target}`);
  if (!fs.existsSync(dir) && target !== "live") throw new Error(`No workspace at ${dir}.`);
  lockDirectory(dir);
  return { db: await openLocal(path.join(dir, "db")), dir };
}

// A wake as a person would want to read it: why it ran, what it did, what it concluded.
function describe(w: WakeRecord, full = false) {
  const lines = [`\n━━ ${w.id} · ${w.desk} · ${fmt(w.at)} · ${w.turns} turns · $${w.costUsd.toFixed(2)} · ${w.ended ?? "running"}`];
  for (const e of w.events) lines.push(`  ← ${e.kind} from ${e.from}: ${oneLine(e.text, full ? 2000 : 200)}`);
  for (const s of w.steps) {
    if (s.type === "tool") {
      const name = String(s.name).replace("mcp__harper__", "");
      const input = s.input ?? {};
      if (["send", "ask_team", "introduce"].includes(name)) lines.push(`  → ${name}${input.person ? ` ${input.person}` : ""}${input.channel ? ` (${input.channel})` : ""}:\n${indent(String(input.text))}`);
      else if (name === "open_conversation") lines.push(`  → open_conversation ${input.name} (${input.profile})\n${indent(String(input.ask))}`);
      else if (name === "research") lines.push(`  → research: ${oneLine(input.brief, full ? 3000 : 300)}`);
      else if (["tell", "wake", "cancel_wake", "record_consent", "stop_contact"].includes(name)) lines.push(`  → ${name} ${JSON.stringify(input)}`);
      else lines.push(`  · ${name} ${path.basename(String(input.file_path ?? input.path ?? input.pattern ?? ""))}`);
    } else if (s.type === "result" && s.error) lines.push(`  ✗ ${oneLine(s.text, 300)}`);
    else if (s.type === "result" && full && String(s.name).startsWith("mcp__harper__")) lines.push(`    = ${oneLine(s.text, 600)}`);
  }
  lines.push(`  ∎ ${full ? w.conclusion : oneLine(w.conclusion, 500)}`);
  return lines.join("\n");
}
const oneLine = (t: unknown, n: number) => String(t ?? "").replace(/\s+/g, " ").slice(0, n);
const indent = (t: string) => t.split("\n").map((l) => `      ${l}`).join("\n");

async function sim() {
  const name = positional[0];
  const worldDir = path.join(ROOT, "sim", "worlds", name);
  const ws = path.join(ROOT, "workspace", `sim-${name}`);
  lockDirectory(ws);
  if (has("fresh")) for (const f of ["db", "sim.json", "run.log", "views"]) fs.rmSync(path.join(ws, f), { recursive: true, force: true });
  const db = await openLocal(path.join(ws, "db"));
  const store = new Store(db);
  const maxUsd = Number(flag("max-usd") ?? 40);
  const maxWakes = Number(flag("max-wakes") ?? 80);
  const days = Number(flag("days") ?? 21);

  const clock = new Clock();
  const world = new SimWorld(worldDir, clock);
  const start = new Date(world.file.start);
  const stateFile = path.join(ws, "sim.json");
  const saved = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : null;
  clock.set(saved ? new Date(saved.now) : start);
  // Sim wakes keep their folders, so what the model saw and wrote can be opened afterwards.
  const h: Harness = { store, clock, world, runner: runnerName(), keepViews: has("keep-views") ? path.join(ws, "views") : undefined };
  if (saved) world.arrivals = saved.arrivals.map((a: any) => ({ ...a, at: new Date(a.at) }));
  else await openSearch(h, { company: world.file.company.name, contacts: world.file.company.contacts, request: world.file.request });

  const log = path.join(ws, "run.log");
  const say = (text: string) => {
    console.log(text);
    fs.appendFileSync(log, text + "\n");
  };
  const spentBase = saved?.spentBase ?? 0;
  const spent = async () => spentBase + (await store.spentUsd()) + world.personaCostUsd + world.researchCostUsd;
  const save = async () =>
    fs.writeFileSync(stateFile, JSON.stringify({ now: clock.now(), arrivals: world.arrivals, spentBase: spentBase + world.personaCostUsd + world.researchCostUsd }));
  let wakes = (await store.wakes()).length;
  let why = "nothing left to happen";
  for (;;) {
    if (wakes >= maxWakes) { why = `${maxWakes} wakes reached`; break; }
    const landed = await world.land(h);
    if (landed) say(`\n[${fmt(clock.now())}] ${landed} repl${landed > 1 ? "ies" : "y"} arrived`);
    const results = await tick(h, async (r) => say(describe((await store.wake(r.wakeId))!)));
    if (results.length) {
      await world.react(h);
      wakes += results.length;
      await save();
      if ((await spent()) > maxUsd) { why = `budget of $${maxUsd} reached`; break; }
      continue;
    }
    const times = [await nextDue(store), world.nextArrival()].filter(Boolean) as Date[];
    if (!times.length) break;
    const next = new Date(Math.min(...times.map((t) => t.getTime())));
    if (next.getTime() > start.getTime() + days * 86_400_000) { why = `${days} simulated days passed`; break; }
    clock.set(next);
    await save();
  }
  say(`\nStopped: ${why}. ${wakes} wakes, about $${(await spent()).toFixed(2)} (wakes $${(await store.spentUsd()).toFixed(2)}, researchers $${world.researchCostUsd.toFixed(2)} this run, people played by the simulation $${world.personaCostUsd.toFixed(2)} this run). Simulated time now ${fmt(clock.now())}.`);
  await db.close();
}

// The long-running runner: sends what the team released, wakes what is due, and waits.
// SIGTERM lets the wakes in progress finish before it exits.
async function serve(store: Store) {
  const world = new LiveWorld(store);
  const h: Harness = { store, clock: new Clock(), world, runner: runnerName() };
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.removeAllListeners(signal);
    process.on(signal, () => {
      console.log(`${signal}: finishing the wakes in progress, then stopping.`);
      stopping = true;
    });
  }
  console.log(`Runner ${h.runner} started. Delivery: ${world.holdsOutbound ? "held for the team" : "live"}.`);
  while (!stopping) {
    try {
      const results = await tick(h, async (r) => console.log(describe((await store.wake(r.wakeId))!)));
      if (results.length) continue;
    } catch (error) {
      console.error(`[${new Date().toISOString()}] tick failed:`, error);
    }
    if (has("once")) break;
    await new Promise((r) => setTimeout(r, config.runner.pollSeconds * 1000));
  }
}

async function main() {
  if (cmd === "sim") return sim();
  if (cmd === "sql") return console.log((await queryPeople(positional[0])).text);
  if (cmd === "research") {
    const { db } = await open("live");
    const world = new LiveWorld(new Store(db));
    const brief = fs.existsSync(positional[0]) ? fs.readFileSync(positional[0], "utf8") : positional[0];
    console.log((await world.research(brief, "searches/adhoc")).text);
    console.error(`\n(researcher cost about $${world.researchCostUsd.toFixed(2)})`);
    return db.close();
  }
  if (cmd === "migrate") {
    // For a local Postgres used in development. Harper's own database takes migrations
    // through supabase/migrations, never from here.
    const url = process.env.HEADHUNTER_DATABASE_URL;
    if (!url || !/localhost|127\.0\.0\.1/.test(url)) throw new Error("hh migrate only runs against a local HEADHUNTER_DATABASE_URL.");
    const db = await connectPostgres(url);
    await applyMigrationTo(db);
    console.log("Applied the headhunter migration.");
    return db.close();
  }

  if (cmd === "show" || cmd === "render") {
    const { db } = await open(positional[0]);
    const store = new Store(db);
    if (cmd === "show") {
      const ids = positional[1] ? [positional[1]] : (await store.wakes()).map((w) => w.id);
      for (const id of ids) {
        const w = (await store.wake(id))!;
        console.log(has("input") ? w.prompt : describe(w, Boolean(positional[1])));
      }
    } else {
      // Print exactly what the model would read if this desk were woken now. A simulated
      // database lives in its own time: show the wake as it would run there.
      const desk = positional[1];
      const clock = new Clock();
      const pending = await store.pendingFor(desk);
      const last = await store.lastWake(desk);
      if (positional[0] !== "live") {
        if (pending.length) clock.set(new Date(Math.max(...pending.map((e) => new Date(e.at).getTime()))));
        else if (last) clock.set(new Date(last.at));
      }
      const events = pending.length
        ? pending
        : [{ id: "e0", desk, at: clock.now().toISOString(), kind: "timer", from: "yourself", text: "(render preview: no event is pending)", status: "pending", createdAt: clock.now().toISOString() } as WakeEvent];
      const view = await openView(store, desk, clock.now());
      const world = new LiveWorld(store, "hold");
      const extra = deskKind(desk) === "person" && positional[0] === "live" ? await world.personRecords((await store.person(desk.split("/")[1]))!) : [];
      console.log(`===== SYSTEM =====\n${systemPrompt(deskKind(desk))}\n\n===== FIRST MESSAGE =====\n${await wakeMessage(store, view, events, clock.now(), "", extra)}`);
      closeView(view);
    }
    return db.close();
  }

  const { db } = await open("live");
  const store = new Store(db);
  const h = { store, clock: new Clock() };
  try {
    if (cmd === "new") {
      const [name, email] = (flag("contact") ?? "").split(/[<>]/).map((s) => s.trim());
      const desk = await openSearch(h, { company: flag("company")!, contacts: email ? [{ name, email }] : [], request: flag("request"), teamNote: flag("note") });
      console.log(`Opened ${desk}. The runner (\`hh serve\`) wakes it.`);
    } else if (cmd === "inbound") await ingest(h, positional[0], deskKind(positional[0]) === "search" ? "client" : "person", flag("from") ?? "them", flag("text")!);
    else if (cmd === "note") await teamNote(h, positional[0], flag("text")!);
    else if (cmd === "serve" || cmd === "tick") {
      if (cmd === "tick") rest.push("--once");
      await serve(store);
    } else {
      console.log(
        [
          "hh sim <world> [--fresh] [--max-usd N] [--max-wakes N] [--days N] [--keep-views]",
          "hh show <live|world> [wake] [--input]",
          "hh render <live|world> <desk>",
          "hh serve                      run wakes as they come due (hh tick: one pass)",
          "hh new --company C [--contact 'Name <email>'] (--request T | --note T)",
          "hh inbound <desk> --from WHO --text T",
          "hh note <desk> --text T",
          "hh research <brief or file>",
          "hh sql <statement>",
          "hh migrate                    apply the migration to a local HEADHUNTER_DATABASE_URL",
        ].join("\n"),
      );
    }
  } finally {
    await db.close();
  }
}

main()
  .then(() => closePeopleData())
  .catch(async (error) => {
    console.error(error);
    await closePeopleData();
    process.exit(1);
  });
