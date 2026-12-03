// career-i18n-skip-file: Experiment preview (둘러보기). Rendered only in the local /career/preview workspace.
"use client";

import { useEffect, useState } from "react";
import { EyeOff, Users } from "lucide-react";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { MuteButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useOptionalCareerChatPanelContext } from "../CareerChatPanelContext";

/**
 * 둘러보기: tasks people can hand Harper, by category, under the home's own sections. 시작하기 sends the card's request
 * to the chat, where Harper does the work. Counts are real totals, so a card with no count shows its category.
 */

type Category = "find" | "apply" | "prepare" | "connect" | "market";
type ExploreCard = {
  id: string;
  emoji: string;
  title: string;
  description: string;
  category: Category;
  count?: number;
  steps: string[];
  request: string;
};

const CATEGORIES: { value: Category | "all"; emoji: string; label: string }[] = [
  { value: "all", emoji: "⭐", label: "추천" },
  { value: "find", emoji: "🔎", label: "기회 찾기" },
  { value: "apply", emoji: "📝", label: "지원" },
  { value: "prepare", emoji: "🎙️", label: "준비" },
  { value: "connect", emoji: "🔗", label: "연결" },
  { value: "market", emoji: "📈", label: "시장 정보" },
];
const LABEL = Object.fromEntries(CATEGORIES.map((item) => [item.value, item.label])) as Record<Category, string>;

