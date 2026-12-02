import "server-only";

import {
  LINKEDIN_PROFILE_MAX_USD, LINKEDIN_PROFILE_TOOL, linkedinProfileCostUsd, linkedinProfileLocation, linkedinProfileText,
} from "./linkedinProfile";
import { TREG_CALL_URL } from "./vendorEmail.server";

/**
 * The LinkedIn profile read through treg (rules in agent/linkedinProfile.ts): one call, a ceiling on what it may cost,
 * and an Idempotency-Key so reading the same person again within treg's 24 hours costs nothing. Never throws: a read
 * that fails gives no text (the paid lookups follow as before), with treg's status when it answered.
 */

/** One read's wait: treg answers a profile in seconds; a slow vendor is not worth holding the tick. */
export const LINKEDIN_PROFILE_TIMEOUT_MS = 30_000;

/** `location`: where the profile says they live (linkedinProfile.ts linkedinProfileLocation), null when it does not. */
export type LinkedinProfileRead = { text: string | null; location: string | null; costUsd: number; httpStatus: number | null };

export async function readLinkedinProfile(profileUrl: string, token: string, personId: string): Promise<LinkedinProfileRead> {
  let response: Response;
  try {
    response = await fetch(`${TREG_CALL_URL}${LINKEDIN_PROFILE_TOOL}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Treg-Token": token,
        "X-Treg-Route-Max-Cost": String(LINKEDIN_PROFILE_MAX_USD),
        "Idempotency-Key": `harper-gtm-agent-${personId}-linkedin-profile`,
      },
      body: JSON.stringify({ linkedin_url: profileUrl }),
      signal: AbortSignal.timeout(LINKEDIN_PROFILE_TIMEOUT_MS),
    });
  } catch (error) {
    console.warn("[gtm-agent] linkedin profile read did not answer", personId, error instanceof Error ? error.message : String(error));
    return { text: null, location: null, costUsd: 0, httpStatus: 0 };
  }
  const raw = await response.text().catch(() => "");
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // Not JSON: nothing to read.
  }
  const costUsd = linkedinProfileCostUsd(body, response.headers.get("x-treg-cost-micro"));
  if (response.status !== 200) {
    console.warn("[gtm-agent] linkedin profile read refused", response.status, personId, raw.slice(0, 200));
    return { text: null, location: null, costUsd, httpStatus: response.status };
  }
  return { text: linkedinProfileText(body) || null, location: linkedinProfileLocation(body), costUsd, httpStatus: null };
}
