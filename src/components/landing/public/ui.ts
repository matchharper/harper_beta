import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/cn";

/**
 * 공개 페이지(/company, /jobs, /jobs/[slug], /about, /career_login, 공용 앱 바)가 함께 쓰는 외관.
 * 기준은 운영 메인 랜딩(`components/landing/temporal/tw.ts`)이다. 색은 `globals.css` `@theme`의 `pub-*` 토큰이고,
 * 크기·굵기·행간은 아래 Tailwind 클래스에 있다. 페이지에서 새 크기·색·모서리를 직접 적지 말고 아래 이름을 쓴다.
 *
 * - 글자: display(첫 화면 제목, 랜딩 히어로와 같다) · h1 · h2(랜딩 구역 제목과 같다) · h3 · title · lede · body · small · caption
 * - 모서리: control 12 · card 16 · media 24 · pill
 * - 선: line 하나. 입력칸과 보조 버튼만 lineStrong.
 */
const FOCUS =
  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pub-ink";
const HEADING =
  "font-semibold text-pub-ink text-balance break-keep [&_em]:not-italic [&_em]:text-pub-ink-3";

export const pub = {
  /* ---------- Page ---------- */
  site: "min-h-screen bg-pub-page font-glass text-pub-ink [--font-sans:var(--font-glass)] leading-[1.6] break-keep wrap-break-word antialiased [text-rendering:optimizeLegibility]",
  container: "mx-auto w-full max-w-[1160px] px-5 md:px-10",
  containerNarrow: "mx-auto w-full max-w-[960px] px-5 md:px-10",
  containerProse: "mx-auto w-full max-w-[720px] px-5 md:px-8",
  section: "py-14 md:py-[72px] lg:py-24",
  sectionTight: "py-10 md:py-14",
  sectionHead: "mb-8 md:mb-12",
  band: "bg-pub-subtle",

  /* ---------- Type ---------- */
  /** 첫 화면 제목. 랜딩 히어로 제목(aside.com과 같은 48/40px, 굵기 470, 행간 1.08)과 같다. */
  display: `text-[40px] leading-[1.08] tracking-[-0.04em] md:text-[48px] font-[470] text-pub-ink text-balance break-keep [&_em]:not-italic [&_em]:text-pub-ink-3`,
  h1: `text-[clamp(28px,3.5vw,44px)] leading-[1.3] tracking-[-0.03em] ${HEADING}`,
  /** 랜딩 구역 제목(`tw.h2`)과 같다. 둘째 줄 `em`은 한 단계 옅게. */
  h2: `text-[clamp(28px,3.5vw,44px)] leading-[1.3] tracking-[-0.03em] ${HEADING}`,
  /** 두 칸 배치(공고 상세: 본문 한 칸 + 요약 카드 한 칸)의 페이지 제목. 긴 영문 직함이 세 줄로 넘어가지 않게 32px에서 멈춘다. */
  h1Column: `text-[28px] leading-[1.3] tracking-[-0.03em] lg:text-[32px] ${HEADING}`,
  /** 두 칸 배치(글 한 칸 + 그림 한 칸)의 제목. 32px에서 멈춘다. */
  h2Column: `text-[28px] leading-[1.3] tracking-[-0.03em] lg:text-[32px] ${HEADING}`,
  h3: `text-[20px] leading-[1.38] tracking-[-0.02em] md:text-[22px] lg:text-[24px] ${HEADING}`,
  title: "text-[17px] font-semibold leading-[1.5] tracking-[-0.012em] text-pub-ink",
  /** 랜딩 제목 아래 한 줄(`tw.lede`)과 같다. */
  lede: "text-[15.5px] leading-[1.6] tracking-[-0.005em] text-pub-ink-2 text-pretty md:text-[17px]",
  body: "text-[16px] leading-[1.7] text-pub-ink-2 text-pretty",
  /** 긴 글(소개 글, 공고 본문). 본문보다 줄 간격을 조금 넓힌다. */
  prose: "text-[16px] leading-[1.75] text-pub-ink-2 md:text-[17px]",
  small: "text-[14px] leading-[1.6] text-pub-ink-2",
  caption: "text-[13px] font-medium leading-[1.5] text-pub-ink-3",
  /** 눈썹 글. 공개 페이지의 포인트 색은 앱과 같은 action 하나다. */
  eyebrow: "text-[13px] font-semibold leading-[1.4] text-action",
  figure: "text-[32px] font-semibold leading-[1.15] tracking-[-0.03em] tabular-nums text-pub-ink md:text-[40px]",

  /* ---------- Surfaces ---------- */
  /** 흰 카드. 선 하나, 그림자 없음. */
  card: "rounded-[16px] border border-pub-line bg-pub-canvas",
  /** 회색 바탕 판. 그림·데모를 담는다. */
  panel: "rounded-[16px] bg-pub-subtle",
  /** 큰 그림·영상 틀. */
  media: "overflow-hidden rounded-[24px] bg-pub-subtle",
  /** 그림 판. 제품 그림을 가운데 두는 회색 판이고, 설명은 판 아래에 tileTitle·tileBody로 단다. */
  tile: "relative flex items-center justify-center overflow-hidden rounded-[16px] bg-pub-subtle",
  tileTitle: "text-[17px] font-semibold leading-[1.45] tracking-[-0.015em] text-pub-ink md:text-[18px]",
  tileBody: "text-[15px] leading-[1.7] text-pub-ink-2",
  divider: "border-pub-line",

  /* ---------- Controls ---------- */
  chip: "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-pub-line bg-pub-canvas px-3 text-[13px] font-medium text-pub-ink-2",
  input: [
    "h-11 w-full min-w-0 rounded-[12px] border border-pub-line-strong bg-pub-canvas px-4 text-[16px] text-pub-ink",
    "placeholder:text-pub-ink-3 transition-colors duration-150",
    "hover:border-pub-ink-3 focus:border-pub-ink focus:outline-none",
    "disabled:cursor-not-allowed disabled:opacity-60",
  ].join(" "),
  label: "text-[14px] font-medium text-pub-ink",
  link: `rounded-[4px] font-medium text-pub-ink underline decoration-pub-line-strong underline-offset-4 transition-colors hover:decoration-pub-ink ${FOCUS}`,
  focus: FOCUS,

  /* ---------- Nav ---------- */
  navHeight: "h-16",
  navLink: [
    "inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-full px-3.5 text-[14px] font-medium text-pub-ink-2",
    "transition-colors duration-150 hover:bg-pub-hover hover:text-pub-ink",
    "data-[open=true]:bg-pub-hover data-[open=true]:text-pub-ink",
    FOCUS,
  ].join(" "),
  navMenu:
    "absolute left-1/2 top-[calc(100%+8px)] min-w-[200px] rounded-[16px] border border-pub-line bg-pub-canvas p-1.5 shadow-[0_12px_32px_-16px_rgb(27_27_26/0.22)]",
  navMenuItem:
    "flex items-center gap-1 whitespace-nowrap rounded-[10px] px-3 py-2 text-[14px] font-medium text-pub-ink transition-colors duration-150 hover:bg-pub-hover focus-visible:bg-pub-hover focus-visible:outline-none",
} as const;