const CARDS: ExploreCard[] = [
  {
    id: "link",
    emoji: "📮",
    title: "지원하려는 곳을 알려 주세요. 제가 준비할게요.",
    description: "다른 데서 본 공고 링크만 주시면, 맞는지 보고 지원서까지 준비해요.",
    category: "apply",
    count: 216,
    steps: [
      "링크나 회사 이름을 받으면 공고를 열어 자격 요건을 확인해요",
      "내 이력과 맞는 점, 걸리는 점을 정리해 보여 드려요",
      "원하시면 지원서를 채우고, 제출 전에 한 번 확인받아요",
    ],
    request: "지원하려는 곳이 있어. 링크를 줄 테니 맞는지 보고 지원 준비를 해줘.",
  },
  {
    id: "call",
    emoji: "📞",
    title: "Harper와 통화 한번 해요. 이력서에 없는 경험을 이야기해 주세요.",
    description: "15분 대화로 이력서에 없는 일과 강점을 찾아 다음 추천에 반영해요.",
    category: "prepare",
    count: 3206,
    steps: ["궁금한 경험부터 짧게 물어봐요", "대화에서 나온 강점을 정리해 보여 드려요", "확인한 내용을 다음 추천과 지원서에 써요"],
    request: "Harper와 통화하면서 이력서에 없는 경험을 이야기하고 싶어.",
  },
  {
    id: "gmail",
    emoji: "📬",
    title: "Gmail을 연결해 주세요. 지원 결과 메일을 대신 확인할게요.",
    description: "서류 결과나 면접 일정 메일이 오면 정리해서 알려 드리고 다음 할 일을 준비해요.",
    category: "connect",
    count: 250,
    steps: ["채용 관련 메일만 골라 읽어요", "결과와 일정을 정리해 알려 드려요", "면접이 잡히면 준비를 바로 시작해요"],
    request: "Gmail을 연결해서 지원 결과 메일을 대신 확인해줘.",
  },
  {
    id: "chatgpt",
    emoji: "🧠",
    title: "ChatGPT에 이 프롬프트를 넣고, 나온 결과를 붙여 주세요.",
    description: "ChatGPT가 이미 아는 경력과 고민을 한 번에 옮겨 와요. 처음부터 다시 설명하지 않아도 돼요.",
    category: "connect",
    steps: ["복사할 프롬프트를 드려요", "ChatGPT에 붙여 넣고 나온 답을 그대로 가져와 주세요", "내용을 정리해 보여 드리고, 맞는 것만 기억해요"],
    request: "ChatGPT가 나에 대해 아는 걸 옮겨 오고 싶어. ChatGPT에 넣을 프롬프트를 줘.",
  },
  {
    id: "auto",
    emoji: "🚀",
    title: "찾다가 모든 기준을 충족하는 기회가 나오면 알아서 지원까지 할게요.",
    description: "정해 주신 조건을 모두 갖춘 공고만, 맡긴 범위 안에서 바로 지원해요.",
    category: "apply",
    steps: ["꼭 맞아야 하는 조건을 같이 정해요", "조건을 모두 갖춘 공고가 나오면 지원서를 준비해요", "맡긴 범위 안에서 제출하고 결과를 알려 드려요"],
    request: "내 기준을 모두 충족하는 기회가 나오면 알아서 지원까지 해줘. 먼저 기준을 같이 정하자.",
  },
  {
    id: "interview",
    emoji: "🎯",
    title: "면접이 잡히면 그 회사에 맞춰 준비하고 모의면접까지 할게요.",
    description: "공고와 최근 소식, 공개된 면접 후기를 정리하고 15분 모의면접으로 연습해요.",
    category: "prepare",
    steps: ["공고 요구사항과 내 경험을 짝지어 정리해요", "최근 소식과 면접 후기로 예상 질문을 뽑아요", "15분 음성 모의면접 뒤 약했던 답을 짚어요"],
    request: "면접이 잡히면 그 회사에 맞춰 준비하고 모의면접까지 해줘.",
  },
  {
    id: "taste",
    emoji: "👍",
    title: "좋은 회사, 싫은 회사를 알려 주세요.",
    description: "몇 곳만 골라 주시면 다음 추천부터 바로 반영해요.",
    category: "find",
    steps: ["회사 몇 곳을 보여 드려요", "좋고 싫은 이유를 짧게 들어요", "다음 추천부터 그 기준으로 골라요"],
    request: "좋은 회사와 싫은 회사를 알려줄게. 몇 곳 보여줘.",
  },
  {
    id: "public",
    emoji: "🏛️",
    title: "공채달력에서 공기업 공고를 빼놓지 않고 볼게요.",
    description: "새 공채가 열리면 자격 요건과 마감일을 정리해 알려 드려요.",
    category: "find",
    steps: ["공채달력을 정기적으로 확인해요", "자격 요건이 맞는 공고만 골라요", "마감일과 함께 알려 드려요"],
    request: "공채달력에서 공기업 공고를 빼놓지 않고 확인해서 알려줘.",
  },
  {
    id: "market",
    emoji: "📈",
    title: "FDE 이직 시장이 바뀔 때마다 정리해서 알려 드릴게요.",
    description: "새 공고, 채용을 늘리는 회사, 연봉 변화를 모아 달라진 점만 알려 드려요.",
    category: "market",
    steps: ["관련 공고와 소식을 매주 모아요", "지난번과 달라진 점만 골라요", "의미 있는 변화가 있을 때만 알려 드려요"],
    request: "최근 FDE 구직·이직 시장을 분석하고, 변화가 생길 때마다 알려줘.",
  },
];

function ExploreRow({ card, onOpen }: { card: ExploreCard; onOpen: () => void }) {
  return (
    <li className="flex gap-3.5 border-b border-neutral-1000-a05 py-5 last:border-b-0">
      <span aria-hidden className="w-11 shrink-0 pt-0.5 text-center text-[34px] leading-none">
        {card.emoji}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[16px] font-semibold leading-snug tracking-[-0.3px] text-neutral-primary">{card.title}</p>
        <p className="mt-1.5 text-[14px] leading-[1.5] text-neutral-muted">{card.description}</p>
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-[13px] text-neutral-soft">
            {card.count ? (
              <>
                <Users aria-hidden className="size-3.5" />
                {card.count.toLocaleString()}명이 맡겼어요
              </>
            ) : (
              LABEL[card.category]
            )}
          </span>
          <MuteButton variant="dark" className="rounded-full px-4" onClick={onOpen}>
            시작
          </MuteButton>
        </div>
      </div>
    </li>
  );
}

