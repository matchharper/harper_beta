import { createHash } from "node:crypto";
import { docsRead } from "../../src/lib/headhunter/shared.js";
import type { Clock } from "./clock.js";
import { type DeskView, openView, saveView } from "./files.js";
import { deskKind, systemPrompt, wakeMessage } from "./render.js";
import type { DeskId, Store, WakeEvent, WakeStep } from "./store.js";
import type { World } from "./tools.js";

export type Harness = { store: Store; clock: Clock; world: World; runner: string };

export type OpenWake = { wakeId: string; desk: DeskId; now: Date; view: DeskView; system: string; prompt: string; eventIds: string[] };

// The events waiting for a desk go in together, the files it may see come out into a folder
// of its own, and what the wake is about to read is recorded. The caller holds the lease.
export async function beginWake(h: Harness, desk: DeskId, events: WakeEvent[], model: string, root: (wakeId: string) => string): Promise<OpenWake> {
  const { store } = h;
  const wakeId = await store.nextId("w");
  const now = h.clock.now();
  const kind = deskKind(desk);
  const view = await openView(store, desk, now, root(wakeId));
  const system = systemPrompt(kind, view.request);
  const extra = kind === "person" ? await h.world.personRecords((await store.person(desk.split("/")[1]))!) : [];
  const prompt = await wakeMessage(store, view, events, now, wakeId, extra, h.world.holdsOutbound);
  // The system prompt is stored once per distinct text; the wake record points to it.
  const hash = createHash("sha256").update(system).digest("hex").slice(0, 12);
  await store.startWake({ id: wakeId, desk, at: now.toISOString(), model, system: hash, systemText: system, events, prompt, runner: h.runner });
  return { wakeId, desk, now, view, system, prompt, eventIds: events.map((e) => e.id) };
}

// What the wake wrote goes back, then its events are closed. Costs are zero: a wake is a Claude
// Code session on someone's plan, and nothing here pays for a model by the call.
export async function endWake(h: Harness, w: OpenWake, run: { steps: WakeStep[]; final: string }) {
  const { store } = h;
  const at = w.now.toISOString();
  const { notes } = await saveView(store, w.view, at, w.wakeId);
  if (notes.length) throw new Error(notes.join("\n"));
  await store.finish(w.eventIds, w.wakeId);
  await store.inTx((query) => docsRead(query, w.desk, w.now, h.clock.now()));
  await store.finishWake({ id: w.wakeId, desk: w.desk, at, steps: run.steps, conclusion: run.final, ended: "success", turns: run.steps.filter((s) => s.type === "tool").length, costUsd: 0 });
}
