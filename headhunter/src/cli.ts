import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Clock, fmt } from "./clock.js";
import { config, loadEnv, ROOT } from "./config.js";
import { applyMigrationTo, connectPostgres, type Db, openLocal } from "./db.js";
import { closePeopleData, histories, queryPeople } from "./data.js";
import { author, group, paper, papers } from "./papers.js";
import { readLinkedIn, searchLinkedIn } from "./live/linkedin.js";
import { readPage } from "./live/page.js";
import { closeView, openView } from "./files.js";
import { closeCalls, dueByDesk, ensureReview, ingest, lockDirectory, nextDue, openSearch, runnerName, teamNote } from "./harness.js";
import { notifyTeam } from "./live/slack.js";
import { flushOutbox } from "./outbox.js";
import { deskKind, systemPrompt, wakeMessage } from "./render.js";
import { act, describeTools, finish, launch, loadWake, next as nextWake, ownFile, SESSION_PROMPT } from "./session.js";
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
const BOOLEAN_FLAGS = new Set(["fresh", "input", "once", "no-guides"]);
// What a command prints, or, with --to, where it was put: a whole list goes into the folder of the
// wake that asked for it, never over anything else.
function orFile(text: string, head: string) {
  const to = flag("to");
  if (!to) return text;
  if (!path.resolve(to).startsWith(path.join(ROOT, ".runtime", "wakes") + path.sep)) throw new Error("Give --to a file in the wake's own folder.");
  fs.writeFileSync(to, `${text}\n`);
  return `${head} In ${to}.`;
}
const positional = rest.filter((a, i) => !a.startsWith("--") && !(rest[i - 1]?.startsWith("--") && !BOOLEAN_FLAGS.has(rest[i - 1].slice(2))));

// Where the records live: Harper's own database, the same tables the web reads, unless
// HEADHUNTER_WORKSPACE names a trial. A trial and a simulation each have an embedded database.
async function open(target = "live"): Promise<{ db: Db; dir?: string }> {
  const url = process.env.HEADHUNTER_DATABASE_URL || process.env.DATABASE_URL;
  if (target === "live" && !process.env.HEADHUNTER_WORKSPACE && url) return { db: await connectPostgres(url) };
  const dir = path.join(ROOT, "workspace", target === "live" ? process.env.HEADHUNTER_WORKSPACE || "live" : target.startsWith("sim-") ? target : `sim-${target}`);
  if (!fs.existsSync(dir) && target !== "live") throw new Error(`No workspace at ${dir}.`);
  lockDirectory(dir);
  return { db: await openLocal(path.join(dir, "db")), dir };
}

// A copy of the records in a workspace can be tried at another time (HEADHUNTER_NOW), to see
// what Harper does days after a mail went out. Production always runs on real time.
function workspaceClock() {
  const clock = new Clock();
  const now = process.env.HEADHUNTER_WORKSPACE && process.env.HEADHUNTER_NOW ? new Date(process.env.HEADHUNTER_NOW) : null;
  if (now && !Number.isNaN(now.getTime())) clock.set(now);
  return clock;
}