export function CareerExploreSection({ onOpenChat }: { onOpenChat: () => void }) {
  const chat = useOptionalCareerChatPanelContext();
  const [category, setCategory] = useState<Category | "all">("all");
  const [openId, setOpenId] = useState<string | null>(null);
  // `?exploreOpen=<card id>` opens that card's sheet, for screenshots of the preview.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("exploreOpen");
    if (id) setOpenId(id);
  }, []);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const cards = CARDS.filter((card) => !hidden.has(card.id) && (category === "all" || card.category === category));
  const open = CARDS.find((card) => card.id === openId) ?? null;

  return (
    <section className="mt-8" aria-labelledby="career-explore-title">
      <header className="career-followups-header">
        <h1 id="career-explore-title">둘러보기</h1>
      </header>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        {CATEGORIES.map((item) => (
          <button
            key={item.value}
            type="button"
            aria-pressed={category === item.value}
            onClick={() => setCategory(item.value)}
            className={cn(
              "flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[14px] font-medium transition-colors",
              category === item.value ? "bg-neutral-1000 text-neutral-00" : "bg-neutral-1000-a05 text-neutral-primary hover:bg-neutral-1000-a10"
            )}
          >
            <span aria-hidden>{item.emoji}</span>
            {item.label}
          </button>
        ))}
      </div>
      <h2 className="mt-5 text-[14px] font-medium text-neutral-soft">
        {category === "all" ? "요즘 많이 맡긴 일" : LABEL[category]}
      </h2>
      <ul>
        {cards.map((card) => (
          <ExploreRow key={card.id} card={card} onOpen={() => setOpenId(card.id)} />
        ))}
      </ul>
      <TalentCareerModal
        open={open !== null}
        onClose={() => setOpenId(null)}
        mobileBottomSheet
        showCloseButton={false}
        bodyClassName="px-6 pt-3"
        footerClassName="px-6 pb-6"
        ariaLabel={open?.title}
        footer={
          open ? (
            <div className="flex items-center gap-3">
              <MuteButton
                aria-label="이 제안 숨기기"
                className="size-12 shrink-0 rounded-full p-0"
                onClick={() => {
                  setHidden((current) => new Set(current).add(open.id));
                  setOpenId(null);
                }}
              >
                <EyeOff aria-hidden className="size-5" />
              </MuteButton>
              <MuteButton
                variant="dark"
                size="lg"
                className="h-12 flex-1 rounded-full"
                onClick={() => {
                  setOpenId(null);
                  onOpenChat();
                  void chat?.onSendChatMessage({ channel: "chat", text: open.request });
                }}
              >
                시작하기
              </MuteButton>
            </div>
          ) : null
        }
      >
        {open ? (
          <div className="pb-2">
            <div aria-hidden className="mx-auto mb-6 h-1.5 w-10 rounded-full bg-neutral-1000-a10" />
            <div className="flex items-center gap-3">
              <span aria-hidden className="text-[32px] leading-none">
                {open.emoji}
              </span>
              <p className="text-[17px] font-semibold leading-snug tracking-[-0.3px]">{open.title}</p>
            </div>
            <p className="mt-3 text-[14px] leading-[1.55] text-neutral-muted">{open.description}</p>
            <div className="my-5 h-px bg-neutral-1000-a05" />
            <p className="text-[15px] font-semibold">이렇게 할게요</p>
            <ol className="mt-3 space-y-3">
              {open.steps.map((step, index) => (
                <li key={step} className="flex gap-3 text-[14px] leading-[1.5]">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-neutral-1000-a05 text-[12px] font-semibold">
                    {index + 1}
                  </span>
                  <span className="pt-0.5">{step}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </TalentCareerModal>
    </section>
  );
}