/**
 * 공개 페이지의 버튼. 모두 pill이고 그림자가 없다.
 * - primary: 잉크 검정. 한 화면의 주 행동 하나.
 * - secondary: 흰 바탕 + 선. 주 행동 옆의 보조 행동.
 * - ghost: 바탕 없음. 바·목록 안의 가벼운 행동.
 */
export const publicButton = cva(
  [
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium tracking-[-0.01em]",
    "transition-[background-color,border-color,color] duration-150 select-none",
    "disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
    FOCUS,
  ].join(" "),
  {
    variants: {
      variant: {
        // `pub-cta`는 모양 없는 표시다. 상담 버튼이 이 버튼 위에 겹치면 비켜 준다.
        primary: "pub-cta border border-black/15 bg-pub-ink text-white hover:bg-pub-ink-hover",
        secondary:
          "border border-pub-line-strong bg-pub-canvas text-pub-ink hover:border-pub-ink-4 hover:bg-pub-page",
        ghost: "text-pub-ink-2 hover:bg-pub-hover hover:text-pub-ink",
      },
      size: {
        // sm은 aside.com 앱 바 버튼(34px/14px), lg는 aside.com 주 버튼(44px/16px)과 같다. lg는 랜딩 `tw.cta`와 같다.
        sm: "h-[34px] px-4 text-[14px] [&_svg]:size-4",
        md: "h-10 px-[18px] text-[15px] [&_svg]:size-4",
        lg: "h-11 px-5 text-base [&_svg]:size-[18px]",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  }
);

export type PublicButtonVariants = VariantProps<typeof publicButton>;

/** 링크 버튼이 받는 모양. `bare`는 버튼 모양 없이 호출부 className만 쓴다(문장 안 링크 등). */
export type PublicLinkVariant = "primary" | "secondary" | "ghost" | "bare";
export type PublicButtonSize = "sm" | "md" | "lg";

export function publicLinkClass(
  variant: PublicLinkVariant = "primary",
  size: PublicButtonSize = "md",
  className?: string
) {
  if (variant === "bare") return className ?? "";
  // 호출부의 hidden·w-full 같은 값이 버튼 기본값(inline-flex 등)을 이기도록 합친다.
  return cn(publicButton({ variant, size }), className);
}
