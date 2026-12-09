import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { useAuthStore } from "@/store/useAuthStore";
import {
  buildPrivacyPolicyAcknowledgement,
  recordLegalDocumentAcceptance,
} from "@/lib/legal/legalDocumentAcceptance";
import { markCareerSignedInBefore } from "@/lib/career/signedInBefore";

type Locale = "ko" | "en";
/** Who the code is for: an address the person typed, or the address a Harper candidate mail went to. */
export type JoinCodeTarget = { email: string } | { gtmMailId: string };

const readError = async (response: Response, fallback: string) => {
  const payload = (await response.json().catch(() => ({}))) as { error?: unknown; code?: unknown; maskedEmail?: unknown };
  return {
    error: typeof payload.error === "string" && payload.error ? payload.error : fallback,
    code: typeof payload.code === "string" ? payload.code : "",
    maskedEmail: typeof payload.maskedEmail === "string" ? payload.maskedEmail : null,
  };
};

export async function requestJoinCode(args: JoinCodeTarget & { locale: Locale; fallbackError: string }): Promise<
  | { ok: true; maskedEmail: string | null; devCode: string | null }
  | { ok: false; error: string; code: string; maskedEmail?: string | null }
> {
  try {
    const response = await fetch("/api/talent/auth/email-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...("email" in args ? { email: args.email } : { gtmMailId: args.gtmMailId }), locale: args.locale }),
    });
    if (!response.ok) return { ok: false, ...(await readError(response, args.fallbackError)) };
    const payload = (await response.json().catch(() => ({}))) as { maskedEmail?: unknown; devCode?: unknown };
    return {
      ok: true,
      maskedEmail: typeof payload.maskedEmail === "string" ? payload.maskedEmail : null,
      // A dev server answers a .test address with the code instead of mailing it.
      devCode: typeof payload.devCode === "string" ? payload.devCode : null,
    };
  } catch {
    return { ok: false, error: args.fallbackError, code: "" };
  }
}

/**
 * Checks the code, then signs in with the one-time token the server returns: the account for that address, made by
 * email or Google alike, or a new one. Records the privacy acknowledgement shown on the screen.
 */
export async function verifyJoinCode(args: JoinCodeTarget & { code: string; locale: Locale; fallbackError: string }): Promise<
  { ok: true; session: Session } | { ok: false; error: string; code: string }
> {
  try {
    const response = await fetch("/api/talent/auth/email-code/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...("email" in args ? { email: args.email } : { gtmMailId: args.gtmMailId }),
        code: args.code,
        locale: args.locale,
      }),
    });
    if (!response.ok) return { ok: false, ...(await readError(response, args.fallbackError)) };
    const { tokenHash } = (await response.json().catch(() => ({}))) as { tokenHash?: string };
    if (!tokenHash) return { ok: false, error: args.fallbackError, code: "" };
    useAuthStore.getState().expectLoginPersona("talent");
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "email" });
    if (error || !data.session) return { ok: false, error: args.fallbackError, code: "" };
    useAuthStore.getState().setLoginPersona(data.session, "talent");
    markCareerSignedInBefore();
    try {
      await recordLegalDocumentAcceptance({
        acceptance: buildPrivacyPolicyAcknowledgement(args.locale),
        accessToken: data.session.access_token,
      });
    } catch (acceptanceError) {
      console.error("[career/join] legal acceptance record failed", acceptanceError);
    }
    return { ok: true, session: data.session };
  } catch {
    return { ok: false, error: args.fallbackError, code: "" };
  }
}
