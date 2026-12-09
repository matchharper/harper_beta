import {
  Archive,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  File,
  Forward,
  Grip,
  HelpCircle,
  Image as ImageIcon,
  Inbox,
  Lightbulb,
  Link2,
  Lock,
  Mail,
  MailOpen,
  Maximize2,
  Menu,
  MoreVertical,
  OctagonAlert,
  Paperclip,
  PenLine,
  Pencil,
  Plus,
  Printer,
  Reply,
  ReplyAll,
  RotateCw,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Smile,
  Square,
  Star,
  Tag,
  Trash2,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import {
  EASE,
  useSceneTimeline,
  useTypewriter,
} from "@/components/landing/temporal/primitives";
import { HarperFace } from "./HarperFace";

/**
 * 첫 화면 목업. 회사 담당자의 메일함을 Gmail 화면 그대로 그려, Harper와는 메일로만 이야기한다는 것을 보여 준다.
 * 받은편지함에 Harper 소개 메일이 도착 → 커서가 눌러 스레드를 염 → 전체답장을 써서 보냄.
 * 좁은 화면은 Gmail 모바일처럼 아바타와 세 줄 목록, 편지쓰기 버튼으로 바뀐다.
 * Gmail 로고와 Google 제품 아이콘은 쓰지 않는다. 등장하는 회사와 사람은 실제를 가리키지 않는 예시다.
 */

type Scenario = {
  me: { name: string; first: string; tint: string };
  subject: string;
  request: string;
  requestAt: string;
  ack: string;
  ackAt: string;
  introAt: string;
  sentAt: string;
  introLead: string;
  people: { name: string; line: string }[];
  more?: string;
  slots: string[];
  reply: string;
};

const SCENARIOS: Scenario[] = [
  {
    me: { name: "김서윤", first: "서윤", tint: "#5e97f6" },
    subject: "일본에서 B2B 영업을 해 본 분과 한 시간",
    request:
      "다음 달 일본 진출 전에, 일본에서 B2B SaaS 영업을 직접 해 본 분과 한 시간 이야기하고 싶어요.",
    requestAt: "오전 9:12",
    ack: "받았어요. 도쿄에서 B2B SaaS를 팔아 본 분 세 분께 먼저 여쭤볼게요.",
    ackAt: "오전 9:14",
    introAt: "오후 2:40",
    sentAt: "오후 2:46",
    introLead:
      "도쿄에서 B2B SaaS를 직접 팔아 본 두 분이 하겠다고 하셨어요. 두 분을 이 메일 참조에 넣었어요.",
    people: [
      { name: "이준호", line: "도쿄 엔터프라이즈 SaaS 영업 4년" },
      { name: "최다인", line: "일본 법인 설립 후 첫 영업 리드" },
    ],
    slots: ["화 12/15 오후 7:00", "목 12/17 오후 8:00"],
    reply: "화요일 저녁 7시로 할게요. 두 분 미리 감사드려요!",
  },
  {
    me: { name: "박도현", first: "도현", tint: "#e67c73" },
    subject: "B2B 랜딩을 만들어 본 디자이너 (3주)",
    request:
      "3주 안에 B2B 랜딩 페이지를 새로 만들어야 해요. 비슷한 랜딩을 직접 만들어 본 디자이너를 찾습니다.",
    requestAt: "오전 8:47",
    ack: "받았어요. B2B 랜딩을 만들어 온 디자이너 세 분께 이번 달 일정을 여쭤볼게요.",
    ackAt: "오전 8:50",
    introAt: "오후 1:15",
    sentAt: "오후 1:22",
    introLead:
      "이번 달에 할 수 있다는 두 분을 참조에 넣었어요. 작업물 링크도 함께 붙였어요.",
    people: [
      { name: "한유진", line: "B2B SaaS 랜딩 12개를 만든 프리랜서" },
      { name: "오세린", line: "핀테크 브랜드 디자이너 출신" },
    ],
    slots: ["월 12/14 오전 10:00", "화 12/15 오후 4:00"],
    reply: "월요일 10시에 뵐게요. 작업물 잘 봤습니다.",
  },
  {
    me: { name: "정하은", first: "하은", tint: "#33b679" },
    subject: "개원의 다섯 분과 30분 인터뷰",
    request:
      "개원의 다섯 분께 30분씩 진료 기록 습관을 여쭤보고 싶어요. 사례비는 한 분께 10만 원이에요.",
    requestAt: "오전 9:30",
    ack: "받았어요. 조건에 맞는 원장님들께 이번 주 일정을 여쭤볼게요.",
    ackAt: "오전 9:33",
    introAt: "오후 3:05",
    sentAt: "오후 3:11",
    introLead:
      "네 분이 이번 주에 시간을 내겠다고 하셨어요. 먼저 두 분을 참조에 넣었어요.",
    people: [
      { name: "김민석", line: "내과 개원의 · 서울 강남" },
      { name: "이소영", line: "정형외과 개원의 · 경기 분당" },
    ],
    more: "나머지 두 분은 첫 인터뷰 뒤에 이어서 소개할게요.",
    slots: ["수 12/16 오후 1:00", "목 12/17 오전 9:30"],
    reply: "수요일 1시를 첫 인터뷰로 부탁드려요.",
  },
];

type MailRow = {
  from: string;
  count?: number;
  avatar: { letter: string; tint: string } | "harper";
  subject: string;
  snippet: string;
  at: string;
  label?: boolean;
  starred?: boolean;
  important?: boolean;
};

/** 받은편지함의 다른 메일. Harper와 주고받은 지난 스레드와 평소 메일이 섞여 있다. */
const OTHER_ROWS: MailRow[] = [
  {
    from: "나, Harper",
    count: 4,
    avatar: "harper",
    label: true,
    important: true,
    subject: "CFO 출신과 30분 자문",
    snippet: "내일 오후 4시로 확정됐어요. 회의 링크를 붙여 둘게요.",
    at: "12월 9일",
  },
  {
    from: "윤가람",
    avatar: { letter: "윤", tint: "#8e63ce" },
    starred: true,
    subject: "1월 워크숍 장소 후보",
    snippet: "세 군데 추렸습니다. 금요일까지 의견 부탁드려요.",
    at: "12월 9일",
  },
  {
    from: "세무법인 한결",
    avatar: { letter: "세", tint: "#0b8043" },
    important: true,
    subject: "12월 부가세 신고 자료 요청",
    snippet: "매입 세금계산서 목록을 18일까지 보내 주세요.",
    at: "12월 8일",
  },
  {
    from: "나, Harper",
    count: 6,
    avatar: "harper",
    label: true,
    subject: "데모데이 심사위원 두 분",
    snippet: "두 분 모두 오후 일정으로 확정했어요. 프로필을 붙입니다.",
    at: "12월 7일",
  },
  {
    from: "오지훈, 나",
    count: 3,
    avatar: { letter: "오", tint: "#f4511e" },
    important: true,
    subject: "Re: 투자 계약서 검토",
    snippet: "수정본 확인했습니다. 3조 2항만 한 번 더 봐 주세요.",
    at: "12월 6일",
  },
  {
    from: "나, Harper",
    count: 3,
    avatar: "harper",
    label: true,
    subject: "주 2일 재무 정리해 줄 분",
    snippet: "견적과 함께 다음 주 월요일부터 가능한 분을 소개해요.",
    at: "12월 4일",
  },
  {
    from: "서민재",
    avatar: { letter: "서", tint: "#039be5" },
    subject: "고객 인터뷰 녹취 정리본",
    snippet: "8명 인터뷰 요약 공유드립니다. 공통으로 나온 이야기는",
    at: "12월 3일",
  },
  {
    from: "사무실 관리",
    avatar: { letter: "사", tint: "#616161" },
    subject: "12월 관리비 안내",
    snippet: "이번 달 관리비 내역을 첨부합니다.",
    at: "12월 1일",
  },
  {
    from: "윤가람",
    avatar: { letter: "윤", tint: "#8e63ce" },
    subject: "Re: 채용 페이지 문구",
    snippet: "두 번째 안이 더 좋아요. 사진만 바꾸면 될 것 같아요.",
    at: "11월 29일",
  },
];

/**
 * 0 받은편지함·새 메일 도착 · 1 커서가 메일을 누름 · 2 스레드 · 3 전체답장 누름 ·
 * 4 답장 쓰기 · 5 보내기 누름 · 6 보냄 · 7 넘김
 */
const STEPS = [1900, 1100, 2600, 900, 2900, 800, 2600, 500];
const S = {
  inbox: 0,
  pick: 1,
  thread: 2,
  replyAll: 3,
  typing: 4,
  send: 5,
  sent: 6,
  leave: 7,
} as const;

export function NetworkHeroDemo() {
  const ref = useRef<HTMLDivElement | null>(null);
  const step = useSceneTimeline(ref, STEPS, { amount: 0.2 });
  const [index, setIndex] = useState(0);
  const [lastStep, setLastStep] = useState(step);
  // 장면이 끝나 처음으로 돌아가면 다음 요청으로 넘긴다.
  if (step !== lastStep) {
    setLastStep(step);
    if (step < lastStep) setIndex((value) => (value + 1) % SCENARIOS.length);
  }
  const scenario = SCENARIOS[index];
  const inThread = step >= S.thread && step <= S.sent;

  return (
    <div
      ref={ref}
      className="relative overflow-hidden rounded-[22px] bg-[#f6f8fc] text-[#1f1f1f] antialiased shadow-[0_40px_80px_-30px_rgb(10_30_60/0.45),0_0_0_0.5px_rgb(0_0_0/0.08)]"
      style={{ fontFamily: "Roboto, var(--font-sans), system-ui, sans-serif" }}
    >
      <div className="flex h-8 items-center gap-2 bg-[#eef1f5] px-3.5 shadow-[inset_0_-0.5px_0_rgb(0_0_0/0.08)]">
        <span className="size-2.5 rounded-full bg-[#ff5f57]" />
        <span className="size-2.5 rounded-full bg-[#febc2e]" />
        <span className="size-2.5 rounded-full bg-[#28c840]" />
      </div>
      <TopBar me={scenario.me} />
      <div className="relative flex h-[540px] md:h-[600px]">
        <NavRail unread={step <= S.pick ? 3 : 2} />
        <main className="relative mb-4 min-w-0 flex-1 overflow-hidden rounded-[16px] bg-white max-md:mx-2 max-md:mb-2">
          <AnimatePresence mode="wait" initial={false}>
            {inThread ? (
              <motion.div
                key={`thread-${index}`}
                className="absolute inset-0"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: EASE }}
              >
                <ThreadView scenario={scenario} step={step} />
              </motion.div>
            ) : (
              <motion.div
                key={`inbox-${index}`}
                className="absolute inset-0"
                initial={{ opacity: 0 }}
                animate={{ opacity: step === S.leave ? 0 : 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: EASE }}
              >
                <InboxView scenario={scenario} step={step} />
              </motion.div>
            )}
          </AnimatePresence>
        </main>
        <SidePanel />
        <AnimatePresence>
          {step === S.sent ? (
            <motion.div
              key="snackbar"
              className="absolute bottom-7 left-6 z-20 flex h-12 items-center gap-6 rounded-[4px] bg-[#303030] pl-4 pr-4 text-[14px] text-[#f2f2f2] shadow-[0_3px_5px_-1px_rgb(0_0_0/0.2),0_6px_10px_0_rgb(0_0_0/0.14),0_1px_18px_0_rgb(0_0_0/0.12)] max-md:left-4"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.3, ease: EASE }}
            >
              메일을 보냈습니다.
              <span className="flex gap-5 font-medium text-[#a8c7fa]">
                <span>실행취소</span>
                <span className="max-md:hidden">메일 보기</span>
              </span>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ---------------- 커서 ---------------- */

/** 누를 대상 안에 두면, 옆에서 미끄러져 들어와 한 번 누른다. */
function Cursor({ className }: { className?: string }) {
  return (
    <motion.span
      aria-hidden="true"
      className={cn("pointer-events-none absolute z-30", className)}
      initial={{ x: 90, y: 70, opacity: 0 }}
      animate={{ x: 0, y: 0, opacity: 1, scale: [1, 1, 0.86, 1] }}
      transition={{
        x: { duration: 0.55, ease: EASE },
        y: { duration: 0.55, ease: EASE },
        opacity: { duration: 0.2 },
        scale: { duration: 0.9, times: [0, 0.6, 0.75, 1] },
      }}
    >
      <svg
        width="18"
        height="24"
        viewBox="0 0 18 24"
        className="drop-shadow-[0_1px_1.5px_rgb(0_0_0/0.35)]"
      >
        <path
          d="M1.5 1.5v17.2l4.3-4.1 2.9 6.6 3-1.3-2.9-6.5h6z"
          fill="#111"
          stroke="#fff"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      </svg>
    </motion.span>
  );
}

/* ---------------- 위 막대 ---------------- */

function TopBar({ me }: { me: Scenario["me"] }) {
  return (
    <div className="flex h-16 items-center gap-2 pl-2 pr-3 max-md:px-3">
      <IconButton icon={Menu} className="max-md:hidden" />
      <span className="flex w-[190px] flex-none items-center gap-2 pl-1 max-md:hidden">
        <HarperFace size={30} className="shadow-none" />
        <span className="text-[22px] leading-none text-[#444746]">메일</span>
      </span>
      <div className="flex h-12 min-w-0 max-w-[720px] flex-1 items-center gap-3 rounded-full bg-[#e9eef6] px-4 text-[#444746] max-md:pl-2 max-md:pr-1.5">
        <Search className="size-5 flex-none max-md:hidden" strokeWidth={1.8} />
        <Menu className="ml-1.5 size-5 flex-none md:hidden" strokeWidth={1.8} />
        <span className="flex-1 truncate text-[16px] text-[#444746]">
          메일 검색
        </span>
        <SlidersHorizontal
          className="size-5 flex-none max-md:hidden"
          strokeWidth={1.8}
        />
        <Avatar me={me} size={32} className="md:hidden" />
      </div>
      <div className="ml-auto flex items-center max-md:hidden">
        <IconButton icon={HelpCircle} className="max-lg:hidden" />
        <IconButton icon={Settings} />
        <IconButton icon={Grip} />
        <Avatar me={me} size={32} className="ml-2 mr-1" />
      </div>
    </div>
  );
}

function Avatar({
  me,
  size,
  className,
}: {
  me: Scenario["me"];
  size: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex flex-none items-center justify-center rounded-full font-medium text-white",
        className
      )}
      style={{
        background: me.tint,
        width: size,
        height: size,
        fontSize: size * 0.42,
      }}
    >
      {me.name.slice(0, 1)}
    </span>
  );
}

