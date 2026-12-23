import React, { useEffect, type ReactNode } from "react";
import { AnimateIcon } from "@animate-ui/react/icons";
import { Door01Icon } from "@hugeicons/core-free-icons";
import { CompassNeedle } from "@/components/animate-ui/icons/hugeicons/compass-needle";
import { FolderOpen } from "@/components/animate-ui/icons/hugeicons/folder-open";
// 2026-12-14: the feed is switched off (collection stopped, no way in). Uncomment to bring it back.
// import { LayoutDashboard } from "@/components/animate-ui/icons/hugeicons/layout-dashboard";
import { GalleryVerticalEnd } from "@/components/animate-ui/icons/hugeicons/gallery-vertical-end";
import { Message01More } from "@/components/animate-ui/icons/hugeicons/message-01-more";
import { SquareKanban } from "@/components/animate-ui/icons/hugeicons/square-kanban";
import { hugeicon } from "@/components/animate-ui/icons/hugeicons/hugeicon";
import { Sent } from "@/components/animate-ui/icons/hugeicons/sent";
import { UserRound } from "@/components/animate-ui/icons/hugeicons/user-round";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import { useCareerConnections, waitingAnswers, waitingInRooms } from "@/hooks/career/useCareerConnections";
import { useCareerMobileChatNotice } from "@/hooks/career/useCareerMobileChatNotice";
import { useCareerChatPanelContext } from "../CareerChatPanelContext";
import {
  useCareerProfileContext,
  useCareerSidebarContext,
} from "../CareerSidebarContext";
import CareerProfileMenu from "../CareerProfileMenu";
import {
  backgroundWorkTabCount,
  useBackgroundWorkTab,
  useCareerBackgroundWorks,
} from "../backgroundWork/CareerBackgroundWork";
import { careerBackgroundFace } from "@/lib/career/backgroundWork/types";
import {
  getAuthenticatedUserProfileImageUrl,
  getCareerMenuProfileImageUrl,
} from "../profileAvatar";
import { DotsKeptNoticeAnchor } from "./opportunities/DotsKeptNotice";
import { getDotsPlaceLabels } from "./opportunities/labels";
import {
  clearProgressMark,
  useDotsKeptNotice,
} from "./opportunities/keptNotice";
import { DotsIcon, type DotsIconSource } from "./DotsIcon";

/** 방, here and on the person's way back to the list of rooms. */
export const RoomIcon = hugeicon(Door01Icon);

/** The seven places the rail leads to, plus the work Harper is doing in the background. */
export type CareerDotsPlace =
  | "chat"
  | "recommended"
  | "progress"
  | "feed"
  | "explore"
  | "documents"
  /** 요청: only for a person with connections. */
  | "requests"
  /** 방: the list of rooms. Inside one, RoomRail (connections/RoomRail.tsx) stands in this rail's place. */
  | "rooms"
  | "me"
  | "background"
  /** Settings: no icon of its own, the avatar at the rail's foot opens it. */
  | "settings";

type PlaceIcon = DotsIconSource;

export type DotsPlaceItem = {
  place: CareerDotsPlace;
  label: string;
  Icon: PlaceIcon;
  /** "unread" is the blue dot for something waiting on the person; "new" the quiet one for fresh content. */
  mark?: "unread" | "new";
  /** Drawn by the item itself (the chat's unread dot reads the messages). */
  badge?: ReactNode;
  /** Set apart from the places above it by a thin line. */
  apart?: boolean;
};

/**
 * The places of /career, in the rail's order, with their marks: the rail draws them as icons and the phone's
 * drawer as rows, so both always list the same places. Background work joins while it runs or its page is open.
 */
