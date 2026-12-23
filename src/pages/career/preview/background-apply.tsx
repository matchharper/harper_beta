// career-i18n-skip-file: Local-only preview with synthetic data.
import type { GetServerSideProps } from "next";
import dynamic from "next/dynamic";
import Head from "next/head";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ArrowUp, Home, Pause, Play, Settings } from "lucide-react";
import {
  CareerBackgroundWorkPage,
  CareerBackgroundWorkTabLabel,
  backgroundWorkTabCount,
  useBackgroundWorkTab,
} from "@/components/career/backgroundWork/CareerBackgroundWork";
import { HarperFace, type HarperFaceState } from "@/components/career/face/HarperFace";
import { ResumeChangesView } from "@/components/career/resume/ResumeChanges";
import { CareerFormView } from "@/components/career/chat/CareerFormCard";
import type { CareerForm } from "@/lib/career/forms/schema";
import type { ResumeChangeRecord } from "@/lib/resumes/changes";
import { MuteButton } from "@/components/ui/button";
import { GLASS_CONTROL_SURFACE_CLASS_NAME } from "@/components/ui/glass-control-surface";
import { TabBoxes, type TabBoxItem } from "@/components/ui/tab-boxes";
import { MessagesProvider } from "@/i18n/useMessage";
import type { CareerBackgroundWork } from "@/lib/career/backgroundWork/types";
import type { CareerTurnEvent } from "@/lib/career/turnDisplay";
import { cn } from "@/lib/utils";
import { useCareerDotsRootSkin } from "@/components/career/dots/CareerDotsSkin";

/**
 * 시안 for docs/career-background-apply-and-resume-tailoring-design-ko.md: Harper's background work as a tab after
 * 채팅 / 기회 (mobile: 홈 / 채팅 / 기회), the faces it uses, and the per-change resume review. Synthetic data;
 * companies are made up.
 */

/** The preview renders only in the browser (ClientPreview), so times can follow the clock: work started 4 minutes ago. */
const T0 = Date.now() - 4 * 60_000;
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

const event = (id: string, text: string, minute: number): CareerTurnEvent => ({ id, kind: "tool", text, createdAt: at(minute) });

type Scene = {
  key: string;
  label: string;
  works: CareerBackgroundWork[];
  chat: ChatLine[];
  note: string;
};
type ChatLine = { who: "user" | "harper"; text: ReactNode };

const MORROW = "모로랩스";
const NOVA = "노바헬스";

const CHAT_START: ChatLine[] = [
  { who: "user", text: "모로랩스 · Backend Engineer에 지원할게." },
  { who: "harper", text: "공개 지원 양식이 있어서 바로 읽었어요. 필요한 것만 아래에 모아 뒀어요." },
  { who: "user", text: "(시작 폼 답: 이력서 김하퍼_2025.pdf, 확인 후 제출)" },
  { who: "harper", text: "지원서 준비를 시작했어요. 이력서를 이 공고에 맞게 다듬고, 양식을 채운 뒤 보여 드릴게요." },
];
const CHAT_TALK: ChatLine[] = [
  ...CHAT_START,
  { who: "user", text: "그 사이에 하나만. 연봉 협상은 보통 언제 이야기하는 게 좋아?" },
  { who: "harper", text: "보통 1차 면접이 끝나고 회사가 관심을 보인 뒤가 좋아요. 그 전에 희망 연봉을 물으면 범위로 답하고…" },
];
const CHAT_ADD: ChatLine[] = [
  ...CHAT_TALK,
  { who: "user", text: "노바헬스 · Data Engineer에 지원할게." },
  { who: "harper", text: "지금 하던 지원에 더했어요. 노바헬스는 채용 사이트 로그인이 필요해서 로그인 화면을 열어 뒀어요." },
];
const CHAT_DONE: ChatLine[] = [
  ...CHAT_ADD,
  {
    who: "harper",
    text: "두 곳 모두 준비했어요. 모로랩스는 이력서를 여섯 곳 다듬었고, 노바헬스는 지금 이력서가 잘 맞아서 그대로 보내려고 해요. 아래에서 확인해 주세요.",
  },
];

