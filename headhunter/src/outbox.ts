// Messages leave through here: the tool (or the team releasing a held message) puts a row
// in the queue, and one runner moves it from `queued` to `sending` before handing it to the
// world, so the same message is sent once however many runners are working.
import { fmt } from "./clock.js";
import type { Clock } from "./clock.js";
import type { DeskId, Message, Party, Store } from "./store.js";

// `later`: not sent and not failed, it waits in the queue for the next pass.
export type DispatchResult = { delivery: "sent" | "failed"; detail?: string; providerId?: string; rfcMessageId?: string; later?: boolean };

// A search that a member of Harper asked for in their own conversation: what is written to the company, and to people who
// are members, goes to the Harper who talks with them, and the web app takes it from the queue
// (src/lib/connections/hiringDesk.ts takeFromDesks). Nothing here sends it.
export const THEIR_HARPER = "harper";

// The outside world as the harness sees it. Simulations and live channels implement this.
export interface Channels {
  // When true, messages to people outside wait for the Harper team to release them.
  readonly holdsOutbound: boolean;
  dispatch(msg: Message): Promise<DispatchResult>;
  // Tells the team a message is waiting for them, so a held message does not wait unseen.
  held?(msg: Message): Promise<void>;
  // Whether these addresses asked a Harper service to stop writing.
  optedOut?(emails: string[]): Promise<{ at: string; reason: string } | null>;
}

// What a message may do was checked when it was written. Some of it can change while it waits for
// the team: the person or the company asks to stop, here or at another Harper service, or the
// person takes back their word that the company may learn who they are.
async function stoppedSince(store: Store, channels: Channels, msg: Message) {
  if (msg.party === "team") return "";
  const [kind, id] = msg.desk.split("/");
  const search = kind === "searches" ? await store.search(id) : undefined;
  if (search?.suppressed) return `${search.company} asked Harper to stop writing (${fmt(search.suppressed.at)})`;
  const pid = kind === "people" ? id : msg.introFor?.split("/")[1];
  const person = pid ? await store.person(pid) : undefined;
  if (!person) return "";
  const stop = person.suppressed ?? (person.emails.length ? ((await channels.optedOut?.(person.emails)) ?? null) : null);
  if (stop) {
    if (!person.suppressed) await store.updatePerson(person.id, { suppressed: stop });
    return `${person.name} asked not to be contacted (${stop.reason}, ${fmt(stop.at)})`;
  }
  if (msg.introFor && search && !(await store.link(search.id, person.id))?.consent?.named) return `there is no longer a record that ${person.name} agreed the company may learn who they are`;
  return "";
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
  let stop: string;
  try {
    stop = await stoppedSince(store, channels, msg);
  } catch (error) {
    await store.claimDelivery(id, "sending", "queued");
    return { delivery: "failed", later: true, detail: `not yet: could not check whether they still want mail (${(error as Error).message.slice(0, 200)})` };
  }
  if (stop) {
    const detail = `Not sent: since it was written, ${stop}.`;
    await store.setDelivery(id, { delivery: "failed", detail });
    return { delivery: "failed", detail };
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
    if (m.channel === "email" || m.channel === THEIR_HARPER) await store.claimDelivery(m.id, "sending", "queued");
    else if (await store.claimDelivery(m.id, "sending", "failed")) await store.setDelivery(m.id, { delivery: "failed", detail: "The runner stopped while sending it; it may or may not have arrived." });
  }
  const sent: string[] = [];
  for (const m of await store.messagesByDelivery("queued")) {
    if (m.channel === THEIR_HARPER) continue;
    const result = await deliver(store, channels, m.id, now);
    if (result.later) continue;
    if (m.meta?.releasedBy) {
      const what = result.delivery === "sent" ? `was sent ${fmt(now)}` : `could not be sent: ${result.detail ?? "unknown error"}`;
      await store.enqueue(
        // What went out waits for the desk's next wake; what could not go out wakes it.
        { desk: m.desk, at: now.toISOString(), kind: "note", from: "the Harper team", text: `Your message of ${fmt(m.ts)} to ${m.who}, which was held for review, was released and ${what}.`, quiet: result.delivery === "sent" },
        now.toISOString(),
      );
    }
    sent.push(m.id);
  }
  return sent;
}
