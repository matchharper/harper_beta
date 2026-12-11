import { FluentEmoji } from "@lobehub/fluent-emoji";
import { ArrowRight, ChevronDown } from "lucide-react";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from "motion/react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import {
  logNetworkEvent,
  networkEntrySource,
  trackNetworkLink,
} from "@/lib/network/analytics";
import type { NetworkRequestDraft } from "@/lib/network/drafts";
import {
  NETWORK_REQUEST_KINDS,
  type NetworkRequestKind,
} from "@/lib/network/requests";
import {
  EASE,
  SectionReveal,
  TwoLineTitle,
} from "@/components/landing/temporal/primitives";
import CareerLandingFooter from "@/components/landing/CareerLandingFooter";
import { KO_LOGOS } from "@/components/landing/temporal/SocialProofSection";
import { tw } from "@/components/landing/temporal/tw";
import { HarperFace } from "./HarperFace";
import { NetworkFeatures } from "./NetworkFeatures";
import { NetworkHeroDemo } from "./NetworkHeroDemo";
import { NetworkSource } from "./NetworkSource";
import {
  NetworkRequestDialog,
  type NetworkDialogStart,
} from "./NetworkRequestDialog";

const CTA_LABEL = "필요한 사람을 알려주세요";
const MOCKUP_CUT = 64;
const MOCKUP_BOTTOM_GAP = 40;

/**
 * 계약·세금 답은 Notion '정규직 밖 인력 결제·증빙' 조사(4317277d26df800383ecfb8456d3086b) 결론을 따른다:
 * Harper가 원청으로 계약하고 전액 세금계산서를 발행하며, 일한 분께 드리는 대가의 원천징수는 Harper가 한다.
 */
const FAQ_GROUPS = [
  {
    label: "시작하기",
    items: [
      {
        q: "Harper는 사람인가요, AI인가요?",
        a: "Harper는 사람을 이어 주는 AI예요. 요청을 읽고 맞는 분을 찾아 먼저 묻는 일은 Harper가 하고, 소개하기 전에 Harper 팀이 내용을 한 번 더 확인해요.",
      },
      {
        q: "어떤 요청까지 받나요?",
        a: "사람이 필요한 일이면 형태는 상관없어요. 한 시간 자문부터 몇 달짜리 프로젝트, 행사 연사·심사위원, 사용자 인터뷰 참여자, 정규직 합류까지 받아요. 찾기 어려운 요청이면 그렇다고 먼저 말씀드려요.",
      },
      {
        q: "요청은 어떻게 쓰면 되나요?",
        a: "동료에게 부탁하듯 메일로 쓰시면 돼요. 어떤 일인지, 언제까지인지, 예산이나 사례비가 있는지 정도면 충분해요. 빠진 내용이 있으면 Harper가 답장으로 여쭤봐요.",
      },
      {
        q: "얼마나 걸리나요?",
        a: "요청을 받으면 찾을 수 있을지, 어느 정도 걸릴지부터 메일로 말씀드려요. 사람을 한꺼번에 모아 보내지 않고, 하겠다고 한 분부터 차례로 소개해요.",
      },
    ],
  },
  {
    label: "사람과 검증",
    items: [
      {
        q: "어디서 사람을 찾나요?",
        a: "먼저 Harper와 커리어 대화를 나눈 분들 중에서 찾아요. 맞는 분이 없으면 미리 확보해 둔 56만 명의 외부 네트워크에서 찾아요.",
      },
      {
        q: "소개받는 분은 어떻게 검증하나요?",
        a: "소개하기 전에 Harper가 그분과 먼저 대화해요. 경력과 이번 일에 맞는 경험이 있는지, 일정과 조건이 맞는지, 실제로 하고 싶어 하는지 확인하고, 하겠다는 분만 소개해요.",
      },
      {
        q: "맞는 사람을 못 찾으면 어떻게 되나요?",
        a: "그렇다고 바로 말씀드려요. 조건을 어떻게 바꾸면 찾을 수 있을지도 함께 말씀드리고, 맞지 않는 분을 숫자만 채워 소개하지 않아요.",
      },
    ],
  },
  {
    label: "계약과 비용",
    items: [
      {
        q: "비용은 어떻게 정해지나요?",
        a: "일하실 분께 드리는 금액에 Harper 수수료 10%를 더해요(부가세 별도). 일하실 분께 드릴 금액은 일의 형태와 기간에 따라 요청마다 달라서, 사람을 찾기 전에 견적을 메일로 먼저 드리고 동의하셔야 진행해요. 맞는 분을 찾지 못하면 비용은 없어요.",
      },
      {
        q: "비용 처리하고 세금계산서를 받을 수 있나요?",
        a: "네. 계약과 결제는 Harper와 하시고, Harper가 전체 금액에 대해 세금계산서를 발행해요. 회사에서는 외주용역비로 비용 처리하고 부가가치세 매입세액 공제도 받으실 수 있어요. 일하신 분께 드리는 대가의 원천징수와 신고는 Harper가 해요.",
      },
      {
        q: "인건비로 처리할 수 있나요?",
        a: "회사가 직접 고용하는 것이 아니라 Harper와 용역 계약을 맺는 방식이라, 장부에는 인건비가 아니라 외주용역비로 잡혀요. 4대 보험이나 원천징수 신고를 회사가 따로 할 필요가 없어요.",
      },
      {
        q: "계약서는 누구와 쓰나요?",
        a: "회사는 Harper와 용역 계약을 맺고, 일하실 분과의 계약은 Harper가 따로 맺어요. 산출물 권리나 비밀유지처럼 필요한 조항은 회사와 맺는 계약에 넣어요.",
      },
      {
        q: "파트타임·계약직도 같은 방식인가요?",
        a: "근로계약을 맺는 일이면 회사와 그분이 직접 계약하세요. Harper는 맞는 분을 찾아 소개하는 데까지 하고, 이때는 수수료를 받지 않아요.",
      },
    ],
  },
  {
    label: "보안과 개인정보",
    items: [
      {
        q: "보낸 요청은 누가 보나요?",
        a: "Harper와 Harper 팀만 봐요. 사람들에게 물을 때는 일에 필요한 내용만 전하고, 회사 이름을 밝히지 말아 달라고 하시면 그렇게 여쭤봐요.",
      },
      {
        q: "비밀유지계약(NDA)을 맺을 수 있나요?",
        a: "네. 회사와 맺는 계약에 비밀유지 조항을 넣고, 일하실 분께도 같은 조건으로 비밀유지 약정을 받아요. 따로 쓰시는 NDA 양식이 있으면 그걸로 받아요.",
      },
      {
        q: "연락처는 언제 공유되나요?",
        a: "양쪽이 모두 하겠다고 한 뒤에 소개 메일로 서로를 이어 드려요. 그 전에는 회사에도, 그분께도 상대의 연락처를 알려 드리지 않아요.",
      },
    ],
  },
] as const;