const research = event("e1", "모로랩스 공고와 지원 양식을 읽는 중", 1);
const resume = event("e2", "이력서를 공고에 맞게 다듬는 중", 2);
const filling = event("e3", "모로랩스 지원 양식을 채우는 중", 3);
const novaLogin = event("e4", "노바헬스 로그인 화면을 열어 뒀어요", 5);

const ASKED = { id: 1, text: `${MORROW} · Backend Engineer에 지원할게.`, kind: "message" as const, createdAt: at(0) };
const ADDED_NOVA = { id: 2, text: `${NOVA} · Data Engineer에 지원할게.`, kind: "message" as const, createdAt: at(4.5) };

function morrow(status: CareerBackgroundWork["status"], face: CareerBackgroundWork["face"], events: CareerTurnEvent[], options: { needsYou?: boolean; added?: boolean; result?: CareerBackgroundWork["result"] } = {}): CareerBackgroundWork {
  return {
    id: "work-1",
    title: options.added ? `${MORROW} · ${NOVA} 지원 준비` : `${MORROW} 지원 준비`,
    status,
    needsYou: Boolean(options.needsYou),
    face,
    startedAt: at(0),
    ...(status === "done" ? { finishedAt: at(7) } : {}),
    originReplyId: "invocation:preview",
    messages: options.added ? [ASKED, ADDED_NOVA] : [ASKED],
    events,
    browserSessionIds: [],
    completionEmail: false,
    ...(options.result ? { result: options.result } : {}),
  };
}

const SCENES: Scene[] = [
  {
    key: "start",
    label: "맡긴 직후",
    note: "시작 폼에 답하면 답장이 바로 끝나고, 채팅 · 기회 옆에 '지원' 탭이 새로 생겨요. 지금은 양식과 공고를 읽는 중이라 얼굴이 안경을 썼어요.",
    works: [morrow("running", "reading", [research])],
    chat: CHAT_START,
  },
  {
    key: "resume",
    label: "이력서 다듬기",
    note: "이력서를 고치는 동안은 '생각' 얼굴이에요. 그 사이 다른 이야기를 해도 지원 기록과 섞이지 않아요.",
    works: [morrow("running", "idle", [research, resume])],
    chat: CHAT_TALK,
  },
  {
    key: "browser",
    label: "브라우저로 작성",
    note: "회사 양식을 채우는 동안은 노트북을 두드려요. '지원' 탭을 누르면 진행과 브라우저 화면이 보여요.",
    works: [morrow("running", "browsing", [research, resume, filling])],
    chat: CHAT_TALK,
  },
  {
    key: "add",
    label: "다른 지원 추가",
    note: "다른 공고를 맡기면 지금 작업에 더해 숫자가 2가 돼요. 로그인이 필요한 곳이 생기면 얼굴이 땀을 흘리고 파란 점이 붙어요.",
    works: [morrow("running", "stuck", [research, resume, filling, novaLogin], { needsYou: true, added: true })],
    chat: CHAT_ADD,
  },
  {
    key: "done",
    label: "끝남",
    note: "준비가 끝나면 결과 답장이 주고받던 답장 뒤에 따로 와요. 그 답장을 보기 전까지 탭은 웃는 얼굴로 남아요.",
    works: [morrow("done", "idle", [research, resume, filling, novaLogin], { added: true, result: { messageId: 3, seen: false } })],
    chat: CHAT_DONE,
  },
  {
    key: "seen",
    label: "결과를 봄",
    note: "결과 답장을 보면 탭이 줄어들며 사라져요.",
    works: [],
    chat: CHAT_DONE,
  },
  {
    key: "more",
    label: "끝난 작업이 쌓임",
    note: "새 작업을 맡기면 탭이 다시 생겨요. 탭을 열면 하는 중인 작업만 펼쳐 보이고, 끝나거나 중단한 작업은 '끝난 작업' 목록 하나로 접혀 있어요. 줄을 누르면 그 작업의 기록이 열려요.",
    works: [
      {
        ...morrow("running", "reading", [event("e5", "클라우드핀 공고와 지원 양식을 읽는 중", 9)]),
        id: "work-3", title: "클라우드핀 지원 준비", startedAt: at(9), messages: [],
      },
      morrow("done", "idle", [research, resume, filling, novaLogin], { added: true, result: { messageId: 3, seen: true } }),
      {
        ...morrow("stopped", "idle", [event("e6", "링크드인 메시지 초안을 쓰는 중", 6.5)]),
        id: "work-2", title: "리크루터에게 보낼 메시지", startedAt: at(6), finishedAt: at(8), messages: [],
      },
    ],
    chat: CHAT_DONE,
  },
];

