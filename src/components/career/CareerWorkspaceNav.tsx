import { Home, Settings } from "lucide-react";
import React, { useState } from "react";
import Image from "next/image";
import {
  useCareerProfileContext,
  useCareerSidebarContext,
} from "./CareerSidebarContext";
import CareerProfileMenu from "./CareerProfileMenu";
import CareerSupportInquiryModal from "./CareerSupportInquiryModal";
import { MuteButton } from "@/components/ui/button";
import { GLASS_CONTROL_SURFACE_CLASS_NAME } from "@/components/ui/glass-control-surface";
import { TabBoxes, type TabBoxItem } from "@/components/ui/tab-boxes";
import { Tooltips } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useCareerT } from "@/i18n/useCareerT";
import {
  CareerBackgroundWorkTabLabel,
  backgroundWorkTabCount,
  useBackgroundWorkTab,
  useCareerBackgroundWorks,
} from "./backgroundWork/CareerBackgroundWork";
import {
  getAuthenticatedUserProfileImageUrl,
  getCareerMenuProfileImageUrl,
} from "./profileAvatar";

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
  value === "me";

export const getCareerWorkspaceHref = (tab: CareerWorkspaceTab) =>
  tab === "home" ? "/career" : `/career/${tab}`;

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

export type CareerDesktopNavTab = "tasks" | "history" | "profile" | "brief";

export function CareerNewOpportunityIcon({
  className,
}: {
  className?: string;
}) {
  return (
    <Image
      alt=""
      className={cn("size-5", className)}
      height={20}
      src="/svgs/loader.svg"
      width={20}
    />
  );
}

export const getCareerDesktopNavLabels = (
  t: ReturnType<typeof useCareerT>
): Record<CareerDesktopNavTab, string> => ({
  tasks: t("career.tasks.title", "할 일"),
  history: t("career.workspace.opportunities", "기회"),
  profile: t("career.workspace.my_information", "내 정보"),
  brief: t(
    "career.profile.career_profile_workspace.search_brief_tab",
    "원하는 조건"
  ),
});

type TopTab = "home" | "chat" | "history" | "background";

const CareerWorkspaceNav = ({
  activeTab,
  isMobile = false,
  opportunityCount,
  homeCount = 0,
  onChangeTab,
}: {
  activeTab: CareerWorkspaceTab;
  isMobile?: boolean;
  opportunityCount: number;
  /** New "볼 만한 것" items, shown on the mobile home tab. */
  homeCount?: number;
  onChangeTab: (tab: CareerWorkspaceTab) => void;
}) => {
  const t = useCareerT();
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
  // Work Harper runs in the background joins the tabs while it runs, and stays while its page is open.
  const background = useCareerBackgroundWorks();
  const backgroundTab = useBackgroundWorkTab(background.works, activeTab === "background");
  const selected: TopTab =
    activeTab === "history"
      ? "history"
      : activeTab === "background" && backgroundTab.present
        ? "background"
        : isMobile && (activeTab === "home" || activeTab === "tasks")
          ? "home"
          : "chat";
  const backgroundCount = backgroundWorkTabCount(backgroundTab.works);
  const items: TabBoxItem<TopTab>[] = [
    ...(isMobile
      ? [
          {
            value: "home" as const,
            label: t("career.sky.home", "홈"),
            countLabel:
              homeCount > 0 ? (
                <span className="career-nav-count">{homeCount}</span>
              ) : undefined,
          },
        ]
      : []),
    { value: "chat", label: t("career.sky.chat", "채팅") },
    {
      value: "history",
      label: t("career.workspace.opportunities", "기회"),
      countLabel:
        opportunityCount > 0 ? (
          <span className="career-nav-count">{opportunityCount}</span>
        ) : undefined,
    },
    ...(backgroundTab.present
      ? [{
          value: "background" as const,
          label: (
            <CareerBackgroundWorkTabLabel
              works={backgroundTab.works}
              variant={isMobile ? "mobile" : "desktop"}
              selected={selected === "background"}
              leaving={backgroundTab.leaving}
            />
          ),
          countLabel: backgroundCount ? <span className="career-nav-count">{backgroundCount}</span> : undefined,
        }]
      : []),
  ];
  return (
    <>
      <header className="career-topbar">
        <div className="career-topbar-home">
          {isMobile ? null : (
            <Tooltips text={t("career.sky.home", "홈")}>
              <MuteButton
                className="size-(--career-topbar-control-height)"
                variant="glass"
                aria-label={t("career.sky.home", "홈")}
                onClick={() => onChangeTab("home")}
              >
                <Home className="size-[18px]" strokeWidth={1.6} />
              </MuteButton>
            </Tooltips>
          )}
        </div>
        <TabBoxes<TopTab>
          animateSelection
          aria-label="Career"
          className={cn("career-top-tabs", GLASS_CONTROL_SURFACE_CLASS_NAME)}
          itemClassName="max-md:min-w-(--career-top-tab-height)"
          variant="neutral"
          size="lg"
          activeValue={selected}
          items={items}
          onValueChange={onChangeTab}
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
              return;
            const index = items.findIndex((item) => item.value === selected);
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? items.length - 1
                  : (index +
                      (event.key === "ArrowRight" ? 1 : -1) +
                      items.length) %
                    items.length;
            event.preventDefault();
            onChangeTab(items[next].value);
            event.currentTarget
              .querySelectorAll<HTMLButtonElement>('[role="tab"]')
              [next]?.focus();
          }}
        />
        <div className="career-topbar-actions">
          {!isMobile && (
            <Tooltips text={t("career.common.career.1338q8i", "설정")}>
              <MuteButton
                className="size-(--career-topbar-control-height)"
                variant="glass"
                aria-label={t("career.common.career.1338q8i", "설정")}
                onClick={onOpenSettings}
              >
                <Settings aria-hidden className="size-[18px]" strokeWidth={1.6} />
              </MuteButton>
            </Tooltips>
          )}
          <CareerProfileMenu
            profileImageUrl={profileImageUrl}
            profileName={profileName}
            profileEmail={profileEmail}
            onLogout={onLogout}
            onSuggestUpdate={() => setInquiryOpen(true)}
            onNavigate={onChangeTab}
            onOpenProfile={isMobile ? () => onChangeTab("me") : undefined}
          />
        </div>
      </header>
      {inquiryOpen && (
        <CareerSupportInquiryModal
          onClose={() => setInquiryOpen(false)}
          defaultEmail={profileEmail}
        />
      )}
    </>
  );
};
export default React.memo(CareerWorkspaceNav);
