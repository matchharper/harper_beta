import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { z } from "zod";
import {
  careerFormBatchInputSchema,
  careerFormResponseInputSchema,
  type CareerForm,
  type CareerSuggestionAnswer,
} from "@/lib/career/forms/schema";
import * as formServer from "@/lib/career/forms/server";
import * as formBatch from "@/lib/career/forms/batch";
import * as responseError from "@/lib/career/forms/responseError";
import { formatToolError } from "@/lib/llm/toolError";
import { PdfRenderError } from "@/lib/resumes/pdfError";
import { formatTalentMessageContentForLlmPrompt } from "@/lib/career/opportunityFeedbackNote";

const conversationId = "11111111-1111-4111-8111-111111111111";
const form: CareerForm = {
  formId: 42,
  revision: 2,
  kind: "suggestion",
  items: [
    {
      id: "question",
      label: "담당 범위",
      description: "개인의 기여를 정확히 쓰기 위해 확인합니다.",
      type: "textarea",
      content: "",
    },
    {
      id: "accept",
      label: "첫 수정안",
      type: "change",
      content: { originalText: "원문 A", suggestedText: "수정안 A" },
      positive: { id: "yes", label: "적용", message: "이 수정안을 적용해줘." },
    },
    {
      id: "reject",
      label: "둘째 수정안",
      type: "change",
      content: { originalText: "원문 B", suggestedText: "수정안 B" },
      negative: {
        id: "no",
        label: "적용하지 않기",
        message: "이 부분은 원문을 유지해줘.",
      },
    },
    { id: "skip", label: "추가 경험", type: "textarea", content: "" },
  ],
};
const answers: CareerSuggestionAnswer[] = [
  {
    itemId: "question",
    message: "평가 데이터셋 구축을 맡았습니다.\n학습은 다른 팀원이 맡았습니다.",
    values: {},
  },
  {
    itemId: "accept",
    actionId: "yes",
    values: { accept: "사용자가 직접 수정한 문장" },
  },
  { itemId: "reject", actionId: "no", values: { reject: "수정안 B" } },
  { itemId: "skip", skipped: true, message: "건너뛰기", values: {} },
];

