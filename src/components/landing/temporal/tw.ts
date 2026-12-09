/**
 * 새 후보자 랜딩(`/temporal_index`)에서 여러 번 쓰는 외관을 Tailwind 클래스로 모은다.
 * 색과 표면은 Career Floating Sky(`career-floating-sky.css`) 토큰을 그대로 참조한다.
 * 페이지 루트에 `.career-landing-preview`를 함께 달아 glass·sky·radius 토큰을 받는다.
 *
 * 기준
 * - 색: 바탕 #F5F6F8→#E9ECF0의 하늘색 회색, 글자 #1D1D1F / #6E6E73 / #AEAEB2, 강조는 잉크 검정 하나.
 * - 표면: Career glass(white 52%→34%, blur 40px, 5중 그림자). 카드 모서리 18px, 큰 타일 28px.
 * - 글꼴: Career 시스템 글꼴. 제목은 600, 자간 -0.03em. 숫자는 300.
 * - 행간: 글은 페이지 루트의 1.6 하나를 물려받는다. 제목·큰 숫자만 `HEADING_LEADING`을 쓴다. 요소마다 따로 넣지 않는다.
 *   크기만 다른 제목은 `cn("text-[...]", tw.heading)`으로 크기를 앞에 둔다.
 * - 움직임: cubic-bezier(.22,1,.36,1) 하나. 동작 줄이기 설정에서는 반복 애니메이션을 멈춘다.
 *
 * 반복 애니메이션의 `@keyframes`(tl-live-breath·tl-working-dot·tl-shimmer·tl-caret·tl-marquee)만
 * 클래스로 선언할 수 없어 `pages/temporal_index.tsx`의 전역 스타일에 둔다.
 * 호출부에서 `cn(tw.x, "...")`로 덮어쓰면 tailwind-merge가 같은 속성의 앞 클래스를 지운다.
 */

const EASE = "ease-[cubic-bezier(0.22,1,0.36,1)]";
const HEADING_LEADING = "leading-[1.3]";
// 글자 크기는 빼고 둔다. `cn`에서 글자 크기 클래스가 뒤에 오면 tailwind-merge가 앞의 leading을 지우기 때문이다.
const HEADING = `font-semibold ${HEADING_LEADING} text-pub-ink [&_em]:not-italic [&_em]:text-pub-ink-3`;
const GLASS_FILTER =
  "backdrop-blur-(--career-glass-blur) backdrop-saturate-(--career-glass-saturation)";
const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-(--career-focus)";

