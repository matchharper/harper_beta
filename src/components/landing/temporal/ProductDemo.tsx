import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Archive,
  ArrowRight,
  ArrowUp,
  Bookmark,
  Check,
  ChevronRight,
  FileText,
  Plus,
  Settings,
} from "lucide-react";
import Image from "next/image";
import { FluentEmoji } from "@lobehub/fluent-emoji";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/cn";
import {
  EASE,
  RichText,
  WorkingDots,
  useSceneTimeline,
  useTypewriter,
  useC,
} from "./primitives";
import { tw } from "./tw";
import type { CarouselBlock } from "./types";

/**
 * 랜딩 첫 화면의 제품 목업. 실제 /career(Floating Sky)와 같은 배치·표면을 고정 크기로 그리고 화면 너비에 맞춰 줄인다.
 * 히어로 문구를 한 번의 흐름으로 보여 준다.
 * 지금 할 일을 물으면 → Harper가 공고·회사 소식·공고 없는 팀까지 찾아 답하고 → 오른쪽 "지금 할 일"에
 * 대표에게 보낼 메일과 이력서를 고쳐 둔 지원이 올라오면 → 사용자가 메일을 확인하고 보내기를 눌러 진행 중이 하나 는다.
 * 사용자가 누르기 전에는 아무것도 나가지 않는다는 점도 함께 보인다.
 * 영어 화면은 해외 사용자가 보므로 한국 회사·서울 대신 해외 회사·도시를 쓴다.
 */

type DemoCopy = ReturnType<typeof useDemoCopy>;
type Viewport = "desktop" | "mobile";

const SIZE: Record<Viewport, { width: number; height: number }> = {
  desktop: { width: 1440, height: 820 },
  mobile: { width: 390, height: 760 },
};

// 0 대기 · 1 입력 · 2 전송 · 3~5 일하는 중(공고 → 회사 소식 → 대표 찾기) · 6 답변
// 7 할 일 도착 · 8 메일 확인으로 이동 · 9 누름 · 10 초안 · 11 보내기로 이동 · 12 누름 · 13 보냄 · 14 정리
const STEPS = [
  800, 2000, 600, 1000, 1000, 1000, 2600, 1400, 900, 450, 2800, 800, 450, 3600,
  600,
] as const;
const STATIC_STEP = 10;
const FADE_STEP = 14;

