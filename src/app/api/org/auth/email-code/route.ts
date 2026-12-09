import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { sendResendEmail } from "@/lib/email/send";
import { buildOrgLoginCodeEmail } from "@/lib/org/loginCodeEmail";
import { supabaseServer } from "@/lib/supabaseServer";

export const runtime = "nodejs";

/**
 * One `logs` row per code mail, written by this route only. Rows from
 * /api/logs always carry the caller's user_id and clients have no insert
 * policy on `logs`, so rows without a user_id can't be filled up from outside.
 */
const CODE_SENT_LOG_TYPE = "org_login_code_sent";
const RESEND_AFTER_MS = 60_000;
const DAILY_PER_EMAIL = 5;
const HOURLY_PER_IP = 20;

type Body = { email?: unknown; locale?: unknown };

/**
 * Sends a /org sign-in code for any email address (for teams without Google
 * accounts). The code is Supabase's own one-time code from admin
 * generateLink; the browser confirms it with verifyOtp type "email", which
 * signs in an existing account and confirms a new one alike.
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
          "코드를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.",
          "We couldn't send the code. Try again shortly."
        ),
      },
      { status: 500 }
    );

  const email = String(body.email ?? "")
    .trim()
    .toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json(
      {
        code: "EMAIL_INVALID",
        error: t("이메일 주소를 확인해 주세요.", "Check the email address."),
      },
      { status: 400 }
    );
  }

  const emailHash = createHash("sha256").update(email).digest("hex");
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "";

  // The row is written first and the limits counted after, so parallel
  // requests (a double click, a burst) can't all pass a count of zero.
  const { data: marker, error: markerError } = await supabaseServer
    .from("logs")
    .insert({
      type: CODE_SENT_LOG_TYPE,
      user_id: null,
      meta_data: { emailHash, ip: ip || null },
    })
    .select("id, created_at")
    .single();
  if (markerError || !marker) {
    console.error("[org-login-code] marker failed", markerError?.message);
    return sendFailed();
  }
  const removeMarker = async () => {
    const { error } = await supabaseServer
      .from("logs")
      .delete()
      .eq("id", marker.id);
    if (error) {
      console.error("[org-login-code] marker cleanup failed", error.message);
    }
  };

  try {
    const markerTime = Date.parse(marker.created_at);
    const earlier = async (key: "emailHash" | "ip", value: string, ms: number) => {
      const { data, error } = await supabaseServer
        .from("logs")
        .select("id, created_at")
        .eq("type", CODE_SENT_LOG_TYPE)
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
    const recent = daily.some(
      (row) => markerTime - Date.parse(row.created_at) < RESEND_AFTER_MS
    );
    if (
      recent ||
      daily.length >= DAILY_PER_EMAIL ||
      ipHourly.length >= HOURLY_PER_IP
    ) {
      await removeMarker();
      return NextResponse.json(
        {
          code: "EMAIL_RATE_LIMIT",
          error: recent
            ? t(
                "코드를 방금 보냈어요. 메일함을 확인하거나 1분 뒤 다시 받아 주세요.",
                "We just sent a code. Check your inbox or try again in a minute."
              )
            : t(
                "코드를 너무 여러 번 요청했어요. 나중에 다시 시도해 주세요.",
                "Too many code requests. Try again later."
              ),
        },
        { status: 429 }
      );
    }

    // A new address becomes an unconfirmed account here; only the code confirms it.
    const { data, error } = await supabaseServer.auth.admin.generateLink({
      type: "magiclink",
      email,
    });
    const code = data?.properties?.email_otp;
    if (error || !code) {
      throw error ?? new Error("Sign-in code unavailable");
    }
    await sendResendEmail({
      to: email,
      ...buildOrgLoginCodeEmail({ code, locale }),
      idempotencyKey: `org-login-code-${emailHash.slice(0, 24)}-${marker.id}`,
      mailKind: "auth-code",
    });
    // Whether the address already had an account is not returned.
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error(
      "[org-login-code] send failed",
      error instanceof Error ? error.message : String(error)
    );
    // Nothing reached the person, so this attempt doesn't count toward the limits.
    await removeMarker();
    return sendFailed();
  }
}
