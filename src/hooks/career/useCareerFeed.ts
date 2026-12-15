"use client";

import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import { useMessages } from "@/i18n/useMessage";
import { careerFeedResponseSchema, type CareerFeedEntry, type FeedReaction } from "@/lib/career/feed/types";

type FeedState = { items: CareerFeedEntry[]; due: boolean };
export const careerFeedQueryKey = (userId: string | null, locale: string) => ["career-feed", userId, locale] as const;

/**
 * The signed-in person's feed. What was chosen before shows at once; when today's choice is due it is asked for
 * and what it adds joins the list. The order and the marks of what is new are fixed while the page is open: an
 * item the person has now seen stays where it was, still marked, until the next load.
 */
export function useCareerFeed(userId: string | null) {
  const queryClient = useQueryClient();
  const { locale } = useMessages();
  const queryKey = careerFeedQueryKey(userId, locale);
  const query = useQuery({
    enabled: Boolean(userId),
    queryKey,
    queryFn: async () => careerFeedResponseSchema.parse(await fetchWithInternalAuth<FeedState>(`/api/talent/feed?locale=${locale}`)),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  const picking = useRef(false);
  const due = query.data?.due === true;
  useEffect(() => {
    if (!userId || !due || picking.current) return;
    picking.current = true;
    void fetchWithInternalAuth<FeedState>("/api/talent/feed/pick", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale }),
    })
      .then(result => {
        const next = careerFeedResponseSchema.parse(result);
        queryClient.setQueryData<FeedState>(careerFeedQueryKey(userId, locale), current => {
          const shown = new Set((current?.items ?? []).map(item => item.id));
          // What today's choice added goes on top; what was on screen keeps its place.
          return { items: [...next.items.filter(item => !shown.has(item.id)), ...(current?.items ?? [])], due: false };
        });
      })
      .catch(error => {
        console.warn("[career/feed] pick failed", error);
        queryClient.setQueryData<FeedState>(careerFeedQueryKey(userId, locale), current => current ? { ...current, due: false } : current);
      })
      .finally(() => { picking.current = false; });
  }, [due, locale, queryClient, userId]);

  const react = useCallback((id: string, reaction: FeedReaction) => {
    if (!userId) return;
    queryClient.setQueryData<FeedState>(careerFeedQueryKey(userId, locale), current => current ? {
      ...current,
      items: current.items.flatMap(item => {
        if (item.id !== id) return [item];
        if (reaction === "dismissed") return [];
        // Seen is saved for the next visit; on this one the item keeps its mark as new.
        if (reaction === "seen") return [item];
        return [{ ...item, status: "opened" as const }];
      }),
    } : current);
    void fetchWithInternalAuth("/api/talent/feed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, reaction }),
    }).catch(error => console.warn("[career/feed] reaction failed", error));
  }, [locale, queryClient, userId]);

  return { items: query.data?.items ?? [], loading: query.isLoading, choosing: due, failed: query.isError, react };
}