function IconButton({
  icon: Icon,
  className,
  size = 20,
}: {
  icon: LucideIcon;
  className?: string;
  size?: number;
}) {
  return (
    <span
      className={cn(
        "flex size-10 flex-none items-center justify-center rounded-full text-[#444746]",
        className
      )}
    >
      <Icon style={{ width: size, height: size }} strokeWidth={1.75} />
    </span>
  );
}

/* ---------------- 왼쪽 메뉴 · 오른쪽 막대 ---------------- */

const NAV: { icon: LucideIcon; label: string; active?: boolean }[] = [
  { icon: Inbox, label: "받은편지함", active: true },
  { icon: Star, label: "별표편지함" },
  { icon: Clock, label: "다시 알림" },
  { icon: Send, label: "보낸편지함" },
  { icon: File, label: "임시보관함" },
  { icon: ChevronDown, label: "더보기" },
];

function NavRail({ unread }: { unread: number }) {
  return (
    <nav className="w-[256px] flex-none pr-4 max-md:hidden">
      <div className="mb-4 ml-2 inline-flex h-14 items-center gap-3 rounded-[16px] bg-[#c2e7ff] pl-4 pr-6 text-[14px] font-medium text-[#001d35]">
        <Pencil className="size-5" strokeWidth={1.75} />
        편지쓰기
      </div>
      <ul>
        {NAV.map(({ icon: Icon, label, active }) => (
          <li
            key={label}
            className={cn(
              "flex h-8 items-center gap-[18px] rounded-r-full pl-[26px] pr-3 text-[14px]",
              active
                ? "bg-[#d3e3fd] font-bold text-[#001d35]"
                : "text-[#1f1f1f]"
            )}
          >
            <Icon
              className="size-5 flex-none text-[#444746]"
              strokeWidth={active ? 2.2 : 1.75}
            />
            <span className="flex-1">{label}</span>
            {active ? (
              <span className="text-[12px] font-bold tabular-nums">
                {unread}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex h-10 items-center justify-between pl-[26px] pr-2 text-[16px] font-medium text-[#1f1f1f]">
        라벨
        <Plus className="size-5 text-[#444746]" strokeWidth={1.75} />
      </div>
      <div className="flex h-8 items-center gap-[18px] rounded-r-full pl-[26px] text-[14px]">
        <Tag
          className="size-5 fill-[#fbd7c0] text-[#c2703d]"
          strokeWidth={1.5}
        />
        Harper
      </div>
      <div className="flex h-8 items-center gap-[18px] rounded-r-full pl-[26px] text-[14px]">
        <Tag
          className="size-5 fill-[#b3efd3] text-[#16a766]"
          strokeWidth={1.5}
        />
        투자
      </div>
    </nav>
  );
}

const SIDE_ICONS: { icon: LucideIcon; color: string }[] = [
  { icon: Calendar, color: "#1a73e8" },
  { icon: Lightbulb, color: "#f9ab00" },
  { icon: CheckCircle2, color: "#1a73e8" },
  { icon: UserRound, color: "#1a73e8" },
];

function SidePanel() {
  return (
    <aside className="flex w-14 flex-none flex-col items-center gap-3 pt-3 max-md:hidden">
      {SIDE_ICONS.map(({ icon: Icon, color }, i) => (
        <span key={i} className="flex size-9 items-center justify-center">
          <Icon className="size-5" style={{ color }} strokeWidth={2} />
        </span>
      ))}
      <span className="h-px w-5 bg-[#c4c7c5]" />
      <Plus className="size-5 text-[#444746]" strokeWidth={1.75} />
    </aside>
  );
}

/* ---------------- 받은편지함 ---------------- */

function InboxView({ scenario, step }: { scenario: Scenario; step: number }) {
  const fresh: MailRow = {
    from: "Harper, 나",
    count: 3,
    avatar: "harper",
    label: true,
    important: true,
    subject: scenario.subject,
    snippet: `${scenario.me.first}님, 안녕하세요. Harper예요. ${scenario.introLead}`,
    at: scenario.introAt,
  };
  const picking = step === S.pick;

  return (
    <div className="flex h-full flex-col">
      {/* 넓은 화면: 도구 막대와 탭 */}
      <div className="flex h-12 flex-none items-center px-2 text-[#444746] max-md:hidden">
        <span className="flex h-10 items-center gap-0.5 pl-2.5 pr-1">
          <Square className="size-[18px]" strokeWidth={1.75} />
          <ChevronDown className="size-3" strokeWidth={2} />
        </span>
        <IconButton icon={RotateCw} size={18} />
        <IconButton icon={MoreVertical} size={18} />
        <span className="ml-auto flex items-center gap-1 text-[12px] text-[#5f6368]">
          <span className="pr-3">1–50 / 1,284</span>
          <ChevronLeft className="size-5 text-[#c4c7c5]" strokeWidth={1.75} />
          <span className="w-3" />
          <ChevronRight className="mr-2 size-5" strokeWidth={1.75} />
        </span>
      </div>
      <div className="flex h-14 flex-none text-[14px] font-medium text-[#444746] shadow-[inset_0_-1px_0_#f1f3f4] max-md:hidden">
        <Tab icon={Inbox} label="기본" active />
        <Tab
          icon={Tag}
          label="프로모션"
          chip="새 메일 2개"
          chipClass="bg-[#c4eed0] text-[#0d652d]"
        />
        <Tab
          icon={Users}
          label="소셜"
          chip="새 메일 1개"
          chipClass="bg-[#c2e7ff] text-[#004a77]"
        />
      </div>
      {/* 좁은 화면: Gmail 모바일처럼 목록 이름만 */}
      <div className="flex-none px-4 pb-1 pt-3 text-[12px] font-medium text-[#444746] md:hidden">
        기본
      </div>

      <ul className="relative min-h-0 flex-1 overflow-hidden">
        <motion.li
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          transition={{ duration: 0.5, delay: 0.6, ease: EASE }}
          className="overflow-hidden"
        >
          <Row row={fresh} unread hovered={picking} fresh>
            {picking ? <Cursor className="left-[46%] top-[14px]" /> : null}
          </Row>
        </motion.li>
        {OTHER_ROWS.map((row) => (
          <li key={`${row.subject}-${row.at}`}>
            <Row row={row} />
          </li>
        ))}
      </ul>

      <span className="absolute bottom-4 right-4 flex h-14 items-center gap-3 rounded-[16px] bg-[#c2e7ff] pl-4 pr-5 text-[14px] font-medium text-[#001d35] shadow-[0_1px_3px_0_rgb(0_0_0/0.3),0_4px_8px_3px_rgb(0_0_0/0.15)] md:hidden">
        <Pencil className="size-5" strokeWidth={1.75} />
        편지쓰기
      </span>
    </div>
  );
}

function Tab({
  icon: Icon,
  label,
  active = false,
  chip,
  chipClass,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  chip?: string;
  chipClass?: string;
}) {
  return (
    <span
      className={cn(
        "relative flex w-[250px] min-w-0 items-center gap-4 px-4",
        active && "text-[#0b57d0]"
      )}
    >
      <Icon className="size-5 flex-none" strokeWidth={1.75} />
      <span className="flex-none">{label}</span>
      {chip ? (
        <span
          className={cn(
            "truncate rounded-full px-2 text-[12px] leading-5",
            chipClass
          )}
        >
          {chip}
        </span>
      ) : null}
      {active ? (
        <span className="absolute inset-x-2 bottom-0 h-[3px] rounded-t-[3px] bg-[#0b57d0]" />
      ) : null}
    </span>
  );
}

function ImportantMark({ on }: { on?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" className="size-5" aria-hidden="true">
      <path
        d="M3.5 5h10.2l3.6 5-3.6 5H3.5l3.6-5z"
        fill={on ? "#f2a600" : "none"}
        stroke={on ? "#f2a600" : "#c4c7c5"}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RowAvatar({ avatar }: { avatar: MailRow["avatar"] }) {
  if (avatar === "harper") return <HarperFace size={40} />;
  return (
    <span
      className="flex size-10 flex-none items-center justify-center rounded-full text-[17px] text-white"
      style={{ background: avatar.tint }}
    >
      {avatar.letter}
    </span>
  );
}

function Row({
  row,
  unread = false,
  hovered = false,
  fresh = false,
  children,
}: {
  row: MailRow;
  unread?: boolean;
  hovered?: boolean;
  fresh?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "relative transition-shadow duration-200",
        unread ? "bg-white" : "bg-[#f2f6fc]",
        hovered
          ? "z-10 shadow-[inset_1px_0_0_#dadce0,inset_-1px_0_0_#dadce0,0_1px_2px_0_rgb(60_64_67/0.3),0_1px_3px_1px_rgb(60_64_67/0.15)]"
          : "shadow-[inset_0_-1px_0_rgb(100_121_143/0.12)]"
      )}
    >
      {fresh ? (
        <motion.span
          className="pointer-events-none absolute inset-0 bg-[#fef7e0]"
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 1.4, delay: 1.1 }}
        />
      ) : null}

      {/* 넓은 화면: 한 줄 */}
      <div className="relative flex h-10 items-center pl-2 pr-4 text-[14px] max-md:hidden">
        <span className="flex size-8 flex-none items-center justify-center text-[#c4c7c5]">
          <Square className="size-[18px]" strokeWidth={1.75} />
        </span>
        <span className="flex size-8 flex-none items-center justify-center">
          <Star
            className={cn(
              "size-[18px]",
              row.starred ? "fill-[#f4b400] text-[#f4b400]" : "text-[#c4c7c5]"
            )}
            strokeWidth={1.75}
          />
        </span>
        <span className="flex size-8 flex-none items-center justify-center">
          <ImportantMark on={row.important} />
        </span>
        <span
          className={cn(
            "w-[180px] flex-none truncate pl-1 pr-4",
            unread ? "font-bold text-[#1f1f1f]" : "text-[#1f1f1f]"
          )}
        >
          {row.from}
          {row.count ? (
            <span className="ml-1 text-[12px] font-normal text-[#5f6368]">
              {row.count}
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {row.label ? (
            <span className="flex-none rounded-[4px] bg-[#fbd7c0] px-1.5 text-[12px] leading-[18px] text-[#7a3d14]">
              Harper
            </span>
          ) : null}
          <span className={cn("flex-none truncate", unread && "font-bold")}>
            {row.subject}
          </span>
          <span className="min-w-0 truncate text-[#5f6368]">
            - {row.snippet}
          </span>
        </span>
        {hovered ? (
          <span className="ml-3 flex flex-none items-center gap-1 text-[#444746]">
            {[Archive, Trash2, MailOpen, Clock].map((Icon, i) => (
              <span key={i} className="flex size-8 items-center justify-center">
                <Icon className="size-[18px]" strokeWidth={1.75} />
              </span>
            ))}
          </span>
        ) : (
          <span
            className={cn(
              "ml-4 w-[64px] flex-none text-right text-[12px]",
              unread ? "font-bold" : "text-[#5f6368]"
            )}
          >
            {row.at}
          </span>
        )}
      </div>

      {/* 좁은 화면: 아바타와 세 줄 */}
      <div className="relative flex gap-3 px-4 py-2.5 md:hidden">
        <RowAvatar avatar={row.avatar} />
        <div className="min-w-0 flex-1 text-[14px] leading-[20px]">
          <div className="flex items-baseline gap-2">
            <span
              className={cn(
                "truncate text-[16px]",
                unread ? "font-bold" : "text-[#1f1f1f]"
              )}
            >
              {row.from}
              {row.count ? (
                <span className="ml-1 text-[13px] font-normal text-[#5f6368]">
                  {row.count}
                </span>
              ) : null}
            </span>
            <span
              className={cn(
                "ml-auto flex-none text-[12px]",
                unread ? "font-bold" : "text-[#5f6368]"
              )}
            >
              {row.at}
            </span>
          </div>
          <div
            className={cn("truncate", unread ? "font-bold" : "text-[#1f1f1f]")}
          >
            {row.subject}
          </div>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[#5f6368]">
              {row.snippet}
            </span>
            <Star
              className={cn(
                "size-5 flex-none",
                row.starred ? "fill-[#f4b400] text-[#f4b400]" : "text-[#747775]"
              )}
              strokeWidth={1.5}
            />
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}

/* ---------------- 스레드 ---------------- */

function ThreadView({ scenario, step }: { scenario: Scenario; step: number }) {
  const composing = step === S.typing || step === S.send;
  const sent = step >= S.sent;
  const typed = useTypewriter(scenario.reply, step === S.typing, {
    speed: 45,
    startDelay: 500,
  });
  const replyText = step === S.typing ? typed : scenario.reply;
  const people = scenario.people.map((person) => person.name).join(", ");
  // 좁은 화면은 본문이 여러 줄로 감겨 답장 창까지 더 내려가야 한다.
  const narrow = useNarrow();
  const shift = step >= S.replyAll ? (narrow ? -400 : -236) : 0;

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 flex-none items-center gap-0.5 px-2">
        <IconButton icon={ArrowLeft} size={18} />
        <span className="w-3" />
        <IconButton icon={Archive} size={18} />
        <IconButton icon={OctagonAlert} size={18} className="max-md:hidden" />
        <IconButton icon={Trash2} size={18} />
        <span className="mx-1.5 h-5 w-px bg-[#dadce0] max-md:hidden" />
        <IconButton icon={Mail} size={18} className="max-md:hidden" />
        <IconButton icon={Clock} size={18} className="max-md:hidden" />
        <IconButton icon={MoreVertical} size={18} />
        <span className="ml-auto flex items-center gap-1 pr-3 text-[12px] text-[#5f6368] max-md:hidden">
          <span className="pr-3">1 / 1,284</span>
          <ChevronLeft className="size-5 text-[#c4c7c5]" strokeWidth={1.75} />
          <span className="w-3" />
          <ChevronRight className="size-5" strokeWidth={1.75} />
        </span>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <motion.div
          animate={{ y: shift }}
          transition={{ duration: 0.7, ease: EASE }}
        >
          <div className="flex items-start gap-3 pb-3 pl-[72px] pr-5 pt-2 max-md:pl-4">
            <h3 className="min-w-0 flex-1 text-[22px] leading-[30px] text-[#1f1f1f]">
              {scenario.subject}
              <span className="ml-2 inline-flex -translate-y-[3px] rounded-[4px] bg-[#dde3ea] px-1.5 align-middle text-[12px] leading-[18px] text-[#444746]">
                받은편지함 ×
              </span>
              <span className="ml-1.5 inline-flex -translate-y-[3px] rounded-[4px] bg-[#fbd7c0] px-1.5 align-middle text-[12px] leading-[18px] text-[#7a3d14]">
                Harper ×
              </span>
            </h3>
            <span className="flex max-md:hidden">
              <IconButton icon={Printer} size={18} />
              <IconButton icon={Maximize2} size={16} />
            </span>
          </div>

          <Collapsed
            avatar={<Avatar me={scenario.me} size={40} />}
            name="나"
            snippet={scenario.request}
            at={scenario.requestAt}
          />
          <Collapsed
            avatar={<HarperFace size={40} />}
            name="Harper"
            snippet={scenario.ack}
            at={scenario.ackAt}
          />

          <article className="pb-2 pt-4 shadow-[inset_0_1px_0_#f1f3f4]">
            <div className="flex items-start gap-3 pl-4 pr-5">
              <HarperFace size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[14px]">
                  <span className="font-bold">Harper</span>
                  <span className="truncate text-[12px] text-[#5f6368]">
                    &lt;hello@matchharper.com&gt;
                  </span>
                  <span className="ml-auto flex-none text-[12px] text-[#5f6368]">
                    {scenario.introAt}
                    <span className="max-md:hidden"> (6분 전)</span>
                  </span>
                  <span className="flex flex-none gap-4 pl-3 text-[#444746] max-md:hidden">
                    <Star className="size-[18px]" strokeWidth={1.75} />
                    <Smile className="size-[18px]" strokeWidth={1.75} />
                    <Reply className="size-[18px]" strokeWidth={1.75} />
                    <MoreVertical className="size-[18px]" strokeWidth={1.75} />
                  </span>
                </div>
                <div className="flex items-center gap-0.5 text-[12px] text-[#5f6368]">
                  나, {people}에게
                  <ChevronDown className="size-3.5" strokeWidth={2} />
                </div>
              </div>
            </div>
            <div className="pl-[68px] pr-6 pt-4 text-[14px] leading-[1.6] max-md:pl-4">
              <p>{scenario.me.first}님, 안녕하세요. Harper예요.</p>
              <p className="mt-3">{scenario.introLead}</p>
              <ul className="mt-2 list-disc pl-6">
                {scenario.people.map((person) => (
                  <li key={person.name}>
                    <b className="font-bold">{person.name}님</b> · {person.line}
                  </li>
                ))}
              </ul>
              {scenario.more ? <p className="mt-3">{scenario.more}</p> : null}
              <p className="mt-3">
                모두 되는 시간은 아래 두 개예요. 편한 시간을 답장으로 알려
                주세요.
              </p>
              <ul className="mt-2 list-disc pl-6">
                {scenario.slots.map((slot) => (
                  <li key={slot}>{slot}</li>
                ))}
              </ul>
              <p className="mt-3 text-[#5f6368]">Harper 드림</p>
            </div>
          </article>

          <div className="pb-6 pl-[68px] pr-6 pt-4 max-md:pl-4">
            <AnimatePresence mode="wait" initial={false}>
              {sent ? (
                <motion.div
                  key="sent"
                  className="-ml-[52px] flex items-start gap-3 py-3 shadow-[inset_0_1px_0_#f1f3f4] max-md:ml-0"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4, ease: EASE }}
                >
                  <Avatar me={scenario.me} size={40} />
                  <div className="min-w-0 flex-1 text-[14px]">
                    <div className="flex items-baseline">
                      <span className="font-bold">나</span>
                      <span className="ml-auto text-[12px] text-[#5f6368]">
                        {scenario.sentAt} (0분 전)
                      </span>
                    </div>
                    <div className="truncate text-[#5f6368]">
                      {scenario.reply}
                    </div>
                  </div>
                </motion.div>
              ) : composing ? (
                <motion.div
                  key="compose"
                  className="rounded-[16px] bg-white shadow-[0_1px_2px_0_rgb(60_64_67/0.3),0_2px_6px_2px_rgb(60_64_67/0.15)]"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={{ duration: 0.35, ease: EASE }}
                >
                  <div className="flex items-center gap-2 px-4 pt-3 text-[14px] text-[#444746]">
                    <ReplyAll
                      className="size-[18px] flex-none"
                      strokeWidth={1.75}
                    />
                    <ChevronDown
                      className="-ml-1.5 size-3.5 flex-none"
                      strokeWidth={2}
                    />
                    <span className="min-w-0 flex-1 truncate text-[#1f1f1f]">
                      Harper, {people}
                    </span>
                    <Maximize2
                      className="size-4 flex-none"
                      strokeWidth={1.75}
                    />
                  </div>
                  <div className="min-h-[72px] px-4 pt-3 text-[14px] leading-[1.6]">
                    {replyText}
                    {step === S.typing ? (
                      <span className="ml-px inline-block h-[18px] w-px translate-y-[3px] bg-[#1f1f1f]" />
                    ) : null}
                  </div>
                  <div className="flex items-center gap-3 px-4 pb-3 pt-2 text-[#444746]">
                    <motion.span
                      className="relative flex h-9 flex-none rounded-full bg-[#0b57d0] text-[14px] font-medium text-white"
                      animate={
                        step === S.send
                          ? { scale: [1, 1, 0.94, 1] }
                          : { scale: 1 }
                      }
                      transition={{ duration: 0.8, times: [0, 0.6, 0.75, 1] }}
                    >
                      <span className="flex items-center pl-6 pr-4">
                        보내기
                      </span>
                      <span className="flex items-center rounded-r-full px-2 shadow-[inset_1px_0_0_rgb(255_255_255/0.35)]">
                        <ChevronDown className="size-4" strokeWidth={2} />
                      </span>
                      {step === S.send ? (
                        <Cursor className="left-[42%] top-[14px]" />
                      ) : null}
                    </motion.span>
                    <span className="flex min-w-0 items-center gap-3 overflow-hidden">
                      <span className="flex-none text-[16px] font-medium underline decoration-1 underline-offset-2">
                        A
                      </span>
                      {[Paperclip, Link2, Smile, ImageIcon, Lock, PenLine].map(
                        (Icon, i) => (
                          <Icon
                            key={i}
                            className={cn(
                              "size-[18px] flex-none",
                              i > 1 && "max-md:hidden"
                            )}
                            strokeWidth={1.75}
                          />
                        )
                      )}
                    </span>
                    <Trash2
                      className="ml-auto size-[18px] flex-none"
                      strokeWidth={1.75}
                    />
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="actions"
                  className="flex gap-2"
                  exit={{ opacity: 0 }}
                >
                  <ReplyButton icon={Reply} label="답장" />
                  <ReplyButton icon={ReplyAll} label="전체답장">
                    {step === S.replyAll ? (
                      <Cursor className="left-[55%] top-[16px]" />
                    ) : null}
                  </ReplyButton>
                  <ReplyButton
                    icon={Forward}
                    label="전달"
                    className="max-md:hidden"
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </div>
    </div>
  );
}

function Collapsed({
  avatar,
  name,
  snippet,
  at,
}: {
  avatar: ReactNode;
  name: string;
  snippet: string;
  at: string;
}) {
  return (
    <div className="flex items-start gap-3 py-3 pl-4 pr-5 shadow-[inset_0_1px_0_#f1f3f4]">
      {avatar}
      <div className="min-w-0 flex-1 text-[14px]">
        <div className="flex items-baseline">
          <span className="font-bold">{name}</span>
          <span className="ml-auto flex-none text-[12px] text-[#5f6368]">
            {at}
          </span>
        </div>
        <div className="truncate text-[#5f6368]">{snippet}</div>
      </div>
    </div>
  );
}

function ReplyButton({
  icon: Icon,
  label,
  className,
  children,
}: {
  icon: LucideIcon;
  label: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <span
      className={cn(
        "relative flex h-9 items-center gap-2 rounded-full pl-3.5 pr-5 text-[14px] font-medium text-[#444746] shadow-[inset_0_0_0_1px_#747775]",
        className
      )}
    >
      <Icon className="size-[18px]" strokeWidth={1.75} />
      {label}
      {children}
    </span>
  );
}

const NARROW_QUERY = "(max-width: 767px)";

function useNarrow() {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(NARROW_QUERY);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(NARROW_QUERY).matches,
    () => false
  );
}