// A wake as a person would want to read it: why it ran, what it did, what it concluded.
function describe(w: WakeRecord, full = false) {
  const lines = [`\n━━ ${w.id} · ${w.desk} · ${fmt(w.at)} · ${w.turns} tool calls · ${w.ended ?? "running"}`];
  for (const e of w.events) lines.push(`  ← ${e.kind} from ${e.from}: ${oneLine(e.text, full ? 2000 : 200)}`);
  for (const s of w.steps) {
    if (s.type === "tool") {
      const name = String(s.name).replace("mcp__harper__", "");
      const input = s.input ?? {};
      if (name === "ask_team") lines.push(`  → ask_team:\n${indent(Object.entries(input).map(([k, v]) => `${k}: ${v}`).join("\n"))}`);
      else if (["send", "introduce"].includes(name)) lines.push(`  → ${name}${input.person ? ` ${input.person}` : ""}${input.channel ? ` (${input.channel})` : ""}:\n${indent(String(input.text))}${input.people ? `\n${indent(`[people] ${JSON.stringify(input.people)}`)}` : ""}${input.for_team ? `\n${indent(`[for_team] ${input.for_team}`)}` : ""}`);
      else if (name === "open_conversation") lines.push(`  → open_conversation ${input.name} (${input.profile})\n${indent(String(input.ask))}`);
      else if (name === "score_people") lines.push(`  → score_people\n${indent((input.placings ?? []).map((p: any) => `${p.criterion}: ${(p.people ?? []).map((x: any) => `${x.name} ${x.score ?? "?"}`).join(", ")}`).join("\n"))}`);
      else if (["tell", "take_back", "wake", "cancel_wake", "record_consent", "record_answer", "record_outcome", "stop_contact", "known_people", "close_search", "report", "write_document", "set_up_call", "cancel_call"].includes(name)) lines.push(`  → ${name} ${JSON.stringify(input)}`);
      else lines.push(`  · ${name} ${path.basename(String(input.file_path ?? input.path ?? input.pattern ?? ""))}`);
    } else if (s.type === "result" && s.error) lines.push(`  ✗ ${oneLine(s.text, 300)}`);
    else if (s.type === "result" && full && String(s.name).startsWith("mcp__harper__")) lines.push(`    = ${oneLine(s.text, 600)}`);
  }
  lines.push(`  ∎ ${full ? w.conclusion : oneLine(w.conclusion, 500)}`);
  return lines.join("\n");
}
const oneLine = (t: unknown, n: number) => String(t ?? "").replace(/\s+/g, " ").slice(0, n);
const indent = (t: string) => t.split("\n").map((l) => `      ${l}`).join("\n");

// A simulation's workspace, opened at the moment it was left.
async function openSim(name: string, fresh = false) {
  const worldDir = path.join(ROOT, "sim", "worlds", name);
  const ws = path.join(ROOT, "workspace", `sim-${name}`);
  lockDirectory(ws);
  if (fresh) for (const f of ["db", "sim.json"]) fs.rmSync(path.join(ws, f), { recursive: true, force: true });
  const db = await openLocal(path.join(ws, "db"));
  const store = new Store(db);
  const clock = new Clock();
  const world = new SimWorld(worldDir, clock);
  const start = new Date(world.file.start);
  const stateFile = path.join(ws, "sim.json");
  const saved = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : null;
  clock.set(saved ? new Date(saved.now) : start);
  const h: Harness = { store, clock, world, runner: runnerName() };
  const dated = (items: any[] = []) => items.map((a) => ({ ...a, at: new Date(a.at) }));
  if (saved) [world.arrivals, world.unplayed] = [dated(saved.arrivals), dated(saved.unplayed)];
  else await openSearch(h, { company: world.file.company.name, contacts: world.file.company.contacts, request: world.file.request });
  const save = () => fs.writeFileSync(stateFile, JSON.stringify({ now: clock.now(), arrivals: world.arrivals, unplayed: world.unplayed }));
  if (!saved) save();
  // Moves time to the next thing that happens. False when nothing will.
  const advance = async () => {
    for (;;) {
      // Saved at once: a reply still listed as on its way would arrive a second time.
      if (await world.land(h)) save();
      await ensureReview(h);
      if (dueByDesk(await store.pending(), clock.now()).size) return true;
      const times = [await nextDue(store), world.nextArrival()].filter(Boolean) as Date[];
      const at = times.length ? new Date(Math.min(...times.map((t) => t.getTime()))) : null;
      if (!at) return false;
      clock.set(at);
      save();
    }
  };
  return { db, store, clock, world, h, save, advance };
}

// Where an invented world stands. `sim/README.md` says how a session runs one.
async function sim() {
  const { db, store, clock, world } = await openSim(positional[0], has("fresh"));
  const next = [await nextDue(store), world.nextArrival()].filter(Boolean) as Date[];
  console.log(`${fmt(clock.now())} in ${positional[0]}. ${(await store.wakes()).length} wakes so far. ${world.unplayed.length} waiting to be played. ${next.length ? `Next thing: ${fmt(new Date(Math.min(...next.map((t) => t.getTime()))))}.` : "Nothing else will happen."}`);
  await db.close();
}

