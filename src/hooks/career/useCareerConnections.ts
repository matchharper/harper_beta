import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCareerSidebarContext } from "@/components/career/CareerSidebarContext";
import type { ScreenRoomSlack } from "@/lib/connections/roomSlack";
import type { ScreenAction, ScreenOverview, ScreenRoomDetail, ScreenRoomMessage } from "@/lib/connections/screens";
import { CONNECTIONS_AVAILABLE } from "@/lib/connections/types";
import { useMessages } from "@/i18n/useMessage";
import { useCareerApi } from "./useCareerApi";

/**
 * The data of the connections screens (src/lib/connections/screens.ts): requests that reached this person, open
 * requests, their own requests and their rooms. `null` for a person without connections, who has none of these
 * screens; a production build does not ask at all (CONNECTIONS_AVAILABLE).
 */
const ROOT = "career-connections";
const overviewKey = (userId?: string | null) => [ROOT, userId] as const;
const roomKey = (userId: string | null | undefined, slug: string) => [ROOT, userId, "room", slug] as const;

type On = Extract<ScreenOverview, { on: true }>;

const fillingNow = (data: On) => data.page.filling || data.categories.some(category => category.filling);

async function json<T>(response: Response): Promise<T> {
  if (response.ok) return response.json() as Promise<T>;
  const body = await response.json().catch(() => null) as { error?: string } | null;
  throw new Error(body?.error ?? "Request failed");
}

export function useCareerConnections(): { data: On | null; loading: boolean } {
  const { user } = useCareerSidebarContext();
  const { fetchWithAuth } = useCareerApi();
  const query = useQuery({
    queryKey: overviewKey(user?.id),
    enabled: CONNECTIONS_AVAILABLE && Boolean(user?.id),
    queryFn: async () => json<ScreenOverview>(await fetchWithAuth("/api/talent/connections")),
    staleTime: 10_000,
    // Answers arrive from other people's side, so the lists are read again while a screen is open; more often while
    // Harper is adding to the 기회 page.
    refetchInterval: ({ state: { data } }) => !data?.on ? false : fillingNow(data) ? 5_000 : 20_000,
  });
  return { data: query.data?.on ? query.data : null, loading: CONNECTIONS_AVAILABLE && Boolean(user?.id) && query.isPending };
}

/**
 * A room's Slack: the workspace it is linked to and the channels Harper is in. `pick` also asks Slack for the channels
 * that can be added, so it is on only while the window that lists them is open. Every change answers with the new state.
 */
export function useCareerRoomSlack(slug: string, pick = false) {
  const { user } = useCareerSidebarContext();
  const { fetchWithAuth } = useCareerApi();
  const queryClient = useQueryClient();
  const path = `/api/talent/connections/rooms/${encodeURIComponent(slug)}/slack`;
  const key = [...roomKey(user?.id, slug), "slack"] as const;
  const status = useQuery({
    queryKey: key,
    enabled: CONNECTIONS_AVAILABLE && Boolean(user?.id && slug),
    queryFn: async () => json<ScreenRoomSlack>(await fetchWithAuth(path)),
    staleTime: 30_000,
    retry: false,
  });
  const pickable = useQuery({
    queryKey: [...key, "pick"] as const,
    enabled: CONNECTIONS_AVAILABLE && pick && Boolean(user?.id && slug),
    queryFn: async () => (await json<ScreenRoomSlack>(await fetchWithAuth(`${path}?pick=1`))).pickable ?? [],
    staleTime: 0,
    retry: false,
  });
  const settle = (data: ScreenRoomSlack) => {
    queryClient.setQueryData<ScreenRoomSlack>(key, { ...data, pickable: null });
    if (data.pickable) queryClient.setQueryData([...key, "pick"], data.pickable);
    else void queryClient.invalidateQueries({ queryKey: [...key, "pick"] });
  };
  const send = async (method: "POST" | "DELETE", body?: Record<string, unknown>) => json<ScreenRoomSlack & { authorizeUrl?: string }>(
    await fetchWithAuth(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }));
  /** Leaves for Slack, which comes back to `returnTo`. */
  const connect = useMutation({
    mutationFn: async (returnTo: string) => send("POST", { action: "connect", returnTo }),
    onSuccess: data => { if (data.authorizeUrl) window.location.assign(data.authorizeUrl); },
  });
  const change = useMutation({
    mutationFn: async (input: { action: "add_channel"; channelId: string } | { action: "create_channel"; name: string } | { action: "remove_channel"; channelId: string } | { action: "disconnect" }) =>
      input.action === "disconnect" ? send("DELETE") : send("POST", input),
    onSuccess: settle,
  });
  return { status: status.data ?? null, loading: status.isPending, pickable: pickable.data ?? null, picking: pickable.isFetching, pickFailed: pickable.isError, refreshPickable: () => void pickable.refetch(), connect, change };
}

