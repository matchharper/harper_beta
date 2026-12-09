import { NextRequest, NextResponse } from "next/server";
import { sendResendEmail } from "@/lib/email/send";
import { supabaseServer } from "@/lib/supabaseServer";
import { isUndeliverableEmail } from "@/lib/testAccounts";
import {
  TALENT_LOGIN_CODE_LOG_TYPE,
  buildTalentLoginCodeEmail,
  hashTalentLoginCode,
  hashTalentLoginEmail,
  makeTalentLoginCode,
  maskTalentLoginEmail,
  readGtmMailRecipient,
} from "@/lib/talentOnboarding/emailCode";

export const runtime = "nodejs";

const RESEND_AFTER_MS = 30_000;
const DAILY_PER_EMAIL = 8;
const HOURLY_PER_IP = 20;

type Body = { email?: unknown; gtmMailId?: unknown; locale?: unknown };

/**
 * Mails a six-digit /career/join code to any address, or (gtmMailId) to the address a Harper candidate mail went to,
 * answering with that address masked. Nothing is created until the code is confirmed (`./verify`), and whether the
 * address already has an account is not returned.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Body;
  const locale = body.locale === "en" ? "en" : "ko";
  const t = (ko: string, en: string) => (locale === "en" ? en : ko);
  const sendFailed = () =>
    NextResponse.json(
      {
        code: "SEND_FAILED",
        error: t(
          "인증번호를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.",
          "We couldn't send the code. Try again shortly."
        ),
      },
      { status: 500 }
    );

  const mailRecipient = body.gtmMailId ? await readGtmMailRecipient(body.gtmMailId) : null;
  if (body.gtmMailId && !mailRecipient) {
    return NextResponse.json(
      { code: "MAIL_NOT_FOUND", error: t("메일 주소를 찾지 못했어요. 이메일을 입력해 주세요.", "We couldn't find the mail's address. Enter your email.") },
      { status: 404 }
    );
  }
  const email = mailRecipient ?? String(body.email ?? "").trim().toLowerCase();
  // A mail's address is shown masked, also when the code just went there (the link opened twice).
  const masked = mailRecipient ? { maskedEmail: maskTalentLoginEmail(mailRecipient) } : {};
  const sent = () => NextResponse.json({ ok: true, ...masked });
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json(
      { code: "EMAIL_INVALID", error: t("이메일 주소를 확인해 주세요.", "Check the email address.") },
      { status: 400 }
    );
  }

  const emailHash = hashTalentLoginEmail(email);
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "";
  const code = makeTalentLoginCode();

  // The row is written first and the limits counted after, so parallel requests can't all pass a count of zero.
  const { data: marker, error: markerError } = await supabaseServer
    .from("logs")
    .insert({
      type: TALENT_LOGIN_CODE_LOG_TYPE,
      user_id: null,
      meta_data: { emailHash, ip: ip || null, codeHash: hashTalentLoginCode(emailHash, code), attempts: 0 },
    })
    .select("id, created_at")
    .single();
  if (markerError || !marker) {
    console.error("[talent-login-code] marker failed", markerError?.message);
    return sendFailed();
  }
  const removeMarker = async () => {
    const { error } = await supabaseServer.from("logs").delete().eq("id", marker.id);
    if (error) console.error("[talent-login-code] marker cleanup failed", error.message);
  };

  try {
    const markerTime = Date.parse(marker.created_at);
    const earlier = async (key: "emailHash" | "ip", value: string, ms: number) => {
      const { data, error } = await supabaseServer
        .from("logs")
        .select("id, created_at")
        .eq("type", TALENT_LOGIN_CODE_LOG_TYPE)
        .is("user_id", null)
        .gte("created_at", new Date(markerTime - ms).toISOString())
        .lt("id", marker.id)
        .eq(`meta_data->>${key}`, value)
        .limit(100);
      if (error) throw new Error(error.message);
      return data ?? [];
    };
    const [daily, ipHourly] = await Promise.all([
      earlier("emailHash", emailHash, 24 * 60 * 60_000),
      ip ? earlier("ip", ip, 60 * 60_000) : Promise.resolve([]),
    ]);
    const recent = daily.some((row) => markerTime - Date.parse(row.created_at) < RESEND_AFTER_MS);
    if (recent || daily.length >= DAILY_PER_EMAIL || ipHourly.length >= HOURLY_PER_IP) {
      await removeMarker();
      return NextResponse.json(
        {
          code: "EMAIL_RATE_LIMIT",
          ...masked,
          error: recent
            ? t(
                "인증번호를 방금 보냈어요. 메일함을 확인하거나 30초 뒤 다시 받아 주세요.",
                "We just sent a code. Check your inbox or try again in 30 seconds."
              )
            : t(
                "인증번호를 너무 여러 번 요청했어요. 나중에 다시 시도해 주세요.",
                "Too many code requests. Try again later."
              ),
        },
        { status: 429 }
      );
    }

    // Local runs print the code; a reserved test address (.test) gets no mail there, and the screen shows the code
    // instead (scripts/joinTest/ashleyMail.mjs makes such an address with an Ashley mail to walk through).
    if (process.env.NODE_ENV !== "production") {
      console.info(`[talent-login-code] ${email}: ${code}`);
      if (isUndeliverableEmail(email)) return NextResponse.json({ ok: true, ...masked, devCode: code });
    }
    await sendResendEmail({
      to: email,
      ...buildTalentLoginCodeEmail({ code, locale }),
      idempotencyKey: `talent-login-code-${emailHash.slice(0, 24)}-${marker.id}`,
    });
    return sent();
  } catch (error) {
    console.error("[talent-login-code] send failed", error instanceof Error ? error.message : String(error));
    // Nothing reached the person, so this attempt doesn't count toward the limits.
    await removeMarker();
    return sendFailed();
  }
}