// Actual endpoint, schemas, persistence projection and LLM-input formatter run.
// Only authentication and database transport are fixture-backed; `replaced` swaps a module to inject a failure.
function harness(savedForm = form, anonymous = false, replaced: Record<string, unknown> = {}) {
  const messages = new Map<string, any>();
  const continuations: (() => Promise<void>)[] = [];
  const logged: unknown[][] = [];
  const pdfExports: unknown[] = [];
  const row = {
    id: 42,
    user_id: "owner",
    conversation_id: conversationId,
    role: "assistant",
    message_type: "career_form",
    payload: savedForm,
    content: "",
    created_at: "2026-10-30T00:00:00Z",
  };
  const admin = {
    from(table: string) {
      const filters: Record<string, any> = {};
      const query: any = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          filters[key] = value;
          return query;
        },
        contains: (_key: string, value: Record<string, unknown>) => {
          Object.assign(filters, value);
          return query;
        },
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({
          data:
            table === "talent_messages" &&
            filters.user_id === "owner" &&
            filters.conversation_id === conversationId &&
            filters.formId === savedForm.formId &&
            filters.revision === savedForm.revision
              ? row
              : null,
          error: null,
        }),
      };
      return query;
    },
    async rpc(_name: string, input: Record<string, any>) {
      if (_name === "read_career_form_status") return { data: "open", error: null };
      const key = input.p_request_id;
      if (!messages.has(key))
        messages.set(key, {
          ...row,
          id: 100 + messages.size,
          role: "user",
          message_type: "career_form_response",
          content: input.p_content,
          payload: input.p_payload,
        });
      return { data: messages.get(key), error: null };
    },
  };
  const dependencies: Record<string, unknown> = {
    "next/server": {
      after: (work: () => Promise<void>) => { continuations.push(work); },
      NextResponse: {
        json: (body: unknown, init?: { status: number }) => ({
          body,
          status: init?.status ?? 200,
        }),
      },
    },
    zod: { z },
    "@/lib/supabaseServer": {
      getRequestUser: async () => (anonymous ? null : { id: "owner" }),
    },
    "@/lib/talentOnboarding/admin": { getTalentSupabaseAdmin: () => admin },
    "@/lib/career/forms/schema": { careerFormBatchInputSchema, careerFormResponseInputSchema },
    "@/lib/career/forms/batch": formBatch,
    "@/lib/career/forms/server": formServer,
    "@/lib/career/forms/responseError": responseError,
    "@/lib/documents/pdfDiagnostics": { recordPdfExport: async (input: object) => { pdfExports.push({ ...input }); } },
    "@/lib/llm/toolError": { formatToolError },
    // What they typed and haven't sent: none in these answers' tests, and clearing it after an answer is best-effort.
    "@/lib/career/forms/drafts": { currentDraft: () => undefined, readCareerFormDrafts: async () => new Map(), deleteCareerFormDrafts: async () => {} },
    ...replaced,
  };
  const loaded = {
    exports: {} as {
      POST: (request: {
        json: () => Promise<unknown>;
      }) => Promise<{ status: number; body: any }>;
    },
  };
  const source = ts.transpileModule(
    readFileSync(new URL("./route.ts", import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }
  ).outputText;
  vm.runInNewContext(source, {
    module: loaded,
    exports: loaded.exports,
    console: Object.assign(Object.create(console), { error: (...args: unknown[]) => { logged.push(args); } }),
    require: (name: string) => {
      if (!(name in dependencies))
        throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
  });
  return {
    admin,
    messages,
    continuations,
    logged,
    pdfExports,
    post: (body: unknown) => loaded.exports.POST({ json: async () => body }),
  };
}
// The route builds its bodies in its own context; a copy compares as plain values.
const reply = ({ status, body }: { status: number; body: any }) => ({ status, body: { ...body } });
const batch = () => ({
  conversationId,
  formId: form.formId,
  revision: form.revision,
  values: {},
  answers,
  requestId: "one-completed-batch",
});

test("one complete suggestion batch saves the exact message and schedules the durable continuation", async () => {
  const app = harness();
  const result = await app.post(batch());
  assert.equal(result.status, 200);
  assert.equal(app.messages.size, 1);
  assert.equal(app.continuations.length, 1);
  assert.deepEqual(result.body.message.formResponse.answers, answers);
  const message = result.body.message;
  assert.ok(message.content.includes(answers[0].message!));
  assert.match(message.content, /이 수정안을 적용해줘/);
  assert.match(message.content, /이 부분은 원문을 유지해줘/);
  assert.match(message.content, /사용자가 직접 수정한 문장/);
  assert.match(message.content, /건너뛰기/);
  const providerInput = formatTalentMessageContentForLlmPrompt(message);
  assert.match(providerInput, /User answered 4 items of form/);
  assert.ok(providerInput.includes(answers[0].message!));
  assert.match(providerInput, /개인의 기여를 정확히/);
  assert.match(providerInput, /action yes.*적용/);
  assert.match(providerInput, /action no.*적용하지 않기/);
  assert.match(providerInput, /추가 경험 \[skip\] — skipped/);
  assert.equal((providerInput.match(/The exact form shown/g) ?? []).length, 1);
  assert.doesNotMatch(providerInput, /"formSnapshot"|"answers"/);
});

test("duplicate, mixed or invalid item responses never write", async () => {
  const app = harness();
  const invalid = [
    { ...batch(), answers: undefined, ...answers[0] },
    { ...batch(), answers: [...answers.slice(0, 3), answers[0]] },
    {
      ...batch(),
      answers: answers.map((a) =>
        a.itemId === "skip" ? { ...a, itemId: "missing" } : a
      ),
    },
    {
      ...batch(),
      answers: answers.map((a) =>
        a.itemId === "accept" ? { ...a, actionId: "invented" } : a
      ),
    },
    {
      ...batch(),
      answers: answers.map((a) =>
        a.itemId === "question" ? { ...a, values: { accept: "other item" } } : a
      ),
    },
    { ...batch(), itemId: "question", message: "separate reply" },
  ];
  // Not the form the person sees: another revision or another conversation.
  const stale = [
    { ...batch(), revision: 99 },
    { ...batch(), conversationId: "22222222-2222-4222-8222-222222222222" },
  ];
  for (const input of invalid)
    assert.deepEqual(reply(await app.post(input)), { status: 422, body: { code: "invalid_answer", retryable: false } });
  for (const input of stale)
    assert.deepEqual(reply(await app.post(input)), { status: 409, body: { code: "form_changed", retryable: false } });
  assert.equal(app.messages.size, 0);
  assert.equal((await harness(form, true).post(batch())).status, 401);
});

test("retry reuses the saved batch message for the same ordinary chat reply", async () => {
  const app = harness();
  const saved = await app.post(batch());
  assert.equal(saved.status, 200);
  assert.equal(app.messages.size, 1);
  const retried = await app.post(batch());
  assert.equal(retried.status, 200);
  assert.equal(app.messages.size, 1);
  assert.equal(retried.body.message.id, saved.body.message.id);
});

test("ordinary review forms continue to save their action immediately", async () => {
  const review: CareerForm = {
    ...form,
    kind: "form",
    positive: {
      id: "send",
      label: "제출",
      message: "확인한 내용으로 제출해줘.",
    },
  };
  const app = harness(review);
  const result = await app.post({
    conversationId,
    formId: review.formId,
    revision: review.revision,
    actionId: "send",
    values: {},
    requestId: "review-action",
  });
  assert.equal(result.status, 200);
  assert.equal(app.messages.size, 1);
  assert.equal(result.body.message.content, review.positive!.message);
  assert.equal(result.body.message.formResponse.answers, undefined);
});

test("partial suggestion responses retain unanswered siblings", async () => {
  const app = harness();
  const result = await app.post({ ...batch(), answers: answers.slice(0, 2) });
  assert.equal(result.status, 200);
  assert.equal(app.messages.size, 1);
  assert.deepEqual(result.body.message.formResponse.answers, answers.slice(0, 2));
  assert.match(formatTalentMessageContentForLlmPrompt(result.body.message), /unanswered items may remain/);
});

test("a checklist button admits only its own action to the conversation", async () => {
  const checklist: CareerForm = {
    ...form,
    title: "지원 준비",
    items: [
      { id: "resume", type: "action", label: "이력서 검토", content: "",
        positive: { id: "review", label: "검토", message: "이 공고에 맞게 이력서를 검토해줘." } },
      { id: "contact", type: "action", label: "담당자 찾기", content: "",
        positive: { id: "search", label: "조사", message: "공개 채용 담당자를 찾아줘." } },
    ],
  };
  const app = harness(checklist);
  const resume = { itemId: "resume", actionId: "review", values: {} };
  const contact = { itemId: "contact", actionId: "search", values: {} };
  const input = { ...batch(), answers: [resume] };
  for (const invalid of [
    { ...input, answers: [resume, contact] },
    { ...input, answers: [{ ...resume, skipped: true }] },
    { ...input, answers: [{ ...resume, actionId: "search" }] },
    { conversationId, requestId: "whole", responses: [{ formId: form.formId, revision: form.revision, values: {} }] },
  ]) assert.deepEqual(reply(await app.post(invalid)), { status: 422, body: { code: "invalid_answer", retryable: false } });
  assert.equal(app.messages.size, 0);
  const result = await app.post(input);
  assert.equal(result.status, 200);
  assert.equal(app.continuations.length, 1);
  const transcript = formatTalentMessageContentForLlmPrompt(result.body.message);
  assert.match(transcript, /이 공고에 맞게 이력서를 검토해줘/);
  assert.doesNotMatch(transcript, /공개 채용 담당자를 찾아줘/);
  assert.deepEqual(result.body.message.formResponse.answers, [resume]);
});

test("a refused answer gives the client only its reason; the error text stays in the server log", async () => {
  const app = harness();
  const invented = await app.post({ ...batch(), answers: answers.map(a => a.itemId === "accept" ? { ...a, actionId: "invented" } : a) });
  assert.deepEqual(reply(invented), { status: 422, body: { code: "invalid_answer", retryable: false } });
  assert.match(JSON.stringify(app.logged), /Form action not found/);
  const broken = harness(form, false, { "@/lib/career/forms/server": { ...formServer,
    respondToCareerForm: async () => { throw new Error("connection reset while writing talent_messages"); } } });
  assert.deepEqual(reply(await broken.post(batch())), { status: 500, body: { code: "unexpected", retryable: true } });
  assert.match(JSON.stringify(broken.logged), /connection reset while writing talent_messages/);
  assert.equal(broken.continuations.length, 0);
  assert.deepEqual([...app.pdfExports, ...broken.pdfExports], []);
});

test("a chosen Harper-made document that cannot be made into a PDF is refused as unavailable and kept in the export log", async () => {
  const file = { documentId: "33333333-3333-4333-8333-333333333333", revision: 3 };
  const cause = new PdfRenderError("PDF rendering is not configured.", { stage: "configuration", pdfReceived: false });
  const app = harness(form, false, { "@/lib/career/forms/batch": {
    respondToCareerForms: async () => { throw responseError.selectedFileError(cause, file); } } });
  const result = await app.post({ conversationId, requestId: "approve-all",
    responses: [{ formId: form.formId, revision: form.revision, actionId: "send", values: {} }] });
  assert.deepEqual(reply(result), { status: 503, body: { code: "file_render_unavailable", retryable: false } });
  assert.deepEqual(app.pdfExports, [{ admin: app.admin, userId: "owner", ...file, error: cause, outcome: "failed" }]);
  assert.match(JSON.stringify(app.logged), /not configured/);
  assert.equal(app.continuations.length, 0);
});