export function useDotsPlaces({
  place,
  chatShown,
  recommendedCount,
}: {
  place: CareerDotsPlace | null;
  chatShown: boolean;
  recommendedCount: number;
}) {
  const t = useCareerT();
  const background = useCareerBackgroundWorks();
  const backgroundTab = useBackgroundWorkTab(
    background.works,
    place === "background"
  );
  // A saved recommendation marks 진행 상황 until the person goes there.
  const progressMark = useDotsKeptNotice((state) => state.progressMark);
  useEffect(() => {
    if (place === "progress") clearProgressMark();
  }, [place, progressMark]);
  // 요청 joins for a person with connections; a request that reached them marks 기회, where it is shown.
  const connections = useCareerConnections().data;
  const asked = connections?.asks.some((ask) => ask.stage === "waiting_for_them") ?? false;
  const items: DotsPlaceItem[] = [
    {
      place: "chat",
      label: t("career.sky.chat", "채팅"),
      Icon: Message01More,
      badge: <ChatUnreadDot chatShown={chatShown} />,
    },
    {
      place: "recommended",
      label: getDotsPlaceLabels(t, Boolean(connections)).recommended,
      Icon: GalleryVerticalEnd,
      mark: asked ? "unread" : recommendedCount > 0 ? "new" : undefined,
    },
    {
      place: "progress",
      label: t("career.dots.nav.progress", "진행 상황"),
      Icon: SquareKanban,
      mark: progressMark ? "unread" : undefined,
    },
    ...(connections
      ? [{
          place: "requests" as const,
          label: t("career.connections.requests.title", "요청"),
          Icon: Sent,
          mark: waitingAnswers(connections) > 0 ? ("unread" as const) : undefined,
        }]
      : []),
    // 2026-12-14: the feed is switched off (collection stopped, no way in). Uncomment to bring it back.
    // { place: "feed", label: t("career.feed.title", "피드"), Icon: LayoutDashboard },
    {
      place: "explore",
      label: t("career.explore.title", "둘러보기"),
      Icon: CompassNeedle,
    },
    {
      place: "documents",
      label: t("career.sky.documents", "자료"),
      Icon: FolderOpen,
    },
    {
      place: "me",
      label: t("career.workspace.my_information", "내 정보"),
      Icon: UserRound,
    },
    // The way out of the person's own places into the ones they share.
    ...(connections
      ? [{
          place: "rooms" as const,
          label: t("career.connections.rooms.nav", "방"),
          Icon: RoomIcon,
          mark: waitingInRooms(connections) > 0 ? ("unread" as const) : undefined,
          apart: true,
        }]
      : []),
  ];
  const backgroundCount = backgroundWorkTabCount(backgroundTab.works);
  const backgroundItem = backgroundTab.present
    ? {
        label: backgroundCount
          ? `${t("career.background.tab", "백그라운드")} ${backgroundCount}`
          : t("career.background.tab", "백그라운드"),
        face: careerBackgroundFace(backgroundTab.works),
        mark: backgroundTab.works.some((work) => work.needsYou)
          ? ("unread" as const)
          : undefined,
      }
    : null;
  return { items, background: backgroundItem };
}

/**
 * The person's avatar: at the rail's foot it opens the settings page; at the foot of the phone's drawer, a menu with
 * settings, help and sign-out.
 */
export function DotsProfileMenu({
  collapsed,
  selected = false,
  onOpen,
}: {
  collapsed: boolean;
  /** The settings page is in view (the rail's avatar is its way in). */
  selected?: boolean;
  /** The rail's avatar opens the settings page in the right column instead of a menu. */
  onOpen?: () => void;
}) {
  const { onLogout, onOpenSettings } = useCareerSidebarContext();
  const { talentProfile, user } = useCareerProfileContext();
  const profileName = String(
    talentProfile.talentUser?.name ??
      user?.user_metadata?.full_name ??
      user?.user_metadata?.name ??
      user?.email?.split("@")[0] ??
      "Harper"
  );
  const profileEmail = talentProfile.talentUser?.email ?? user?.email ?? "";
  const profileImageUrl = getCareerMenuProfileImageUrl({
    authenticatedUserImageUrl: getAuthenticatedUserProfileImageUrl(user),
    talentProfileImageUrl: talentProfile.talentUser?.profile_picture,
  });
  return (
    <div>
      <CareerProfileMenu
        // The rail: a 44px round tile, the avatar a 32px grey circle in it. The phone's drawer: a row as tall as the
        // places above it.
        triggerClassName={
          collapsed
            ? // Filled like a selected place while the settings page is in view.
              "size-11 justify-center rounded-full p-0 aria-[current=page]:bg-dots-fill-selected"
            : "h-[52px] rounded-[14px] px-2"
        }
        avatarClassName={collapsed ? "size-8 rounded-full border-0 bg-[#e0e2e4] text-[13px] font-dots-medium text-dots-ink" : undefined}
        nameClassName={collapsed ? undefined : "font-semibold text-black/90"}
        emailClassName={collapsed ? undefined : "font-medium text-black/90"}
        profileImageUrl={profileImageUrl}
        profileName={profileName}
        profileEmail={profileEmail}
        onLogout={onLogout}
        onOpenSettings={onOpenSettings}
        onOpenProfile={onOpen}
        current={selected}
        variant="sidebar"
        sidebarCollapsed={collapsed}
      />
    </div>
  );
}

/** The rail's look, shared with a room's rail. */
export const DOTS_RAIL = {
  rail: "absolute inset-y-0 left-0 z-30 flex w-(--career-dots-rail-width) flex-col items-center border-r border-dots-border bg-dots-page pb-[18px]",
  places: "flex flex-1 flex-col items-center gap-2 pt-[72px]",
  line: "my-2 h-px w-7 flex-none bg-dots-fill-strong",
} as const;

/**
 * The left rail, laid out like muse.ai's: icons only from the top, 44px round tiles 8px apart
 * with the selected one filled. The chat comes first and carries a blue dot while a reply is unread; the person's
 * avatar at the bottom opens the settings page in the right column. Icons move on hover (animate-ui's Hugeicons set).
 */
