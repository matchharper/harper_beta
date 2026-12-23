import { CONNECTIONS_AVAILABLE } from "@/lib/connections/types";

export type CareerWorkspaceTab =
  | "chat"
  | "home"
  | "tasks"
  | "profile"
  | "documents"
  | "brief"
  | "history"
  | "watchlist"
  | "work"
  | "background"
  | "explore"
  | "feed"
  /** People this person asked Harper to find. Connections only. */
  | "requests"
  /** 방: the rooms this person is in, and each room itself at /career/rooms/<room>/<part>. Connections only. */
  | "rooms"
  | "me";

export const isCareerWorkspaceTab = (
  value: string | null | undefined
): value is CareerWorkspaceTab =>
  value === "chat" ||
  value === "home" ||
  value === "tasks" ||
  value === "profile" ||
  value === "documents" ||
  value === "brief" ||
  value === "history" ||
  value === "watchlist" ||
  value === "work" ||
  value === "background" ||
  value === "explore" ||
  ((value === "requests" || value === "rooms") && CONNECTIONS_AVAILABLE) ||
  // 2026-12-14: the feed is switched off (collection stopped, no way in). Uncomment to bring it back.
  // value === "feed" ||
  value === "me";

export const getCareerWorkspaceHref = (tab: CareerWorkspaceTab) =>
  tab === "home" ? "/career" : `/career/${tab}`;

/** The pages of a room. A room replaces the person's own places while they are in it (connections/RoomRail.tsx). */
export const ROOM_PARTS = ["chat", "requests", "files", "settings"] as const;
export type RoomPart = (typeof ROOM_PARTS)[number];

export const getRoomHref = (room: string, part: RoomPart = "chat") =>
  `/career/rooms/${encodeURIComponent(room)}/${part}`;

/** A name in an address as it is written in the files; "" when the address was cut in the middle of a letter. */
const segmentName = (segment: string | undefined) => {
  try {
    return decodeURIComponent(segment ?? "").normalize("NFC");
  } catch {
    return "";
  }
};

/**
 * The room an address is in, and which of its pages; null anywhere else, the list of rooms included. `item`: the one
 * thing the page shows, a request (/career/rooms/<room>/requests/<request>) or a file of 자료 (.../files/<file>).
 */
export const getRoomFromPath = (path: string): { room: string; part: RoomPart; item: string | null } | null => {
  const [, root, tab, room, part, item] = (path.split(/[?#]/)[0] ?? "").split("/");
  if (root !== "career" || tab !== "rooms" || !room || !CONNECTIONS_AVAILABLE) return null;
  const at = ROOM_PARTS.find(value => value === part) ?? "chat";
  // An address cut in the middle of a letter names no room; the list says so.
  return { room: segmentName(room) || room, part: at, item: at === "requests" || at === "files" ? segmentName(item) || null : null };
};

/** One file of a room's 자료. */
export const getRoomFileHref = (room: string, file: string) => `${getRoomHref(room, "files")}/${encodeURIComponent(file)}`;

/** One request's own page: /career/requests/<request>, or the same under a room's 요청. */
export const getRequestHref = (request: string, room?: string | null) =>
  `${room ? getRoomHref(room, "requests") : "/career/requests"}/${encodeURIComponent(request)}`;

/** The request a person's own 요청 page shows; null on the list. */
export const getRequestFromPath = (path: string): string | null => {
  const [, root, tab, item] = (path.split(/[?#]/)[0] ?? "").split("/");
  return root === "career" && tab === "requests" && CONNECTIONS_AVAILABLE ? segmentName(item) || null : null;
};

export const getCareerWorkspaceTabFromPath = (path: string) => {
  const pathname = path.split(/[?#]/)[0]?.replace(/\/+$/, "") || "/career";
  const queryString = path.split("?")[1]?.split("#")[0] ?? "";
  const searchParams = new URLSearchParams(queryString);

  if (
    pathname === "/career/profile" &&
    searchParams.get("profileSection") === "brief"
  ) {
    return "brief";
  }

  if (
    pathname === "/career/profile" &&
    (["links", "connections"].includes(
      searchParams.get("profileSection") ?? ""
    ) ||
      searchParams.has("documentId") ||
      searchParams.has("callNoteId"))
  ) {
    return "documents";
  }

  if (pathname === "/career") {
    return searchParams.has("historyTab") ||
      searchParams.has("savedStage") ||
      searchParams.has("id")
      ? "history"
      : "home";
  }

  const [, root, tab] = pathname.split("/");
  if (root !== "career") return "home";
  if (["opportunities","views","resources"].includes(tab)) return "history";
  return isCareerWorkspaceTab(tab) ? tab : "home";
};