/** 요청 종류마다 실제로 들어올 법한 요청 한 줄. */
/** 둘러보기 카드와 같은 Fluent 3D 이모지. */
const KIND_ICONS: Record<NetworkRequestKind, string> = {
  advice: "💬",
  project: "🛠️",
  parttime: "🗓️",
  task: "📝",
  speaker: "🎤",
  research: "📋",
  fulltime: "🤝",
  other: "✨",
};

const KIND_EXAMPLES: Record<NetworkRequestKind, string> = {
  advice: "LLM 서빙 비용을 절반으로 줄여 본 분과 한 시간",
  project: "6주 동안 데이터 파이프라인을 같이 짤 엔지니어",
  parttime: "주 2일, 석 달 동안 재무·세무를 정리해 줄 분",
  task: "투자 자료 영문 번역과 원어민 검수",
  speaker: "해커톤 심사위원과 사내 세미나 연사",
  research: "물류 현장 관리자 8명 사용자 인터뷰",
  fulltime: "첫 B2B 세일즈를 맡을 사람",
  other: "공동창업자 후보와의 가벼운 커피챗",
};

function CtaButton({
  onClick,
  className,
  label = CTA_LABEL,
}: {
  onClick: () => void;
  className?: string;
  label?: string;
}) {
  return (
    <button type="button" onClick={onClick} className={cn(tw.cta, className)}>
      {label}
      <ArrowRight className={cn("size-4", tw.ctaArrow)} strokeWidth={2} />
    </button>
  );
}

