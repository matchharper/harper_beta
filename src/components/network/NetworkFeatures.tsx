import { ArrowUp, Check } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import {
  EASE,
  SectionReveal,
  TwoLineTitle,
  WorkingDots,
  useSceneTimeline,
  useTypewriter,
} from "@/components/landing/temporal/primitives";
import { tw } from "@/components/landing/temporal/tw";
import { HarperFace } from "./HarperFace";

/** 연결 방식. 운영 랜딩 기능 구역처럼 제목과 움직이는 화면을 좌우로 엇갈려 둔다. */
export function NetworkFeatures() {
  return (
    <section id="how" className="relative scroll-mt-16 pb-6 md:pb-12">
      <FeatureRow
        title={["메일 한 통이면", "충분해요."]}
        body="어떤 사람이, 언제까지, 어떤 형태로 필요한지 동료에게 부탁하듯 써 주세요. 정해진 양식도, 채워야 할 칸도 없어요."
      >
        <WriteVisual />
      </FeatureRow>
      <FeatureRow
        reverse
        title={["Harper가 먼저", "물어봐요."]}
        body="Harper는 매일 사람들과 커리어 이야기를 나누고, 누가 무엇을 잘하고 어떤 일에 시간을 내는지 기억해요. 공고로는 닿지 않는 분께도 먼저 여쭤봐요."
      >
        <AskVisual />
      </FeatureRow>
      <FeatureRow
        title={["하겠다는 분만", "소개해요."]}
        body="관심을 보인 분만 메일로 소개하고, 일정과 조건은 Harper가 가운데서 맞춰요. 맞는 분을 찾기 어려우면 그렇다고 바로 말씀드려요."
      >
        <IntroVisual />
      </FeatureRow>
    </section>
  );
}

function FeatureRow({
  title,
  body,
  reverse = false,
  children,
}: {
  title: readonly [string, string];
  body: string;
  reverse?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="py-14 md:py-24">
      <div
        className={cn(
          tw.shell,
          "grid grid-cols-1 items-center gap-8 md:gap-14 lg:gap-20",
          reverse
            ? "md:grid-cols-[minmax(0,1fr)_minmax(0,430px)]"
            : "md:grid-cols-[minmax(0,430px)_minmax(0,1fr)]"
        )}
      >
        <SectionReveal className={cn("min-w-0", reverse && "md:order-2")}>
          <TwoLineTitle
            lines={title}
            className="text-[28px] text-balance lg:text-[34px]"
          />
          <p className={cn(tw.lede, "mt-5 md:mt-6")}>{body}</p>
        </SectionReveal>
        <SectionReveal className={cn("min-w-0", reverse && "md:order-1")}>
          <div
            className={cn(
              tw.tile,
              "flex h-[460px] items-center justify-center md:h-[540px] md:px-10"
            )}
          >
            {children}
          </div>
        </SectionReveal>
      </div>
    </div>
  );
}

/* ---------------- 1. 메일 쓰기 ---------------- */

const WRITE = {
  subject: "투자 자료를 영어로 옮겨 줄 분",
  body: "다음 주까지 IR 자료 20장을 영어로 옮겨 줄 분이 필요해요. 투자 용어에 익숙하면 좋겠고, 예산은 100만 원 안쪽이에요.",
};