/** 목업 대화·화면 문구. 한국어·영어를 `c("한글", "English")`로 나란히 적는다. */
function useDemoCopy() {
  const c = useC();
  return {
    nav: {
      chat: c("채팅", "Chat"),
      opportunities: c("기회", "Opportunities"),
      settings: c("설정", "Settings"),
    },
    time: c("오늘 오후 2:37", "Today 2:37 PM"),
    prompt: c(
      "이직을 하려고 하는데 지금 할 일 알려줘.",
      "I’m thinking about changing jobs. What should I do now?"
    ),
    placeholder: c(
      "원하는 방향을 편하게 말해주세요. @로 기회를 골라 물어볼 수 있어요.",
      "Tell me what you’re looking for. Use @ to ask about an opportunity."
    ),
    chips: [
      c("기회 더 찾아줘", "Find more opportunities"),
      c("커리어 상담", "Career coaching"),
    ],
    working: [
      c("채용 공고 214개 살펴보는 중", "Reading 214 job posts"),
      c("회사 투자·채용 소식 읽는 중", "Reading funding and hiring news"),
      c("공고 없는 팀의 대표 찾는 중", "Finding founders at teams without openings"),
    ],
    worked: c("3분 41초 동안 작업", "Worked for 3m 41s"),
    posting: {
      heading: c(
        "1. Cognition — AI 코딩 에이전트 Devin",
        "1. Mistral AI — open-weight frontier models"
      ),
      role: "Forward Deployed Engineer",
      meta: c("서울 · 풀타임 · 직접 지원", "London · Full-time · Apply directly"),
      body: c(
        "5월에 **10억 달러 넘게** 투자받았고, 기업가치는 **260억 달러**예요. 고객사에 Devin을 붙이는 일이라 결제 백엔드 경험이 바로 쓰여요. {{투자 기사}}",
        "Raised **€1.7B** at an **€11.7B** valuation. You’d deploy Mistral’s models inside customers’ systems, so your payments backend work applies directly. {{Funding news}}"
      ),
      applyVia: c(
        "**지원 경로:** {{공식 채용 페이지}}",
        "**Apply via:** {{Careers page}}"
      ),
      archive: c("보관하기", "Archive"),
      save: c("저장하기", "Save"),
      apply: c("지원하기", "Apply"),
    },
    rest: [
      { kind: "h", text: "2. Anthropic — Claude" },
      {
        kind: "p",
        text: c(
          "6월에 **서울 오피스**를 열었고, 서울에서 **Applied AI Architect**를 뽑고 있어요. 파트너사와 Claude 기반 시스템을 설계하는 일이라 백엔드 설계 경험과 맞닿아요. {{서울 오피스 소식}}",
          "Is hiring an **Applied AI Architect** in London, designing Claude-based systems with partners. Your backend design experience fits. {{Careers page}}"
        ),
      },
      {
        kind: "h",
        text: c(
          "3. Brindle — 가맹점 정산 에이전트",
          "3. Brindle — settlement agents for merchants"
        ),
      },
      {
        kind: "p",
        text: c(
          "정산·환불 문의를 처리하는 에이전트를 만드는 **시드 단계 6명 팀**이에요. 채용 페이지엔 없지만, 한서준 대표가 10월에 첫 백엔드 엔지니어를 찾는다고 올렸어요.",
          "A **6-person seed-stage team** building agents that handle settlement and refund requests. No opening on their careers page, but CEO Maya Collins wrote in October that she’s looking for a first backend engineer."
        ),
      },
      {
        kind: "p",
        text: c(
          "Brindle 대표에게 보낼 메일을 써 뒀어요. **보내기 전에 확인해 주세요.**",
          "I drafted an email to Brindle’s CEO. **Please review it before it goes out.**"
        ),
      },
    ] satisfies CarouselBlock[],
    followups: {
      date: c("11월 10일 화요일 · 오후 2:41", "Tuesday, November 10 · 2:41 PM"),
      heading: c("지금 할 일", "To do"),
      empty: c(
        "Harper가 찾아 둔 일 중 확인할 것이 여기에 올라와요.",
        "Anything Harper needs you to check shows up here."
      ),
      close: c("닫기", "Close"),
      brindle: {
        title: c(
          "Brindle 대표에게 보낼 메일 확인",
          "Review your email to Brindle’s CEO"
        ),
        body: c(
          "채용 페이지에 없는 기회라 한서준 대표에게 보낼 메일을 써 뒀어요. 아직 보내지 않았어요.",
          "There’s no opening on their careers page, so I drafted a note to CEO Maya Collins. Nothing has been sent."
        ),
        action: c("메일 확인하기", "Review email"),
        doneTitle: c("Brindle 대표에게 보냈어요", "Sent to Brindle’s CEO"),
        doneBody: c(
          "오후 2:43에 보냈어요. 답장이 오면 바로 알려 드릴게요.",
          "Sent at 2:43 PM. I’ll let you know as soon as they reply."
        ),
      },
      draft: {
        to: c("받는 사람", "To"),
        toValue: c("한서준 · Brindle 대표", "Maya Collins · CEO, Brindle"),
        subject: c(
          "정산 시스템 4년, Brindle 첫 백엔드 자리 이야기 나누고 싶어요",
          "4 years on settlement systems — interested in Brindle’s first backend role"
        ),
        body: c(
          "서준님, 10월에 첫 백엔드 엔지니어를 찾는다고 올리신 글 보고 연락드려요. 결제 회사에서 4년 동안 정산·환불 시스템을 만들었고, Brindle이 푸는 문제와 가까워서 한번 이야기 나눠 보고 싶어요.",
          "Hi Maya — I saw your October post about hiring a first backend engineer. I spent 4 years building settlement and refund systems at a payments company, which is close to what Brindle is solving. Would love to chat."
        ),
        attachment: c("이력서.pdf", "resume.pdf"),
        edit: c("고치기", "Edit"),
        send: c("보내기", "Send"),
      },
      ready: {
        company: c("Naver Labs", "Notion"),
        // Naver Labs 로고는 naverlabs.com의 정사각형 공유 이미지를 줄인 것이라 칸을 꽉 채운다. Notion 로고는 여백을 둔다.
        logo: c("/images/logos/naverlabs.png", "/images/logos/notion.svg"),
        logoClassName: c("object-cover", "object-contain p-[3px]"),
        title: c("Naver Labs 지원 준비 마쳤어요", "Your Notion application is ready"),
        body: c(
          "ML Engineer에 맞게 호진님의 경험에 기반해서 이력서를 조금 수정했어요. 확인해 주시면 바로 대신 지원하고 알려 드릴게요.",
          "I tailored your resume to the ML Engineer role based on your experience. Once you confirm, I’ll apply for you and let you know."
        ),
        attachment: c("이력서_NaverLabs.pdf", "Resume_Notion.pdf"),
        action: c("지원하기", "Apply"),
      },
      summary: c("지원 현황", "Applications"),
      counts: [
        { key: "recommended", label: c("추천", "Recommended"), value: 24 },
        { key: "saved", label: c("저장함", "Saved"), value: 5 },
        { key: "inProgress", label: c("진행중", "In progress"), value: 2 },
      ],
    },
    // 둘러보기 카드 문구는 운영 career_explore_cards에서 가져왔다(12/8).
    explore: {
      heading: c("둘러보기", "Explore"),
      all: c("전체 보기", "View all"),
      start: c("시작", "Start"),
      cards: [
        {
          icon: "🔔",
          title: c(
            "당근·토스 등 원하는 회사의 새 공고를 매일 확인해 알려 드릴게요",
            "I’ll check Stripe, Figma, or any company you like for new roles every day"
          ),
          description: c(
            "관심 회사에 맞는 자리가 열리면 그날 알려 드려요. 맞지 않는 공고로는 연락하지 않아요.",
            "When a role that fits opens, you hear the same day. No pings for roles that don’t fit."
          ),
          category: c("지켜보기", "Watch"),
        },
        {
          icon: "📮",
          title: c(
            "지원하려는 곳을 알려 주세요. 맞춤 이력서까지 준비할게요",
            "Tell me where you want to apply. I’ll tailor your resume too"
          ),
          description: c(
            "원티드, 링크드인, 회사 채용 페이지 어디서 본 공고든 링크만 주시면 돼요.",
            "Wherever you saw the posting, just send me the link."
          ),
          category: c("지원", "Apply"),
        },
        {
          icon: "🛤️",
          title: c(
            "원하는 회사를 알려주세요. 이직 가능한 경로를 전부 찾아볼게요.",
            "Name a company. I’ll find every way in."
          ),
          description: c(
            "열린 공고만 보지 않아요. 다른 팀의 자리, 소개해 줄 사람, 채용을 정하는 사람에게 직접 연락하는 길까지 모두 찾아요.",
            "Not just open postings: other teams, people who can introduce you, and the person who makes the hiring call."
          ),
          category: c("기회 찾기", "Find opportunities"),
        },
      ],
    },
  };
}

