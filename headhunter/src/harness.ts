// The loop around wakes: things arrive, become events, and each desk with something due is
// woken once with all of it. Several runners may share one database: a desk is leased to
// one of them for the length of a wake.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type DeskId, newToken, type Party, REVIEW_DESK, slug, type Store, type WakeEvent } from "./store.js";
import { RecallMeetClient } from "../../src/lib/career/meet/providers.js";
import { closeLostCalls } from "../../src/lib/headhunter/shared.js";
import type { Harness } from "./wake.js";

export const runnerName = () => `${os.hostname()}:${process.pid}${process.env.HEADHUNTER_SESSION ? `:${process.env.HEADHUNTER_SESSION}` : ""}`;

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
  }
  if (input.teamNote) await ingest(h, desk, "team", "the Harper team", input.teamNote);
  else if (!input.request) await store.enqueue({ desk, at: now, kind: "note", from: "the Harper team", text: "" }, now);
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

// The team's words stay in the desk's conversation, as when they write on the team screen or in
// Slack: later wakes and the weekly review read what the team asked for, not only that it wrote.
export async function teamNote(h: Pick<Harness, "store" | "clock">, desk: DeskId, text: string) {
  await ingest(h, desk, "team", "the Harper team", text);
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

// Calls whose page inside the meeting stopped reporting are over, whatever happened to it.
export async function closeCalls(h: Pick<Harness, "store" | "clock">) {
  const closed = await h.store.inTx((query) => closeLostCalls(query, h.clock.now()));
  const key = process.env.RECALL_API_KEY?.trim();
  // Whatever silenced the page, Harper should not stay sitting in the meeting.
  if (key) for (const call of closed) if (call.bot_id) await new RecallMeetClient(key, process.env.RECALL_REGION?.trim() || "ap-northeast-1").leave(call.bot_id).catch((error) => console.error(`${call.id}: could not take Harper out of the meeting:`, (error as Error).message));
  return closed;
}

// The review wakes every Monday morning in Seoul once there has been work to look back on.
export async function ensureReview(h: Pick<Harness, "store" | "clock">) {
  const now = h.clock.now();
  const last = (await h.store.lastWake(REVIEW_DESK))?.at;
  const worked = await h.store.db.query("select 1 from public.headhunter_wakes where finished_at is not null and desk <> $1 and at > $2 limit 1", [REVIEW_DESK, last ?? new Date(0).toISOString()]);
  if (!worked.length) return;
  const seoul = new Date(now.getTime() + 9 * 3_600_000);
  const days = (8 - seoul.getUTCDay()) % 7 || 7;
  const at = new Date(Date.UTC(seoul.getUTCFullYear(), seoul.getUTCMonth(), seoul.getUTCDate() + days, 1)); // 10:00 in Seoul
  await h.store.ensurePending(REVIEW_DESK, at.toISOString(), "The weekly review: look back on what came of the work since the last one, and change what should change.", now.toISOString());
}

// One process per embedded database: PGlite keeps its files open and two processes would
// corrupt them. A shared Postgres needs no lock; desks are leased.
const locks = new Set<string>();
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
  if (locks.has(file)) return;
  locks.add(file);
  process.on("exit", () => fs.rmSync(file, { force: true }));
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(1));
}
