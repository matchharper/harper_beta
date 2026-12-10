// The Gmail card shown while Harper reads an application form ran as a 50:50 test per person from 11/23. It ended on
// 12/10 in favor of the card (24h Gmail connection 15.8% vs 3.7%): everyone it fits sees the card, and nothing is
// recorded for the test any more. The side assignment stays so /ops can read the exposures recorded before.
export const GMAIL_WAIT_OFFER_EXPERIMENT = "career_gmail_wait_offer_v1" as const;
export const GMAIL_WAIT_OFFER_EXPOSURE_EVENT = "career_gmail_wait_offer_exposed" as const;
/** The end of the test day (KST 12/10): what side A did after it may come from the card everyone sees now. */
export const GMAIL_WAIT_OFFER_ENDED_AT = "2026-12-10T15:00:00.000Z" as const;

/** A saw no card, B saw it. */
export type GmailWaitOfferVariant = "no_card" | "card";

/** A fixed half per person, so the same person always landed on the same side. */
export function assignGmailWaitOfferVariant(userId: string): GmailWaitOfferVariant {
  const input = `${GMAIL_WAIT_OFFER_EXPERIMENT}:${userId.trim().toLowerCase()}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0 < 0x80000000 ? "no_card" : "card";
}

/** Written on the server each time a Gmail connection is confirmed against the live Google grant. */
export const GMAIL_CONNECTION_CONFIRMED_EVENT = "career_gmail_connection_confirmed" as const;