function ChatColumn({ lines, compact }: { lines: ChatLine[]; compact?: boolean }) {
  return (
    <div className={cn("flex flex-col gap-3", compact ? "px-4" : "mx-auto w-full max-w-[620px]")}>
      {lines.slice(compact ? -3 : -5).map((line, index) => (
        <div
          key={index}
          className={cn(
            "max-w-[88%] text-[14px] leading-[22px]",
            line.who === "user"
              ? "self-end rounded-[18px] bg-white/80 px-3.5 py-2 text-neutral-primary shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
              : "self-start text-neutral-primary"
          )}
        >
          {line.text}
        </div>
      ))}
    </div>
  );
}

function Composer() {
  return (
    <div className="career-glass mx-auto flex w-full max-w-[620px] items-center justify-between rounded-[24px] px-4 py-3 text-[14px] text-neutral-muted">
      Harper에게 말하기
      <span className="grid size-8 place-items-center rounded-full bg-surface-inverse text-white">
        <ArrowUp aria-hidden className="size-4" />
      </span>
    </div>
  );
}

type TopTab = "home" | "chat" | "history" | "work";

/** The top tabs, with Harper's work tab joining after 기회 while delegated work is open. */
function useTopTabs(scene: Scene, variant: "desktop" | "mobile", active: TopTab) {
  const tab = useBackgroundWorkTab(scene.works);
  const items: TabBoxItem<TopTab>[] = [
    ...(variant === "mobile" ? [{ label: "홈", value: "home" as const }] : []),
    { label: "채팅", value: "chat" },
    { label: "기회", value: "history", count: 3 },
    ...(tab.present
      ? [{
          label: <CareerBackgroundWorkTabLabel leaving={tab.leaving} selected={active === "work"} variant={variant} works={tab.works} />,
          value: "work" as const,
          count: backgroundWorkTabCount(tab.works),
        }]
      : []),
  ];
  return { items, tab };
}

function DesktopFrame({ scene }: { scene: Scene }) {
  const [picked, setPicked] = useState<TopTab>("chat");
  const { items, tab } = useTopTabs(scene, "desktop", picked);
  // A tab that left can't stay selected.
  const active = picked === "work" && !tab.present ? "chat" : picked;
  return (
    <div data-career-theme="sky" className="career-sky-canvas relative h-[620px] w-[1080px] shrink-0 overflow-hidden rounded-[28px] shadow-[0_30px_80px_-40px_rgba(20,30,60,0.45)]">
      <header className="career-topbar">
        <div className="career-topbar-home">
          <MuteButton aria-label="홈" variant="glass">
            <Home aria-hidden className="size-4" strokeWidth={1.6} />
          </MuteButton>
        </div>
        <TabBoxes<TopTab>
          animateSelection
          activeValue={active}
          className={cn("career-top-tabs", GLASS_CONTROL_SURFACE_CLASS_NAME)}
          items={items}
          onValueChange={setPicked}
          size="lg"
          variant="neutral"
        />
        <div className="career-topbar-actions">
          <MuteButton variant="glass">
            <Settings aria-hidden className="size-4" strokeWidth={1.6} />
            설정
          </MuteButton>
          <span className="career-avatar grid place-items-center text-[13px]">하</span>
        </div>
      </header>
      {active === "work" ? (
        <div className="absolute inset-x-0 bottom-0 top-[64px] flex justify-center overflow-y-auto px-10 pb-8 pt-8">
          <CareerBackgroundWorkPage works={scene.works} conversationId={null} />
        </div>
      ) : (
        <div className="absolute inset-x-0 bottom-0 top-[64px] flex flex-col justify-end gap-6 px-10 pb-6">
          <ChatColumn lines={scene.chat} />
          <Composer />
        </div>
      )}
    </div>
  );
}