function CareerDotsRail({
  place,
  chatShown,
  recommendedCount,
  onSelect,
}: {
  /** The place in view; null on a page the rail has no icon for. */
  place: CareerDotsPlace | null;
  /** The chat is on screen, alone or beside a page: a reply that arrives is read as it comes. */
  chatShown: boolean;
  recommendedCount: number;
  onSelect: (place: CareerDotsPlace) => void;
}) {
  const { items, background } = useDotsPlaces({
    place,
    chatShown,
    recommendedCount,
  });
  return (
    <nav aria-label="Career" className={DOTS_RAIL.rail}>
      {/* The icons start 72px from the top, 8px apart; the profile at the foot stays put. */}
      <div className={DOTS_RAIL.places}>
        {items.map((item) => {
          const button = (
            <RailButton
              key={item.place}
              label={item.label}
              selected={place === item.place}
              mark={item.mark}
              onClick={() => onSelect(item.place)}
            >
              <DotsIcon icon={item.Icon} variant="nav" />
              {item.badge}
            </RailButton>
          );
          // Where a saved recommendation went is said beside the place it went to.
          return item.apart ? (
            <React.Fragment key={item.place}>
              <span aria-hidden className={DOTS_RAIL.line} />
              {button}
            </React.Fragment>
          ) : item.place === "progress" ? (
            <DotsKeptNoticeAnchor
              key={item.place}
              onOpenProgress={() => onSelect("progress")}
            >
              {button}
            </DotsKeptNoticeAnchor>
          ) : (
            button
          );
        })}
      </div>
      <div className="flex flex-col items-center gap-3">
        {background ? (
          <RailButton
            label={background.label}
            selected={place === "background"}
            mark={background.mark}
            onClick={() => onSelect("background")}
          >
            <HarperFace state={background.face} size={26} compact />
          </RailButton>
        ) : null}
        <DotsProfileMenu collapsed selected={place === "settings"} onOpen={() => onSelect("settings")} />
      </div>
    </nav>
  );
}

/**
 * The blue dot on the chat icon: Harper finished a reply while the chat was off screen. It reads the messages
 * itself so a reply streaming in re-renders this dot, not the rail.
 */
export function ChatUnreadDot({ chatShown }: { chatShown: boolean }) {
  const {
    conversationId,
    messages,
    sessionPending,
    chatPending,
    assistantTyping,
    activeThinkingLogs,
    sessionReengagementPending,
    onboardingWrapupPending,
    callWrapUpPending,
  } = useCareerChatPanelContext();
  const notice = useCareerMobileChatNotice({
    conversationId,
    messages,
    open: chatShown,
    pending: Boolean(
      chatPending ||
      assistantTyping ||
      activeThinkingLogs.length > 0 ||
      sessionReengagementPending ||
      onboardingWrapupPending ||
      callWrapUpPending
    ),
    ready: !sessionPending && Boolean(conversationId),
  });
  return notice.hasUnread ? <DotsMark mark="unread" /> : null;
}

/**
 * The dot on a place: blue (8px) for something waiting on the person, a quiet grey (6px) for something new. It sits
 * at the top right of a 44px rail tile; the phone's bar and drawer move it from their own className
 * ([&>[data-dots-mark]]:…, CareerDotsMobileNav).
 */
export function DotsMark({
  mark,
  className,
}: {
  mark: "unread" | "new";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-dots-mark={mark}
      className={cn(
        "absolute rounded-full shadow-[0_0_0_2px_var(--career-dots-page)] animate-dots-pop motion-reduce:animate-none",
        mark === "unread"
          ? "top-2 right-2 size-2 bg-dots-blue"
          : "top-2.5 right-2.5 size-1.5 bg-dots-tertiary",
        className
      )}
    />
  );
}

export function RailButton({
  label,
  selected,
  mark,
  onClick,
  children,
}: {
  label: string;
  selected: boolean;
  /** "unread" is the blue dot for something waiting on the person; "new" the quiet one for fresh content. */
  mark?: "unread" | "new";
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    // The place's name beside the rail: 13px medium, a step up from the 12px regular of other tooltips.
    <Tooltips text={label} side="right" contentClassName="text-[13px] font-medium">
      <AnimateIcon animateOnHover asChild>
        <BareButton
          type="button"
          aria-label={label}
          aria-current={selected ? "page" : undefined}
          className={cn(
            "relative grid size-11 flex-none place-items-center rounded-full",
            "text-black/85",
            // `!`: the shared button rule (career-floating-sky.css) sets the transition outside Tailwind's layer.
            "!transition-[background-color,color,scale] !duration-(--career-dots-fast) !ease-dots active:scale-94",
            // Hovered or selected: a 5% grey disc.
            "not-aria-[current=page]:hover:bg-dots-fill not-aria-[current=page]:active:bg-black/12",
            "aria-[current=page]:bg-dots-fill-selected aria-[current=page]:hover:bg-dots-fill-hover aria-[current=page]:active:bg-black/12"
          )}
          onClick={onClick}
        >
          {children}
          {mark ? <DotsMark mark={mark} /> : null}
        </BareButton>
      </AnimateIcon>
    </Tooltips>
  );
}

export default React.memo(CareerDotsRail);
