import { FluentEmoji } from "@lobehub/fluent-emoji";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { CSSProperties, MouseEventHandler } from "react";
import { cn } from "@/lib/cn";
import { SectionReveal, useC } from "./primitives";
import { tw } from "./tw";

/**
 * Harper에게 맡길 수 있는 일을 세 줄로 흘려 보여 준다. 문구는 운영 둘러보기 카드(career_explore_cards, 2026-12-08)를
 * 한 줄 길이로 줄인 것이다. 줄마다 방향·속도·시작 위치를 달리하고 분류를 섞어, 가지런한 목록보다 "이것도 되네"처럼 읽히게 한다.
 * 어느 것을 눌러도 시작 버튼과 같은 로그인으로 간다. 동작 줄이기 설정에서는 흐르지 않는다.
 */

type Chip = { icon: string; text: string };

function useMarqueeCopy() {
  const c = useC();
  const rows: Chip[][] = [
    [
      { icon: "📮", text: c("지원할 곳에 맞춰 이력서를 고쳐 줘요", "Tailors your resume to each role") },
      { icon: "🔦", text: c("공고에 안 적힌 조건을 알아봐 줘요", "Finds what the posting leaves out") },
      { icon: "🎧", text: c("실제 면접처럼 모의면접을 해 줘요", "Runs a mock interview by phone") },
      { icon: "🛤️", text: c("가고 싶은 회사로 가는 길을 전부 찾아 줘요", "Finds every way into your dream company") },
      { icon: "💵", text: c("이직하면 연봉을 얼마나 올릴 수 있는지 알려 줘요", "Tells you how far your salary can go") },
      { icon: "👥", text: c("그 회사에 어떤 사람들이 있는지 알아봐 줘요", "Looks up who works there") },
      { icon: "🔔", text: c("관심 회사에 새 공고가 열리면 알려 줘요", "Pings you when a company you like opens a role") },
    ],
    [
      { icon: "⚖️", text: c("옮길지 남을지 같이 따져 줘요", "Weighs staying versus leaving with you") },
      { icon: "📝", text: c("영문 이력서를 새로 써 줘요", "Writes a fresh English resume") },
      { icon: "🎯", text: c("붙을 가능성을 솔직하게 봐 줘요", "Tells you honestly if you’ll get in") },
      { icon: "🎟️", text: c("관심 분야 행사와 밋업을 찾아 줘요", "Finds meetups and events in your field") },
      { icon: "✍️", text: c("자기소개서를 실제 경험으로 써 줘요", "Writes cover letters from what you actually did") },
      { icon: "🛂", text: c("비자를 지원하는 해외 리모트 공고를 찾아 줘요", "Finds remote roles abroad with visa support") },
      { icon: "🧐", text: c("들어가도 괜찮은 회사인지 알아봐 줘요", "Checks whether a company is worth joining") },
    ],
    [
      { icon: "📞", text: c("통화로 경력을 듣고 경력기술서로 정리해 줘요", "Turns a phone call into your career summary") },
      { icon: "🧩", text: c("내 경력으로 잘할 수 있는 직무를 찾아 줘요", "Finds roles your experience fits") },
      { icon: "📦", text: c("저장한 공고에 한꺼번에 지원해 줘요", "Applies to all your saved roles at once") },
      { icon: "🚶", text: c("퇴사 이유를 어떻게 말할지 정리해 줘요", "Helps you explain why you’re leaving") },
      { icon: "💼", text: c("링크드인 프로필을 다듬어 줘요", "Polishes your LinkedIn profile") },
      { icon: "📡", text: c("관심 스타트업 소식을 챙겨 줘요", "Keeps up with startups you’re watching") },
      { icon: "🪞", text: c("면접이 끝나면 같이 돌아봐 줘요", "Debriefs with you after each interview") },
    ],
  ];
  return {
    title: c(
      "이력서부터 면접까지, 이런 일을 맡길 수 있어요",
      "From resumes to interviews, hand these to Harper"
    ),
    rows,
  };
}

/** 줄마다 다른 속도·방향·시작 위치. 시작 위치를 어긋나게 둬 세 줄의 칩이 세로로 맞춰지지 않게 한다. */
const ROW_MOTION = [
  { duration: "120s", reverse: false, offset: "-ml-24" },
  { duration: "150s", reverse: true, offset: "-ml-64" },
  { duration: "108s", reverse: false, offset: "-ml-40" },
] as const;

export function ExploreMarquee({
  startHref,
  onStartClick,
}: {
  startHref: string;
  onStartClick?: MouseEventHandler<HTMLAnchorElement>;
}) {
  const copy = useMarqueeCopy();

  return (
    <section className="relative -mb-6 overflow-hidden pt-16 md:-mb-10 md:pt-28">
      <SectionReveal>
        <h2
          className={cn(
            "text-center text-[22px] tracking-[-0.03em] md:text-[28px]",
            tw.heading
          )}
        >
          {copy.title}
        </h2>
      </SectionReveal>
      {/* 화면 끝까지 가지 않고 가운데 폭 안에서 양옆이 흐려지며 잘린다. 칩 그림자가 잘리지 않게 위아래로 여유를 둔다. */}
      <div
        className="mx-auto mt-7 flex max-w-[1120px] flex-col py-3 md:mt-9"
        style={{
          WebkitMaskImage:
            "linear-gradient(90deg, transparent, #000 16%, #000 84%, transparent)",
          maskImage:
            "linear-gradient(90deg, transparent, #000 16%, #000 84%, transparent)",
        }}
      >
        {copy.rows.map((row, rowIndex) => {
          const motion = ROW_MOTION[rowIndex];
          return (
            <div key={rowIndex} className={cn("flex", motion.offset)}>
              {/* 같은 칩을 두 번 이어 붙이고 절반만큼 움직여 끊김 없이 돈다. 마우스를 올리면 그 줄이 멈춘다. */}
              <ul
                className="-my-3 flex w-max shrink-0 py-5 animate-[tl-marquee_var(--marquee-duration)_linear_infinite] hover:[animation-play-state:paused] motion-reduce:animate-none"
                style={
                  {
                    "--marquee-duration": motion.duration,
                    animationDirection: motion.reverse ? "reverse" : "normal",
                  } as CSSProperties
                }
              >
                {[...row, ...row].map((chip, index) => {
                  const duplicate = index >= row.length;
                  return (
                    <li key={index} className="pr-2.5 md:pr-3" aria-hidden={duplicate || undefined}>
                      <Link
                        href={startHref}
                        onClick={onStartClick}
                        tabIndex={duplicate ? -1 : undefined}
                        className={cn(
                          "group flex h-10 items-center gap-2 whitespace-nowrap rounded-full bg-white pl-3 pr-4 text-[14px] font-medium text-pub-ink-2 md:h-11 md:pl-3.5 md:pr-[18px] md:text-[15px]",
                          "shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_20px_-12px_rgb(20_40_80/0.28)]",
                          "transition-[color,transform,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
                          "hover:-translate-y-0.5 hover:text-pub-ink hover:shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_12px_24px_-12px_rgb(20_40_80/0.38)]",
                          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
                        )}
                      >
                        <span className="flex size-5 shrink-0 items-center justify-center md:size-[22px]">
                          <FluentEmoji emoji={chip.icon} size={22} type="3d" />
                        </span>
                        {chip.text}
                        <ArrowRight
                          aria-hidden="true"
                          className="-ml-1 size-4 w-0 opacity-0 transition-all duration-300 group-hover:ml-0 group-hover:w-4 group-hover:opacity-100"
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
