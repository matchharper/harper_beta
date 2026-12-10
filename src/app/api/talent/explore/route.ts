import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { normalizeLocale } from "@/i18n/localeResolution";
import { logExploreEvent, readExploreCard, readExploreState } from "@/lib/career/explore/server";
import { EXPLORE_HOME_COUNT, EXPLORE_SURFACES } from "@/lib/career/explore/types";

const NO_STORE = { "Cache-Control": "private, no-store" };
// A view is 둘러보기 on screen (no card; the home names its cards); the other events are about one card.
const eventSchema = z.discriminatedUnion("event", [
  z.object({
    // The home logs the pinned 기회 더 찾아줘 card with the day's three.
    cards: z.array(z.string().min(1)).max(EXPLORE_HOME_COUNT + 1).optional(),
    event: z.literal("view"),
    surface: z.enum(EXPLORE_SURFACES),
  }),
  z.object({
    cardId: z.string().min(1),
    event: z.enum(["open", "start", "hide"]),
    surface: z.enum(EXPLORE_SURFACES).optional(),
  }),
  // Cards the person added on /career/join's loading screen, saved as they change (the latest set wins, empty when
  // they took every one back): that day's pick, so the home starts with them, and Harper's first message reads them.
  z.object({
    cards: z.array(z.string().min(1)).max(50),
    event: z.literal("picked"),
    locale: z.enum(["ko", "en"]).optional(),
  }),
]);

/**
 * The 둘러보기 cards in the screen's language (`?locale=`, Korean unless English), and with a signed-in person their daily
 * pick, hidden and started cards.
 */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  const locale = normalizeLocale(req.nextUrl.searchParams.get("locale")) === "en" ? "en" : "ko";
  try {
    const state = await readExploreState(getTalentSupabaseAdmin(), user?.id ?? null, locale);
    return NextResponse.json(state, { headers: NO_STORE });
  } catch (error) {
    console.error("[career/explore] read failed", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Unable to load explore cards" }, { status: 503 });
  }
}

/**
 * 둘러보기 was on screen, or the person opened, started or hid a card, or picked cards while signing up. Sending is
 * recorded by the chat route when the message is admitted.
 */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = eventSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const admin = getTalentSupabaseAdmin();
  if (parsed.data.event === "picked") {
    const { cards, locale } = parsed.data;
    try {
      await logExploreEvent(admin, {
        talentId: user.id,
        cardId: null,
        event: "picked",
        surface: "home",
        detail: { cards: [...new Set(cards)].map(id => ({ id })), locale: locale ?? "ko", source: "signup" },
      });
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    } catch (error) {
      console.error("[career/explore] signup pick failed", error instanceof Error ? error.message : String(error));
      return NextResponse.json({ error: "Unable to save explore event" }, { status: 503 });
    }
  }
  const cardId = parsed.data.event === "view" ? null : parsed.data.cardId;
  try {
    if (cardId && !(await readExploreCard(admin, cardId)))
      return NextResponse.json({ error: "Card not found" }, { status: 404 });
    await logExploreEvent(admin, {
      talentId: user.id,
      cardId,
      event: parsed.data.event,
      surface: parsed.data.surface ?? null,
      detail: parsed.data.event === "view" && parsed.data.cards ? { cards: parsed.data.cards } : undefined,
    });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("[career/explore] event failed", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Unable to save explore event" }, { status: 503 });
  }
}
