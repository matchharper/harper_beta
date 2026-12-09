import { NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabaseServer";
import {
  TALENT_LOGIN_CODE_LENGTH,
  TALENT_LOGIN_CODE_LOG_TYPE,
  TALENT_LOGIN_CODE_MAX_ATTEMPTS,
  TALENT_LOGIN_CODE_TTL_MS,
  hashTalentLoginEmail,
  readGtmMailRecipient,
  talentLoginCodeMatches,
  type TalentLoginCodeMeta,
} from "@/lib/talentOnboarding/emailCode";

export const runtime = "nodejs";

type Body = { email?: unknown; gtmMailId?: unknown; code?: unknown; locale?: unknown };

/**
 * Checks a /career/join code against the latest one mailed to the address. A match is spent once and returns a
 * Supabase magic-link token hash; the browser exchanges it with verifyOtp({ token_hash, type: "email" }), which signs
 * in the existing account for that address (made by email or Google alike) or confirms a new one.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Body;
  const locale = body.locale === "en" ? "en" : "ko";
  const t = (ko: string, en: string) => (locale === "en" ? en : ko);
  // A code sent to a candidate mail's address is checked against that address (never sent to the browser).
  const email = body.gtmMailId
    ? (await readGtmMailRecipient(body.gtmMailId)) ?? ""
    : String(body.email ?? "").trim().toLowerCase();
  const code = String(body.code ?? "").replace(/\D/g, "");
  const fail = (status: number, errorCode: string, error: string) =>
    NextResponse.json({ code: errorCode, error }, { status });

  if (!email || code.length !== TALENT_LOGIN_CODE_LENGTH) {
    return fail(400, "CODE_INVALID", t("인증번호 6자리를 입력해 주세요.", "Enter the six-digit code."));
  }

  const emailHash = hashTalentLoginEmail(email);
  const { data: row, error } = await supabaseServer
    .from("logs")
    .select("id, created_at, meta_data")
    .eq("type", TALENT_LOGIN_CODE_LOG_TYPE)
    .is("user_id", null)
    .eq("meta_data->>emailHash", emailHash)
    .gte("created_at", new Date(Date.now() - TALENT_LOGIN_CODE_TTL_MS).toISOString())
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[talent-login-code] read failed", error.message);
    return fail(500, "VERIFY_FAILED", t("확인하지 못했어요. 다시 시도해 주세요.", "Couldn't check the code. Try again."));
  }

  const meta = (row?.meta_data ?? null) as TalentLoginCodeMeta | null;
  if (!row || !meta?.codeHash || meta.usedAt) {
    return fail(
      400,
      "CODE_EXPIRED",
      t("인증번호가 만료됐어요. 다시 보내기를 눌러 주세요.", "This code has expired. Send a new one.")
    );
  }
  const attempts = Number(meta.attempts ?? 0);
  if (attempts >= TALENT_LOGIN_CODE_MAX_ATTEMPTS) {
    return fail(
      429,
      "TOO_MANY_ATTEMPTS",
      t("여러 번 틀렸어요. 새 인증번호를 받아 주세요.", "Too many wrong tries. Send a new code.")
    );
  }

  // Count this try before comparing, and only if no other try counted since the read: guesses sent at once can't all
  // pass the limit above.
  const counted = supabaseServer
    .from("logs")
    .update({ meta_data: { ...meta, attempts: attempts + 1 } })
    .eq("id", row.id)
    .is("meta_data->>usedAt", null);
  const { data: claimed, error: claimError } = await (meta.attempts == null
    ? counted.is("meta_data->>attempts", null)
    : counted.eq("meta_data->>attempts", String(meta.attempts))
  ).select("id");
  if (claimError || !claimed?.length) {
    return fail(429, "TOO_MANY_ATTEMPTS", t("잠시 뒤에 다시 입력해 주세요.", "Wait a moment and enter it again."));
  }

  if (!talentLoginCodeMatches(meta.codeHash, emailHash, code)) {
    return fail(400, "CODE_INVALID", t("인증번호가 맞지 않아요.", "That code doesn't match."));
  }

  // Spend the code before signing in, so two tabs can't both use it.
  const { data: spent, error: spendError } = await supabaseServer
    .from("logs")
    .update({ meta_data: { ...meta, attempts: attempts + 1, usedAt: new Date().toISOString() } })
    .eq("id", row.id)
    .is("meta_data->>usedAt", null)
    .select("id");
  if (spendError || !spent?.length) {
    return fail(
      400,
      "CODE_EXPIRED",
      t("이미 사용한 인증번호예요. 다시 보내기를 눌러 주세요.", "This code was already used. Send a new one.")
    );
  }

  const { data, error: linkError } = await supabaseServer.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = data?.properties?.hashed_token;
  if (linkError || !tokenHash) {
    console.error("[talent-login-code] link failed", linkError?.message);
    return fail(500, "VERIFY_FAILED", t("로그인하지 못했어요. 다시 시도해 주세요.", "Couldn't sign you in. Try again."));
  }
  return NextResponse.json({ ok: true, tokenHash });
}