/** People who said yes to a request of this person's and wait for their answer. */
export const waitingAnswers = (data: On) =>
  data.requests.reduce((sum, request) => sum + request.people.filter(person => person.stage === "waiting_for_requester").length, 0);
/** The same across the rooms they are in. */
export const waitingInRooms = (data: On) => data.rooms.reduce((sum, room) => sum + room.waiting, 0);

/** One button of the screens. The lists are read again whether it worked or a boundary refused it. */
export function useConnectionAction() {
  const { fetchWithAuth } = useCareerApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (action: ScreenAction) => json<Record<string, unknown>>(await fetchWithAuth("/api/talent/connections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action),
    })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: [ROOT] }),
  });
}

export function useCareerRoom(slug: string | null) {
  const { user } = useCareerSidebarContext();
  const { fetchWithAuth } = useCareerApi();
  return useQuery({
    queryKey: roomKey(user?.id, slug ?? ""),
    enabled: CONNECTIONS_AVAILABLE && Boolean(user?.id && slug),
    queryFn: async () => json<ScreenRoomDetail>(await fetchWithAuth(`/api/talent/connections/rooms/${encodeURIComponent(slug!)}`)),
    refetchInterval: 20_000,
    retry: false,
  });
}

/**
 * The text the people asked about a request read, as its file has it now. `request` is the request's folder, of the
 * person's own or of a room they are in. A reply names it right after Harper wrote the file, before the lists above
 * have been read again, so it is read once more when it comes on screen.
 */
export function useShareText(request: string): { text: string | null; loading: boolean } {
  const queryClient = useQueryClient();
  const slug = /^rooms\/([^/]+)\//.exec(request)?.[1] ?? null;
  const own = useCareerConnections();
  const room = useCareerRoom(slug);
  const [reread, setReread] = useState(false);
  useEffect(() => {
    let here = true;
    void queryClient.refetchQueries({ queryKey: [ROOT], type: "active" }, { cancelRefetch: false }).finally(() => { if (here) setReread(true); });
    return () => { here = false; };
  }, [queryClient, request]);
  const requests = slug ? room.data?.requests : own.data?.requests;
  const text = requests?.find(item => item.path.normalize("NFC") === request)?.share?.trim() || null;
  return { text, loading: !text && !reread };
}

/** A room's conversation. Read every few seconds while it is open: other members and Harper write to it. */
export function useCareerRoomMessages(slug: string | null, open: boolean) {
  const { user } = useCareerSidebarContext();
  const { fetchWithAuth } = useCareerApi();
  const { locale } = useMessages();
  const queryClient = useQueryClient();
  const queryKey = [...roomKey(user?.id, slug ?? ""), "messages"] as const;
  const query = useQuery({
    queryKey,
    enabled: CONNECTIONS_AVAILABLE && open && Boolean(user?.id && slug),
    queryFn: async () => (await json<{ messages: ScreenRoomMessage[] }>(
      await fetchWithAuth(`/api/talent/connections/rooms/${encodeURIComponent(slug!)}/messages`))).messages,
    refetchInterval: 3_000,
    retry: false,
  });
  const say = useMutation({
    mutationFn: async (body: string) => (await json<{ message: ScreenRoomMessage }>(
      await fetchWithAuth(`/api/talent/connections/rooms/${encodeURIComponent(slug!)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, locale, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      }))).message,
    onSuccess: message => {
      queryClient.setQueryData<ScreenRoomMessage[]>(queryKey, current =>
        current?.some(item => item.id === message.id) ? current : [...(current ?? []), message]);
    },
    // Harper may have changed the room's files or requests while answering.
    onSettled: () => queryClient.invalidateQueries({ queryKey: [ROOT] }),
  });
  return { messages: query.data ?? [], loading: query.isPending, say };
}
