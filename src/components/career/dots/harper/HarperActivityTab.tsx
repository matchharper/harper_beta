import { useRouter } from "next/router";
import { useCareerActionItems } from "@/hooks/career/useCareerActionItems";
import { getHistoryOpportunityBucket } from "@/hooks/career/careerSessionData";
import { useCareerT } from "@/i18n/useCareerT";
import type { CareerApplicationProgress } from "@/lib/career/applicationProgress/types";
import type { CareerBackgroundWork } from "@/lib/career/backgroundWork/types";
import { getCareerDocumentHref } from "@/lib/career/documentLinks";
import type { HarperActivityItem } from "@/lib/career/harperActivity";
import { CareerActionItemsPanel } from "../../CareerActionItemsPanel";
import {
  useCareerChatActivityContext,
  useOptionalCareerChatPanelContext,
} from "../../CareerChatPanelContext";
import { useCareerSidebarContext } from "../../CareerSidebarContext";
import { useCareerWorkspaceNavigation } from "../../CareerWorkspaceNavigationContext";
import UpcomingAppointments from "../../UpcomingAppointments";
import type { CareerHistoryOpportunity } from "../../types";
import { useHarperClockTime, useHarperDayLabel } from "./harperDays";
import {
  HarperEmpty,
  HarperLoadError,
  HarperMoreButton,
  HarperRow,
  HarperRowsSkeleton,
  HarperSection,
} from "./HarperRows";
import { useHarperActivity } from "./useHarperActivity";

/** How many companies a day's recommendations name before the rest become a count. */
const COMPANIES_NAMED = 3;

const joined = (...parts: (string | null | undefined)[]) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" · ");