function AppBar({ onCta }: { onCta: () => void }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <header data-scrolled={scrolled} className={tw.navBar}>
      <div className="mx-auto flex h-[60px] max-w-[1240px] items-center gap-6 px-4 md:px-8">
        <a href="#top" className={cn("flex items-center", tw.focusRing)}>
          <Image
            src="/svgs/logov2.svg"
            alt="Harper"
            width={66}
            height={30}
            priority
          />
        </a>
        <nav
          aria-label="페이지 안내"
          className="hidden items-center gap-1 md:flex"
        >
          <a href="#requests" className={tw.navLink}>
            받는 요청
          </a>
          <a href="#how" className={tw.navLink}>
            연결 방식
          </a>
          <a href="#faq" className={tw.navLink}>
            자주 묻는 질문
          </a>
        </nav>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onCta}
          className={cn(tw.cta, "h-9 px-4 text-[14px]")}
        >
          시작하기
        </button>
      </div>
    </header>
  );
}

function Hero({ onCta }: { onCta: () => void }) {
  const reducedMotion = useReducedMotion();
  // 운영 랜딩 첫 화면과 같다. 섹션 아래쪽이 보일 때 창이 경계에서 잘려 있다가, 더 내리면 위로 올라온다.
  const sectionRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["end end", "end 20%"],
  });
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
        src="/images/hero-sky.jpg"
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
          필요한 사람이 있다면
          <br />
          제가 연결해드릴게요.
        </motion.h1>
        <motion.p
          className={cn(tw.heroLede, "mt-5 max-w-[760px] text-balance md:mt-6")}
          {...enter(0.08)}
        >
          저는 특별한 네트워크를 가진 AI 에이전트, Harper입니다.
          <br />
          한 시간 자문부터 몇 주짜리 프로젝트, 파트타임, 행사 연사까지.
          <br className="hidden md:block" /> 알려주시면 제가 맞는 분께 먼저
          묻고, 하겠다는 분만 소개해요.
        </motion.p>
        <motion.div className="mt-7" {...enter(0.16)}>
          <CtaButton onClick={onCta} />
        </motion.div>
      </div>
      <motion.div
        className="relative z-10 mx-auto mt-14 w-[calc(100%-24px)] max-w-[1320px] md:mt-20 md:w-[calc(100%-120px)]"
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
          <NetworkHeroDemo />
        </motion.div>
      </motion.div>
    </section>
  );
}

function Logos() {
  return (
    <section className="pb-6 pt-16 md:pb-10 md:pt-20">
      <div className={tw.shell}>
        <SectionReveal>
          <h2 className="text-center text-[15px] font-medium text-pub-ink-2 md:text-base">
            Harper와 이야기 나눈 분들이 일해 온 곳
          </h2>
          <ul className="mx-auto mt-8 grid max-w-[880px] grid-cols-5 items-center gap-x-4 gap-y-8 md:mt-10 md:gap-x-10 md:gap-y-10">
            {KO_LOGOS.map((logo) => (
              <li key={logo.name} className="flex justify-center">
                <span
                  className={cn(
                    "relative h-5 w-full opacity-70 grayscale brightness-[0.55] md:h-7",
                    logo.scale
                  )}
                  style={{ maxWidth: logo.width }}
                >
                  <Image
                    src={logo.src}
                    alt={logo.name}
                    fill
                    sizes={`${logo.width * 2}px`}
                    className="object-contain"
                  />
                </span>
              </li>
            ))}
          </ul>
        </SectionReveal>
      </div>
    </section>
  );
}

function Requests({ onPick }: { onPick: (kind: NetworkRequestKind) => void }) {
  return (
    <section id="requests" className="scroll-mt-16 py-14 md:py-24">
      <div className={tw.shell}>
        <SectionReveal className="max-w-[640px] lg:max-w-none">
          <TwoLineTitle
            lines={["사람이 필요한 일이면", "무엇이든 부탁하세요."]}
            className="text-[28px] text-balance lg:text-[34px]"
          />
          <p className={cn(tw.lede, "mt-5 md:mt-6 lg:whitespace-nowrap")}>
            공고를 올리기엔 작고, 아는 사람에게 묻기엔 막막한 일들이 있어요.
            어떤 형태든 Harper가 맞는 분을 찾아요.
          </p>
          <p className={cn(tw.lede, "mt-1")}>
            사전 미팅도, 결제도 필요하지 않아요.
          </p>
        </SectionReveal>
        <SectionReveal className="mt-10 md:mt-14">
          <ul className="grid grid-cols-1 border-t border-pub-line md:grid-cols-2 md:gap-x-14">
            {NETWORK_REQUEST_KINDS.map((kind) => (
              <li key={kind.id} className="border-b border-pub-line">
                <button
                  type="button"
                  onClick={() => onPick(kind.id)}
                  className={cn(
                    "group flex w-full items-center gap-4 py-4 text-left md:gap-5 md:py-5",
                    tw.focusRing
                  )}
                >
                  <span className="flex size-10 flex-none items-center justify-center transition-transform duration-300 ease-out group-hover:-translate-y-0.5 group-hover:scale-110">
                    <FluentEmoji
                      emoji={KIND_ICONS[kind.id]}
                      size={36}
                      type="3d"
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15.5px] font-semibold tracking-[-0.015em]">
                      {kind.label}
                    </span>
                    <span className="mt-0.5 block text-[14.5px] leading-[1.5] text-pub-ink-3 transition-colors duration-200 group-hover:text-pub-ink-2">
                      {KIND_EXAMPLES[kind.id]}
                    </span>
                  </span>
                  <ArrowRight
                    className="size-4 flex-none -translate-x-1 text-pub-ink opacity-0 transition-[opacity,transform] duration-200 group-hover:translate-x-0 group-hover:opacity-100"
                    strokeWidth={2}
                  />
                </button>
              </li>
            ))}
          </ul>
        </SectionReveal>
      </div>
    </section>
  );
}

