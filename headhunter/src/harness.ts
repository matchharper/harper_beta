// The loop around wakes: things arrive, become events, and each desk with something due is
// woken once with all of it. Several runners may share one database: a desk is leased to
// one of them for the length of a wake.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { config } from "./config.js";
import { flushOutbox } from "./outbox.js";
import { type DeskId, newToken, type Party, slug, type Store, type WakeEvent } from "./store.js";
import { type Harness, runWake } from "./wake.js";

export const runnerName = () => `${os.hostname()}:${process.pid}`;

// A company's request, or the Harper team pointing Harper at a company that has not asked.
export async function openSearch(
  h: Pick<Harness, "store" | "clock">,
  input: { company: string; contacts: { name: string; email: string }[]; request?: string; teamNote?: string; intakeId?: string },
) {
  const { store } = h;
  const now = h.clock.now().toISOString();
  let id = slug(input.company) || "search";
  while (await store.search(id)) id = `${id}-${await store.nextId("")}`;
  await store.addSearch({ id, company: input.company, contacts: input.contacts, origin: input.request ? "request" : "team", replyToken: newToken(), createdAt: now }, input.intakeId);
  const desk: DeskId = `searches/${id}`;
  if (input.request) {
    const who = `${input.contacts[0]?.name || input.contacts[0]?.email.split("@")[0]} (${input.company})`;
    const msg = await store.addMessage({ ts: now, desk, dir: "in", party: "client", who, channel: "email", text: input.request, fromEmail: input.contacts[0]?.email });
    await store.enqueue({ desk, at: now, kind: "request", from: who, text: input.request, messageId: msg?.id }, now);
  } else {
    await store.enqueue({ desk, at: now, kind: "note", from: "the Harper team", text: input.teamNote ?? "" }, now);
  }
  return desk;
}

// Something a person outside wrote to a desk: the company, the candidate, or the team.
export async function ingest(h: Pick<Harness, "store" | "clock">, desk: DeskId, party: Party, who: string, text: string, at = h.clock.now(), channel = "email") {
  const ts = at.toISOString();
  const msg = await h.store.addMessage({ ts, desk, dir: "in", party, who, channel: party === "team" ? "team" : channel, text });
  // The team writes through Harper's own internal channel, so its words are a colleague's
  // note; everyone else's are outside material.
  await h.store.enqueue(
    { desk, at: ts, kind: party === "team" ? "note" : "message", from: party === "team" ? "the Harper team" : who, text, messageId: msg?.id },
    ts,
  );
}

export async function teamNote(h: Pick<Harness, "store" | "clock">, desk: DeskId, text: string) {
  const ts = h.clock.now().toISOString();
  await h.store.enqueue({ desk, at: ts, kind: "note", from: "the Harper team", text }, ts);
}

// What each desk would be woken with now. Quiet notes ride along with a wake; on their
// own they wait.
export function dueByDesk(pending: WakeEvent[], at: Date) {
  const due = pending.filter((e) => new Date(e.at).getTime() <= at.getTime());
  const byDesk = new Map<DeskId, WakeEvent[]>();
  for (const e of due) byDesk.set(e.desk, [...(byDesk.get(e.desk) ?? []), e]);
  for (const [desk, events] of byDesk) if (events.every((e) => e.quiet)) byDesk.delete(desk);
  return byDesk;
}

export async function nextDue(store: Store) {
  const times = (await store.pending()).filter((e) => !e.quiet).map((e) => new Date(e.at).getTime());
  return times.length ? new Date(Math.min(...times)) : null;
}

type WakeResult = Awaited<ReturnType<typeof runWake>>;

// Released messages go out, then every desk with something due is woken, a few at a time.
// A desk another runner is holding is left to it.
export async function tick(h: Harness, onWake?: (r: WakeResult) => void | Promise<void>) {
  await flushOutbox(h.store, h.world, h.clock);
  const due = dueByDesk(await h.store.pending(), h.clock.now());
  const queue = [...due.keys()];
  const results: WakeResult[] = [];
  const worker = async () => {
    for (let desk = queue.shift(); desk; desk = queue.shift()) {
      if (!(await h.store.claimDesk(desk, h.runner, config.wake.maxMinutes + 5))) continue;
      try {
        // Read again under the lease: another runner may have handled some of them.
        const events = dueByDesk(await h.store.pendingFor(desk), h.clock.now()).get(desk);
        if (!events) continue;
        const r = await runWake(h, desk, events);
        results.push(r);
        await onWake?.(r);
      } finally {
        await h.store.releaseDesk(desk, h.runner);
      }
    }
  };
  await Promise.all(Array.from({ length: config.runner.concurrency }, worker));
  return results;
}

// One process per embedded database: PGlite keeps its files open and two processes would
// corrupt them. A shared Postgres needs no lock; desks are leased.
export function lockDirectory(dir: string) {
  const file = path.join(dir, "runner.pid");
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(file)) {
    const pid = Number(fs.readFileSync(file, "utf8"));
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {}
    if (alive && pid !== process.pid) throw new Error(`Another runner (pid ${pid}) is using ${dir}. Stop it first.`);
  }
  fs.writeFileSync(file, String(process.pid));
  process.on("exit", () => fs.rmSync(file, { force: true }));
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(1));
}
