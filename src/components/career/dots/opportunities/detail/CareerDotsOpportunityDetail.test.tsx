import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { renderToStaticMarkup } from "react-dom/server";
import { OpportunityType } from "@/lib/opportunityType";
import type { CareerChatPanelContextValue } from "../../../CareerChatPanelContext";
import type { CareerSidebarContextValue } from "../../../CareerSidebarContext";
import type { CareerHistoryOpportunity } from "../../../types";
import type { CareerDotsOpportunityDetailProps } from "./CareerDotsOpportunityDetail";

// The chat context reaches the Supabase client, which only needs an address to be constructed. Nothing is fetched.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";

const opportunity = (overrides: Partial<CareerHistoryOpportunity> = {}): CareerHistoryOpportunity => ({
  id: "opportunity-1",
  roleId: "role-1",
  title: "Backend Engineer",
  companyName: "Acme",
  clickedAt: null,
  companyDescription: null,
  companyHomepageUrl: null,
  companyLinkedinUrl: null,
  companyLogoUrl: null,
  description: "Build the API.",
  employmentTypes: [],
  externalJdUrl: "https://jobs.example.com/acme/1",
  feedback: null,
  feedbackAt: null,
  feedbackReason: null,
  href: null,
  isAccepted: false,
  isInternal: false,
  kind: "recommendation",
  location: null,
  opportunityType: OpportunityType.ExternalJd,
  postedAt: null,
  recommendedAt: "2026-12-10T00:00:00Z",
  recommendationReasons: ["Fits the backend years."],
  savedStage: null,
  sourceJobId: null,
  sourceProvider: null,
  sourceType: "external",
  status: "active",
  viewedAt: null,
  workMode: null,
  ...overrides,
});

type PageProps = Partial<Omit<CareerDotsOpportunityDetailProps, "item" | "back" | "onOpenLink">>;