function Faq() {
  const [group, setGroup] = useState(0);
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const items = FAQ_GROUPS[group].items;
  return (
    <section id="faq" className="scroll-mt-16 py-14 md:py-24">
      <div
        className={cn(
          tw.shell,
          "grid grid-cols-1 gap-10 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)] md:gap-16 lg:gap-24"
        )}
      >
        <SectionReveal className="md:sticky md:top-28 md:self-start">
          <h2 className={cn(tw.h2, "text-balance")}>자주 묻는 질문</h2>
          <p className={cn(tw.lede, "mt-4")}>
            더 궁금한 점은{" "}
            <a
              href="mailto:hello@matchharper.com"
              className="text-pub-ink underline decoration-pub-line underline-offset-4"
            >
              hello@matchharper.com
            </a>
            으로 물어봐 주세요.
          </p>
          <div
            role="tablist"
            aria-label="질문 분류"
            className="mt-8 flex flex-wrap gap-2 md:flex-col md:items-start md:gap-1"
          >
            {FAQ_GROUPS.map((item, i) => {
              const active = i === group;
              return (
                <button
                  key={item.label}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setGroup(i);
                    setOpenIndex(0);
                  }}
                  className={cn(
                    "relative h-9 rounded-full px-4 text-[14.5px] transition-colors duration-200 md:-ml-4",
                    active
                      ? "text-pub-ink"
                      : "text-pub-ink-3 hover:text-pub-ink",
                    tw.focusRing
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId="faq-group"
                      className="absolute inset-0 rounded-full bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_2px_6px_-2px_rgb(20_30_45/0.12)]"
                      transition={{
                        type: "spring",
                        stiffness: 420,
                        damping: 34,
                      }}
                    />
                  ) : null}
                  <span className="relative">{item.label}</span>
                </button>
              );
            })}
          </div>
        </SectionReveal>
        <SectionReveal>
          <AnimatePresence mode="wait" initial={false}>
            <motion.ul
              key={group}
              className="border-t border-pub-line"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.3, ease: EASE }}
            >
              {items.map((item, i) => {
                const open = openIndex === i;
                return (
                  <li key={item.q} className="border-b border-pub-line">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => {
                        if (!open) logNetworkEvent(`network_faq:${item.q}`);
                        setOpenIndex(open ? null : i);
                      }}
                      className={cn(
                        "flex w-full items-center gap-4 py-5 text-left md:py-6",
                        tw.focusRing
                      )}
                    >
                      <span className="flex-1 text-[16.5px] font-semibold tracking-[-0.02em] md:text-[17.5px]">
                        {item.q}
                      </span>
                      <ChevronDown
                        className={cn(
                          "size-[18px] flex-none text-pub-ink-3 transition-transform duration-300",
                          open && "rotate-180"
                        )}
                        strokeWidth={1.8}
                      />
                    </button>
                    <AnimatePresence initial={false}>
                      {open ? (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.3, ease: EASE }}
                          className="overflow-hidden"
                        >
                          <p className="max-w-[640px] pb-6 pr-8 text-[15.5px] leading-[1.75] text-pub-ink-2">
                            {item.a}
                          </p>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </li>
                );
              })}
            </motion.ul>
          </AnimatePresence>
        </SectionReveal>
      </div>
    </section>
  );
}

