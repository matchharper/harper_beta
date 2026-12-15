import React, { useEffect, useState, type ReactNode } from "react";
import { AnimateIcon } from "@animate-ui/react/icons";
import { Compass } from "@/components/animate-ui/icons/hugeicons/compass";
import { FolderOpen } from "@/components/animate-ui/icons/hugeicons/folder-open";
// 2026-12-14: the feed is switched off (collection stopped, no way in). Uncomment to bring it back.
// import { LayoutDashboard } from "@/components/animate-ui/icons/hugeicons/layout-dashboard";
import { Layers01 } from "@/components/animate-ui/icons/hugeicons/layers-01";
import { Message01 } from "@/components/animate-ui/icons/hugeicons/message-01";
import { SquareKanban } from "@/components/animate-ui/icons/hugeicons/square-kanban";
import { UserRound } from "@/components/animate-ui/icons/hugeicons/user-round";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerMobileChatNotice } from "@/hooks/career/useCareerMobileChatNotice";
import { useCareerChatPanelContext } from "../CareerChatPanelContext";
import {
  useCareerProfileContext,
  useCareerSidebarContext,
} from "../CareerSidebarContext";
import CareerProfileMenu from "../CareerProfileMenu";
import CareerSupportInquiryModal from "../CareerSupportInquiryModal";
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
import { clearProgressMark, useDotsKeptNotice } from "./opportunities/keptNotice";

/** The seven places theme B's rail leads to, plus the work Harper is doing in the background. */
export type CareerDotsPlace =
  | "chat"
  | "recommended"
  | "progress"
  | "feed"
  | "explore"
  | "documents"
  | "me"
  | "background";

const ICON_SIZE = 26;

type DotsIcon = (props: { size?: number }) => ReactNode;

export type DotsPlaceItem = {
  place: CareerDotsPlace;
  label: string;
  Icon: DotsIcon;
  /** "unread" is the blue dot for something waiting on the person; "new" the quiet one for fresh content. */
  mark?: "unread" | "new";
  /** Drawn by the item itself (the chat's unread dot reads the messages). */
  badge?: ReactNode;
};

/**
 * The places theme B leads to, in the rail's order, with their marks: the rail draws them as icons and the phone's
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
  const backgroundTab = useBackgroundWorkTab(background.works, place === "background");
  // A saved recommendation marks 진행 상황 until the person goes there.
  const progressMark = useDotsKeptNotice((state) => state.progressMark);
  useEffect(() => {
    if (place === "progress") clearProgressMark();
  }, [place, progressMark]);
  const items: DotsPlaceItem[] = [
    {
      place: "chat",
      label: t("career.sky.chat", "채팅"),
      Icon: Message01,
      badge: <ChatUnreadDot chatShown={chatShown} />,
    },
    {
      place: "recommended",
      label: t("career.dots.nav.recommended", "추천"),
      Icon: Layers01,
      mark: recommendedCount > 0 ? "new" : undefined,
    },
    {
      place: "progress",
      label: t("career.dots.nav.progress", "진행 상황"),
      Icon: SquareKanban,
      mark: progressMark ? "unread" : undefined,
    },
    // 2026-12-14: the feed is switched off (collection stopped, no way in). Uncomment to bring it back.
    // { place: "feed", label: t("career.feed.title", "피드"), Icon: LayoutDashboard },
    { place: "explore", label: t("career.explore.title", "둘러보기"), Icon: Compass },
    { place: "documents", label: t("career.sky.documents", "자료"), Icon: FolderOpen },
    { place: "me", label: t("career.workspace.my_information", "내 정보"), Icon: UserRound },
  ];
  const backgroundCount = backgroundWorkTabCount(backgroundTab.works);
  const backgroundItem = backgroundTab.present
    ? {
        label: backgroundCount
          ? `${t("career.background.tab", "백그라운드")} ${backgroundCount}`
          : t("career.background.tab", "백그라운드"),
        face: careerBackgroundFace(backgroundTab.works),
        mark: backgroundTab.works.some((work) => work.needsYou) ? ("unread" as const) : undefined,
      }
    : null;
  return { items, background: backgroundItem };
}

/** The person's avatar with settings, help and sign-out: the rail's foot, and the foot of the phone's drawer. */
export function DotsProfileMenu({ collapsed }: { collapsed: boolean }) {
  const { onLogout, onOpenSettings } = useCareerSidebarContext();
  const { talentProfile, user } = useCareerProfileContext();
  const [inquiryOpen, setInquiryOpen] = useState(false);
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
    <>
      <div className="career-dots-rail-profile" data-collapsed={collapsed || undefined}>
        <CareerProfileMenu
          profileImageUrl={profileImageUrl}
          profileName={profileName}
          profileEmail={profileEmail}
          onLogout={onLogout}
          onSuggestUpdate={() => setInquiryOpen(true)}
          onOpenSettings={onOpenSettings}
          variant="sidebar"
          sidebarCollapsed={collapsed}
        />
      </div>
      {inquiryOpen && (
        <CareerSupportInquiryModal
          onClose={() => setInquiryOpen(false)}
          defaultEmail={profileEmail}
        />
      )}
    </>
  );
}

/**
 * Theme B's left rail, laid out like muse.ai's: icons only, centered in the column's height, 48px round tiles
 * with the selected one filled. The chat comes first and carries a blue dot while a reply is unread; the person's
 * avatar at the bottom opens settings, help and sign-out. Icons move on hover (animate-ui's Hugeicons set).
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
  const { items, background } = useDotsPlaces({ place, chatShown, recommendedCount });
  return (
    <nav className="career-dots-rail" aria-label="Career">
      <div className="career-dots-rail-main">
        {items.map((item) => {
          const button = (
            <RailButton
              key={item.place}
              label={item.label}
              selected={place === item.place}
              mark={item.mark}
              onClick={() => onSelect(item.place)}
            >
              <item.Icon size={ICON_SIZE} />
              {item.badge}
            </RailButton>
          );
          // Where a saved recommendation went is said beside the place it went to.
          return item.place === "progress" ? (
            <DotsKeptNoticeAnchor key={item.place} onOpenProgress={() => onSelect("progress")}>
              {button}
            </DotsKeptNoticeAnchor>
          ) : (
            button
          );
        })}
      </div>
      <div className="career-dots-rail-foot">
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
        <DotsProfileMenu collapsed />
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
  return notice.hasUnread ? (
    <span className="career-dots-rail-dot" data-mark="unread" aria-hidden />
  ) : null;
}

function RailButton({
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
    <Tooltips text={label} side="right">
      <AnimateIcon animateOnHover asChild>
        <BareButton
          type="button"
          aria-label={label}
          aria-current={selected ? "page" : undefined}
          className="career-dots-rail-item"
          onClick={onClick}
        >
          {children}
          {mark ? <span className="career-dots-rail-dot" data-mark={mark} aria-hidden /> : null}
        </BareButton>
      </AnimateIcon>
    </Tooltips>
  );
}

export default React.memo(CareerDotsRail);