function PhoneFrame({ scene, initialTab = "history" }: { scene: Scene; initialTab?: TopTab }) {
  const [picked, setPicked] = useState<TopTab>(initialTab);
  const { items, tab } = useTopTabs(scene, "mobile", picked);
  const active = picked === "work" && !tab.present ? "history" : picked;
  return (
    <div data-career-theme="sky" className="career-sky-canvas relative h-[720px] w-[375px] shrink-0 overflow-hidden rounded-[44px] border-[6px] border-neutral-900 shadow-[0_30px_80px_-40px_rgba(20,30,60,0.45)]">
      {/* Same grid as the mobile .career-topbar: the left cell is empty on mobile, the right holds the avatar. */}
      <div className="absolute inset-x-0 top-0 z-30 grid h-[64px] grid-cols-[minmax(0,1fr)_auto_minmax(32px,1fr)] items-center gap-1.5 px-2 pt-2">
        <span />
        <TabBoxes<TopTab>
          animateSelection
          activeValue={active}
          className={cn("career-top-tabs", GLASS_CONTROL_SURFACE_CLASS_NAME)}
          itemClassName="min-w-[40px] px-[10px]!"
          items={items}
          onValueChange={setPicked}
          size="lg"
          variant="neutral"
        />
        <span className="career-avatar grid size-8 shrink-0 place-items-center justify-self-end rounded-full bg-white/70 text-[13px]">하</span>
      </div>
      {active === "work" ? (
        <div className="absolute inset-x-0 bottom-0 top-[72px] overflow-y-auto px-4 pb-6 pt-2">
          <CareerBackgroundWorkPage works={scene.works} conversationId={null} />
        </div>
      ) : (
        <div className="absolute inset-x-0 top-[72px] flex flex-col gap-3 px-4">
          {["모로랩스 · Backend Engineer", "노바헬스 · Data Engineer", "클라우드핀 · Platform Engineer"].map((name) => (
            <div key={name} className="rounded-[12px] bg-neutral-50/80 px-4 py-3 text-[14px] text-neutral-primary">
              {name}
              <div className="mt-1 text-[12px] text-neutral-muted">저장함</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const FACES: { state: HarperFaceState; name: string; when: string; used: boolean }[] = [
  { state: "reading", name: "조사", when: "웹·공고·회사·메일을 읽을 때", used: true },
  { state: "browsing", name: "브라우저", when: "지원서를 채우거나 제출할 때", used: true },
  { state: "scheduled", name: "대기", when: "사람 없이 기다릴 때(자리, 인증 메일)", used: true },
  { state: "stuck", name: "막힘", when: "로그인·답할 폼이 생겼거나 오류일 때", used: true },
  { state: "idle", name: "기본", when: "도구 사이, 이력서·답을 쓸 때, 끝났을 때", used: true },
  { state: "thinking", name: "생각", when: "탭에서는 쓰지 않아요", used: false },
  { state: "done", name: "완료", when: "탭에서는 쓰지 않아요", used: false },
  { state: "listening", name: "듣기", when: "탭에서는 쓰지 않아요", used: false },
  { state: "talking", name: "말하기", when: "탭에서는 쓰지 않아요", used: false },
  { state: "calling", name: "통화", when: "탭에서는 쓰지 않아요", used: false },
];

const RESUME_CHANGES: ResumeChangeRecord[] = [
  { op: "set", path: "/experience/e1/bullets/0", section: "experience", entries: ["페이노트 · 백엔드 엔지니어"], field: "bullets",
    before: "정산 배치 개선", after: "하루 300만 건 정산 배치를 Kafka 스트림으로 옮겨 지연을 40분에서 3분으로 줄임",
    why: "공고의 '대용량 실시간 정산'과 바로 맞닿는 성과를 숫자로 보여 줘요." },
  { op: "set", path: "/experience/e1/bullets/1", section: "experience", entries: ["페이노트 · 백엔드 엔지니어"], field: "bullets",
    before: "결제 API 설계 및 운영", after: "결제 API 설계 및 운영(초당 1,200건, 가용성 99.95%)",
    why: "공고가 묻는 트래픽 규모를 바로 보이게 했어요." },
  { op: "move", path: "/projects/p2", section: "projects", entries: [], after: "정산 오류 탐지 도구", above: "사내 관리자 도구",
    why: "정산 품질 경험을 먼저 읽게 했어요." },
  { op: "set", path: "/skills/s1/items", section: "skills", entries: ["Backend"], field: "items",
    before: ["Java", "Spring", "MySQL"], after: ["Kotlin", "Spring Boot", "Kafka", "MySQL"], why: "공고의 필수 기술 순서에 맞췄어요." },
  { op: "add", path: "/additional_sections/-", section: "additional_sections", entries: [],
    after: { title: "수상", entries: [{ title: "2024 사내 해커톤 대상 — 정산 오류 탐지 도구" }] },
    why: "Gmail '해커톤 결과 안내'(2024-03-14)에서 찾았어요. 정산 품질에 대한 관심을 보여 줘요." },
  { op: "remove", path: "/extracurricular/x1", section: "extracurricular", entries: [], before: { title: "대학 밴드 동아리 회장", period: "2014–2015" },
    why: "이 역할과 관계없이 자리만 차지해요." },
];

/** The confirmation form with the resume item: Harper's changes for the posting, kept or dropped one by one (design 10.3). */
const RESUME_ITEM_RECORDS = RESUME_CHANGES.map((record, index) => ({
  ...record, id: `c${index + 1}`,
  // The bullet edited after the move rests on it, so they go together.
  ...(index === 1 ? { requires: ["c1"] } : {}),
}));
const RESUME_FORM: CareerForm = {
  formId: 1, revision: 1, kind: "form", title: `${MORROW} · Backend Engineer 지원 확인`,
  positive: { id: "approve", label: "이대로 제출", message: "이대로 제출해 주세요." },
  items: [
    { id: "intro", label: "아직 아무것도 제출하지 않았어요", type: "markdown", content: { value: "승인하시면 아래 내용 그대로 제출해요." } },
    { id: "location", label: "Location", type: "text", required: true, description: "프로필의 거주지(서울) 기준이에요.", content: { value: "Seoul, South Korea" } },
    { id: "privacy", label: "개인정보 수집 및 이용 동의 (필수)", type: "consent", required: true,
      description: "이름·연락처·경력을 채용 심사에 쓰고 3년간 보관해요. 동의하지 않으면 제출되지 않아요.", content: { value: true } },
    { id: "resume", label: "김하퍼_2025.pdf · 이 공고에 맞춘 변경", type: "resume",
      description: "정산·대용량 경험을 앞세웠어요. 빼고 싶은 변경은 체크를 풀어 주세요.",
      content: { documentId: "d1", revision: 3, fileName: "김하퍼_2025.pdf", records: RESUME_ITEM_RECORDS,
        changes: RESUME_ITEM_RECORDS.map(({ id, op, path }) => ({ id, op, path })), value: RESUME_ITEM_RECORDS.map(record => record.id) } },
  ],
};

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="flex w-full max-w-[1480px] flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <h2 className="text-[18px] font-medium text-neutral-primary">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function BackgroundApplyPreview() {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const scene = SCENES[index];
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setIndex((value) => (value + 1) % SCENES.length), 3600);
    return () => window.clearTimeout(timer);
  }, [playing, index]);
  const addScene = useMemo(() => SCENES[3], []);

  return (
    <div className="flex flex-col items-center gap-14">
      <Section
        title="채팅 · 기회 옆에 생기는 탭"
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <TabBoxes
              activeValue={scene.key}
              items={SCENES.map((item, number) => ({ label: `${number + 1}. ${item.label}`, value: item.key }))}
              onValueChange={(key) => { setPlaying(false); setIndex(SCENES.findIndex((item) => item.key === key)); }}
              size="sm"
              variant="neutral"
            />
            <MuteButton size="sm" onClick={() => setPlaying((value) => !value)}>
              {playing ? <Pause aria-hidden className="size-3.5" /> : <Play aria-hidden className="size-3.5" />}
              {playing ? "멈춤" : "이어서 재생"}
            </MuteButton>
          </div>
        }
      >
        <p className="max-w-[760px] text-[14px] leading-[22px] text-neutral-primary">{scene.note}</p>
        <div className="flex flex-wrap items-start gap-6">
          <DesktopFrame scene={scene} />
          <PhoneFrame scene={scene} />
        </div>
      </Section>

      <Section title="'지원' 탭을 열었을 때 (모바일)">
        <div className="flex flex-wrap items-start gap-6">
          <PhoneFrame initialTab="work" scene={addScene} />
          <PhoneFrame initialTab="work" scene={SCENES[4]} />
          <PhoneFrame initialTab="work" scene={SCENES[6]} />
        </div>
      </Section>

      <Section title="얼굴 상태">
        <ul className="grid w-full grid-cols-2 gap-3 sm:grid-cols-5">
          {FACES.map((face) => (
            <li key={face.state} className={cn("career-glass flex flex-col items-center gap-2 px-3 py-5 text-center", !face.used && "opacity-55")}>
              <span className="grid h-[84px] place-items-center">
                <HarperFace followCursor size={56} state={face.state} />
              </span>
              <span className="text-[14px] font-medium text-neutral-primary">{face.name}</span>
              <span className="text-[12px] leading-[17px] text-neutral-muted">{face.when}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="이력서 바뀐 점 (지원 확인 폼과 문서 카드의 '바뀐 점 보기')">
        <div className="flex flex-wrap items-start gap-8">
          <div className="career-glass w-[560px] rounded-[24px] py-4">
            <ResumeChangesView data={{
              document: { id: "d2", fileName: "김하퍼_모로랩스_Backend.pdf" },
              base: { id: "d1", fileName: "김하퍼_2025.pdf" },
              changes: RESUME_CHANGES, targetRole: { title: "Backend Engineer", company: MORROW },
            }} />
          </div>
        </div>
      </Section>

      <Section title="지원 확인 폼의 이력서 항목 (변경마다 넣기·빼기)">
        <CareerFormView form={RESUME_FORM} onRespond={() => {}} />
      </Section>
    </div>
  );
}

/** Browser only: the synthetic times follow the clock (T0), which the server would render differently. */
const ClientPreview = dynamic(async () => BackgroundApplyPreview, { ssr: false });

export default function BackgroundApplyPreviewPage() {
  useCareerDotsRootSkin(true);
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { enabled: false } } }));
  return (
    <>
      <Head>
        <title>Harper · 뒤에서 도는 지원 시안</title>
      </Head>
      <MessagesProvider locale="ko" persistPreference={false}>
        <QueryClientProvider client={client}>
          <main data-career-theme="sky" className="career-sky-canvas min-h-dvh p-10 text-neutral-primary">
            <ClientPreview />
          </main>
        </QueryClientProvider>
      </MessagesProvider>
    </>
  );
}

export const getServerSideProps: GetServerSideProps = async () =>
  process.env.NODE_ENV === "development" ? { props: {} } : { notFound: true };