// Someone in an invented world answers, or doesn't. Without an id it prints who is next.
async function play() {
  const { db, store, world, save } = await openSim(positional[0]);
  try {
    const u = positional[1] ? world.unplayed.find((x) => x.id === positional[1]) : world.unplayed[0];
    if (!u) return console.log(positional[1] ? `Nobody ${positional[1]} is waiting to be played.` : "Nobody is waiting to be played.");
    if (!positional[1]) return console.log(`Give the answer on standard input to: npm run -s hh -- play ${positional[0]} ${u.id}\n\n${await world.script(store, u)}`);
    const at = await world.played(store, u, fs.readFileSync(0, "utf8"));
    save();
    console.log(at ? `The reply will arrive ${fmt(at)}.` : "No reply.");
  } finally {
    await db.close();
  }
}

// The long-running runner: it sends what the team released and starts a session when something is
// due. A session takes one wake and ends, so that what it read at one desk is not in mind at the
// next. Released mail and calls that ended are seen to every few seconds, a session at work or not;
// an embedded database takes one process, so with one the runner waits while its session works.
async function watch(how: "routine" | "local") {
  let stopping = false;
  let fired = 0;
  let failing = false;
  // When the latest wake finished: a routine's session takes one wake, so one finished since it
  // was fired means it is done and the next can be fired without waiting out the refire time.
  let finished = 0;
  let running: Promise<void> | undefined;
  const embedded = Boolean(process.env.HEADHUNTER_WORKSPACE) || !(process.env.HEADHUNTER_DATABASE_URL || process.env.DATABASE_URL);
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopping = true));
  console.log(`Runner ${runnerName()} started. Delivery: ${process.env.HEADHUNTER_DELIVERY === "send" ? "live" : "held for the team"}. Wakes are Claude Code sessions (${how}).`);
  while (!stopping) {
    try {
      let due = 0;
      if (!(running && embedded)) {
        const { db, dir } = await open("live");
        try {
          const store = new Store(db);
          const clock = new Clock();
          await flushOutbox(store, new LiveWorld(store), clock);
          await closeCalls({ store, clock });
          await ensureReview({ store, clock });
          finished = await store.lastFinishedAt();
          // A desk someone holds is theirs and the rest are anyone's: a lease left by a session
          // that died elsewhere holds up its own desk, not every other.
          const leased = new Set(await store.leasedDesks());
          due = [...dueByDesk(await store.pending(), clock.now()).keys()].filter((d) => !leased.has(d)).length;
        } finally {
          await db.close();
          if (dir) fs.rmSync(path.join(dir, "runner.pid"), { force: true });
        }
      }
      if (!running && due && (Date.now() - fired > (how === "routine" || failing ? config.session.refireMinutes * 60_000 : 0) || (!failing && finished > fired))) {
        fired = Date.now();
        const mark = `r${process.pid}x${fired}`;
        const count = due;
        running = launch(how, mark)
          .then((said) => {
            console.log(`[${new Date().toISOString()}] ${count} due. ${said}`);
            failing = false;
          })
          .catch(async (error: Error) => {
            console.error(`[${new Date().toISOString()}] could not start a session:`, error.message);
            // Nobody is working while this lasts, so people hear of it once.
            if (!failing) await notifyTeam(`:warning: 헤드헌터가 Claude Code 세션을 시작하지 못해 ${count}건이 기다리고 있습니다. ${error.message.slice(0, 500)}`).catch(() => {});
            failing = true;
          })
          .then(async () => {
            // A session that broke off (the network went, the machine slept) would otherwise keep
            // its desk until the lease runs out.
            if (how !== "local") return;
            const { db, dir } = await open("live");
            await new Store(db).releaseSessions(mark).finally(() => db.close());
            if (dir) fs.rmSync(path.join(dir, "runner.pid"), { force: true });
          })
          .catch((error: Error) => console.error(`[${new Date().toISOString()}] after the session:`, error.message))
          .finally(() => {
            running = undefined;
          });
      }
    } catch (error) {
      console.error(`[${new Date().toISOString()}] look failed:`, error);
    }
    if (has("once")) break;
    await new Promise((r) => setTimeout(r, config.runner.pollSeconds * 1000));
  }
  await running;
}

