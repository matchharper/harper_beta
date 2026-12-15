import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MessagesProvider } from "@/i18n/useMessage";
import {
  CareerPendingActionContextCard,
  CareerReplyTargetCard,
} from "./CareerPendingActionContextCard";

const handlers = {
  onDismiss: () => undefined,
  onToggleExpanded: () => undefined,
};

const renderCard = (node: ReactNode, locale: "en" | "ko" = "ko") =>
  renderToStaticMarkup(
    <MessagesProvider locale={locale}>{node}</MessagesProvider>
  );

test("question context exposes its expanded state through the disclosure", () => {
  const action = {
    id: "fit_1",
    kind: "internal_fit_question" as const,
    prompt:
      "이 역할에서는 해외 팀과 매일 영어로 협업합니다. 현재 업무에서 영어로 회의를 진행한 경험이 있나요?",
  };
  const collapsed = renderCard(
    <CareerPendingActionContextCard
      action={action}
      expanded={false}
      {...handlers}
    />
  );
  const expanded = renderCard(
    <CareerPendingActionContextCard action={action} expanded {...handlers} />
  );

  assert.match(collapsed, /aria-expanded="false"/);
  assert.match(expanded, /aria-expanded="true"/);
  assert.match(expanded, /aria-controls=/);
});

test("English fit question context shows the localized question", () => {
  const markup = renderCard(
    <CareerPendingActionContextCard
      action={{
        id: "fit_english",
        kind: "internal_fit_question",
        prompt:
          "Which countries or regions would you realistically consider, including relocation or local onsite work?",
      }}
      expanded={false}
      {...handlers}
    />,
    "en"
  );

  assert.match(markup, /Information needed/);
  assert.match(markup, /Which countries or regions/);
  assert.doesNotMatch(markup, /[가-힣]/);
});

test("company request context clearly identifies its company and role", () => {
  const markup = renderCard(
    <CareerPendingActionContextCard
      action={{
        companyLogoUrl: "/images/logos/wonderful.jpg",
        companyName: "Harper Portfolio",
        expiresAt: "2026-08-30T00:00:00.000Z",
        id: "request_1",
        kind: "company_request",
        prompt: "최근 프로젝트에서 맡은 역할을 알려주세요.",
        requestMode: "question",
        resumeRequestToken: null,
        roleId: "role_1",
        roleTitle: "Applied AI Engineer",
      }}
      expanded={false}
      {...handlers}
    />
  );

  assert.match(markup, /회사에서 온 요청/);
  assert.match(markup, /Harper Portfolio/);
  assert.match(markup, /Applied AI Engineer/);
  assert.match(markup, /src="\/images\/logos\/wonderful\.jpg"/);
  assert.match(markup, /alt="Harper Portfolio"/);
});

test("resume request context exposes its dedicated upload action", () => {
  const markup = renderCard(
    <CareerPendingActionContextCard
      action={{
        companyLogoUrl: null,
        companyName: "Harper Portfolio",
        expiresAt: "2026-08-30T00:00:00.000Z",
        id: "request_2",
        kind: "company_request",
        prompt: "최신 이력서를 업로드하거나 공유하지 않겠다고 답해주세요.",
        requestMode: "resume",
        resumeRequestToken: "signed-token",
        roleId: "role_1",
        roleTitle: "Applied AI Engineer",
      }}
      expanded={false}
      onUploadResume={() => undefined}
      {...handlers}
    />
  );

  assert.match(markup, /이력서 업로드/);
  assert.match(markup, /선택한 항목 닫기/);
});

test("company request context uses English visible and accessibility copy", () => {
  const markup = renderCard(
    <CareerPendingActionContextCard
      action={{
        companyLogoUrl: null,
        companyName: "Harper Portfolio",
        expiresAt: "2026-08-30T00:00:00.000Z",
        id: "request_3",
        kind: "company_request",
        prompt: "Please upload your latest resume.",
        requestMode: "resume",
        resumeRequestToken: "signed-token",
        roleId: "role_1",
        roleTitle: "Applied AI Engineer",
      }}
      expanded={false}
      onUploadResume={() => undefined}
      {...handlers}
    />,
    "en"
  );

  assert.match(markup, /Company request · Resume/);
  assert.match(markup, /Upload resume/);
  assert.match(markup, /Show more request details/);
  assert.match(markup, /Dismiss selected item/);
  assert.doesNotMatch(markup, /[가-힣]/);
});

test("a reply target names who wrote the message or which opportunity the next message is about", () => {
  // What is answered, above the words it is about.
  const card = (target: Parameters<typeof CareerReplyTargetCard>[0]["target"]) => {
    const markup = renderCard(<CareerReplyTargetCard target={target} onDismiss={() => undefined} />).replace(
      /<svg[\s\S]*?<\/svg>/g,
      ""
    );
    const text = (name: string) =>
      markup
        .match(new RegExp(`class="[^"]*\\b${name}\\b[^"]*"[^>]*>([\\s\\S]*?)</(?:p|button)>`))?.[1]
        .replace(/<[^>]+>/g, "") ?? null;
    return { label: text("career-dots-quote-label"), body: text("career-dots-quote-body") };
  };

  assert.deepEqual(
    card({ kind: "message", messageId: 8, role: "assistant", excerpt: "다음 주 화요일 오후 2시에 통화 어떠세요?" }),
    { label: "Harper에게 답장하는 중", body: "다음 주 화요일 오후 2시에 통화 어떠세요?" }
  );
  assert.deepEqual(card({ kind: "message", messageId: 5, role: "user", excerpt: "연봉이 궁금해요" }), {
    label: "내 메시지에 답장하는 중",
    body: "연봉이 궁금해요",
  });
  // An opportunity shows its name: the question is still to be typed.
  assert.deepEqual(card({ kind: "opportunity", mention: { label: "Acme · Product Engineer", roleId: "role-1" } }), {
    label: "이 기회에 대해 묻는 중",
    body: "Acme · Product Engineer",
  });
  const markup = renderCard(
    <CareerReplyTargetCard
      target={{ kind: "opportunity", mention: { label: "Acme", roleId: "company-1", targetKind: "company" } }}
      onDismiss={() => undefined}
    />
  );
  assert.match(markup, /data-career-reply-target="opportunity"/);
  assert.match(markup, /aria-label="답장 대상 지우기"/);
});
