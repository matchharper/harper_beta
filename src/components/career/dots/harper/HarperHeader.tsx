import { useState } from "react";
import { useCareerT } from "@/i18n/useCareerT";
import {
  careerBackgroundFace,
  careerBackgroundWorkOpen,
  type CareerBackgroundWork,
} from "@/lib/career/backgroundWork/types";
import type { CareerSchedule } from "@/lib/career/schedules/server";
import { useCareerScheduleText } from "../../CareerAutomationSettingsSection";
import { useCareerChatActivityContext } from "../../CareerChatPanelContext";
import { CareerDotsAvatar } from "../CareerDotsAvatar";

/**
 * The top of Harper's panel (theme B): the face in the state Harper is in now, the name, and one line saying what
 * it is doing. The line is read from what is true at the moment (work running behind the chat, a reply being
 * written, the next scheduled run); with none of those there is no line.
 */
export function HarperHeader({
  works,
  schedules,
  arrive = false,
  onArrived,
}: {
  works: CareerBackgroundWork[];
  schedules: CareerSchedule[];
  /** Drop the face in from above, as the chat's face leaves upward when the panel opens. */
  arrive?: boolean;
  onArrived?: () => void;
}) {
  const t = useCareerT();
  const text = useCareerScheduleText();
  const { chatPending, assistantTyping } = useCareerChatActivityContext();
  // The next run is the first one after the moment the panel opened.
  const [openedAt] = useState(() => Date.now());
  const running = works.filter(careerBackgroundWorkOpen);
  const replying = chatPending || assistantTyping;
  const workFace = careerBackgroundFace(works);
  const next = schedules
    .flatMap((item) =>
      item.status === "active" && item.next_run_at && Date.parse(item.next_run_at) > openedAt
        ? [{ at: item.next_run_at, timeZone: item.timezone }]
        : []
    )
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at))[0];

  const status = running.some((work) => work.needsYou)
    ? t("career.dots.harper.status.needs_you", "백그라운드 작업이 확인을 기다리고 있어요")
    : running.length
      ? t("career.dots.harper.status.background", "백그라운드 작업 {count}개를 하고 있어요", {
          values: { count: running.length },
        })
      : replying
        ? t("career.dots.harper.status.replying", "답장을 쓰고 있어요")
        : next
          ? t("career.dots.harper.status.next_run", "다음 작업은 {when}에 해요", {
              values: { when: text.formatWhen(next.at, next.timeZone) },
            })
          : null;

  return (
    <header className="career-dots-harper-head">
      <span
        className="career-dots-harper-avatar"
        aria-hidden
        data-arrive={arrive || undefined}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) onArrived?.();
        }}
      >
        <CareerDotsAvatar
          state={workFace !== "idle" ? workFace : replying ? "thinking" : "idle"}
          size={112}
          faceSize={84}
        />
      </span>
      <h1 className="career-dots-harper-name">Harper</h1>
      {status ? (
        <p className="career-dots-harper-status" role="status">
          {status}
        </p>
      ) : null}
    </header>
  );
}
