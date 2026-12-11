/**
 * 둘러보기 cards: what a person can hand Harper, read from `career_explore_cards`
 * (supabase/migrations/20261208120000_career_explore_cards.sql). Copy, order and icons live in that table: Korean in
 * its columns, other languages in `translations` (20261209120000_career_explore_translations.sql).
 */
import { z } from "zod";
import type { ResolvedLocale } from "@/i18n/localeResolution";

/** The language the cards are read in: Korean from the columns, English from `translations.en`. */
export type ExploreLocale = ResolvedLocale;

export const EXPLORE_ACTIONS = ["message", "reply", "screen"] as const;
export type ExploreAction = (typeof EXPLORE_ACTIONS)[number];

/** Where the card was pressed: the home's three cards or the full list. */
export const EXPLORE_SURFACES = ["home", "all"] as const;
export type ExploreSurface = (typeof EXPLORE_SURFACES)[number];

/**
 * Events the screen writes; `sent` is written by the chat route and `picked` by the daily pick. `view` (no card) is
 * 둘러보기 on screen, once a day per surface (the home's with detail.cards, its cards then): the denominator of the 둘러보기
 * rows on /ops/update-metrics.
 */
export const EXPLORE_CLIENT_EVENTS = ["view", "open", "start", "hide"] as const;
export type ExploreClientEvent = (typeof EXPLORE_CLIENT_EVENTS)[number];

export type ExploreCategory = { id: string; label: string; icon: string | null };

export type ExploreCard = {
  id: string;
  categoryId: string | null;
  title: string;
  description: string;
  steps: string[];
  action: ExploreAction;
  /** action message: the person's words sent to the chat. */
  request: string | null;
  /** action screen: call · gmail · evaluated · calendar · ai_import (다른 AI의 정보 옮기기) · more_opportunities (기회 더 찾아줘). */
  screen: string | null;
  audience: string | null;
  tags: string[];
  featuredRank: number | null;
  icon: string | null;
  /** People who handed Harper this card through 둘러보기. */
  people?: number;
};

/** One of the home's picks; title and request are filled with the person's own names when the card is 맞춤. */
export type ExplorePick = { id: string; title?: string; request?: string };

export type ExploreState = {
  categories: ExploreCategory[];
  cards: ExploreCard[];
  /** The latest daily pick, best first (more than three, so a hidden one is replaced). Null before the first. */
  picks: ExplorePick[] | null;
  pickedAt: string | null;
  /** The latest pick is from an earlier day (or there is none): the screen asks for today's. */
  stale: boolean;
  hidden: string[];
  /** Cards this person already started from 둘러보기; the home does not offer them again. */
  started: string[];
};

/** The card as the chat route snapshots it into the message payload (`careerInputAction.exploreCard`). */
export const exploreCardSnapshotSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().default(""),
  steps: z.array(z.string()).default([]),
  action: z.enum(EXPLORE_ACTIONS),
  surface: z.enum(EXPLORE_SURFACES).nullable().default(null),
});
export type ExploreCardSnapshot = z.infer<typeof exploreCardSnapshotSchema>;

export const EXPLORE_HOME_COUNT = 3;

/**
 * 기회 더 찾아줘 stays at the top of the home, above the day's three: it is the chat input's old button, something a
 * person presses again and again, so it is never hidden, marked started, left out of the home or picked for it.
 */
export const EXPLORE_PINNED_CARD_ID = "more_opportunities";