test("one page serves every state: the status line says where it stands and the bar offers what fits", async (t) => {
  const require = createRequire(import.meta.url);
  const previousCssLoader = require.extensions[".css"];
  require.extensions[".css"] = (module) => {
    module.exports = {};
  };
  t.after(() => {
    if (previousCssLoader) require.extensions[".css"] = previousCssLoader;
    else delete require.extensions[".css"];
  });

  const { MessagesProvider } = await import("@/i18n/useMessage");
  const { CareerChatPanelProvider } = await import("../../../CareerChatPanelContext");
  const { CareerSidebarProvider } = await import("../../../CareerSidebarContext");
  const { default: CareerDotsOpportunityDetail } = await import("./CareerDotsOpportunityDetail");

  const noop = () => {};
  const chat = {
    conversationId: null,
    user: { id: "detail-user" },
    messages: [],
    onPrepareChatDraft: noop,
    onSendChatMessage: noop,
  } as unknown as CareerChatPanelContextValue;
  const sidebar = { user: null, talentPreferences: null } as unknown as CareerSidebarContextValue;

  /** What the person sees first: the status line, the bar's controls in order, and the sections that have content. */
  const page = (item: CareerHistoryOpportunity, props: PageProps = {}) => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <RouterContext.Provider value={{ isReady: true, locale: "ko", query: {} } as NextRouter}>
          <MessagesProvider locale="ko" persistPreference={false}>
            <CareerSidebarProvider value={sidebar}>
              <CareerChatPanelProvider value={chat}>
                <CareerDotsOpportunityDetail item={item} back={null} onOpenLink={noop} {...props} />
              </CareerChatPanelProvider>
            </CareerSidebarProvider>
          </MessagesProvider>
        </RouterContext.Provider>
      </QueryClientProvider>
    );
    const { document } = new JSDOM(html).window;
    return {
      status: document.querySelector(".career-dots-detail-status")?.textContent?.trim() ?? null,
      facts: Array.from(document.querySelectorAll(".career-dots-detail-facts > li")).map(
        (fact) => fact.textContent?.trim() ?? ""
      ),
      // ⋯ has no text of its own; its name ends with 더 보기.
      bar: Array.from(document.querySelectorAll(".career-dots-detail-bar button")).map((button) =>
        button.textContent?.trim() || (button.getAttribute("aria-label")?.endsWith("더 보기") ? "⋯" : "")
      ),
      salary: document.querySelector('[data-detail-section="summary"] .career-dots-detail-salary')?.textContent ?? null,
      sections: Array.from(document.querySelectorAll("[data-detail-section]"))
        .filter((section) => section.querySelector(".career-dots-detail-body")?.childElementCount)
        .map((section) => section.getAttribute("data-detail-section")),
    };
  };

  // A recommendation: no status of its own; apply in black, then 저장 · 질문 · 넘기기 as in 추천, and links under ⋯.
  const recommended = page(opportunity(), {
    decision: { pending: false, onApply: noop, onPositive: noop, onNegative: noop },
  });
  assert.equal(recommended.status, null);
  assert.deepEqual(recommended.bar, ["지원하기", "저장", "질문", "넘기기", "⋯"]);
  assert.deepEqual(recommended.sections, ["why", "role"]);
  // The role's summary has its own 요약 block, right under why Harper picked it.
  const summarized = page(opportunity({ roleSummarySections: [{ label: "하는 일", content: "결제 API를 만듭니다." }] }), {
    decision: { pending: false, onApply: noop, onPositive: noop, onNegative: noop },
  });
  assert.deepEqual(summarized.sections, ["why", "summary", "role"]);

  // Kept: the same page, with the stage in the status line and nothing left to keep.
  const saved = page(opportunity({ feedback: "positive", savedStage: "saved" }), {
    onApply: noop,
    onSavedStatusChange: noop,
  });
  assert.equal(saved.status, "저장함");
  assert.deepEqual(saved.bar, ["지원하기", "질문", "⋯"]);

  // The memo leads the page of what the person kept or wrote on; on a bare recommendation it waits behind ⋯.
  const memo = { onUpdateTalentMemo: noop };
  const keptItem = opportunity({ feedback: "positive", savedStage: "saved" });
  assert.equal(page(keptItem, { ...memo, onSavedStatusChange: noop }).sections[0], "memo");
  assert.equal(page(opportunity({ talentMemo: "연봉 물어보기" }), memo).sections[0], "memo");
  assert.ok(!page(opportunity(), memo).sections.includes("memo"));

  // Applied: the next thing to do is the interview.
  const applied = page(opportunity({ feedback: "positive", savedStage: "applied" }), {
    onSavedStatusChange: noop,
    onStartMockInterview: () => true,
  });
  assert.equal(applied.status, "지원함");
  assert.deepEqual(applied.bar, ["면접 연습하기", "질문", "⋯"]);

  // In progress without a way to start an interview: no black button, only asking.
  const inProgress = page(opportunity({ feedback: "positive", savedStage: "connected" }), {
    onSavedStatusChange: noop,
  });
  assert.equal(inProgress.status, "진행 중");
  assert.deepEqual(inProgress.bar, ["질문", "⋯"]);

  // Ended or passed: it can come back to 저장함.
  const ended = page(opportunity({ feedback: "positive", savedStage: "closed" }), {
    onSavedStatusChange: noop,
  });
  assert.equal(ended.status, "종료");
  assert.deepEqual(ended.bar, ["다시 저장", "질문", "⋯"]);
  const passed = page(opportunity({ feedback: "negative" }), { onSavedStatusChange: noop });
  assert.equal(passed.status, "넘김");
  assert.deepEqual(passed.bar, ["다시 저장", "질문", "⋯"]);

  // A closed posting says so beside its facts and has nothing to apply to.
  const closed = page(opportunity({ expiresAt: "2026-01-01T00:00:00Z" }), {
    decision: { pending: false, onApply: noop, onPositive: noop },
  });
  assert.deepEqual(closed.facts, ["마감됨"]);
  assert.deepEqual(closed.bar, ["저장", "질문", "⋯"]);

  // A Harper connection kept for later keeps its own answers.
  const connection = page(
    opportunity({
      isInternal: true,
      sourceType: "internal",
      feedback: "keep",
      opportunityType: OpportunityType.IntroRequest,
      externalJdUrl: null,
    }),
    { onKeepDecision: noop }
  );
  assert.equal(connection.status, "저장함");
  assert.equal(connection.bar[1], "거절");
  assert.equal(connection.bar[2], "질문");

  // A posting opened on its own is not the person's yet, so it has no status; once they keep it, 저장 reads as done.
  const posting = page(opportunity(), {
    posting: true,
    decision: { pending: false, saved: true, onApply: noop, onPositive: noop },
  });
  assert.equal(posting.status, null);
  assert.deepEqual(posting.bar.slice(0, 3), ["지원하기", "저장함", "질문"]);

  // Harper's salary estimate sits under why it picked the opportunity, for everyone, marked as an estimate.
  assert.equal(posting.salary, null);
  const estimated = page(
    opportunity({ estimatedAnnualSalary: { min: 72_000_000, max: 95_000_000, currency: "KRW" } })
  );
  assert.equal(
    estimated.salary,
    "추정 연봉7,200 ~ 9,500만원Harper가 추정한 연봉으로, 정확하지 않을 수 있습니다."
  );
});