/** A page outside Harper is linked only when it is a web address. */
const webAddress = (url: string) => (/^https?:\/\//i.test(url.trim()) ? url.trim() : undefined);

type ActivityRow = {
  emoji: string;
  title: string;
  detail?: string;
  onSelect?: () => void;
  href?: string;
  onOpenLink?: () => void;
};

/**
 * 활동: what waits on the person now (the to-do cards and the coming meetings, as the home screen shows them), then
 * what Harper did, newest first under each day. A row that leads somewhere opens it.
 */
export function HarperActivityTab({
  applications,
  works,
}: {
  applications: CareerApplicationProgress[];
  works: CareerBackgroundWork[];
}) {
  const t = useCareerT();
  const router = useRouter();
  const navigation = useCareerWorkspaceNavigation();
  const dayLabel = useHarperDayLabel();
  const clock = useHarperClockTime();
  const activity = useHarperActivity({ applications, works });

  const openOpportunity = (
    match: (item: CareerHistoryOpportunity) => boolean,
    roleId: string | null,
    listWhenUnknown: "new" | "saved"
  ) => {
    const found = activity.opportunities.find(match);
    const id = found?.roleId ?? roleId;
    navigation?.navigate("history", {
      historyTarget: {
        historyTab: found ? getHistoryOpportunityBucket(found) : listWhenUnknown,
        ...(id ? { roleId: id } : {}),
      },
    });
  };

  const row = (item: HarperActivityItem): ActivityRow => {
    switch (item.kind) {
      case "recommended": {
        const named = item.companies.slice(0, COMPANIES_NAMED).join(", ");
        const rest = item.companies.length - COMPANIES_NAMED;
        const one = item.opportunity;
        return {
          emoji: "🔭",
          title: t("career.dots.harper.activity.recommended", "기회 {count}개를 추천했어요", {
            values: { count: item.count },
          }),
          detail: one
            ? joined(one.companyName, one.title)
            : rest > 0
              ? t("career.dots.harper.activity.companies_more", "{companies} 외 {count}곳", {
                  values: { companies: named, count: rest },
                })
              : named,
          onSelect: one
            ? () => openOpportunity((found) => found.id === one.opportunityId, one.roleId, "new")
            : () => navigation?.navigate("history", { historyTarget: { historyTab: "new" } }),
        };
      }
      case "application_prepared":
      case "application_submitted": {
        // An application is kept under its role, or under its opportunity when it has no role.
        const { applicationId } = item;
        const byRole = item.applicationKind === "role";
        return {
          emoji: item.kind === "application_submitted" ? "📨" : "📝",
          title:
            item.kind === "application_submitted"
              ? t("career.dots.harper.activity.application_submitted", "지원서를 냈어요")
              : t("career.dots.harper.activity.application_prepared", "지원서를 준비했어요"),
          detail: joined(item.companyName, item.title),
          onSelect: () =>
            openOpportunity(
              (found) => (byRole ? found.roleId : found.id) === applicationId,
              byRole ? applicationId : null,
              "saved"
            ),
        };
      }
      case "connection_requested":
      case "connected":
      case "message_relayed": {
        const { opportunityId, roleId } = item;
        return {
          emoji: item.kind === "connected" ? "🎉" : item.kind === "message_relayed" ? "💬" : "🤝",
          title:
            item.kind === "connected"
              ? t("career.dots.harper.activity.connected", "회사와 연결됐어요")
              : item.kind === "message_relayed"
                ? t("career.dots.harper.activity.message_relayed", "회사에 메시지를 전했어요")
                : t("career.dots.harper.activity.connection_requested", "회사에 연결을 요청했어요"),
          detail: joined(item.companyName, item.title),
          onSelect: () => openOpportunity((found) => found.id === opportunityId, roleId, "saved"),
        };
      }
      case "todo_suggested":
        return {
          emoji: "📌",
          title: t("career.dots.harper.activity.todo_suggested", "할 일을 제안했어요"),
          detail: item.title,
        };
      case "content_suggested": {
        const { suggestionId } = item;
        return {
          emoji: item.contentKind === "event" ? "🎫" : item.contentKind === "signup" ? "📋" : "📰",
          title:
            item.contentKind === "event"
              ? t("career.dots.harper.activity.event_found", "가 볼 만한 행사를 찾았어요")
              : item.contentKind === "signup"
                ? t("career.dots.harper.activity.signup_found", "신청해 볼 만한 것을 찾았어요")
                : t("career.dots.harper.activity.reading_found", "읽어 볼 만한 글을 찾았어요"),
          detail: item.title,
          href: webAddress(item.url),
          onOpenLink: () => activity.markContentOpened(suggestionId),
        };
      }
      case "document_written": {
        const { documentId } = item;
        return {
          emoji: "📄",
          title:
            item.documentKind === "resume"
              ? t("career.dots.harper.activity.resume_written", "이력서를 썼어요")
              : t("career.dots.harper.activity.document_written", "문서를 썼어요"),
          detail: item.fileName,
          onSelect: () => void router.push(getCareerDocumentHref(documentId)),
        };
      }
      case "background_finished":
        return {
          emoji: "✅",
          title: t("career.dots.harper.activity.background_finished", "백그라운드 작업을 마쳤어요"),
          detail: item.title,
          onSelect: () => navigation?.navigate("background"),
        };
    }
  };

  return (
    <>
      <HarperNow />
      {activity.error ? <HarperLoadError message={activity.error} onRetry={activity.retry} /> : null}
      {activity.loading ? (
        <HarperRowsSkeleton label={t("career.dots.harper.activity.loading", "활동을 불러오고 있어요")} />
      ) : activity.days.length ? (
        activity.days.map(({ day, items }) => (
          <HarperSection key={day} title={<time dateTime={day}>{dayLabel(day)}</time>}>
            {items.map((item) => {
              const { onSelect, ...shown } = row(item);
              return (
                <HarperRow
                  key={item.id}
                  {...shown}
                  detailLines={2}
                  aside={clock(item.at)}
                  dateTime={item.at}
                  onSelect={navigation ? onSelect : undefined}
                />
              );
            })}
          </HarperSection>
        ))
      ) : activity.error ? null : (
        <HarperEmpty>{t("career.dots.harper.activity.empty", "아직 한 일이 없어요")}</HarperEmpty>
      )}
      {!activity.loading && activity.more.available ? (
        <HarperMoreButton loading={activity.more.loading} onClick={activity.more.load} />
      ) : null}
    </>
  );
}

/** What waits on the person: the same to-do cards and coming meetings the home screen shows. */
function HarperNow() {
  const t = useCareerT();
  const navigation = useCareerWorkspaceNavigation();
  const chat = useOptionalCareerChatPanelContext();
  const { isOnboardingDone, stage } = useCareerSidebarContext();
  const { tasksOverride } = useCareerChatActivityContext();
  const actions = useCareerActionItems();
  // Both are read only once onboarding is done, as on the home screen.
  if (!navigation || !(isOnboardingDone || stage === "completed")) return null;
  const count = actions.data?.length ?? 0;
  return (
    <div className="career-dots-harper-now">
      {actions.isPending || actions.isError || count > 0 ? (
        <section className="career-dots-harper-section">
          <h2 className="career-dots-harper-heading">
            {t("career.sky.followups", "지금 할 일")}
            {count > 0 ? <span className="career-dots-count">{count}</span> : null}
          </h2>
          <CareerActionItemsPanel onOpenChatAction={navigation.openChatAction} />
        </section>
      ) : null}
      <div className="career-appointments">
        <UpcomingAppointments
          enabled={tasksOverride === undefined || Boolean(tasksOverride.appointments?.length)}
          previewSchedules={tasksOverride?.appointments}
          onOpenRole={chat?.onOpenHistoryOpportunity}
        />
      </div>
    </div>
  );
}
