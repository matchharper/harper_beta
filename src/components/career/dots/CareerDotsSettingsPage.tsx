import Image from "next/image";
import type { ReactNode } from "react";
import { BareButton } from "@/components/ui/button";
import { GroupedListLookContext } from "@/components/ui/grouped-list";
import { ArrowRight01 } from "@/components/animate-ui/icons/hugeicons/arrow-right-01";
import { CircleQuestionMark } from "@/components/animate-ui/icons/hugeicons/circle-question-mark";
import { Info } from "@/components/animate-ui/icons/hugeicons/info";
import { Notebook } from "@/components/animate-ui/icons/hugeicons/notebook";
import { SquareArrowOutUpRight } from "@/components/animate-ui/icons/hugeicons/square-arrow-out-up-right";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { openCustomCrispWidget } from "@/lib/feedback/customCrispEvents";
import { cn } from "@/lib/utils";
import { AccountSection, useCareerSettingsAccount } from "../CareerSettingsModal";
import CareerOpportunitySettingsSection from "../settings/CareerOpportunitySettingsSection";
import { ConnectionMatching } from "../connections/ConnectionMatching";
import { useCareerConnections } from "@/hooks/career/useCareerConnections";
import { DotsIcon, type DotsIconSource } from "./DotsIcon";

/**
 * The settings, as a page in the right column (the avatar at the foot of the rail opens it): every setting, laid
 * out as white cards on the page, each group under a quiet name, the way Pickle's My Pickle is.
 */
const LOOK = {
  /** A group: a white card with rounded corners on the page's grey, no edge, lines between its rows. */
  list: "rounded-[20px] bg-white px-4 divide-dots-border",
  row: "min-h-[52px] gap-4 py-3.5 text-[16px] leading-6 font-dots-medium text-dots-ink",
  description: "text-[14px] leading-5 font-dots-body text-dots-secondary",
};

export function CareerDotsSettingsPage() {
  const t = useCareerT();
  const { account, onLogout, onUpdateAccountProfile } = useCareerSettingsAccount();
  const logCareerEvent = useCareerLogEvent();
  const { data: connections } = useCareerConnections();
  return (
    <GroupedListLookContext.Provider value={LOOK}>
      <div className="grid gap-7 pb-16">
        <Group title={t("career.settings.career_settings_modal.0tdjt8e", "기회 설정")}>
          <CareerOpportunitySettingsSection />
        </Group>
        {connections ? (
          <Group title={t("career.connections.matching.title", "다른 분의 부탁")}>
            <ConnectionMatching matching={connections.matching} />
          </Group>
        ) : null}
        <Group title={t("career.settings.help", "도움")}>
          <div className={cn("min-w-0", LOOK.list)}>
            <LinkRow
              Icon={CircleQuestionMark}
              label={t("career.profile.career_profile_menu.1vjbdm5", "문의하기")}
              onClick={() => {
                logCareerEvent("click_profile_menu_support");
                openCustomCrispWidget();
              }}
            />
            <LinkRow
              Icon={Notebook}
              label={t("career.common.career.14ybad0", "업데이트 노트")}
              href="/update-notes"
              onClick={() => logCareerEvent("click_profile_menu_update_notes")}
            />
            <LinkRow
              icon={<Image src="/images/logos/linkedin.svg" alt="" width={20} height={20} className="size-5" />}
              label="LinkedIn"
              href="https://www.linkedin.com/company/matchharper/"
              onClick={() => logCareerEvent("click_profile_menu_about_linkedin")}
            />
            <LinkRow
              Icon={Info}
              label="About us"
              href="https://matchharper.com/about"
              onClick={() => logCareerEvent("click_profile_menu_about_about_us")}
            />
          </div>
        </Group>
        <Group title={t("career.settings.career_settings_modal.1lbfn2i", "계정")}>
          <AccountSection
            email={account.email}
            name={account.name}
            onLogout={onLogout}
            onProfileSaved={onUpdateAccountProfile}
            userId={account.userId}
          />
        </Group>
      </div>
    </GroupedListLookContext.Provider>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2.5 px-4 text-[15px] leading-5 font-semibold text-dots-secondary">{title}</h2>
      {children}
    </section>
  );
}

/**
 * A row that leads somewhere: an icon, the name, and where it goes at the right (→ in place, ↗ to another site).
 * The line between rows starts at the name, past the icon.
 */
function LinkRow({
  Icon,
  icon,
  label,
  href,
  onClick,
}: {
  Icon?: DotsIconSource;
  icon?: ReactNode;
  label: string;
  href?: string;
  onClick: () => void;
}) {
  const body = (
    <>
      <span className="grid size-5 flex-none place-items-center">
        {icon ?? (Icon ? <DotsIcon icon={Icon} variant="control" tone="icon" /> : null)}
      </span>
      <span className="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 border-dots-border py-3.5 [:not(:first-child)>&]:border-t">
        <span className="min-w-0 flex-1 truncate text-[16px] leading-6 font-dots-medium text-dots-ink">{label}</span>
        <DotsIcon icon={href ? SquareArrowOutUpRight : ArrowRight01} variant="inline" tone="faint" />
      </span>
    </>
  );
  const className = "-mx-4 flex w-[calc(100%+2rem)] items-center gap-4 px-4 text-left transition-colors hover:bg-black/2 active:bg-black/4 first:rounded-t-[20px] last:rounded-b-[20px]";
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className={className} onClick={onClick}>
      {body}
    </a>
  ) : (
    <BareButton type="button" className={className} onClick={onClick}>
      {body}
    </BareButton>
  );
}
