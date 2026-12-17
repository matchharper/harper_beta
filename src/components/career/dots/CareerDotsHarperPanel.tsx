import { useRef, useState } from "react";
import { useRouter } from "next/router";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Clock01 } from "@/components/animate-ui/icons/hugeicons/clock-01";
import { useCareerOpenForms } from "@/hooks/career/useCareerOpenForms";
import { useCareerScheduleDetail } from "@/hooks/career/useCareerWork";
import { useCareerT } from "@/i18n/useCareerT";
import type { CareerApplicationProgress } from "@/lib/career/applicationProgress/types";
import type { CareerBackgroundWork } from "@/lib/career/backgroundWork/types";
import {
  CareerScheduleDetail,
  WorkBackButton,
  useCareerSchedules,
} from "../CareerAutomationSettingsSection";
import { useCareerConversationId } from "../CareerChatPanelContext";
import { CareerJournalDetail, useCareerJournal } from "../CareerWorkSection";
import { careerPanelScroller } from "../careerPanelScroller";
import { DotsSegment } from "./CareerDotsControls";
import { CareerPageBack } from "./CareerDotsPanelChrome";
import { HarperActivityTab } from "./harper/HarperActivityTab";
import { HarperHeader } from "./harper/HarperHeader";
import { HarperNotesTab } from "./harper/HarperNotesTab";
import { HarperEmpty, HarperRowsSkeleton } from "./harper/HarperRows";
import { HarperScheduledTab } from "./harper/HarperScheduledTab";
import { dotsRise } from "./motion";
import { Activity01 } from "@/components/animate-ui/icons/hugeicons/activity-01";
import { Archive } from "@/components/animate-ui/icons/hugeicons/archive";
import { DotsIcon } from "./DotsIcon";

const HARPER_TABS = ["scheduled", "activity", "notes"] as const;
type HarperTab = (typeof HARPER_TABS)[number];

/** The panel is named after Harper, so the way back to it is too. */
const PANEL_NAME = "Harper";
const NO_APPLICATIONS: CareerApplicationProgress[] = [];
const NO_WORKS: CareerBackgroundWork[] = [];

/**
 * Harper's own panel in theme B, opened from Harper's face at the top of the chat: who it is and what it is doing
 * now, then three tabs. 예약된 작업 is what it will do, 활동 is what it did for the person (with what waits on them
 * first), 정리한 작업 is what it wrote down about each day's work. The tab and an opened schedule or entry live in
 * the URL (`harperTab`, `workItem`), so back closes an opened item and a reload keeps the place.
 */
export function CareerDotsHarperPanel() {
  const t = useCareerT();
  const router = useRouter();
  // Not the whole chat context, which changes with every streamed word.
  const conversationId = useCareerConversationId();
  const schedules = useCareerSchedules();
  const journal = useCareerJournal();
  const work = useCareerOpenForms(conversationId);
  const root = useRef<HTMLDivElement>(null);
  // The face drops in once when the panel opens, not again when an opened item goes back to the tabs.
  const [faceArrives, setFaceArrives] = useState(true);

  const tab: HarperTab =
    HARPER_TABS.find((value) => value === router.query.harperTab) ?? "activity";
  const itemId =
    typeof router.query.workItem === "string" ? router.query.workItem : null;
  const schedule = itemId
    ? schedules.schedules.find((item) => item.id === itemId)
    : undefined;
  const entry =
    itemId && !schedule
      ? journal.entries.find((item) => item.id === itemId)
      : undefined;
  const detail = useCareerScheduleDetail(schedule?.id ?? null);
  const works = work.data?.background ?? NO_WORKS;
  const applications = work.data?.applications ?? NO_APPLICATIONS;

  const setQuery = (
    patch: Record<string, string | null>,
    mode: "push" | "replace"
  ) => {
    const query = { ...router.query };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete query[key];
      else query[key] = value;
    }
    void router[mode]({ pathname: router.pathname, query }, undefined, {
      shallow: true,
      scroll: false,
    });
  };
  const open = (id: string) => {
    setQuery({ workItem: id }, "push");
    careerPanelScroller(root.current)?.scrollTo({ top: 0 });
  };
  // The panel bar goes back a step when there is one; this closes an item the page was opened on directly.
  const close = () => setQuery({ workItem: null }, "replace");

  if (itemId)
    return (
      <MotionConfig reducedMotion="user">
        <div ref={root} className="text-dots-ink">
          <motion.div
            key={itemId}
            variants={dotsRise}
            initial="initial"
            animate="animate"
          >
            {schedule ? (
              <CareerScheduleDetail
                schedule={schedule}
                requestText={
                  detail.data?.last_change?.source_message_text?.trim() || null
                }
                requestAt={
                  detail.data?.last_change?.source_message_created_at ?? null
                }
                busy={schedules.busy === schedule.id}
                backLabel={PANEL_NAME}
                onBack={close}
                onAction={(item, action) => void schedules.act(item, action)}
              />
            ) : entry ? (
              <CareerJournalDetail
                entry={entry}
                backLabel={PANEL_NAME}
                onBack={close}
              />
            ) : (
              <>
                <CareerPageBack label={PANEL_NAME} onBack={close}>
                  <WorkBackButton label={PANEL_NAME} onClick={close} />
                </CareerPageBack>
                {schedules.loading || journal.loading ? (
                  <HarperRowsSkeleton
                    label={t("career.automation.loading", "불러오는 중…")}
                  />
                ) : (
                  <HarperEmpty>
                    {t("career.work.not_found", "이 작업을 찾을 수 없어요.")}
                  </HarperEmpty>
                )}
              </>
            )}
          </motion.div>
        </div>
      </MotionConfig>
    );

  return (
    <MotionConfig reducedMotion="user">
      <div ref={root} className="text-dots-ink">
        <HarperHeader
          works={works}
          arrive={faceArrives}
          onArrived={() => setFaceArrives(false)}
        />
        <DotsSegment<HarperTab>
          fill
          label={PANEL_NAME}
          value={tab}
          iconOnly
          items={[
            {
              value: "scheduled",
              icon: <DotsIcon icon={Clock01} variant="tab" />,
              label: t("career.automation.schedules", "예약된 작업"),
            },
            {
              value: "activity",
              icon: <DotsIcon icon={Activity01} variant="tab" />,
              label: t("career.dots.harper.tab.activity", "활동"),
            },
            {
              value: "notes",
              icon: <DotsIcon icon={Archive} variant="tab" />,
              label: t("career.dots.harper.tab.notes", "정리한 작업"),
            },
          ]}
          onChange={(next) => {
            if (next !== tab)
              setQuery(
                { harperTab: next === "activity" ? null : next },
                "replace"
              );
          }}
        />
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={tab}
            role="tabpanel"
            className="mt-7"
            variants={dotsRise}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {tab === "scheduled" ? (
              <HarperScheduledTab
                state={schedules}
                onOpen={(item) => open(item.id)}
              />
            ) : tab === "notes" ? (
              <HarperNotesTab
                journal={journal}
                onOpen={(item) => open(item.id)}
              />
            ) : (
              <HarperActivityTab applications={applications} works={works} />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
