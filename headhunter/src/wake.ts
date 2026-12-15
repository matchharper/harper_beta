import { createHash } from "node:crypto";
import { runAgent } from "./agent.js";
import type { Clock } from "./clock.js";
import { config } from "./config.js";
import { closeView, openView, saveView } from "./files.js";
import { fileGuard } from "./guard.js";
import { deskKind, systemPrompt, wakeMessage } from "./render.js";
import type { DeskId, Store, WakeEvent } from "./store.js";
import { harperTools, type World } from "./tools.js";

export type Harness = { store: Store; clock: Clock; world: World; runner: string; keepViews?: string };

// One wake: the events waiting for a desk go in together, the model works in a folder of
// its own, and the record of what it read, did and concluded is kept so the wake can be
// inspected or replayed. The caller holds the desk's lease.
export async function runWake(h: Harness, desk: DeskId, events: WakeEvent[]) {
  const { store, clock } = h;
  const wakeId = await store.nextId("w");
  const now = clock.now();
  const kind = deskKind(desk);

  const view = await openView(store, desk, now, h.keepViews ? `${h.keepViews}/${wakeId}` : undefined);
  try {
    const system = systemPrompt(kind);
    const extra = kind === "person" ? await h.world.personRecords((await store.person(desk.split("/")[1]))!) : [];
    const prompt = await wakeMessage(store, view, events, now, wakeId, extra);
    const model = kind === "search" ? config.models.search : config.models.person;
    // The system prompt is stored once per distinct text; the wake record points to it.
    const hash = createHash("sha256").update(system).digest("hex").slice(0, 12);
    await store.startWake({ id: wakeId, desk, at: now.toISOString(), model, system: hash, systemText: system, events, prompt, runner: h.runner });

    const spent = { researchUsd: 0 };
    const run = await runAgent({
      system,
      prompt,
      model,
      cwd: view.root,
      tools: ["Read", "Write", "Edit", "Glob", "Grep"],
      mcpServers: { harper: harperTools({ store, view, desk, wakeId, clock, world: h.world, spent }) },
      guard: fileGuard(view.linked, view.root, desk),
      ...config.wake,
    });

    // Files go back before the events are closed: a wake that wrote STATUS.md and then
    // stopped keeps what it wrote, and the retry starts from it.
    await saveView(store, view, now.toISOString(), wakeId);
    const ids = events.map((e) => e.id);
    if (run.ended === "success") await store.finish(ids, wakeId);
    else await store.retryOrFail(ids, wakeId);
    await store.finishWake({ id: wakeId, desk, at: now.toISOString(), steps: run.steps, conclusion: run.final, ended: run.ended, turns: run.turns, costUsd: run.costUsd, usage: { ...(run.usage as object), research_usd: spent.researchUsd } });
    return { wakeId, desk, run };
  } finally {
    if (!h.keepViews) closeView(view);
  }
}
