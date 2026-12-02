/**
 * Saves what the person types into a form to the server shortly after they stop (forms/drafts.ts), so Harper reads
 * it whatever tab or device their next message comes from. A chat message waits for these saves before it is sent.
 */
type Save = () => Promise<unknown>;

const DELAY_MS = 600;
const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; save: Save }>();
const running = new Set<Promise<unknown>>();

function start(key: string) {
  const entry = waiting.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  waiting.delete(key);
  const run = entry.save().catch(error => console.warn("[career] form draft not saved", error));
  running.add(run);
  void run.finally(() => running.delete(run));
}

/** The latest values of one form replace any save still waiting for it. */
export function scheduleCareerFormDraftSave(key: string, save: Save) {
  const previous = waiting.get(key);
  if (previous) clearTimeout(previous.timer);
  waiting.set(key, { save, timer: setTimeout(() => start(key), DELAY_MS) });
}

/** Sends every waiting save now and waits for them, so a message sent right after typing finds them saved. */
export async function flushCareerFormDraftSaves() {
  for (const key of [...waiting.keys()]) start(key);
  await Promise.all([...running]);
}