// What a Claude Code session calls: take a wake, act in it, finish it. `next` takes a
// simulation's name to work in an invented world; the other commands know from the wake.
async function session() {
  // What a tool is given comes in a file the session wrote: an unattended Claude Code refuses a
  // command line that carries JSON.
  const input = (file?: string) => {
    if (!file || !fs.existsSync(file)) throw new Error(`Not done: ${file ? `there is no file ${file}` : "the command needs the file that holds its text"}.`);
    return fs.readFileSync(file, "utf8");
  };
  const saved = cmd === "next" ? null : loadWake(positional[0]);
  const target = saved?.target ?? positional[0] ?? "live";
  const simulated = target !== "live";
  const at = simulated ? await openSim(target) : null;
  const { db } = at ?? (await open("live"));
  const store = at?.store ?? new Store(db);
  const h: Harness = at?.h ?? { store, clock: workspaceClock(), world: new LiveWorld(store), runner: runnerName() };
  try {
    if (cmd === "next") {
      if (at?.world.unplayed.length) return console.log(`${at.world.unplayed.length} in this world have been written to and not yet played (sim/README.md). Time stands still until they are.`);
      if (at) await at.advance();
      else {
        await closeCalls(h);
        await ensureReview(h);
      }
      console.log((await nextWake(h, target, !has("no-guides"))) ?? ((await h.store.leasedDesks()).length ? "Everything that is due is with a session that has not finished." : "Nothing is due."));
    } else if (cmd === "tools") console.log(describeTools(h, saved!));
    else if (cmd === "do") {
      const text = input(ownFile(saved!, positional[2]));
      let args: unknown;
      try {
        args = JSON.parse(text);
      } catch (error) {
        throw new Error(`The arguments are not valid JSON: ${(error as Error).message}`);
      }
      const r = await act(h, saved!, positional[1], args);
      console.log(r.text);
      if (r.error) process.exitCode = 1;
    } else {
      await finish(h, saved!, input(ownFile(saved!, positional[1])));
      if (at) {
        await at.world.react(h, [saved!.wakeId]);
        at.save();
      }
      console.log(`Wake ${saved!.wakeId} is done.`);
    }
  } finally {
    await db.close();
  }
}

