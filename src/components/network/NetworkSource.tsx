import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { animate, motion, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import {
  EASE,
  SectionReveal,
  TwoLineTitle,
} from "@/components/landing/temporal/primitives";
import { tw } from "@/components/landing/temporal/tw";
import { HarperFace } from "./HarperFace";

const EXTERNAL_NETWORK = 560_000;

/** Harper와 나눈 커리어 대화에서 남은 메모. 실제 사람을 가리키지 않는 예시다. */
const MEMOS = [
  { who: "프로덕트 디자이너 · 7년", note: "주말이면 외주 프로젝트를 받아요" },
  {
    who: "백엔드 엔지니어 · 결제 시스템",
    note: "평일 저녁 한 시간 자문은 괜찮아요",
  },
  { who: "전 스타트업 CFO", note: "시리즈 A 회사 재무 정리라면 관심 있어요" },
  { who: "ML 리서처 · LLM 서빙", note: "다음 달부터 파트타임이 가능해요" },
  {
    who: "일본 SaaS 영업 리드",
    note: "한국 회사 일본 진출 이야기는 언제든 좋아요",
  },
  {
    who: "UX 리서처 · 헬스케어",
    note: "인터뷰 설계만 맡는 단건 일을 찾고 있어요",
  },
  { who: "테크 리드 · 커머스", note: "해커톤 심사는 1년에 두세 번 해요" },
  { who: "브랜드 디자이너 · B2B", note: "이번 달은 꽉 찼고, 1월부터 돼요" },
];

const MEMO_WHEN = [
  "방금",
  "4분 전",
  "12분 전",
  "31분 전",
  "1시간 전",
  "2시간 전",
  "3시간 전",
  "어제",
];

/**
 * 이 구역만 바탕을 어둡게 뒤집는다. 바탕은 paraform.com 가운데 어두운 구역과 같은 #1A1A1A다(12/10).
 * 글자·선 색은 공용 pub-ink 변수를 이 구역 안에서만 밝은 값으로 바꿔 따라오게 한다.
 */
const DARK_SECTION = [
  "bg-[#1A1A1A]",
  "[--color-pub-ink:#ffffff]",
  "[--color-pub-ink-2:rgb(255_255_255/0.72)]",
  "[--color-pub-ink-3:rgb(255_255_255/0.5)]",
  "[--color-pub-ink-4:rgb(255_255_255/0.38)]",
  "[--color-pub-line:rgb(255_255_255/0.1)]",
].join(" ");

/** 누구를 소개할지 어떻게 아는지. Boardy의 같은 질문 구역을 참고해, 말로 설명하고 옆에서 실제 기록이 쌓이게 한다. */
export function NetworkSource() {
  return (
    <section
      id="source"
      className={cn("scroll-mt-16 py-16 md:py-28", DARK_SECTION)}
    >
      <div className={tw.shell}>
        <div className="mx-auto flex max-w-[680px] flex-col items-center text-center">
          <SectionReveal>
            <TwoLineTitle
              lines={["어떻게 연결해줄 수 있나요?"]}
              className="text-[28px] text-balance lg:text-[40px]"
            />
          </SectionReveal>
          <SectionReveal className="mt-6 flex flex-col gap-4 text-[17px] leading-[1.7] text-pub-ink/80 text-balance">
            <p>
              뛰어난 사람들은 지금 <Key>자기 일에 집중</Key>하고 있어요. 공고를
              찾아보지도, 구직 사이트에 프로필을 올려 두지도 않아요.
            </p>
            <p>
              Harper는 이런 분들과 <Key>매일 커리어 이야기</Key>를 나눠요.
              무엇을 잘하는지, 어떤 일이라면 시간을 내는지 알아 두고,{" "}
              <Key>꼭 맞는 일이 생겼을 때만</Key> 알려 드려요.
            </p>
            <p>
              맞는 분이 없으면 미리 확보해 둔 <Key>56만 명의 외부 네트워크</Key>
              에서 찾아요. 이때도 소개하기 전에 Harper가{" "}
              <Key>먼저 대화해서 경력과 의향을 확인</Key>해요.
            </p>
          </SectionReveal>
          <SectionReveal className="mt-8">
            <Link
              href="/"
              className={cn(
                tw.pill,
                "group h-11 gap-2 bg-white/10 bg-none px-5 text-[15px] font-medium shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.16)] transition-colors hover:bg-white/15"
              )}
            >
              <HarperFace size={22} />
              Harper가 나누는 커리어 대화 보기
              <ArrowRight
                className={cn("size-4 text-pub-ink-2", tw.ctaArrow)}
                strokeWidth={2}
              />
            </Link>
          </SectionReveal>
        </div>

        <SectionReveal className="mt-12 md:mt-16">
          <div
            className="grid grid-cols-1 overflow-hidden rounded-(--career-radius-card) bg-white/5 shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.08)] md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]"
          >
            <MemoFeed />
            <ExternalNetwork />
          </div>
        </SectionReveal>
      </div>
    </section>
  );
}

/** 설명 속 중요한 말. */
function Key({ children }: { children: ReactNode }) {
  return <span className="font-medium text-[#5cb5ff]">{children}</span>;
}

/** 대화가 끝날 때마다 메모가 위에 하나씩 쌓인다. */
function MemoFeed() {
  const ref = useRef<HTMLDivElement | null>(null);
  const inView = useInView(ref, { amount: 0.3 });
  const reducedMotion = useReducedMotion();
  const [head, setHead] = useState(0);

  useEffect(() => {
    if (!inView || reducedMotion) return;
    const id = window.setInterval(() => setHead((value) => value + 1), 2600);
    return () => window.clearInterval(id);
  }, [inView, reducedMotion]);

  const visible = Array.from({ length: 5 }, (_, i) => {
    const order = head - i;
    const index = ((order % MEMOS.length) + MEMOS.length) % MEMOS.length;
    return { key: order, memo: MEMOS[index], when: MEMO_WHEN[i] };
  });

  return (
    <div ref={ref} className="relative p-5 md:p-7">
      <div className="flex items-center gap-2 text-[13px] text-pub-ink-3">
        <span className={tw.liveDot} />
        Harper와 나눈 대화
      </div>
      <ul className="relative mt-5 flex h-[318px] flex-col gap-2 overflow-hidden">
        {visible.map(({ key, memo, when }, i) => (
          <motion.li
            key={key}
            layout="position"
            initial={
              reducedMotion
                ? false
                : { opacity: 0, y: -16, filter: "blur(6px)" }
            }
            animate={{ opacity: 1 - i * 0.14, y: 0, filter: "blur(0px)" }}
            transition={{ duration: 0.6, ease: EASE }}
            className="flex items-start gap-3 rounded-[14px] bg-white/[0.06] px-3.5 py-3 shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.06)]"
          >
            <HarperFace size={26} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2 text-[12.5px]">
                <span className="truncate font-semibold text-pub-ink">
                  {memo.who}
                </span>
                <span className="ml-auto flex-none tabular-nums text-pub-ink-4">
                  {when}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-[14px] text-pub-ink-2">
                {memo.note}
              </span>
            </span>
          </motion.li>
        ))}
        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-[linear-gradient(180deg,rgb(37_37_37/0),rgb(37_37_37/0.95))]" />
      </ul>
    </div>
  );
}

/** 외부 네트워크 숫자. 화면에 들어오면 0에서 올라간다. */
function ExternalNetwork() {
  const ref = useRef<HTMLDivElement | null>(null);
  const inView = useInView(ref, { once: true, amount: 0.5 });
  const reducedMotion = useReducedMotion();
  const [count, setCount] = useState(reducedMotion ? EXTERNAL_NETWORK : 0);

  useEffect(() => {
    if (!inView || reducedMotion) return;
    const controls = animate(0, EXTERNAL_NETWORK, {
      duration: 1.8,
      ease: EASE,
      onUpdate: (value) => setCount(Math.round(value / 100) * 100),
    });
    return () => controls.stop();
  }, [inView, reducedMotion]);

  return (
    <div
      ref={ref}
      className="flex flex-col justify-between gap-10 bg-white/[0.03] p-5 shadow-[inset_0_0.5px_0_rgb(255_255_255/0.08)] md:p-7 md:shadow-[inset_0.5px_0_0_rgb(255_255_255/0.08)]"
    >
      <div className="text-[13px] text-pub-ink-3">맞는 분이 없을 때</div>
      <div>
        <div className="text-[56px] font-light leading-none tracking-[-0.04em] tabular-nums text-pub-ink md:text-[72px]">
          {count.toLocaleString("ko-KR")}
          <span className="ml-1 text-[28px] tracking-[-0.02em] md:text-[34px]">
            명
          </span>
        </div>
        <p className="mt-4 max-w-[340px] text-[15px] leading-[1.65] text-pub-ink-2">
          미리 확보해 둔 외부 네트워크예요. 여기서 찾은 분도 Harper가 먼저
          대화해 경력과 의향을 확인한 뒤에 소개해요.
        </p>
      </div>
      <div>
        <div className="text-[13px] text-pub-ink-3">
          소개하기 전에 확인하는 것
        </div>
        <ol className="mt-3 flex flex-col gap-2.5 text-[14px] text-pub-ink">
          {["경력과 이번 일에 맞는 경험", "일정과 조건", "하겠다는 의향"].map(
            (item, i) => (
              <li key={item} className="flex items-center gap-3">
                <span className="flex size-6 flex-none items-center justify-center rounded-full bg-pub-ink/[0.1] text-[12px] tabular-nums text-pub-ink-2">
                  {i + 1}
                </span>
                {item}
              </li>
            )
          )}
        </ol>
      </div>
    </div>
  );
}