/** 랜딩 첫 화면에 넣는 제품 목업 창. 너비는 부모가 정한다. */
export function ProductDemoWindow() {
  const copy = useDemoCopy();
  return <DemoWindow copy={copy} />;
}

function DemoWindow({ copy }: { copy: DemoCopy }) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [frameWidth, setFrameWidth] = useState(0);

  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const update = () => setFrameWidth(node.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const viewport: Viewport =
    frameWidth > 0 && frameWidth < 640 ? "mobile" : "desktop";
  const size = SIZE[viewport];
  const scale = frameWidth ? frameWidth / size.width : 1;

  const radius = viewport === "mobile" ? 34 : 22;

  return (
    <div
      className={cn(
        "relative mx-auto shadow-[0_40px_80px_-30px_rgb(10_30_60/0.45)]",
        viewport === "mobile" && "max-w-[390px]"
      )}
      style={{ borderRadius: radius }}
    >
      <div
        className="relative overflow-hidden bg-[#f3f5f8]"
        style={{
          borderRadius: radius,
          clipPath: `inset(0 round ${radius}px)`,
        }}
      >
        {viewport === "desktop" ? (
          <div className="flex h-8 items-center gap-2 bg-[#eef1f5] px-3.5 shadow-[inset_0_-0.5px_0_rgb(0_0_0/0.08)]">
            <span className="size-2.5 rounded-full bg-[#ff5f57]" />
            <span className="size-2.5 rounded-full bg-[#febc2e]" />
            <span className="size-2.5 rounded-full bg-[#28c840]" />
          </div>
        ) : null}
        <div
          ref={frameRef}
          className="relative w-full"
          style={{
            height: frameWidth ? size.height * scale : undefined,
            aspectRatio: frameWidth
              ? undefined
              : `${size.width} / ${size.height}`,
          }}
        >
          {frameWidth ? (
            <div
              className="absolute left-0 top-0 origin-top-left"
              style={{
                width: size.width,
                height: size.height,
                transform: `scale(${scale})`,
              }}
            >
              <DemoScene copy={copy} viewport={viewport} />
            </div>
          ) : null}
        </div>
      </div>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.55)]"
        style={{ borderRadius: radius }}
      />
    </div>
  );
}

type TodoState = "pending" | "draft" | "done";

