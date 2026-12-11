import type { SupabaseClient } from "@supabase/supabase-js";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { exploreDay } from "./home";
import {
  EXPLORE_PINNED_CARD_ID,
  type ExploreAction,
  type ExploreCard,
  type ExploreCategory,
  type ExploreClientEvent,
  type ExploreLocale,
  type ExplorePick,
  type ExploreState,
  type ExploreSurface,
} from "./types";

/** The explore tables are not in the generated Database type. */
const db = (admin: TalentAdminClient) => admin as unknown as SupabaseClient;

const throwIf = (error: { message?: string } | null) => {
  if (error) throw new Error(error.message ?? "Explore query failed");
};

type CardRow = {
  id: string;
  category_id: string | null;
  title: string;
  description: string | null;
  steps: unknown;
  action: ExploreAction;
  request: string | null;
  screen: string | null;
  audience: string | null;
  tags: string[] | null;
  featured_rank: number | null;
  sort_order: number | null;
  icon: string | null;
  translations: Record<string, unknown> | null;
};

type CategoryRow = { id: string; label: string; icon: string | null; translations: Record<string, unknown> | null };

/** A row's fields in another language: what `translations[locale]` names replaces the Korean column. */
const translated = (row: { translations: Record<string, unknown> | null }, locale: ExploreLocale): Record<string, unknown> => {
  const fields = locale === "ko" ? null : row.translations?.[locale];
  return fields && typeof fields === "object" && !Array.isArray(fields) ? fields as Record<string, unknown> : {};
};
const text = (value: unknown, fallback: string) => typeof value === "string" && value.trim() ? value : fallback;
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : null;

const toCard = (row: CardRow, locale: ExploreLocale = "ko"): ExploreCard => {
  const own = translated(row, locale);
  return {
    id: row.id,
    categoryId: row.category_id,
    title: text(own.title, row.title),
    description: text(own.description, row.description ?? ""),
    steps: strings(own.steps) ?? strings(row.steps) ?? [],
    action: row.action,
    request: row.request == null ? null : text(own.request, row.request),
    screen: row.screen,
    audience: row.audience == null ? null : text(own.audience, row.audience),
    tags: row.tags ?? [],
    featuredRank: row.featured_rank,
    icon: row.icon,
  };
};

/** Categories in tab order and active cards in list order, in the person's language. */
export async function readExploreCatalog(admin: TalentAdminClient, locale: ExploreLocale = "ko"): Promise<{ categories: ExploreCategory[]; cards: ExploreCard[] }> {
  const [categories, cards, stats] = await Promise.all([
    db(admin).from("career_explore_categories").select("id,label,icon,translations").order("sort_order"),
    db(admin).from("career_explore_cards").select("*").eq("status", "active").order("sort_order").order("id"),
    db(admin).from("career_explore_card_stats").select("card_id,handed_over"),
  ]);
  throwIf(categories.error);
  throwIf(cards.error);
  const people = new Map(((stats.data ?? []) as { card_id: string; handed_over: number }[]).map(row => [row.card_id, row.handed_over]));
  const categoryList = ((categories.data ?? []) as CategoryRow[]).map(row => ({
    id: row.id, label: text(translated(row, locale).label, row.label), icon: row.icon,
  }));
  const order = new Map(categoryList.map((category, index) => [category.id, index]));
  return {
    categories: categoryList,
    cards: ((cards.data ?? []) as CardRow[])
      .map(row => ({ ...toCard(row, locale), people: people.get(row.id) ?? 0 }))
      .sort((a, b) => (order.get(a.categoryId ?? "") ?? 99) - (order.get(b.categoryId ?? "") ?? 99)),
  };
}


type EventRow = { card_id: string | null; event: string; detail: Record<string, unknown> | null; created_at: string };

/**
 * This person's hidden and started cards and their latest daily pick. A pick made in another language is stale: its 맞춤
 * titles and requests are written in the language it was made for. A card counts as started once it is handed to
 * Harper, as on /ops/update-metrics: a screen card when it is started, a message or reply card when its message is sent.
 * A reply card closed in the composer without a reply comes back on a later visit.
 */
