import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isInternalDomainEmail } from "@/lib/internalAccess";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { getRequestUser } from "@/lib/supabaseServer";
import { recordOpportunityShareLog } from "@/lib/opportunityShare/server";
import {
  OPPORTUNITY_SHARE_CTA_BRANCHES,
  OPPORTUNITY_SHARE_CTA_PLACES,
  OPPORTUNITY_SHARE_PAGE_EVENTS,
  OPPORTUNITY_SHARE_PAGE_STATES,
  isOpportunityShareToken,
} from "@/lib/opportunityShare/shared";
import { opportunityShareId, readOpportunityShareToken } from "@/lib/opportunityShare/token.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

const body = z.object({
  token: z.string().max(200),
  event: z.enum(OPPORTUNITY_SHARE_PAGE_EVENTS),
  state: z.enum(OPPORTUNITY_SHARE_PAGE_STATES),
  branch: z.enum(OPPORTUNITY_SHARE_CTA_BRANCHES).optional(),
  place: z.enum(OPPORTUNITY_SHARE_CTA_PLACES).optional(),
  /** The browser's landing id (career landing local id), so a view lines up with the sign-up after it. */
  visitorId: z.string().max(80).optional(),
});

// As /api/gtm/invite-step: link previews and scanners are not people.
const BOT = /bot|crawler|spider|preview|scanner|curl|wget|python|headless|slackbot|facebookexternalhit|kakaotalk-scrap/i;

/** The page needs no sign-in: the same event from the same browser within REPEAT_MS once, at most SHARE_MAX an hour. */
const REPEAT_MS = 30_000;
const SHARE_MAX = 200;
const recent = new Map<string, number>();
const perShare = new Map<string, { since: number; count: number }>();

function repeated(key: string, share: string, now: number) {
  if (recent.size > 5_000) recent.clear();
  if (perShare.size > 5_000) perShare.clear();
  const last = recent.get(key);
  if (last !== undefined && now - last < REPEAT_MS) return true;
  const entry = perShare.get(share);
  const window = entry && now - entry.since < 3_600_000 ? entry : { since: now, count: 0 };
  if (window.count >= SHARE_MAX) return true;
  perShare.set(share, { since: window.since, count: window.count + 1 });
  recent.set(key, now);
  return false;
}

/**
 * What happens on a share page (/o/<token>), kept in `logs` as opportunity_share_<event> with the share's id, target
 * and sharer (read from the token here, never sent by the page). Answers whether the viewer made the link, so the
 * page can say so without the sharer's id reaching the browser. Harper staff are not counted. Never fails the page.
 */
export async function POST(request: NextRequest) {
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400, headers: NO_STORE });
  const { token, event, state, branch, place, visitorId } = parsed.data;
  try {
    const viewer = await getRequestUser(request).catch(() => null);
    const share = readOpportunityShareToken(token);
    const viewerIsSharer = Boolean(viewer && share && share.sharerId === viewer.id);
    const answer = (ok: boolean) => NextResponse.json({ ok, viewerIsSharer }, { headers: NO_STORE });
    if (BOT.test(request.headers.get("user-agent") ?? "")) return answer(false);
    if (viewer && isInternalDomainEmail(viewer.email)) return answer(false);
    const shareId = isOpportunityShareToken(token) ? opportunityShareId(token) : null;
    const visitor = visitorId ?? viewer?.id ?? "";
    if (repeated(`${shareId ?? "invalid"}|${event}|${branch ?? ""}|${place ?? ""}|${visitor}`, shareId ?? "invalid", Date.now())) {
      return answer(false);
    }
    await recordOpportunityShareLog(getSupabaseAdmin() as unknown as { from: (table: string) => any }, {
      type: `opportunity_share_${event}`,
      userId: viewer?.id ?? null,
      meta: {
        shareId,
        kind: share?.kind ?? null,
        targetId: share?.targetId ?? null,
        sharerId: share?.sharerId ?? null,
        state,
        viewerSignedIn: Boolean(viewer),
        viewerIsSharer,
        branch: branch ?? null,
        place: place ?? null,
        visitorId: visitorId ?? null,
      },
    });
    return answer(true);
  } catch (error) {
    console.error("[opportunity-share/event]", error);
    return NextResponse.json({ ok: false, viewerIsSharer: false }, { headers: NO_STORE });
  }
}
