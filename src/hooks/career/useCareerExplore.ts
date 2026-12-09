"use client";

import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import { useMessages } from "@/i18n/useMessage";
import { exploreDay } from "@/lib/career/explore/home";
import type { ExploreClientEvent, ExploreLocale, ExplorePick, ExploreState, ExploreSurface } from "@/lib/career/explore/types";

export const careerExploreQueryKey = (userId: string | null, locale: ExploreLocale) => ["career-explore", userId, locale] as const;

/** Views already recorded in this page load: person, surface and Seoul day, and with the home's cards when it named them. */
const recordedViews = new Set<string>();

/**
 * 둘러보기 for the signed-in person: the cards from `career_explore_cards`, their daily pick, and what they hid or
 * started, in the screen's language. The day's first visit shows the previous pick (or the 추천 order) while today's is
 * made, then swaps it in; switching the language makes a pick in that language the same way.
 */
export function useCareerExplore(userId: string | null) {
  const queryClient = useQueryClient();
  const { locale } = useMessages();
  const queryKey = careerExploreQueryKey(userId, locale);
  const query = useQuery({
    enabled: Boolean(userId),
    queryKey,
    queryFn: () => fetchWithInternalAuth<ExploreState>(`/api/talent/explore?locale=${locale}`),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  const picking = useRef(false);
  const stale = query.data?.stale === true;
  useEffect(() => {
    if (!userId || !stale || picking.current) return;
    picking.current = true;
    void fetchWithInternalAuth<{ picks: ExplorePick[] | null; pickedAt: string | null }>("/api/talent/explore/pick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale }),
    })
      .then(result => queryClient.setQueryData<ExploreState>(careerExploreQueryKey(userId, locale), current =>
        current ? { ...current, picks: result.picks ?? current.picks, pickedAt: result.pickedAt ?? current.pickedAt, stale: false } : current))
      .catch(error => console.warn("[career/explore] pick failed", error))
      .finally(() => { picking.current = false; });
  }, [locale, queryClient, stale, userId]);

  const post = useCallback((body: { cardId?: string; cards?: string[]; event: ExploreClientEvent; surface: ExploreSurface }) =>
    void fetchWithInternalAuth("/api/talent/explore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(error => console.warn("[career/explore] event failed", error)), []);

  /**
   * 둘러보기 was on screen: once a day per surface, and again when the home shows other cards (a hidden or started one
   * replaced). The denominators of its /ops/update-metrics rows; `cards` are the home's cards, for the per-card table.
   */
  const logView = useCallback((surface: ExploreSurface, cards?: string[]) => {
    if (!userId) return;
    const day = `${userId}:${surface}:${exploreDay(new Date())}`;
    const key = cards ? `${day}:${cards.join(",")}` : day;
    if (recordedViews.has(key) || (!cards && recordedViews.has(day))) return;
    recordedViews.add(key);
    recordedViews.add(day);
    post({ ...(cards ? { cards } : {}), event: "view", surface });
  }, [post, userId]);

  const logEvent = useCallback((cardId: string, event: Exclude<ExploreClientEvent, "view">, surface: ExploreSurface) => {
    if (!userId) return;
    // Pressing a card means the cards were on screen, also after midnight in a page left open.
    logView(surface);
    // Hiding and starting take the card off the home at once (a reply card moves into the composer). Later visits read
    // the event rows, where a reply card counts once its reply is sent.
    if (event === "hide" || event === "start") {
      queryClient.setQueryData<ExploreState>(careerExploreQueryKey(userId, locale), current => current ? {
        ...current,
        ...(event === "hide" ? { hidden: [...new Set([...current.hidden, cardId])] } : { started: [...new Set([...current.started, cardId])] }),
      } : current);
    }
    post({ cardId, event, surface });
  }, [locale, logView, post, queryClient, userId]);

  return { state: query.data ?? null, logEvent, logView };
}