export async function readExplorePersonal(admin: TalentAdminClient, userId: string, now = new Date(), locale: ExploreLocale = "ko") {
  const [marks, picked] = await Promise.all([
    db(admin).from("career_explore_events").select("card_id,event,created_at,card:career_explore_cards(action)")
      .eq("talent_id", userId).in("event", ["hide", "start", "sent"]).order("created_at", { ascending: false }).limit(500),
    db(admin).from("career_explore_events").select("detail,created_at")
      .eq("talent_id", userId).eq("event", "picked").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  throwIf(marks.error);
  throwIf(picked.error);
  // The card is many-to-one, so PostgREST returns one object (the client types every embed as a list).
  const rows = (marks.data ?? []) as unknown as (EventRow & { card: { action: string } | null })[];
  const ids = (keep: (row: (typeof rows)[number]) => boolean) => [...new Set(rows.flatMap(row => row.card_id && keep(row) ? [row.card_id] : []))];
  const pick = picked.data as Pick<EventRow, "detail" | "created_at"> | null;
  const cards = Array.isArray(pick?.detail?.cards) ? (pick.detail.cards as ExplorePick[]).filter(card => typeof card?.id === "string") : null;
  return {
    hidden: ids(row => row.event === "hide"),
    started: ids(row => row.event === "sent" || (row.event === "start" && row.card?.action === "screen")),
    picks: cards,
    pickedAt: pick?.created_at ?? null,
    stale: !pick || exploreDay(pick.created_at) !== exploreDay(now) || (pick.detail?.locale ?? "ko") !== locale,
  };
}

export async function readExploreState(admin: TalentAdminClient, userId: string | null, locale: ExploreLocale = "ko"): Promise<ExploreState> {
  const [catalog, personal] = await Promise.all([
    readExploreCatalog(admin, locale),
    userId ? readExplorePersonal(admin, userId, new Date(), locale) : null,
  ]);
  return {
    ...catalog,
    picks: personal?.picks ?? null,
    pickedAt: personal?.pickedAt ?? null,
    stale: personal?.stale ?? false,
    hidden: personal?.hidden ?? [],
    started: personal?.started ?? [],
  };
}

export async function logExploreEvent(admin: TalentAdminClient, args: {
  talentId: string;
  cardId: string | null;
  event: ExploreClientEvent | "sent" | "picked";
  surface?: ExploreSurface | null;
  messageId?: number | null;
  detail?: Record<string, unknown>;
}) {
  const { error } = await db(admin).from("career_explore_events").insert({
    talent_id: args.talentId,
    card_id: args.cardId,
    event: args.event,
    surface: args.surface ?? null,
    message_id: args.messageId ?? null,
    detail: args.detail ?? {},
  });
  throwIf(error);
}

/**
 * The cards the person picked on /career/join's loading screen (the latest signup pick), one line each in the language
 * they picked them in, for Harper's first message after signup. Null when they picked none.
 */
export async function readExploreSignupPicks(admin: TalentAdminClient, userId: string): Promise<string | null> {
  const { data, error } = await db(admin).from("career_explore_events").select("detail")
    .eq("talent_id", userId).eq("event", "picked").contains("detail", { source: "signup" })
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  throwIf(error);
  const detail = (data as Pick<EventRow, "detail"> | null)?.detail;
  const ids = Array.isArray(detail?.cards)
    ? (detail.cards as ExplorePick[]).flatMap(card => (typeof card?.id === "string" ? [card.id] : []))
    : [];
  if (!ids.length) return null;
  const rows = await db(admin).from("career_explore_cards").select("*").in("id", ids);
  throwIf(rows.error);
  const locale: ExploreLocale = detail?.locale === "en" ? "en" : "ko";
  const byId = new Map(((rows.data ?? []) as CardRow[]).map(row => [row.id, toCard(row, locale)]));
  const lines = ids.flatMap(id => {
    const card = byId.get(id);
    return card ? [`- ${card.title}${card.description ? `: ${card.description}` : ""}`] : [];
  });
  return lines.length ? lines.join("\n") : null;
}

/**
 * Harper's 둘러보기 cards as one line each, in the person's language, for the first message to someone who signed up
 * without a posting or a pick: the cards are not in that conversation, and Harper offers one in its own words.
 */
export async function readExploreCardLines(admin: TalentAdminClient, userId: string): Promise<string | null> {
  const { data: setting, error } = await db(admin).from("talent_setting").select("preferred_locale").eq("user_id", userId).maybeSingle();
  throwIf(error);
  const locale: ExploreLocale = (setting as { preferred_locale?: string } | null)?.preferred_locale === "en" ? "en" : "ko";
  const { cards } = await readExploreCatalog(admin, locale);
  // 기회 더 찾아줘 is for after onboarding (the Career home shows it only then), not a first message's offer.
  const lines = cards.filter(card => card.id !== EXPLORE_PINNED_CARD_ID)
    .map(card => `- ${card.title}${card.description ? `: ${card.description}` : ""}`);
  return lines.length ? lines.join("\n") : null;
}

/** One card in the person's language, for the chat route's snapshot of a started card. */
export async function readExploreCard(admin: TalentAdminClient, cardId: string, locale: ExploreLocale = "ko"): Promise<ExploreCard | null> {
  const { data, error } = await db(admin).from("career_explore_cards").select("*").eq("id", cardId).maybeSingle();
  throwIf(error);
  return data ? toCard(data as CardRow, locale) : null;
}