export const tw = {
  /* ---------- Page ---------- */
  page: [
    "relative min-h-screen overflow-x-clip break-keep leading-[1.6] antialiased [text-rendering:optimizeLegibility]",
    "bg-(--tl-base) font-(family-name:--career-font-family) text-(--tl-ink)",
    "[--tl-ink:var(--color-pub-ink)] [--tl-ink-2:var(--color-pub-ink-2)]",
    "[--tl-ink-3:var(--color-pub-ink-4)] [--tl-hair:var(--color-pub-line)] [--tl-base:var(--color-pub-page)]",
  ].join(" "),
  shell: "mx-auto w-full max-w-[1160px] px-5 md:px-10",

  /* ---------- Type ---------- */
  display: `text-[clamp(34px,5.4vw,64px)] tracking-[-0.035em] ${HEADING}`,
  h2: `text-[clamp(28px,3.5vw,44px)] tracking-[-0.03em] ${HEADING}`,
  // 랜딩 첫 화면 제목·본문. md 이상은 aside.com 첫 화면 제목과 같은 크기·굵기(48px, 470)이고, 모바일은 32px로 줄였다(12/8).
  // 행간은 한글 두 줄이 붙어 보여 aside.com의 1.08보다 넓은 1.2로 둔다(12/9).
  heroTitle:
    "text-[32px] leading-[1.2] tracking-[-0.04em] font-[470] text-pub-ink text-balance md:text-[48px]",
  heroLede: "text-[16.5px] leading-[1.6] text-pub-ink/75 md:text-lg",
  /** 크기만 다른 제목. `cn("text-[...]", tw.heading)`처럼 크기를 앞에 둔다. */
  heading: HEADING,
  /** 호출부가 글자 크기를 바꿀 수 있는 제목 컴포넌트가 마지막에 붙여 제목 행간을 지킨다. */
  headingLeading: HEADING_LEADING,
  lede: "text-[15.5px] tracking-[-0.005em] text-pub-ink-2 md:text-[17px]",
  statement:
    "text-[clamp(20px,2.1vw,27px)] font-medium tracking-[-0.025em]",
  statValue: `text-[clamp(34px,4.2vw,52px)] font-light ${HEADING_LEADING} tracking-[-0.04em] tabular-nums text-pub-ink`,
  statUnit: "ml-0.5 text-[0.5em] font-normal tracking-normal text-pub-ink-2",

  /* ---------- Surfaces ---------- */
  sky: "bg-(image:--career-sky-background)",
  tile: [
    "relative isolate overflow-hidden rounded-[12px] md:rounded-[12px]",
  ].join(" "),
  glass: `rounded-(--career-radius-card) bg-(image:--career-glass-image) shadow-(--career-glass-shadow) ${GLASS_FILTER}`,
  glassStrong: `rounded-(--career-radius-card) bg-[linear-gradient(180deg,rgb(255_255_255/0.82),rgb(255_255_255/0.66))] shadow-(--career-glass-shadow) ${GLASS_FILTER}`,

  /* ---------- Pills & buttons ---------- */
  pill: [
    "inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] text-pub-ink",
    "bg-[linear-gradient(180deg,rgb(255_255_255/0.62),rgb(255_255_255/0.4))]",
    "shadow-[inset_0_1px_0_rgb(255_255_255/0.85),0_0_0_0.5px_rgb(0_0_0/0.08),0_6px_14px_-10px_rgb(30_25_20/0.35)]",
  ].join(" "),
  pillDark:
    "bg-pub-ink bg-none text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_8px_18px_-10px_rgb(20_20_30/0.6)]",
  pillGhost: "bg-transparent bg-none text-pub-ink-2 shadow-none",
  // aside.com 주 버튼과 같은 크기: 높이 44px(선 포함), 좌우 20px, 16px/500, 알약, 그림자 없음.
  cta: [
    "group relative inline-flex h-11 items-center justify-center gap-2 rounded-full border border-black/15 bg-pub-ink px-5",
    "text-base font-medium text-white",
    `transition-[transform,background-color] duration-180 ${EASE}`,
    "hover:bg-pub-ink-hover active:scale-[0.99]",
    FOCUS,
  ].join(" "),
  ctaArrow: `transition-transform duration-220 ${EASE} group-hover:translate-x-[3px]`,
  focusRing: FOCUS,

  /* ---------- Live status ---------- */
  ticker: [
    "relative inline-flex h-9 items-center gap-2 rounded-full pl-1 pr-[18px] text-[13.5px] tracking-[-0.01em] text-[#4a4a50]",
    "backdrop-blur-[24px] backdrop-saturate-[1.6]",
  ].join(" "),
  liveDot:
    "size-1.5 flex-none rounded-full bg-[#34a06b] shadow-[0_0_0_3px_rgb(52_160_107/0.12)] animate-[tl-live-breath_2.8s_ease-in-out_infinite] motion-reduce:animate-none",
  workingDot:
    "size-1 rounded-full bg-current animate-[tl-working-dot_1s_ease-in-out_infinite] motion-reduce:animate-none",
  shimmerText:
    "bg-[linear-gradient(90deg,#aeaeb2_0%,#aeaeb2_40%,#1d1d1f_50%,#aeaeb2_60%,#aeaeb2_100%)] bg-size-[200%_100%] bg-clip-text text-transparent animate-[tl-shimmer_1.6s_linear_infinite] motion-reduce:animate-none",
  statusLine:
    "inline-flex items-center gap-1.5 text-[13px] text-pub-ink-4",
  caret:
    "ml-px inline-block h-[1.05em] w-[1.5px] align-[-0.15em] bg-pub-ink animate-[tl-caret_1s_steps(1)_infinite] motion-reduce:animate-none",

  /* ---------- Rich answer content ---------- */
  answer: [
    "[&>*+*]:mt-3 [&_strong]:font-semibold",
    "[&_h4]:text-[14.5px] [&_h4]:font-semibold [&_h4]:tracking-[-0.01em]",
    "[&_ul]:list-disc [&_ul]:pl-[18px] [&_li+li]:mt-1 [&_li]:marker:text-pub-ink-4",
  ].join(" "),
  sourceChip:
    "ml-0.5 inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-full bg-pub-ink/5 px-2 align-[1px] text-[11.5px] font-medium text-pub-ink-2",

  /* ---------- Fields ---------- */
  fieldLabel: "text-[12.5px] text-pub-ink-2",
  field: [
    "mt-1.5 min-h-9 rounded-xl px-3 py-2 text-[13.5px] text-pub-ink",
    "bg-[linear-gradient(180deg,rgb(255_255_255/0.6),rgb(255_255_255/0.42))]",
    "shadow-[inset_0_1px_0_rgb(255_255_255/0.8),0_0_0_0.5px_rgb(0_0_0/0.07)]",
  ].join(" "),

  /* ---------- Nav ---------- */
  navBar: [
    `fixed inset-x-0 top-0 z-60 transition-[background-color,box-shadow,backdrop-filter] duration-240 ${EASE}`,
    "data-[scrolled=true]:bg-[rgb(245_246_248/0.72)] data-[scrolled=true]:shadow-[0_0.5px_0_rgb(0_0_0/0.08)]",
    "data-[scrolled=true]:backdrop-blur-[24px] data-[scrolled=true]:backdrop-saturate-[1.6]",
  ].join(" "),
  navLink: [
    `inline-flex h-9 items-center gap-1 rounded-full px-3 text-sm font-medium text-pub-ink/75 transition-colors duration-180 ${EASE}`,
    "hover:bg-pub-ink/[0.045] hover:text-pub-ink",
    "data-[open=true]:bg-pub-ink/[0.045] data-[open=true]:text-pub-ink",
  ].join(" "),
  // 상단 바가 스크롤 뒤 자체 blur를 갖기 때문에 그 안의 메뉴는 뒤를 흐리게 할 수 없다. 불투명한 흰 바탕을 쓴다.
  navMenu: [
    "absolute left-1/2 top-[calc(100%+8px)] min-w-[184px] rounded-[14px] bg-white p-1.5",
    "shadow-[0_0_0_0.5px_rgb(0_0_0/0.1),0_12px_32px_-12px_rgb(20_30_45/0.3),0_2px_4px_rgb(20_30_45/0.04)]",
  ].join(" "),
  navMenuItem: `flex items-center gap-1 whitespace-nowrap rounded-[9px] px-3 py-2 text-[14px] text-pub-ink transition-colors duration-160 ${EASE} hover:bg-pub-ink/[0.05] focus-visible:bg-pub-ink/[0.05] focus-visible:outline-none`,
} as const;

/** 위 클래스가 참조하는 반복 애니메이션. 페이지 전역 스타일에 한 번 넣는다. */
export const TEMPORAL_KEYFRAMES = `
@keyframes tl-live-breath {
  0%, 100% { opacity: 1; box-shadow: 0 0 0 3px rgb(52 160 107 / 0.12); }
  50% { opacity: 0.55; box-shadow: 0 0 0 2px rgb(52 160 107 / 0.06); }
}
@keyframes tl-working-dot {
  0%, 100% { opacity: 0.25; transform: translateY(0); }
  50% { opacity: 1; transform: translateY(-1.5px); }
}
@keyframes tl-shimmer {
  from { background-position: 100% 0; }
  to { background-position: -100% 0; }
}
@keyframes tl-caret {
  50% { opacity: 0; }
}
@keyframes tl-marquee {
  to { transform: translateX(-50%); }
}
`;
