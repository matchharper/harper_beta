import {
  BriefcaseBusiness,
  Building2,
  FileText,
  ListChecks,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
import React, { useState, type ReactNode } from "react";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import {
  useCareerProfileContext,
  useCareerSidebarContext,
} from "../CareerSidebarContext";
import CareerProfileMenu from "../CareerProfileMenu";
import CareerSupportInquiryModal from "../CareerSupportInquiryModal";
import type { CareerWorkspaceTab } from "../CareerWorkspaceNav";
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

type RailItem = {
  key: string;
  tab: CareerWorkspaceTab;
  label: string;
  icon: ReactNode;
  selected: boolean;
  /** Something new waits on this page. Dots marks it with a small dot, not a number. */
  marked?: boolean;
};

/**
 * Theme B's left rail. Dots keeps its pages in a 68px column on the left (selected page on #f3f3f3), the person
 * at the bottom, and the chat in the middle; Harper's face takes the top spot that Dots gives to its home.
 */
function CareerDotsRail({
  activeTab,
  opportunityCount,
  onChangeTab,
}: {
  activeTab: CareerWorkspaceTab;
  opportunityCount: number;
  onChangeTab: (tab: CareerWorkspaceTab) => void;
}) {
  const t = useCareerT();
  const { onLogout, onOpenSettings } = useCareerSidebarContext();
  const { talentProfile, user } = useCareerProfileContext();
  const [inquiryOpen, setInquiryOpen] = useState(false);
  const background = useCareerBackgroundWorks();
  const backgroundTab = useBackgroundWorkTab(
    background.works,
    activeTab === "background"
  );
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
  const conversation =
    activeTab === "home" || activeTab === "tasks" || activeTab === "chat";
  const items: RailItem[] = [
    {
      key: "history",
      tab: "history",
      label: t("career.workspace.opportunities", "기회"),
      icon: <BriefcaseBusiness />,
      selected: activeTab === "history",
      marked: opportunityCount > 0,
    },
    {
      key: "work",
      tab: "work",
      label: t("career.work.title", "작업"),
      icon: <ListChecks />,
      selected: activeTab === "work",
    },
    {
      key: "documents",
      tab: "documents",
      label: t("career.sky.documents", "자료"),
      icon: <FileText />,
      selected: activeTab === "documents" || activeTab === "profile",
    },
    {
      key: "watchlist",
      tab: "watchlist",
      label: t("career.sky.companies", "관심 회사"),
      icon: <Building2 />,
      selected: activeTab === "watchlist",
    },
    {
      key: "brief",
      tab: "brief",
      label: t(
        "career.profile.career_profile_workspace.search_brief_tab",
        "원하는 조건"
      ),
      icon: <SlidersHorizontal />,
      selected: activeTab === "brief",
    },
  ];
  const backgroundCount = backgroundWorkTabCount(backgroundTab.works);

  return (
    <>
      <nav className="career-dots-rail" aria-label="Career">
        <RailButton
          label={t("career.sky.chat", "채팅")}
          selected={conversation}
          onClick={() => onChangeTab("home")}
        >
          <HarperFace state="idle" size={24} compact />
        </RailButton>
        {items.map((item) => (
          <RailButton
            key={item.key}
            label={item.label}
            selected={item.selected}
            marked={item.marked}
            onClick={() => onChangeTab(item.tab)}
          >
            {item.icon}
          </RailButton>
        ))}
        {backgroundTab.present ? (
          <RailButton
            label={
              backgroundCount
                ? `${t("career.background.tab", "백그라운드")} ${backgroundCount}`
                : t("career.background.tab", "백그라운드")
            }
            selected={activeTab === "background"}
            marked={backgroundTab.works.some((work) => work.needsYou)}
            onClick={() => onChangeTab("background")}
          >
            <HarperFace
              state={careerBackgroundFace(backgroundTab.works)}
              size={22}
              compact
            />
          </RailButton>
        ) : null}
        <span className="flex-1" aria-hidden />
        <RailButton
          label={t("career.common.career.1338q8i", "설정")}
          selected={false}
          onClick={onOpenSettings}
        >
          <Settings />
        </RailButton>
        <div className="career-dots-rail-profile">
          <CareerProfileMenu
            profileImageUrl={profileImageUrl}
            profileName={profileName}
            profileEmail={profileEmail}
            onLogout={onLogout}
            onSuggestUpdate={() => setInquiryOpen(true)}
            onNavigate={onChangeTab}
            variant="sidebar"
            sidebarCollapsed
          />
        </div>
      </nav>
      {inquiryOpen && (
        <CareerSupportInquiryModal
          onClose={() => setInquiryOpen(false)}
          defaultEmail={profileEmail}
        />
      )}
    </>
  );
}

function RailButton({
  label,
  selected,
  marked,
  onClick,
  children,
}: {
  label: string;
  selected: boolean;
  marked?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltips text={label} side="right">
      <BareButton
        type="button"
        aria-label={label}
        aria-current={selected ? "page" : undefined}
        className={cn("career-dots-rail-item")}
        onClick={onClick}
      >
        {children}
        {marked ? <span className="career-dots-rail-dot" aria-hidden /> : null}
      </BareButton>
    </Tooltips>
  );
}

export default React.memo(CareerDotsRail);
