import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { Check } from "@/components/animate-ui/icons/hugeicons/check";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import type {
  CareerApplicationProgress,
  CareerApplicationStep,
  CareerApplicationSubStep,
} from "@/lib/career/applicationProgress/types";
import { statusLine } from "../../../chat/CareerApplicationProgressPanel";
import { cn } from "@/lib/utils";
import { DotsIcon } from "../../DotsIcon";
import { dotsText } from "../../DotsText";

type CareerT = ReturnType<typeof useCareerT>;

/** A step: its mark, then its name and line; a thin rule joins each mark to the next. `data-tone` is a StepTone. */
const STEP = cn(
  "group/step relative grid grid-cols-[24px_minmax(0,1fr)] gap-3 pb-4 last:pb-0",
  "not-last:before:absolute not-last:before:top-7 not-last:before:bottom-1 not-last:before:left-[11.5px]",
  "not-last:before:w-px not-last:before:bg-dots-border"
);
const STEP_MARK = cn(
  "grid size-6 place-items-center rounded-full bg-dots-fill text-dots-2xs leading-none font-dots-medium tabular-nums text-dots-secondary",
  "group-data-[tone=done]/step:bg-dots-ink group-data-[tone=done]/step:text-white",
  "group-data-[tone=working]/step:bg-dots-blue group-data-[tone=working]/step:text-white",
  "group-data-[tone=working]/step:motion-safe:animate-dots-pulse",
  "group-data-[tone=you]/step:bg-dots-attention group-data-[tone=you]/step:text-white",
  "group-data-[tone=failed]/step:bg-critical/12 group-data-[tone=failed]/step:text-critical",
  "group-data-[tone=skipped]/step:bg-transparent group-data-[tone=skipped]/step:inset-ring group-data-[tone=skipped]/step:inset-ring-dots-border-heavy"
);
// The name's 22px line sits in the mark's 24px with a pixel above and below.
const STEP_TITLE = dotsText(
  "item",
  cn(
    "flex flex-wrap items-baseline gap-x-2 py-px",
    "group-data-[tone=todo]/step:text-dots-secondary group-data-[tone=skipped]/step:text-dots-secondary"
  )
);
const STEP_STATE = dotsText(
  "overline",
  "group-data-[tone=you]/step:text-dots-attention group-data-[tone=failed]/step:text-critical"
);
/** you: waits on the person. working: Harper is on it, or between two steps. */
type StepTone = "done" | "skipped" | "failed" | "you" | "working" | "todo";

function stepLabel(step: CareerApplicationStep, t: CareerT) {
  if (step.key === "fill") return t("career.dots.detail.steps.fill", "지원서 준비");
  if (step.key === "confirm") return t("career.dots.detail.steps.confirm", "내 확인");
  return t("career.dots.detail.steps.submit", "제출");
}

function subStepLabel(sub: CareerApplicationSubStep, t: CareerT) {
  const site = sub.site ?? t("career.dots.detail.steps.site", "채용 사이트");
  switch (sub.key) {
    case "login":
      return t("career.dots.detail.steps.login", "{site} 로그인", { values: { site } });
    case "verification_code":
      return t("career.dots.detail.steps.verification_code", "메일 인증 코드");
    case "email_link":
      return t("career.dots.detail.steps.email_link", "메일 인증 링크");
    case "new_question":
      return t("career.dots.detail.steps.new_question", "새 질문");
    case "retry":
      return t("career.dots.detail.steps.retry", "다시 시도");
  }
}

function toneWord(tone: StepTone, t: CareerT) {
  switch (tone) {
    case "done":
      return t("career.dots.detail.steps.done", "완료");
    case "skipped":
      return t("career.dots.detail.steps.skipped", "건너뜀");
    case "failed":
      return t("career.dots.detail.steps.stopped", "멈춤");
    case "you":
      return t("career.dots.detail.steps.you", "확인 필요");
    case "working":
      return t("career.dots.detail.steps.working", "진행 중");
    case "todo":
      return null;
  }
}

function stepTone(application: CareerApplicationProgress, step: CareerApplicationStep): StepTone {
  if (step.state !== "current") return step.state;
  return application.status === "needs_you" ? "you" : "working";
}

/** The step the application's one status line belongs under: the one under way, else where it stopped or ended. */
function lineStepIndex(application: CareerApplicationProgress) {
  const first = (state: CareerApplicationStep["state"]) =>
    application.steps.findIndex((step) => step.state === state);
  const current = first("current");
  if (current >= 0) return current;
  const failed = first("failed");
  if (failed >= 0) return failed;
  const next = first("todo");
  return application.status !== "submitted" && next >= 0 ? next : application.steps.length - 1;
}

/**
 * Harper's application for one opportunity as its three fixed steps (theme B): Harper prepares, the person
 * confirms once, Harper submits. The step under way carries the same line the chat panel shows; what happens only
 * on some sites (a login, a mail code) sits quietly under its step.
 */
export default function CareerDotsApplicationSteps({
  application,
  now,
}: {
  application: CareerApplicationProgress;
  /** The moment the application was read, for the elapsed and remaining times in its line. */
  now: number;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const line = statusLine(application, now, t, locale);
  const lineIndex = lineStepIndex(application);

  return (
    <ol
      aria-label={t("career.dots.detail.steps.label", "Harper의 지원 단계")}
    >
      {application.steps.map((step, index) => {
        const tone = stepTone(application, step);
        // The step that carries the line needs no state word: the line says it, and more exactly.
        const word = index === lineIndex ? null : toneWord(tone, t);
        return (
          <li key={step.key} className={STEP} data-tone={tone}>
            <span className={STEP_MARK} aria-hidden>
              {tone === "done" ? (
                <DotsIcon icon={Check} variant="small" />
              ) : tone === "failed" ? (
                <DotsIcon icon={Cancel01} variant="small" />
              ) : (
                index + 1
              )}
            </span>
            <div>
              <p className={STEP_TITLE}>
                {stepLabel(step, t)}
                {word ? <span className={STEP_STATE}>{word}</span> : null}
              </p>
              {index === lineIndex ? (
                <p
                  className={dotsText("description", "mt-0.5 break-keep data-critical:text-critical")}
                  data-critical={line.critical || undefined}
                  role="status"
                >
                  {line.text}
                </p>
              ) : null}
              {step.subSteps?.length ? (
                <ul className="mt-1.5 grid gap-0.5">
                  {step.subSteps.map((sub, subIndex) => (
                    <li
                      key={`${sub.key}:${subIndex}`}
                      className={dotsText("meta", "group/sub flex gap-2 data-[state=current]:text-dots-ink")}
                      data-state={sub.state}
                    >
                      {subStepLabel(sub, t)}
                      <span className="text-dots-tertiary group-data-[state=failed]/sub:text-critical">
                        {sub.state === "done"
                          ? t("career.dots.detail.steps.done", "완료")
                          : sub.state === "failed"
                            ? t("career.dots.detail.steps.stopped", "멈춤")
                            : t("career.dots.detail.steps.working", "진행 중")}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
