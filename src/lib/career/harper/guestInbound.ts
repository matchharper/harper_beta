/**
 * A mail that came to the reply address of someone who is not a member (`ask+<token>@<reply domain>`,
 * src/lib/connections/guestAddress.ts). src/lib/email/runtime/reply.ts hands it here by the address it was sent to.
 * It does not go through Career's sender lookup or sign-up: the token names the person, and their own Harper answers
 * on that mail thread (guestTurn.ts). The job ends in email_reply_jobs as skipped (guest_reply_handled); the thread
 * itself is in the connections store.
 *
 * Automatic mail reaches this far, unlike other replies, so that the mail app's unsubscribe button is not missed.
 */
import { GUEST_UNSUBSCRIBE_SUBJECT, guestReplyAddresses, guestReplyToken } from "@/lib/connections/guestAddress";
import { guestByToken, putOnStopList, stopGuest } from "@/lib/connections/guests";
import { connectionStore } from "@/lib/connections/store";
import { updateEmailJob } from "@/lib/email/runtime/store";
import { EmailPermanentError, nowIso, type EmailAdmin, type EmailRow, type ReceivedEmail } from "@/lib/email/runtime/types";
import { runGuestTurn } from "./guestTurn";

type GuestReplyContext = {
  admin: EmailAdmin; job: EmailRow; owner: string; inbound: EmailRow; received: ReceivedEmail;
  body: string; subject: string; sender: string; recipients: string[];
  /** Why this is an automatic mail, when it is one (email/runtime/transport.ts automaticEmailReason). */
  automated: string | null;
};

export async function processGuestEmailReply(ctx: GuestReplyContext): Promise<void> {
  const finish = (reason: string) => updateEmailJob(ctx.admin, "reply", ctx.job.id, ctx.owner, {
    status: "skipped", skip_reason: reason, processed_at: nowIso(), locked_at: null, locked_by: null,
  });
  const addresses = guestReplyAddresses(ctx.recipients);
  if (addresses.length !== 1) throw new EmailPermanentError(addresses.length ? "ambiguous_guest_reply_alias" : "guest_reply_alias_required");
  const token = guestReplyToken(addresses[0]);
  if (!token) throw new EmailPermanentError("invalid_guest_reply_alias");
  const store = await connectionStore(ctx.admin);
  const guest = await guestByToken(store, token);
  if (!guest) return void await finish("guest_reply_alias_not_found");
  // The mail app's unsubscribe button (List-Unsubscribe mailto, subject "unsubscribe"): closed without Harper reading it.
  if (ctx.subject.trim().toLowerCase() === GUEST_UNSUBSCRIBE_SUBJECT) {
    await stopGuest(store, guest);
    await putOnStopList(ctx.admin, guest.email);
    return void await finish("guest_unsubscribed");
  }
  // Any other automatic mail (an out-of-office reply) gets no answer, like every other reply.
  if (ctx.automated) throw new EmailPermanentError(ctx.automated);
  if (guest.stoppedAt) return void await finish("guest_stopped");
  if (!ctx.body.trim()) return void await finish("empty_body");
  const jobId = String(ctx.job.id);
  // Their mail enters the thread when its turn begins (guestTurn.ts takeTurn), after anything Harper was already
  // writing to them. A turn that fails is tried again with the job; the mail is not added twice.
  await runGuestTurn({
    admin: ctx.admin, guestId: guest.id, key: `mail:${jobId}`,
    mail: {
      subject: ctx.subject.slice(0, 500), text: ctx.body.slice(0, 20_000),
      messageId: String(ctx.received.message_id ?? ctx.inbound.message_id ?? "").trim() || null,
      // The token is theirs whatever account they answer from; Harper is told when it is another one.
      ...(ctx.sender.toLowerCase() !== guest.email ? { sender: ctx.sender.toLowerCase() } : {}),
    },
  });
  await finish("guest_reply_handled");
}