function Closing({ onCta }: { onCta: () => void }) {
  return (
    <section className="relative h-[480px] w-full overflow-hidden md:h-[560px]">
      {/* 덮개 색으로 가리면 위 끝에 그림이 비쳐 선이 생긴다. 그림 자체를 위에서부터 투명하게 지워 페이지 바탕과 이어지게 한다. */}
      <div className="absolute inset-0 [mask-image:linear-gradient(180deg,transparent_0%,rgb(0_0_0/0.12)_30%,rgb(0_0_0/0.55)_55%,#000_85%)]">
        <Image
          src="/images/river.jpg"
          alt=""
          fill
          sizes="100vw"
          className="object-cover object-[center_75%]"
        />
      </div>
      <div className="relative flex flex-col items-center px-5 pt-20 text-center md:pt-24">
        <SectionReveal className="flex flex-col items-center">
          <h2 className={cn(tw.h2, "text-balance")}>
            지금 필요한 사람이
            <br />
            있으신가요?
          </h2>
          <CtaButton onClick={onCta} className="mt-8" />
          <p className="mt-4 text-[14px] font-medium text-pub-ink/75">
            소개가 성사될 때만, 일하실 분께 드리는 금액의 10%를 받아요.
          </p>
        </SectionReveal>
      </div>
    </section>
  );
}

/** Harper가 보낸 메일의 링크로 들어온 사람에게 미리 써 둔 요청이 있다는 것을 알린다. */
function DraftNotice({
  draft,
  onOpen,
}: {
  draft: NetworkRequestDraft;
  onOpen: () => void;
}) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex justify-center px-3 md:bottom-6">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, delay: 0.8, ease: EASE }}
        className="pointer-events-auto flex max-w-[560px] items-center gap-3 rounded-[18px] bg-white/92 py-2.5 pl-3 pr-2.5 shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_18px_40px_-16px_rgb(20_30_45/0.45)] backdrop-blur-[20px]"
      >
        <HarperFace size={34} live />
        <p className="min-w-0 flex-1 text-[13.5px] leading-[1.5]">
          <span className="font-semibold">{draft.company}</span>에서 올리신{" "}
          {draft.postLabel}을 보고 요청을 미리 써 두었어요.
        </p>
        <button
          type="button"
          onClick={onOpen}
          className={cn(tw.cta, "h-9 flex-none px-3.5 text-[13.5px]")}
        >
          열어 보기
        </button>
      </motion.div>
    </div>
  );
}

export function NetworkLanding({
  draftCode,
  draft,
}: {
  draftCode: string | null;
  draft: NetworkRequestDraft | null;
}) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<NetworkDialogStart>({
    draftCode: draftCode ?? undefined,
    draft,
  });
  const openWith = (next: NetworkDialogStart) => {
    setStart(next);
    setOpen(true);
  };
  // 메일 링크로 들어온 경우 어느 버튼을 눌러도 미리 써 둔 요청이 열린다.
  const openCta = (place: string) => {
    logNetworkEvent(`network_cta:${place}`);
    trackNetworkLink(draftCode, "cta");
    openWith({ draftCode: draftCode ?? undefined, draft });
  };

  useEffect(() => {
    logNetworkEvent(`network_view:${networkEntrySource(draftCode)}`);
    trackNetworkLink(draftCode, "visit");
    // 페이지를 열 때 한 번만 남긴다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={cn("career-landing-preview", tw.page)}>
      <AppBar onCta={() => openCta("appbar")} />
      <main>
        <Hero onCta={() => openCta("hero")} />
        <Logos />
        <Requests
          onPick={(kind) => {
            logNetworkEvent(`network_cta:kind_card:${kind}`);
            trackNetworkLink(draftCode, "cta");
            openWith(
              draft ? { draftCode: draftCode ?? undefined, draft } : { kind }
            );
          }}
        />
        <NetworkFeatures />
        <NetworkSource />
        <Faq />
        <Closing onCta={() => openCta("closing")} />
      </main>
      <CareerLandingFooter
        audience="company"
        careerStartHref="/career?lang=ko"
        locale="ko"
        showLocaleSwitcher={false}
      />
      {draft && !open ? <DraftNotice draft={draft} onOpen={() => openCta("draft_notice")} /> : null}
      <NetworkRequestDialog open={open} start={start} onOpenChange={setOpen} />
    </div>
  );
}
