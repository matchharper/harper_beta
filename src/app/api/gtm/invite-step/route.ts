import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isInternalDomainEmail } from "@/lib/internalAccess";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { getRequestUser } from "@/lib/supabaseServer";
import { INVITE_STEP_LOG, INVITE_STEPS } from "@/lib/gtmPlays/inviteSteps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

const body = z.object({
  mailId: z.string().uuid(),
  step: z.enum(INVITE_STEPS),
  item: z.number().int().min(1).max(99).optional(),
  // Why a Google sign-in came back without an account (the callback's error code), cut short.
  reason: z.string().max(80).optional(),
});

// As /api/gtm/opened: mail scanners and link previews are not people.
const BOT = /bot|crawler|spider|preview|scanner|curl|wget|python|headless|slackbot|facebookexternalhit/i;

/**
 * Repeats kept out on this server instance (12/9 review: the route needs no sign-in): the same step of the same mail
 * within REPEAT_MS once, and at most MAIL_MAX rows for one mail an hour.
 */
const REPEAT_MS = 30_000;
const MAIL_MAX = 60;
const recent = new Map<string, number>();
const perMail = new Map<string, { since: number; count: number }>();

function repeated(key: string, mailId: string, now: number): boolean {
  if (recent.size > 5_000) recent.clear();
  if (perMail.size > 5_000) perMail.clear();
  const last = recent.get(key);
  if (last !== undefined && now - last < REPEAT_MS) return true;
  const mail = perMail.get(mailId);
  const window = mail && now - mail.since < 3_600_000 ? mail : { since: now, count: 0 };
  if (window.count >= MAIL_MAX) return true;
  perMail.set(mailId, { since: window.since, count: window.count + 1 });
  recent.set(key, now);
  return false;
}

/** A sign-in's error as a short code, never its free text ("access_denied", "no_user"). */
const reasonCode = (value: string | undefined) => (value ?? "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

/**
 * A step on a candidate mail's page or the sign-in after it (lib/gtmPlays/inviteSteps.ts), kept in `logs` for the
 * mail (no account needed; a signed-in viewer's id is kept, Harper staff are not counted). Only for a candidate mail
 * that exists. Never fails the page: every error answers ok false.
 */
export async function POST(request: NextRequest) {
  if (BOT.test(request.headers.get("user-agent") ?? "")) return NextResponse.json({ ok: false }, { headers: NO_STORE });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400, headers: NO_STORE });
  const { mailId: id, step: kind, item: index } = parsed.data;
  if (repeated(`${id}|${kind}|${index ?? ""}`, id, Date.now())) return NextResponse.json({ ok: false }, { headers: NO_STORE });
  try {
    const viewer = await getRequestUser(request).catch(() => null);
    if (viewer && isInternalDomainEmail(viewer.email)) return NextResponse.json({ ok: false }, { headers: NO_STORE });
    const admin = getSupabaseAdmin() as unknown as { from: (name: string) => any };
    const { data: mail, error: mailError } = await admin.from("gtm_mails").select("id,audience").eq("id", parsed.data.mailId).maybeSingle();
    if (mailError || !mail || mail.audience !== "candidate") return NextResponse.json({ ok: false }, { headers: NO_STORE });
    const { mailId, step, item } = parsed.data;
    const reason = reasonCode(parsed.data.reason);
    const { error } = await admin.from("logs").insert({
      type: INVITE_STEP_LOG,
      user_id: viewer?.id ?? null,
      meta_data: { mailId, step, ...(item ? { item } : {}), ...(reason ? { reason } : {}) },
    });
    if (error) throw error;
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("[gtm/invite-step]", error);
    return NextResponse.json({ ok: false }, { headers: NO_STORE });
  }
}