function DemoScene({ copy, viewport }: { copy: DemoCopy; viewport: Viewport }) {
  const sceneRef = useRef<HTMLDivElement | null>(null);
  const reducedMotion = useReducedMotion();
  const timelineStep = useSceneTimeline(sceneRef, STEPS, { amount: 0.4 });
  const step = reducedMotion ? STATIC_STEP : timelineStep;
  const compact = viewport === "mobile";

  const typed = useTypewriter(copy.prompt, step === 1, { speed: 36 });
  const todosShown = step >= 7;
  const brindleState: TodoState =
    step >= 13 ? "done" : step >= 10 ? "draft" : "pending";
  const pressing = step === 9 || step === 12;

  const reviewRef = useRef<HTMLSpanElement | null>(null);
  const sendRef = useRef<HTMLSpanElement | null>(null);
  const cursorTarget: RefObject<HTMLElement | null> | null =
    step === 8 || step === 9
      ? reviewRef
      : step === 11 || step === 12
        ? sendRef
        : null;
  const cursor = useCursorPosition(sceneRef, cursorTarget, step);

  const brindle = copy.followups.brindle;
  const brindleCard = (
    <TodoCard
      title={brindleState === "done" ? brindle.doneTitle : brindle.title}
      body={brindleState === "done" ? brindle.doneBody : brindle.body}
      action={brindle.action}
      actionStyle="link"
      close={copy.followups.close}
      state={brindleState}
      draft={copy.followups.draft}
      actionRef={reviewRef}
      sendRef={sendRef}
      compact={compact}
    />
  );
  const ready = copy.followups.ready;
  const readyCard = (
    <TodoCard
      company={{
        name: ready.company,
        logo: ready.logo,
        logoClassName: ready.logoClassName,
      }}
      title={ready.title}
      body={ready.body}
      attachment={ready.attachment}
      action={ready.action}
      actionStyle="button"
      close={copy.followups.close}
      state="pending"
      compact={compact}
    />
  );

  return (
    <div
      ref={sceneRef}
      className="career-sky-canvas relative isolate h-full w-full overflow-hidden"
      style={{ fontFamily: "var(--career-font-family)" }}
      inert
    >
      <motion.div
        className="absolute inset-0"
        animate={{ opacity: step === FADE_STEP ? 0 : 1 }}
        transition={{ duration: step === FADE_STEP ? 0.45 : 0.6, ease: EASE }}
      >
        <TopBar
          copy={copy}
          compact={compact}
          newCount={step >= 6 ? 15 : 12}
        />

        {compact ? (
          <div className="absolute inset-0 pt-16">
            <ChatColumn copy={copy} compact step={step} typed={typed} />
            <AnimatePresence>
              {todosShown ? (
                <motion.div
                  key="sheet"
                  className="absolute inset-x-0 bottom-0 z-30 bg-linear-to-b from-transparent via-[#eef2f7]/80 to-[#eef2f7] px-3 pb-4 pt-16"
                  initial={{ opacity: 0, y: 40 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 24 }}
                  transition={{ duration: 0.5, ease: EASE }}
                >
                  {brindleCard}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        ) : (
          <div className="absolute inset-0 grid grid-cols-[minmax(0,1fr)_440px] grid-rows-[minmax(0,1fr)] gap-12 pl-7 pr-10">
            <ChatColumn copy={copy} step={step} typed={typed} />
            <aside className="relative flex min-h-0 flex-col pb-0 pt-[84px]">
              <div className="text-[12.5px] text-(--tl-ink-3)">
                {copy.followups.date}
              </div>
              <div className="mt-1 flex items-baseline gap-2 text-[22px] font-light tracking-[-0.3px] text-(--tl-ink)">
                {copy.followups.heading}
                <RollingNumber
                  value={todosShown ? (brindleState === "done" ? 1 : 2) : 0}
                />
              </div>
              {/* 실제 /career처럼 지금 할 일 → 지원 현황 → 둘러보기 순서로 쌓고, 창 아래로 넘치는 부분은 흐리게 잘린다. */}
              <div
                className="-mx-2 min-h-0 flex-1 overflow-hidden px-2"
                style={{
                  WebkitMaskImage:
                    "linear-gradient(180deg, #000 calc(100% - 64px), transparent)",
                  maskImage:
                    "linear-gradient(180deg, #000 calc(100% - 64px), transparent)",
                }}
              >
              <div className="mt-5 flex flex-col gap-3">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {todosShown ? (
                      [
                        <motion.div
                          key="brindle"
                          initial={{ opacity: 0, y: 16 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.5, ease: EASE }}
                        >
                          {brindleCard}
                        </motion.div>,
                        <motion.div
                          key="ready"
                          initial={{ opacity: 0, y: 16 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.5, delay: 0.15, ease: EASE }}
                        >
                          {readyCard}
                        </motion.div>,
                      ]
                    ) : (
                      <motion.p
                        key="empty"
                        className="rounded-(--career-radius-card) border border-dashed border-black/10 px-[18px] py-6 text-[14px] text-(--tl-ink-3)"
                        exit={{ opacity: 0, transition: { duration: 0.2 } }}
                      >
                        {copy.followups.empty}
                      </motion.p>
                    )}
                  </AnimatePresence>
                </div>
                <SummaryCard
                  copy={copy.followups}
                  inProgress={brindleState === "done" ? 3 : 2}
                />
                <ExploreSection copy={copy.explore} />
              </div>
            </aside>
          </div>
        )}

        <Cursor position={cursor} pressing={pressing} compact={compact} />
      </motion.div>
    </div>
  );
}

/* ---------------- Top bar ---------------- */

function TopBar({
  copy,
  compact,
  newCount,
}: {
  copy: DemoCopy;
  compact: boolean;
  newCount: number;
}) {
  return (
    <header className="absolute inset-x-0 top-0 z-20 grid h-16 grid-cols-[1fr_auto_1fr] items-center px-7">
      {/* 오른쪽 프로필 사진과 같은 원 안에 Harper 얼굴을 둔다. */}
      <span className="flex size-9 items-center justify-center rounded-full bg-white/70 shadow-[0_1px_0_rgb(255_255_255/0.9)_inset,0_0_0_1px_rgb(255_255_255/0.55),0_6px_16px_-6px_rgb(30_25_20/0.25)]">
        <Image src="/svgs/face.svg" alt="" width={20} height={21} />
      </span>
      <div className={cn(tw.glass, "relative flex rounded-full p-[3px]")}>
        <span className="flex h-10 items-center rounded-full bg-[#1d1d1f] px-4 text-[14px] text-white shadow-[0_6px_14px_-8px_rgb(0_0_0/0.6)]">
          {copy.nav.chat}
        </span>
        <span className="flex h-10 items-center gap-1.5 px-4 text-[14px] text-(--tl-ink)">
          {copy.nav.opportunities}
          <span className="flex h-[18px] min-w-[18px] items-center justify-center overflow-hidden rounded-full bg-[#1d1d1f] px-1 text-[11px] font-medium tabular-nums text-white">
            <RollingNumber value={newCount} />
          </span>
        </span>
      </div>
      <div className="flex items-center justify-end gap-3.5">
        {!compact ? (
          <span className="flex items-center gap-1.5 text-[13px] text-(--tl-ink)">
            <Settings className="size-4" strokeWidth={1.6} />
            {copy.nav.settings}
          </span>
        ) : null}
        <span className="relative size-8 overflow-hidden rounded-full bg-white/70 shadow-[0_1px_0_rgb(255_255_255/0.9)_inset,0_0_0_1px_rgb(255_255_255/0.55),0_6px_16px_-6px_rgb(30_25_20/0.25)]">
          <Image
            src="/images/notionface.png"
            alt=""
            fill
            sizes="64px"
            className="scale-[1.35] object-cover"
          />
        </span>
      </div>
    </header>
  );
}

/** 숫자가 바뀌면 아래에서 위로 굴러 올라온다. */
function RollingNumber({ value }: { value: number }) {
  return (
    <span className="relative inline-flex overflow-hidden">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={value}
          className="inline-block"
          initial={{ y: "100%", opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: "-100%", opacity: 0 }}
          transition={{ duration: 0.45, ease: EASE }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/* ---------------- Chat ---------------- */

function ChatColumn({
  copy,
  compact = false,
  step,
  typed,
}: {
  copy: DemoCopy;
  compact?: boolean;
  step: number;
  typed: string;
}) {
  const sent = step >= 2;
  const working = step >= 3 && step <= 5;
  const answered = step >= 6;
  const composerText = step === 1 ? typed : "";
  const workingText = copy.working[Math.min(Math.max(step - 3, 0), 2)];

  return (
    <section
      className={cn(
        "relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden",
        compact ? "px-4" : "px-5"
      )}
    >
      {/* 위로 밀려난 대화가 흐려지며 사라지게 한다. 모바일은 상단 바 바로 아래에서 대화가 시작해 위 여백이 거의 없다.
          데스크탑처럼 96px을 흐리게 하면 첫 메시지까지 흐려지므로 짧게 둔다. */}
      <div
        className={cn(
          "relative min-h-0 flex-1 overflow-hidden",
          compact ? "pt-2" : "pt-[88px]"
        )}
        style={{
          WebkitMaskImage: `linear-gradient(180deg, transparent 0, #000 ${compact ? 24 : 96}px)`,
          maskImage: `linear-gradient(180deg, transparent 0, #000 ${compact ? 24 : 96}px)`,
        }}
      >
        <div className="mx-auto flex h-full w-full max-w-[560px] flex-col justify-end pb-5">
          <AnimatePresence initial={false}>
            {sent ? (
              <motion.div
                key="sent"
                layout="position"
                className="mb-8 flex flex-col items-end"
                initial={{ opacity: 0, y: 16, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.45, ease: EASE }}
              >
                <UserBubble>{copy.prompt}</UserBubble>
                <time className="mt-1.5 text-[12px] text-(--tl-ink-3)">
                  {copy.time}
                </time>
              </motion.div>
            ) : null}
          </AnimatePresence>
          <AnimatePresence initial={false}>
            {working || answered ? (
              <motion.div
                key="assistant"
                layout="position"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.3 }}
                className={cn(
                  "flex flex-col gap-3 text-[14.5px] text-(--tl-ink)",
                  tw.answer
                )}
              >
                <div className={tw.statusLine}>
                  {working ? (
                    <>
                      <WorkingDots />
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.span
                          key={workingText}
                          className={tw.shimmerText}
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.3, ease: EASE }}
                        >
                          {workingText}
                        </motion.span>
                      </AnimatePresence>
                    </>
                  ) : (
                    <>
                      {copy.worked}
                      <ChevronRight className="size-3.5" />
                    </>
                  )}
                </div>
                {answered ? (
                  <>
                    <motion.div
                      className="flex flex-col gap-3"
                      initial={{ opacity: 0, y: 14, filter: "blur(6px)" }}
                      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                      transition={{ duration: 0.55, ease: EASE }}
                    >
                      <h4>{copy.posting.heading}</h4>
                      <PostingCard copy={copy.posting} compact={compact} />
                    </motion.div>
                    {copy.rest.map((block, index) => (
                      <motion.div
                        key={index}
                        initial={{ opacity: 0, y: 8, filter: "blur(4px)" }}
                        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                        transition={{
                          duration: 0.45,
                          delay: 0.5 + index * 0.25,
                          ease: EASE,
                        }}
                      >
                        {block.kind === "h" ? (
                          <h4>{block.text}</h4>
                        ) : block.kind === "p" ? (
                          <p>
                            <RichText text={block.text} />
                          </p>
                        ) : null}
                      </motion.div>
                    ))}
                  </>
                ) : null}
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
      <div className="mx-auto mb-2.5 flex w-full max-w-[560px] gap-1.5">
        {copy.chips.map((chip) => (
          <span key={chip} className={cn(tw.pill, "h-8 px-3 text-[12.5px]")}>
            {chip}
          </span>
        ))}
      </div>
      <Composer
        text={composerText}
        placeholder={copy.placeholder}
        compact={compact}
      />
    </section>
  );
}

function UserBubble({ children }: { children: ReactNode }) {
  return (
    <div className="w-fit max-w-[86%] rounded-[18px] rounded-br-[6px] bg-white/55 px-3.5 py-2 text-[14.5px] text-(--tl-ink) shadow-(--career-glass-shadow)">
      {children}
    </div>
  );
}

function Composer({
  text,
  placeholder,
  compact,
}: {
  text: string;
  placeholder: string;
  compact: boolean;
}) {
  const hasText = text.length > 0;
  return (
    <div className={cn("shrink-0", compact ? "pb-4" : "pb-7")}>
      <div
        className={cn(tw.glass, "mx-auto w-full max-w-[560px] rounded-[16px]")}
      >
        <div className="min-h-12 px-3.5 py-3 text-[14.5px]">
          {hasText ? (
            <span className="text-(--tl-ink)">
              {text}
              <span className={tw.caret} />
            </span>
          ) : (
            <span className="text-[#8b8b93]">{placeholder}</span>
          )}
        </div>
        <div className="flex items-center justify-between px-2 pb-2">
          <span className="flex size-8 items-center justify-center rounded-full text-(--tl-ink-2)">
            <Plus className="size-5" strokeWidth={1.6} />
          </span>
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-full bg-[#1d1d1f] text-white transition-opacity duration-200",
              hasText ? "opacity-100" : "opacity-40"
            )}
          >
            <ArrowUp className="size-4" strokeWidth={2} />
          </span>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Posting card ---------------- */

function PostingCard({
  copy,
  compact,
}: {
  copy: DemoCopy["posting"];
  compact: boolean;
}) {
  return (
    <article className={cn(tw.glassStrong, "overflow-hidden")}>
      <div className={cn(compact ? "p-4" : "px-5 pb-4 pt-[18px]")}>
        <h5
          className={cn(
            "font-medium tracking-[-0.02em] text-(--tl-ink)",
            compact ? "text-[16.5px]" : "text-[18px]"
          )}
        >
          {copy.role}
        </h5>
        <div className="mt-0.5 text-[12.5px] text-(--tl-ink-2)">
          {copy.meta}
        </div>
        <p className="mt-3 text-[13.5px] text-(--tl-ink)">
          <RichText text={copy.body} />
        </p>
        <p className="mt-2 text-[13px] text-(--tl-ink-2) [&_strong]:font-medium [&_strong]:text-(--tl-ink)">
          <RichText text={copy.applyVia} />
        </p>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-black/[0.06] bg-white/35 px-3 py-2.5">
        <span className={cn(tw.pill, tw.pillGhost, "h-9 gap-1.5 px-3")}>
          <Archive className="size-3.5" strokeWidth={1.8} />
          {copy.archive}
        </span>
        <div className="flex items-center gap-2">
          <span className={cn(tw.pill, "h-9 gap-1.5 px-3.5")}>
            <Bookmark className="size-3.5" strokeWidth={1.8} />
            {copy.save}
          </span>
          <span
            className={cn(tw.pill, tw.pillDark, "h-9 gap-1.5 px-4 font-medium")}
          >
            {copy.apply}
            <ArrowRight className="size-3.5" strokeWidth={2} />
          </span>
        </div>
      </div>
    </article>
  );
}

/* ---------------- Follow-ups ---------------- */

/**
 * 높이를 접고 펼친다. 목업은 `scale()`로 줄여 그리므로 크기를 재서 움직이는 motion `layout`·`height: auto`는
 * 축소 전후 크기가 어긋나 끊긴다. 재지 않고 CSS grid 행 높이(0fr↔1fr)만 바꿔 브라우저가 매 프레임 그리게 한다.
 * 한 카드에서 여러 칸이 함께 접히고 펼쳐지므로 높이는 같은 시간에 움직여 카드 높이가 한 방향으로만 변하게 하고,
 * 글자는 접히는 칸에서 먼저 사라지고 펼치는 칸에서 높이가 거의 열린 뒤 나타나게 해 잘린 글자가 겹쳐 보이지 않게 한다.
 */
const COLLAPSE_EASE = "cubic-bezier(0.22,1,0.36,1)";

function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        "grid",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
      )}
      style={{
        transition: open
          ? `grid-template-rows 500ms ${COLLAPSE_EASE}, opacity 300ms ${COLLAPSE_EASE} 80ms`
          : `grid-template-rows 500ms ${COLLAPSE_EASE}, opacity 120ms ${COLLAPSE_EASE}`,
      }}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/** 회사 로고. */
function CompanyMark({
  logo,
  logoClassName,
  company,
}: {
  logo: string;
  logoClassName: string;
  company: string;
}) {
  return (
    <span className="relative size-7 shrink-0 overflow-hidden rounded-[8px] bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.06)]">
      <Image src={logo} alt={company} fill sizes="56px" className={logoClassName} />
    </span>
  );
}

type TodoCompany = {
  name: string;
  logo: string;
  logoClassName: string;
};

function TodoCard({
  company,
  title,
  body,
  attachment,
  action,
  actionStyle,
  close,
  state,
  draft,
  actionRef,
  sendRef,
  compact,
}: {
  company?: TodoCompany;
  title: string;
  body: string;
  attachment?: string;
  action: string;
  actionStyle: "link" | "button";
  close: string;
  state: TodoState;
  draft?: DemoCopy["followups"]["draft"];
  actionRef?: RefObject<HTMLSpanElement | null>;
  sendRef?: RefObject<HTMLSpanElement | null>;
  compact: boolean;
}) {
  const done = state === "done";
  return (
    <div className={cn(tw.glass, "overflow-hidden p-[18px]")}>
      <div className="flex items-center gap-2.5">
        {company ? (
          <CompanyMark
            logo={company.logo}
            logoClassName={company.logoClassName}
            company={company.name}
          />
        ) : null}
        <AnimatePresence initial={false}>
          {done ? (
            <motion.span
              key="check"
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-action text-white"
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", stiffness: 520, damping: 24 }}
            >
              <Check className="size-3.5" strokeWidth={2.6} />
            </motion.span>
          ) : null}
        </AnimatePresence>
        <span
          className={cn(
            "font-light tracking-[-0.3px] text-(--tl-ink)",
            compact ? "text-[19px]" : "text-[21px]"
          )}
        >
          {title}
        </span>
      </div>
      {/* 초안을 펼친 동안에는 초안이 설명을 대신하므로 본문을 접어 아래 카드와 겹치지 않게 한다. */}
      <Collapse open={state !== "draft"}>
        <div className="pt-2 text-[14px] leading-[1.55] text-(--tl-ink-2)">
          {body}
        </div>
        {attachment ? (
          <div className="pt-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.04] px-2.5 py-1 text-[12px] text-(--tl-ink-2)">
              <FileText className="size-3.5" strokeWidth={1.8} />
              {attachment}
            </span>
          </div>
        ) : null}
      </Collapse>

      {draft ? (
        <Collapse open={state === "draft"}>
          <div className="mt-4 rounded-[14px] bg-white/70 p-3.5 text-[13px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.05)]">
            <div className="flex gap-2 text-(--tl-ink-3)">
              <span className="shrink-0">{draft.to}</span>
              <span className="text-(--tl-ink)">{draft.toValue}</span>
            </div>
            <div className="mt-2 font-medium text-(--tl-ink)">
              {draft.subject}
            </div>
            <p className="mt-1.5 leading-[1.6] text-(--tl-ink-2)">
              {draft.body}
            </p>
            <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-black/[0.04] px-2.5 py-1 text-[12px] text-(--tl-ink-2)">
              <FileText className="size-3.5" strokeWidth={1.8} />
              {draft.attachment}
            </div>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <span className={cn(tw.pill, "h-9 px-3.5")}>{draft.edit}</span>
            <span
              ref={sendRef}
              className={cn(tw.pill, tw.pillDark, "h-9 gap-1.5 px-4 font-medium")}
            >
              {draft.send}
              <ArrowUp className="size-3.5" strokeWidth={2} />
            </span>
          </div>
        </Collapse>
      ) : null}

      <Collapse open={state === "pending"}>
        <div className="flex items-center justify-between pt-3 text-[14px]">
          {actionStyle === "button" ? (
            <span
              ref={actionRef}
              className={cn(tw.pill, tw.pillDark, "h-9 gap-1.5 px-4 font-medium")}
            >
              {action}
              <ArrowRight className="size-3.5" strokeWidth={2} />
            </span>
          ) : (
            <span
              ref={actionRef}
              className="inline-flex items-center gap-1 font-medium text-(--tl-ink)"
            >
              {action}
              <ArrowRight className="size-4 text-(--tl-ink-3)" />
            </span>
          )}
          <span className="text-[13px] text-(--tl-ink-3)">{close}</span>
        </div>
      </Collapse>
    </div>
  );
}

function SummaryCard({
  copy,
  inProgress,
}: {
  copy: DemoCopy["followups"];
  inProgress: number;
}) {
  return (
    <div className={cn(tw.glass, "mt-4 p-[18px]")}>
      <div className="text-[12.5px] text-(--tl-ink-3)">{copy.summary}</div>
      <dl className="mt-2.5 grid grid-cols-3">
        {copy.counts.map((count) => {
          const value = count.key === "inProgress" ? inProgress : count.value;
          const changed = count.key === "inProgress" && inProgress > count.value;
          return (
            <div key={count.key} className="flex flex-col">
              <dt className="order-2 mt-1 text-[13px] text-(--tl-ink-2)">
                {count.label}
              </dt>
              <dd
                className={cn(
                  "order-1 h-[37px] text-[34px] font-light leading-[1.1] tracking-[-1px] transition-colors duration-500",
                  changed ? "text-action" : "text-(--tl-ink)"
                )}
              >
                <RollingNumber value={value} />
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function ExploreSection({ copy }: { copy: DemoCopy["explore"] }) {
  return (
    <section className="mt-8">
      <div className="flex items-end justify-between gap-3">
        <div className="text-[22px] font-light tracking-[-0.3px] text-(--tl-ink)">
          {copy.heading}
        </div>
        <span className="inline-flex items-center gap-0.5 text-[14px] text-action">
          {copy.all}
          <ChevronRight className="size-4" />
        </span>
      </div>
      <ul className="mt-2">
        {copy.cards.map((card) => (
          <li
            key={card.title}
            className="border-b border-black/[0.05] py-4 last:border-b-0"
          >
            <div className="flex items-start gap-3">
              <span className="flex size-7 shrink-0 items-center justify-center">
                <FluentEmoji emoji={card.icon} size={28} type="3d" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold leading-snug tracking-[-0.3px] text-(--tl-ink)">
                  {card.title}
                </span>
                <span className="mt-1 line-clamp-2 text-[14px] leading-[1.5] text-(--tl-ink-2)">
                  {card.description}
                </span>
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-3 ps-10">
              <span className="text-[13px] text-(--tl-ink-3)">
                {card.category}
              </span>
              <span
                className={cn(tw.pill, tw.pillDark, "h-8 px-3.5 text-[13px]")}
              >
                {copy.start}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------- Cursor ---------------- */

type CursorPosition = { x: number; y: number; visible: boolean };

function useCursorPosition(
  sceneRef: RefObject<HTMLDivElement | null>,
  targetRef: RefObject<HTMLElement | null> | null,
  step: number
): CursorPosition {
  const [position, setPosition] = useState<CursorPosition>({
    x: 0,
    y: 0,
    visible: false,
  });

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    // 초안이 펼쳐지는 동안 보내기 버튼 위치가 바뀌므로 잠깐 기다린 뒤 위치를 잰다.
    const timeoutId = window.setTimeout(() => {
      const target = targetRef?.current;
      if (!target) {
        setPosition((current) => ({ ...current, visible: false }));
        return;
      }
      const sceneRect = scene.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      const scale = sceneRect.width / scene.offsetWidth || 1;
      setPosition({
        x: (rect.left - sceneRect.left + rect.width * 0.55) / scale,
        y: (rect.top - sceneRect.top + rect.height * 0.6) / scale,
        visible: true,
      });
    }, 60);
    return () => window.clearTimeout(timeoutId);
  }, [sceneRef, step, targetRef]);

  return position;
}

function Cursor({
  position,
  pressing,
  compact,
}: {
  position: CursorPosition;
  pressing: boolean;
  compact: boolean;
}) {
  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none absolute left-0 top-0 z-50"
      initial={false}
      animate={{
        x: position.visible ? position.x : position.x + 40,
        y: position.visible ? position.y : position.y + 60,
        opacity: position.visible ? 1 : 0,
      }}
      transition={{
        x: { type: "spring", stiffness: 90, damping: 18 },
        y: { type: "spring", stiffness: 90, damping: 18 },
        opacity: { duration: 0.3 },
      }}
    >
      <motion.div
        animate={{ scale: pressing ? [1, 0.82, 1] : 1 }}
        transition={{ duration: 0.3, delay: pressing ? 0.05 : 0, ease: EASE }}
        style={{ transformOrigin: "4px 4px" }}
      >
        <AnimatePresence>
          {pressing ? (
            <motion.span
              key="ripple"
              className="absolute -left-4 -top-4 size-9 rounded-full bg-[#1d1d1f]/15"
              initial={{ opacity: 0, scale: 0.2 }}
              animate={{ opacity: [0, 1, 0], scale: [0.2, 1, 1.4] }}
              transition={{ duration: 0.5, delay: 0.05, ease: EASE }}
            />
          ) : null}
        </AnimatePresence>
        <svg
          width={compact ? 26 : 22}
          height={compact ? 26 : 22}
          viewBox="0 0 24 24"
          className="drop-shadow-[0_2px_3px_rgb(0_0_0/0.3)]"
        >
          <path
            d="M4.5 3.2 19 11.1l-6.4 1.6-3 6.1L4.5 3.2Z"
            fill="#1d1d1f"
            stroke="#fff"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      </motion.div>
    </motion.div>
  );
}
