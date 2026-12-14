import {
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from "motion/react";
import Image from "next/image";
import {
  useRef,
  type MouseEventHandler,
  type ReactNode,
} from "react";
import { cn } from "@/lib/cn";
import { GoogleStartAction } from "./GoogleStart";
import { EASE, Lines, useC } from "./primitives";
import { ProductDemoWindow } from "./ProductDemo";
import { tw } from "./tw";

const HERO_BACKGROUND = "/images/hero-sky.jpg";
const MOCKUP_CUT = 64;
const MOCKUP_BOTTOM_GAP = 40;

/** 메인 섹션 문구. 한국어·영어를 `c("한글", "English")`로 나란히 적는다. */
function useHeroCopy() {
  const c = useC();
  return {
    title: [
      c("커리어는 이제", "Leave your career"),
      c("Harper에게 맡기세요.", "to Harper."),
    ],
    body: [
      c(
        "다음 커리어를 같이 고민하고, 좋은 기회를 찾고, 준비부터 지원까지 대신 챙겨요.",
        "Harper plans your next move with you, finds great roles, and handles applying and prep."
      ),
      c(
        "투자 소식과 팀을 살피고, 성장 중인 회사는 대표에게 직접 연락해요.",
        "It tracks funding and teams, and reaches founders of growing companies directly."
      ),
    ],
    // note: c(
    //   "전체 무료 · 중요한 결정은 직접",
    //   "Free · Make important decisions yourself"
    // ),
  };
}

export function HeroSection({
  startHref,
  onStartClick,
  body,
  action,
}: {
  startHref: string;
  onStartClick?: MouseEventHandler<HTMLAnchorElement>;
  /** 메인 문구 실험처럼 본문을 바꿔 보여 줄 때만 넘긴다. */
  body?: readonly string[];
  /** 이메일 먼저 받기 실험처럼 시작 버튼 자리를 바꿀 때만 넘긴다. */
  action?: ReactNode;
}) {
  const copy = useHeroCopy();
  const bodyLines = body ?? copy.body;
  const reducedMotion = useReducedMotion();
  // 섹션 아래쪽이 화면에 들어올 때는 목업이 경계에서 잘려 있고, 더 내리면 위로 올라와 아래 여백이 드러난다.
  const sectionRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["end end", "end 20%"],
  });
  // 목업은 섹션 경계보다 MOCKUP_CUT만큼 아래로 넘쳐 잘려 있다가, 잘린 만큼과 아래 여백만큼 올라온다.
  const mockupY = useTransform(
    scrollYProgress,
    [0, 1],
    [0, -(MOCKUP_CUT + MOCKUP_BOTTOM_GAP)]
  );
  const enter = (delay: number) =>
    reducedMotion
      ? {}
      : {
          initial: { opacity: 0, y: 16, filter: "blur(8px)" },
          animate: { opacity: 1, y: 0, filter: "blur(0px)" },
          transition: { duration: 0.9, delay, ease: EASE },
        };

  // 크기와 자리는 aside.com 첫 화면을 따른다(1440×900 기준 제목 48px, 버튼 44px, 목업 창 위쪽 419px).
  return (
    <section
      ref={sectionRef}
      id="top"
      className={cn(
        tw.sky,
        "relative overflow-hidden border-b border-pub-line pt-[120px] md:pt-[128px]"
      )}
    >
      <Image
        src={HERO_BACKGROUND}
        alt=""
        fill
        priority
        sizes="100vw"
        className="pointer-events-none object-cover"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[-240px] h-[720px] w-[1100px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(255_255_255/0.95),rgb(255_255_255/0))]"
      />
      <div
        className={cn(
          tw.shell,
          "relative flex flex-col items-center text-center"
        )}
      >
        <motion.h1 className={tw.heroTitle} {...enter(0)}>
          {copy.title[0]}
          <br />
          {copy.title[1]}
        </motion.h1>
        <motion.p
          className={cn(tw.heroLede, "mt-5 max-w-[760px] md:mt-6")}
          {...enter(0.08)}
        >
          <span className="hidden md:inline">
            <Lines lines={bodyLines} />
          </span>
          <span className="md:hidden">{bodyLines.join(" ")}</span>
        </motion.p>
        <motion.div
          className="mt-7 flex flex-col items-center"
          {...enter(0.16)}
        >
          {action ?? (
            <GoogleStartAction
              startHref={startHref}
              onStartClick={onStartClick}
              // 문구에 note가 있을 때만 보여 준다. useHeroCopy의 note 주석을 풀면 다시 나타난다.
              note={
                "note" in copy && typeof copy.note === "string"
                  ? copy.note
                  : undefined
              }
            />
          )}
        </motion.div>
      </div>

      {/* 푸터의 `/#workflow` 링크가 이 목업을 가리킨다. */}
      <motion.div
        id="workflow"
        className="relative z-10 mx-auto mt-14 w-[calc(100%-40px)] max-w-[1320px] scroll-mt-20 md:mt-20 md:w-[calc(100%-120px)]"
        style={{
          marginBottom: reducedMotion ? MOCKUP_BOTTOM_GAP : -MOCKUP_CUT,
          y: reducedMotion ? 0 : mockupY,
        }}
      >
        <motion.div
          {...(reducedMotion
            ? {}
            : {
                initial: { opacity: 0, y: 40 },
                animate: { opacity: 1, y: 0 },
                transition: { duration: 1.2, delay: 0.3, ease: EASE },
              })}
        >
          <ProductDemoWindow />
        </motion.div>
      </motion.div>
    </section>
  );
}