async function main() {
  if (cmd === "sim") return sim();
  if (cmd === "play") return play();
  if (["next", "tools", "do", "done"].includes(cmd)) return session();
  if (cmd === "session-prompt") return console.log(SESSION_PROMPT);
  if (cmd === "serve" || cmd === "tick") {
    if (cmd === "tick") rest.push("--once");
    const how = process.env.HEADHUNTER_WAKE?.trim() || "local";
    if (how !== "routine" && how !== "local") throw new Error('HEADHUNTER_WAKE is "local" or "routine".');
    return watch(how);
  }
  if (cmd === "sql") {
    const r = await queryPeople(fs.existsSync(positional[0]) ? fs.readFileSync(positional[0], "utf8") : positional[0], Boolean(flag("to")));
    return console.log(r.ok ? orFile(r.text, r.text.split("\n")[0]) : r.text);
  }
  if (cmd === "histories" || cmd === "linkedin") {
    const named = positional.flatMap((p) => (fs.existsSync(p) ? (fs.readFileSync(p, "utf8").match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[^\s)\]|"',;]+|(?:candid|talent):[0-9a-f-]{36}/gi) ?? []) : [p]));
    if (!named.length) throw new Error("Give profile links, candid:<id>, talent:<id>, or a file that holds them.");
    const text = cmd === "linkedin" ? await readLinkedIn(named) : await histories(named);
    return console.log(orFile(text, cmd === "linkedin" ? text.split("\n")[0] : `${new Set(named).size} people.`));
  }
  if (cmd === "linkedin-search") {
    const text = await searchLinkedIn({ company: flag("company"), pastCompany: flag("past-company"), school: flag("school"), title: flag("title"), location: flag("location"), name: flag("name"), companyWords: flag("company-words"), schoolWords: flag("school-words"), page: Number(flag("page")) || 1 });
    return console.log(orFile(text, text.split("\n")[0]));
  }
  if (cmd === "papers") return console.log(await papers(positional.join(" "), { since: flag("since"), country: flag("country"), most: Number(flag("most")) || undefined }));
  if (cmd === "paper") return console.log(await paper(positional));
  if (cmd === "group") return console.log(await group(positional.join(" "), { since: flag("since") }));
  if (cmd === "author") return console.log(await author(positional.join(" ")));
  if (cmd === "page") return console.log(await readPage(positional[0], Number(flag("from")) || 0));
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
      console.log(`===== SYSTEM =====\n${systemPrompt(deskKind(desk), view.request)}\n\n===== FIRST MESSAGE =====\n${await wakeMessage(store, view, events, clock.now(), "", extra)}`);
      closeView(view);
    }
    return db.close();
  }

  const { db } = await open("live");
  const store = new Store(db);
  const h = { store, clock: workspaceClock() };
  try {
    if (cmd === "inbound" || cmd === "note") {
      const id = positional[0]?.split("/")[1] ?? "";
      const there = positional[0]?.startsWith("searches/") ? await store.search(id) : positional[0]?.startsWith("people/") ? await store.person(id) : positional[0] === "harper/review";
      if (!there) throw new Error(`Nothing was written: these records have no ${positional[0]}. Is HEADHUNTER_WORKSPACE the one you meant?`);
    }
    if (cmd === "new") {
      const [name, email] = (flag("contact") ?? "").split(/[<>]/).map((s) => s.trim());
      const desk = await openSearch(h, { company: flag("company")!, contacts: email ? [{ name, email }] : [], request: flag("request"), teamNote: flag("note") });
      console.log(`Opened ${desk}. The runner (\`hh serve\`) wakes it.`);
    } else if (cmd === "inbound") await ingest(h, positional[0], deskKind(positional[0]) === "search" ? "client" : "person", flag("from") ?? "them", flag("text")!);
    else if (cmd === "note") await teamNote(h, positional[0], flag("text")!);
    else {
      console.log(
        [
          "hh sim <world> [--fresh]      where an invented world stands, or start it over",
          "hh play <world> [id]          (in a Claude Code session) be whoever Harper wrote to",
          "hh show <live|world> [wake] [--input]",
          "hh render <live|world> <desk>",
          "hh serve                      wake Harper as things come due (hh tick: one look). HEADHUNTER_WAKE: local | routine",
          "hh next [world] [--no-guides]  (in a Claude Code session) take the next due desk",
          "hh tools|do|done <wake> …      (in a Claude Code session) list its tools, use one, finish",
          "hh session-prompt             what the cloud routine's prompt should be",
          "hh new --company C [--contact 'Name <email>'] (--request T | --note T)",
          "hh inbound <desk> --from WHO --text T",
          "hh note <desk> --text T",
          "hh sql <statement | file> [--to <file in the wake's folder>]   Harper's whole database, read-only; --to keeps every row instead of 60",
          "hh histories <profile link | candid:<id> | talent:<id> | file holding them> ... [--to <file>]   whole profiles, Career users' too, many at once",
          "hh linkedin <profile link | candid:<id> | file holding them> ... [--to <file>]   read LinkedIn now and keep it (a profile read in the last 30 days is shown as stored)",
          "hh linkedin-search [--company <LinkedIn company id or page>] [--past-company …] [--school …] [--title T] [--location L] [--name N] [--company-words W] [--school-words W] [--page N] [--to <file>]   people on LinkedIn, ten a page",
          "hh papers <words> [--since 2021] [--country KR|any] [--most 100]   who writes about it, heads of labs and first authors",
          "hh paper <doi | arxiv link> ...   who wrote it in what order, and its abstract",
          "hh group <author id> [--since 2018]   everyone who published with the head of a lab",
          "hh author <name | id | orcid>   one person's papers and their place on each",
          "hh page <url> [--from N]      a public page as text, with its links",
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
