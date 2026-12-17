import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import {
  careerBackgroundFace,
  careerBackgroundWorkOpen,
  type CareerBackgroundWork,
} from "@/lib/career/backgroundWork/types";
import { useCareerChatActivityContext } from "../../CareerChatPanelContext";
import { CareerDotsAvatar } from "../CareerDotsAvatar";

/** The face's circle at the top of Harper's panel: 96px, white with a hairline edge, the face 60px inside it. */
export const DOTS_HARPER_AVATAR_CLASS =
  "grid size-20 place-items-center rounded-full border border-dots-border bg-white shadow-dots-1";
const HARPER_AVATAR_SIZE = 96;
const HARPER_FACE_SIZE = 60;

/**
 * The top of Harper's panel (theme B): the face in the state Harper is in now, the name, and one line saying what
 * it is doing right now (work running behind the chat, a reply being written); otherwise no line. When the next
 * scheduled run comes is in the 예약된 작업 tab, not here.
 */
export function HarperHeader({
  works,
  arrive = false,
  onArrived,
}: {
  works: CareerBackgroundWork[];
  /** Drop the face in from above, as the chat's face leaves upward when the panel opens. */
  arrive?: boolean;
  onArrived?: () => void;
}) {
  const t = useCareerT();
  const { chatPending, assistantTyping } = useCareerChatActivityContext();
  const running = works.filter(careerBackgroundWorkOpen);
  const replying = chatPending || assistantTyping;
  const workFace = careerBackgroundFace(works);

  const status = running.some((work) => work.needsYou)
    ? t("career.dots.harper.status.needs_you", "백그라운드 작업이 확인을 기다리고 있어요")
    : running.length
      ? t("career.dots.harper.status.background", "백그라운드 작업 {count}개를 하고 있어요", {
          values: { count: running.length },
        })
      : replying
        ? t("career.dots.harper.status.replying", "답장을 쓰고 있어요")
        : null;

  return (
    // No space above: the panel's bar (back and close, 48px) is the only gap over the face.
    <header className="flex flex-col items-center pb-6 text-center">
      <span
        // On a desktop the face drops in from above as the chat's face leaves upward (animate-dots-face-drop).
        className={cn(DOTS_HARPER_AVATAR_CLASS, "md:data-arrive:animate-dots-face-drop motion-reduce:animate-none")}
        aria-hidden
        data-arrive={arrive || undefined}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) onArrived?.();
        }}
      >
        <CareerDotsAvatar
          state={workFace !== "idle" ? workFace : replying ? "thinking" : "idle"}
          size={HARPER_AVATAR_SIZE}
          faceSize={HARPER_FACE_SIZE}
        />
      </span>
      <h1 className="mt-3 text-[22px] leading-7 font-bold text-dots-ink">Harper</h1>
      {status ? (
        <p className="mt-1 text-[15px] leading-[22px] [overflow-wrap:anywhere] text-dots-secondary" role="status">
          {status}
        </p>
      ) : null}
    </header>
  );
}
