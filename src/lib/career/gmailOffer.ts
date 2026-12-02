/**
 * The Gmail state a reply in someone's first conversations decides from (Shaun 12/02). The first-conversation skill
 * says when asking them to connect Gmail fits; without these facts Harper could not tell whether Gmail is connected,
 * whether their mailbox can connect at all, or whether it already showed them the card, and the ask stopped coming.
 * Read only for an early web chat reply, where the skill is loaded and the card can be shown.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { formatEventTime } from "@/lib/career/events/render";

/** The chat markers that draw a Gmail connection card (events/channels.ts). */
const GMAIL_CARD_MARKER = "[[integration:gmail";

export const GMAIL_NOT_GOOGLE_FACT =
  "Their sign-in address is not a Google mailbox, so a Gmail connection card cannot connect it here.";

type GmailOfferArgs = {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  email: string | null | undefined;
  timeZone?: string | null;
  isGoogleMail?: (email: string | null | undefined) => Promise<boolean>;
};

/** When Harper last showed a Gmail card in this conversation, or null. The early conversation is short. */
async function lastGmailCardAt(args: Pick<GmailOfferArgs, "admin" | "userId" | "conversationId">): Promise<string | null> {
  const { data, error } = await (args.admin as any).from("talent_messages").select("created_at")
    .eq("conversation_id", args.conversationId).eq("user_id", args.userId).eq("role", "assistant")
    .like("content", `%${GMAIL_CARD_MARKER}%`)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.created_at ? String(data.created_at) : null;
}

/** Facts for a reply while Gmail is not connected: whether the card can connect their mailbox, and whether it was shown. */
export async function readGmailOfferFacts(args: GmailOfferArgs): Promise<string[]> {
  const isGoogleMail = args.isGoogleMail
    ?? (async (email: string | null | undefined) => (await import("@/lib/integrations/googleMailDomain.server")).isGoogleMailAddress(email));
  const [google, shownAt] = await Promise.all([isGoogleMail(args.email), lastGmailCardAt(args)]);
  if (!google) return [GMAIL_NOT_GOOGLE_FACT];
  return [shownAt
    ? `Gmail is not connected. Their sign-in address is a Google mailbox; Harper showed them the Gmail read card ${formatEventTime(shownAt, args.timeZone)} and they have not connected it.`
    : "Gmail is not connected. Their sign-in address is a Google mailbox, so the Gmail read card can connect it; Harper has not shown them that card yet."];
}
