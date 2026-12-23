/**
 * The reply address of a person who is not a member (guests.ts). Harper's mail to them goes from Harper's own
 * address, and their reply comes back to `ask+<token>@<reply domain>`, an address Resend receives. The token names
 * the person, so a reply is theirs whatever account they send it from, and it never mixes with a member's replies
 * (reply+), /network (network+) or the headhunter (hh+). Received mail goes email_inbound_events → email_reply_jobs,
 * and src/lib/email/runtime/reply.ts hands it to src/lib/career/harper/guestInbound.ts by this address.
 *
 * Nothing is imported here, so the mail intake can read it anywhere.
 */
export const GUEST_REPLY_LOCAL_PREFIX = "ask+";
const TOKEN = /^[a-z0-9]{16,64}$/;

export function guestReplyDomain(env: Record<string, string | undefined> = process.env) {
  return (env.EMAIL_REPLY_DOMAIN?.trim() || "reply.matchharper.com").toLowerCase();
}

export function guestReplyAddress(token: string, domain = guestReplyDomain()) {
  return `${GUEST_REPLY_LOCAL_PREFIX}${token}@${domain}`;
}

// The address alone, also when it comes with a name: "Harper <ask+…@…>".
const bareAddress = (address: string) => (address.match(/<([^<>\s]+)>\s*$/)?.[1] ?? address).trim().toLowerCase();

/** The guest reply addresses among a mail's recipients (lower case, each once). */
export function guestReplyAddresses(addresses: readonly string[], domain = guestReplyDomain()) {
  return [...new Set(addresses.map(bareAddress)
    .filter(address => address.split("@")[1] === domain && address.startsWith(GUEST_REPLY_LOCAL_PREFIX)))];
}

/** The token of a reply address; null when it does not look like one. */
export function guestReplyToken(address: string) {
  const token = address.trim().toLowerCase().split("@")[0]?.slice(GUEST_REPLY_LOCAL_PREFIX.length) ?? "";
  return TOKEN.test(token) ? token : null;
}

/** The subject a mail program's unsubscribe button sends to the reply address (the first mail's List-Unsubscribe mailto). */
export const GUEST_UNSUBSCRIBE_SUBJECT = "unsubscribe";