function WriteVisual() {
  const ref = useRef<HTMLDivElement | null>(null);
  // 0 대기 · 1 본문 쓰기 · 2 보내기 누름 · 3 보냄 · 4 Harper 답 · 5 정리
  const step = useSceneTimeline(ref, [600, 3600, 700, 900, 3200, 500]);
  const typed = useTypewriter(WRITE.body, step === 1, { speed: 26 });
  const bodyText = step === 0 ? "" : step === 1 ? typed : WRITE.body;
  const sent = step >= 3;

  return (
    <div ref={ref} className="relative flex w-full max-w-[460px] flex-col">
      <motion.div
        className={cn(tw.glass, "p-4 md:p-5")}
        animate={{
          y: step === 4 ? -12 : 0,
          scale: step === 4 ? 0.97 : 1,
          opacity: step === 5 ? 0 : 1,
        }}
        transition={{ duration: 0.6, ease: EASE }}
      >
        <div className="flex h-6 items-center justify-between">
          <span className="text-[15px] font-medium tracking-[-0.01em]">
            새 메일
          </span>
          <AnimatePresence mode="popLayout" initial={false}>
            {sent ? (
              <motion.span
                key="sent"
                className="inline-flex h-6 items-center gap-1 rounded-full bg-[#1f7a4c]/10 px-2.5 text-[12px] font-medium text-[#1f7a4c]"
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ type: "spring", stiffness: 500, damping: 26 }}
              >
                <Check className="size-3" strokeWidth={2.6} />
                보냄
              </motion.span>
            ) : null}
          </AnimatePresence>
        </div>
        <div className="mt-4">
          <div className={tw.fieldLabel}>받는 사람</div>
          <div className={cn(tw.field, "flex items-center gap-1.5")}>
            <HarperFace size={18} />
            Harper
            <span className="text-pub-ink-4">hello@matchharper.com</span>
          </div>
        </div>
        <div className="mt-3">
          <div className={tw.fieldLabel}>제목</div>
          <div className={cn(tw.field, "truncate")}>{WRITE.subject}</div>
        </div>
        {/* 다 쓴 본문을 보이지 않게 깔고 그 위에 타이핑을 겹쳐, 쓰는 동안 카드 높이가 바뀌지 않게 한다. */}
        <div className={cn(tw.field, "mt-3 grid min-h-[96px]")}>
          <span
            aria-hidden="true"
            className="invisible col-start-1 row-start-1"
          >
            {WRITE.body}
          </span>
          <span className="col-start-1 row-start-1">
            {bodyText}
            {step === 1 ? <span className={tw.caret} /> : null}
          </span>
        </div>
        <div className="mt-3 flex justify-end">
          <motion.span
            className={cn(tw.pill, tw.pillDark, "gap-1 font-medium")}
            animate={step === 2 ? { scale: [1, 0.92, 1] } : { scale: 1 }}
            transition={{ duration: 0.4, delay: 0.2, ease: EASE }}
          >
            <ArrowUp className="size-3.5" strokeWidth={2.2} />
            보내기
          </motion.span>
        </div>
      </motion.div>

      <AnimatePresence>
        {step === 4 ? (
          <motion.div
            key="reply"
            className={cn(
              tw.glassStrong,
              "absolute inset-x-0 bottom-0 z-10 flex gap-3 p-4 md:relative md:-mt-2 md:ml-auto md:w-[90%]"
            )}
            initial={{ opacity: 0, y: 24, scale: 0.96, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: 10, filter: "blur(6px)" }}
            transition={{ duration: 0.6, ease: EASE }}
          >
            <HarperFace size={30} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between text-[12.5px]">
                <span className="font-semibold">Harper</span>
                <span className="text-pub-ink-4">2분 뒤</span>
              </span>
              <span className="mt-0.5 block text-[14px] leading-[1.55]">
                받았어요. IR 번역을 해 본 분들께 다음 주 일정을 여쭤볼게요.
              </span>
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/* ---------------- 2. 먼저 묻기 ---------------- */

const PEOPLE = [
  {
    line: "VC 출신 · 영문 IR 작성 경험",
    memo: "11월 12일 대화 · 평일 저녁이면 단건 일도 받아요",
  },
  {
    line: "통번역대학원 · 금융 전문",
    memo: "11월 28일 대화 · 이번 달은 주말만 돼요",
  },
  { line: "해외 IR 담당 5년", memo: "12월 2일 대화 · 지금 회사 일이 바빠요" },
];
const ASK_ANSWERS = [
  { at: "오전 10:14", yes: true },
  { at: "오전 11:02", yes: true },
  { at: "오후 12:30", yes: false },
];

function AskVisual() {
  const ref = useRef<HTMLDivElement | null>(null);
  // 0~2 한 분씩 물음 · 3~5 한 분씩 답 · 6 정리 · 7 넘김
  const step = useSceneTimeline(
    ref,
    [700, 700, 900, 1200, 1200, 1200, 3000, 500]
  );
  const asked = Math.min(step + 1, PEOPLE.length);
  const answered = Math.max(0, Math.min(step - 2, PEOPLE.length));
  const yes = ASK_ANSWERS.slice(0, answered).filter(
    (answer) => answer.yes
  ).length;

  return (
    <div ref={ref} className="w-full max-w-[460px]">
      <motion.div
        className={cn(tw.glass, "p-5 md:p-6")}
        animate={{ opacity: step === 7 ? 0 : 1 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        <div className="flex items-end justify-between">
          <span className="text-[19px] font-light tracking-[-0.3px]">
            여쭤본 분
          </span>
          <span className="text-right">
            <span className="block text-[11.5px] text-pub-ink-4">
              하겠다는 분
            </span>
            <span className="block overflow-hidden text-[20px] font-light tabular-nums tracking-[-0.5px]">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={yes}
                  className="inline-block"
                  initial={{ y: 14, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: -14, opacity: 0 }}
                  transition={{ duration: 0.35, ease: EASE }}
                >
                  {yes}
                </motion.span>
              </AnimatePresence>
            </span>
          </span>
        </div>
        <ul className="mt-5 flex flex-col gap-2.5">
          {PEOPLE.map((person, i) => {
            const show = i < asked;
            const answer = i < answered ? ASK_ANSWERS[i] : null;
            return (
              <motion.li
                key={person.line}
                className="rounded-[14px] bg-white/55 px-3.5 py-3 shadow-[inset_0_0_0_0.5px_rgb(0_0_0/0.06)]"
                initial={false}
                animate={{
                  opacity: show ? 1 : 0,
                  y: show ? 0 : 8,
                  filter: show ? "blur(0px)" : "blur(4px)",
                }}
                transition={{ duration: 0.5, ease: EASE }}
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[14px]">
                    {person.line}
                  </span>
                  <AnimatePresence mode="popLayout" initial={false}>
                    {answer ? (
                      <motion.span
                        key="answer"
                        className={cn(
                          "inline-flex h-6 flex-none items-center gap-1 rounded-full px-2 text-[12px]",
                          answer.yes
                            ? "bg-[#1f7a4c]/10 font-medium text-[#1f7a4c]"
                            : "bg-pub-ink/[0.05] text-pub-ink-3"
                        )}
                        initial={{ opacity: 0, scale: 0.8 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{
                          type: "spring",
                          stiffness: 500,
                          damping: 28,
                        }}
                      >
                        {answer.yes ? (
                          <Check className="size-3" strokeWidth={2.6} />
                        ) : null}
                        {answer.yes ? "하겠다고 함" : "이번엔 어려움"}
                      </motion.span>
                    ) : (
                      <motion.span
                        key="wait"
                        className="flex-none text-pub-ink-4"
                        exit={{ opacity: 0 }}
                      >
                        <WorkingDots />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[12.5px] text-pub-ink-3">
                  <HarperFace size={14} className="shadow-none" />
                  <span className="truncate">{person.memo}</span>
                </div>
              </motion.li>
            );
          })}
        </ul>
      </motion.div>
    </div>
  );
}

/* ---------------- 3. 소개 ---------------- */

const SLOTS = [
  "목 12/17 오후 3:00",
  "금 12/18 오전 11:00",
  "금 12/18 오후 5:00",
];

function IntroVisual() {
  const ref = useRef<HTMLDivElement | null>(null);
  // 0 소개 메일 · 1 시간 고름 · 2 확정 · 3 넘김
  const step = useSceneTimeline(ref, [2400, 1100, 3400, 500]);
  const picked = step >= 1;

  return (
    <div ref={ref} className="relative w-full max-w-[460px]">
      <AnimatePresence>
        {step === 2 ? (
          <motion.div
            key="confirmed"
            className={cn(
              tw.glassStrong,
              "absolute inset-x-3 -top-8 z-10 flex items-center gap-3 rounded-[20px] p-3.5"
            )}
            initial={{ opacity: 0, y: -18, scale: 0.96, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -12, filter: "blur(6px)" }}
            transition={{ duration: 0.6, ease: EASE }}
          >
            <span className="flex size-9 flex-none items-center justify-center rounded-[10px] bg-[#1f7a4c] text-white">
              <Check className="size-4.5" strokeWidth={2.4} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[12.5px] font-semibold">
                세 분 모두 확정됐어요
              </span>
              <span className="block text-[13.5px] text-pub-ink-2">
                목 12/17 오후 3:00 · 30분 화상 통화
              </span>
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <motion.div
        className={cn(tw.glass, "p-5")}
        animate={{
          scale: step === 2 ? 0.97 : 1,
          opacity: step === 3 ? 0 : step === 2 ? 0.8 : 1,
          filter: step === 2 ? "blur(1.5px)" : "blur(0px)",
        }}
        transition={{ duration: 0.6, ease: EASE }}
      >
        <div className="flex items-center gap-2.5">
          <HarperFace size={30} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between text-[12.5px]">
              <span className="font-semibold">Harper</span>
              <span className="text-pub-ink-4">오후 2:40</span>
            </span>
            <span className="block truncate text-[12.5px] text-pub-ink-3">
              받는 사람 · 한민지, 이준호, 최다인
            </span>
          </span>
        </div>
        <p className="mt-4 text-[14px] leading-[1.65]">
          민지님, IR 번역을 맡겠다고 하신 두 분을 소개해요.
          <br />
          <br />
          <b className="font-semibold">준호님</b>은 VC에서 영문 IR을 4년 썼고,{" "}
          <b className="font-semibold">다인님</b>은 통번역대학원에서 금융 번역을
          했어요. 세 분 모두 되는 시간이에요.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {SLOTS.map((slot, i) => {
            const on = picked && i === 0;
            return (
              <motion.span
                key={slot}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors duration-300",
                  on
                    ? "bg-pub-ink text-white"
                    : "bg-white/70 shadow-[0_0_0_0.5px_rgb(0_0_0/0.12)]"
                )}
                animate={
                  on && step === 1 ? { scale: [1, 0.92, 1] } : { scale: 1 }
                }
                transition={{ duration: 0.4, delay: 0.3, ease: EASE }}
              >
                {on ? <Check className="size-3.5" strokeWidth={2.4} /> : null}
                {slot}
              </motion.span>
            );
          })}
        </div>
      </motion.div>
    </div>
  );
}
