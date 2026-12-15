// Messages leave through here: the tool (or the team releasing a held message) puts a row
// in the queue, and one runner moves it from `queued` to `sending` before handing it to the
// world, so the same message is sent once however many runners are working.
import { fmt } from "./clock.js";
import type { Clock } from "./clock.js";
import type { DeskId, Message, Party, Store } from "./store.js";

export type DispatchResult = { delivery: "sent" | "failed"; detail?: string; providerId?: string; rfcMessageId?: string };

// The outside world as the harness sees it. Simulations and live channels implement this.
export interface Channels {
  // When true, messages to people outside wait for the Harper team to release them.
  readonly holdsOutbound: boolean;
  dispatch(msg: Message): Promise<DispatchResult>;
  // Tells the team a message is waiting for them, so a held message does not wait unseen.
  held?(msg: Message): Promise<void>;
}

// The thread an email continues: the subject and the ids mail programs group by.
export function threading(history: Message[], desk: DeskId, party: Party, subject?: string) {
  const thread = history.filter((m) => m.channel === "email" && m.party === party && m.desk === desk && !m.introFor && m.delivery !== "discarded");
  const ids = thread.map((m) => m.rfcMessageId).filter(Boolean) as string[];
  if (subject?.trim()) return { subject: subject.trim(), inReplyTo: undefined, references: [] as string[], continued: false };
  const last = [...thread].reverse().find((m) => m.subject);
  if (!last?.subject) return null;
  const base = last.subject.replace(/^(re:\s*)+/i, "");
  return { subject: `Re: ${base}`, inReplyTo: ids.at(-1), references: ids.slice(-20), continued: true };
}

export async function deliver(store: Store, channels: Channels, id: string, at: Date): Promise<DispatchResult> {
  const msg = await store.claimDelivery(id, "queued", "sending");
  if (!msg) {
    const now = await store.message(id);
    return { delivery: now?.delivery === "sent" ? "sent" : "failed", detail: `already ${now?.delivery ?? "gone"}` };
  }
  try {
    const result = await channels.dispatch(msg);
    await store.setDelivery(id, { ...result, deliveredAt: result.delivery === "sent" ? at.toISOString() : undefined });
    return result;
  } catch (error) {
    const detail = (error as Error).message.slice(0, 500);
    await store.setDelivery(id, { delivery: "failed", detail });
    return { delivery: "failed", detail };
  }
}

// Messages the team released (or that a crashed runner left `sending`) go out now. The desk
// that wrote a released message learns of it at its next wake, without being woken for it.
export async function flushOutbox(store: Store, channels: Channels, clock: Clock) {
  const now = clock.now();
  // A runner that stopped mid-send (real time, not the simulation's) leaves the message
  // `sending`. Email is sent again: Resend's idempotency key makes it the same email. Other
  // channels have no such key, so the message is marked failed for the team to look at.
  const stale = (await store.messagesByDelivery("sending")).filter((m) => !m.claimedAt || Date.now() - new Date(m.claimedAt).getTime() > 20 * 60_000);
  for (const m of stale) {
    if (m.channel === "email") await store.claimDelivery(m.id, "sending", "queued");
    else if (await store.claimDelivery(m.id, "sending", "failed")) await store.setDelivery(m.id, { delivery: "failed", detail: "The runner stopped while sending it; it may or may not have arrived." });
  }
  const sent: string[] = [];
  for (const m of await store.messagesByDelivery("queued")) {
    const result = await deliver(store, channels, m.id, now);
    if (m.meta?.releasedBy) {
      const what = result.delivery === "sent" ? `was sent ${fmt(now)}` : `could not be sent: ${result.detail ?? "unknown error"}`;
      await store.enqueue(
        { desk: m.desk, at: now.toISOString(), kind: "note", from: "the Harper team", text: `Your message of ${fmt(m.ts)} to ${m.who}, which was held for review, was released and ${what}.`, quiet: true },
        now.toISOString(),
      );
    }
    sent.push(m.id);
  }
  return sent;
}
