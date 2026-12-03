import assert from "node:assert/strict";
import test from "node:test";
import {
  careerFormDraftSchema,
  emptyRequiredItems,
  getCareerFormInitialValues,
  parseCareerForm,
  parseCareerFormResponse,
  type CareerForm,
} from "./schema";
import {
  buildCareerFormResponseMessage,
  formatCareerFormResponseForModel,
} from "./format";
import { extractGmailIntegrationMarker } from "./integrationMarker";
import { toTalentMessageResponse } from "@/lib/talentOnboarding/models";
import { toUiMessage } from "@/hooks/career/careerHelpers";
import { respondToCareerForm } from "./server";
import { formatTalentMessageContentForLlmPrompt, formatTalentMessageReferenceForLlm } from "@/lib/career/opportunityFeedbackNote";

const form: CareerForm = {
  formId: 42,
  revision: 1,
  kind: "form",
  title: "지원 내용",
  items: [
    {
      id: "location",
      type: "text",
      label: "사는 곳",
      content: { value: "부산" },
    },
    { id: "military", type: "text", label: "병역", content: "미기재" },
  ],
  positive: {
    id: "send",
    label: "이 내용으로 지원",
    message: "이 내용으로 지원해줘.",
  },
  negative: {
    id: "change",
    label: "수정할게",
    message: "내용을 수정하고 싶어.",
  },
};

test("checkbox terms remain unchecked boolean values instead of being submitted as consent text", () => {
  assert.deepEqual(getCareerFormInitialValues({ ...form, items: [
    { id: "terms", type: "checkbox", label: "Consent", content: { value: "I agree to the terms" } },
    { id: "off", type: "checkbox", label: "Option", content: { value: false } },
    { id: "on", type: "checkbox", label: "Existing option", content: { value: true } },
    // A consent the application can't go without is shown checked; approving the form is the agreement.
    { id: "privacy", type: "consent", label: "Share my resume", content: { value: true } },
    { id: "marketing", type: "consent", label: "Talent pool", content: {} },
  ] }), { terms: false, off: false, on: true, privacy: true, marketing: false });
});

test("a saved consent form and its model transcript agree on who checked the box", () => {
  const draft = { ...form, items: [
    { id: "privacy", type: "consent", label: "Share my resume", content: { value: true } },
    { id: "terms", type: "consent", label: "Terms", content: "The employer may review my resume." },
  ] };
  const shown = parseCareerForm(draft)!;
  assert.deepEqual(getCareerFormInitialValues(shown), { privacy: true, terms: false });
  for (const privacy of [false, true]) {
    const response = parseCareerFormResponse({
      formId: draft.formId, revision: draft.revision, requestId: "submitted",
      formSnapshot: draft, values: { privacy, terms: false },
    })!;
    const transcript = formatCareerFormResponseForModel(response);
    // What they sent decides, whatever the form started with.
    assert.ok(transcript.includes(`[privacy]: ${privacy}`));
    assert.ok(transcript.includes("The employer may review my resume."));
  }
});

test("one grouped user message retains exact choices in both API serialization and model input", () => {
  const responses = [42,43].map((formId, index) => ({ formId, revision: index + 1, requestId: `batch:${formId}`,
    formSnapshot: { ...form, formId, revision: index + 1 }, actionId: index === 0 ? "send" : undefined,
    values: { location: index === 0 ? "서울" : "부산" } }));
  const row = { id: 90, role: "user", message_type: "career_form_response", content: "두 답변", payload: { requestId: "batch", responses } } as any;
  const serialized = toTalentMessageResponse(row);
  assert.equal(serialized.formResponse, undefined);
  assert.deepEqual(toUiMessage(serialized).formResponses, responses);
  for (const message of [row, serialized]) {
    const input = formatTalentMessageContentForLlmPrompt(message);
    assert.match(input, /selected form 42, revision 1, action send/);
    assert.match(input, /answered form 43, revision 2/);
    assert.match(input, /서울/); assert.match(input, /부산/);
    assert.equal(input.split("User selected form 42").length - 1, 1);
    assert.doesNotMatch(input, /action undefined/);
  }
});

test("form payload survives storage, response serialization and UI mapping", () => {
  const row = {
    id: 42,
    conversation_id: "conversation",
    user_id: "user",
    role: "assistant" as const,
    content: "",
    message_type: "career_form",
    payload: form as never,
    created_at: "2026-10-29T00:00:00Z",
  };
  const ui = toUiMessage(toTalentMessageResponse(row));
  assert.deepEqual(ui.careerForm, form);
  assert.match(
    formatTalentMessageReferenceForLlm(row),
    /Form 42, revision 1/
  );
  assert.equal(formatTalentMessageContentForLlmPrompt(row, { includeCreatedAt: true }), "");
  assert.match(formatTalentMessageReferenceForLlm(row), /미기재/);
  assert.equal(
    formatTalentMessageContentForLlmPrompt({
      ...row,
      payload: { ...form, hidden: true },
    }),
    ""
  );
  assert.equal(parseCareerForm({ ...form, revision: 0 }), undefined);
  assert.equal(
    careerFormDraftSchema.safeParse({
      ...form,
      items: [form.items[0], form.items[0]],
    }).success,
    false
  );
  assert.equal(
    careerFormDraftSchema.safeParse({
      ...form,
      items: [
        {
          ...form.items[0],
          type: "future-renderer",
          content: { arbitrary: "content" },
        },
      ],
    }).success,
    true
  );
});

test("click uses the exact displayed revision and stored action while preserving all edited values", async () => {
  let rpcArguments: Record<string, unknown> | undefined;
  const row = {
    id: 42,
    conversation_id: "11111111-1111-4111-8111-111111111111",
    user_id: "user",
    role: "assistant",
    content: "",
    message_type: "career_form",
    payload: form,
    created_at: "2026-10-29T00:00:00Z",
  };
  const filters: unknown[] = [];
  let selectedType = "";
  const builder: any = {
    select() {
      return this;
    },
    eq(...args: unknown[]) {
      if (args[0] === "message_type") selectedType = String(args[1]);
      filters.push(args);
      return this;
    },
    contains(...args: unknown[]) {
      filters.push(args);
      return this;
    },
    order() {
      return this;
    },
    limit() {
      return this;
    },
    async maybeSingle() {
      return { data: selectedType === "career_form_response" ? null : row, error: null };
    },
  };
  const admin: any = {
    from() {
      return builder;
    },
    async rpc(_name: string, args: Record<string, unknown>) {
      if (_name === "read_career_form_status") return { data: "open", error: null };
      rpcArguments = args;
      return {
        data: {
          ...row,
          id: 99,
          role: "user",
          message_type: "career_form_response",
          payload: args.p_payload,
          content: args.p_content,
        },
        error: null,
      };
    },
  };
  const message = await respondToCareerForm({
    admin,
    userId: "user",
    conversationId: row.conversation_id,
    input: {
      conversationId: row.conversation_id,
      formId: 42,
      revision: 1,
      actionId: "send",
      values: { location: "", military: "사용자가 입력한 내용" },
      requestId: "request-1",
    },
  });
  assert.ok(
    filters.some(
      (value) =>
        JSON.stringify(value) === JSON.stringify(["payload", { revision: 1 }])
    )
  );
  assert.equal(
    message.content,
    "이 내용으로 지원해줘.\n사는 곳: \n병역: 사용자가 입력한 내용"
  );
  assert.deepEqual((rpcArguments?.p_payload as any).formSnapshot, { ...form, state: "open" });
  assert.equal(
    parseCareerFormResponse(message.formResponse)?.values.location,
    ""
  );
  assert.match(
    formatCareerFormResponseForModel(message.formResponse!),
    /revision 1/
  );
  assert.match(
    formatCareerFormResponseForModel(message.formResponse!),
    /사용자가 입력한 내용/
  );
  assert.match(
    formatTalentMessageContentForLlmPrompt(message),
    /사용자가 입력한 내용/
  );
  assert.doesNotMatch(
    formatCareerFormResponseForModel(message.formResponse!),
    /"formId"/
  );
  await assert.rejects(
    () =>
      respondToCareerForm({
        admin,
        userId: "user",
        conversationId: row.conversation_id,
        input: {
          conversationId: row.conversation_id,
          formId: 42,
          revision: 1,
          actionId: "invented",
          values: {},
          requestId: "request-2",
        },
      }),
    /action not found/
  );
  assert.equal(
    buildCareerFormResponseMessage(form, "change", {}),
    "내용을 수정하고 싶어."
  );
});

test("Gmail markers only activate outside code and quoted source", () => {
  const protectedContent =
    "> [[integration:gmail]]\n`[[integration:gmail]]`\n```\n[[integration:gmail]]\n```";
  assert.deepEqual(extractGmailIntegrationMarker(protectedContent), {
    content: protectedContent,
    showGmailIntegration: false,
  });
  assert.deepEqual(
    extractGmailIntegrationMarker("연결해 주세요. [[integration:gmail]]"),
    { content: "연결해 주세요.", showGmailIntegration: true }
  );
});

test("suggestion explanations and free replies survive storage and reach the model without accepting an action", async () => {
  const suggestion: CareerForm = {
    formId: 42,
    revision: 2,
    kind: "suggestion",
    title: "경험 확인",
    items: [
      {
        id: "scope",
        label: "어떤 부분을 맡았나요?",
        description:
          "팀 결과와 본인의 기여를 구분해 이력서를 쓰기 위해 확인합니다.",
        type: "textarea",
        content: { reason: "현재 이력서에는 팀 성과만 있습니다." },
      },
    ],
  };
  const conversationId = "11111111-1111-4111-8111-111111111111";
  const row = {
    id: 42,
    conversation_id: conversationId,
    user_id: "user",
    role: "assistant",
    message_type: "career_form",
    payload: suggestion,
    content: "",
    created_at: "2026-10-29T00:00:00Z",
  };
  const writes: Record<string, unknown>[] = [];
  let selectedType = "";
  const builder: any = {
    select() {
      return this;
    },
    eq(key: string, value: string) {
      if (key === "message_type") selectedType = value;
      return this;
    },
    contains() {
      return this;
    },
    order() {
      return this;
    },
    limit() {
      return this;
    },
    async maybeSingle() {
      return { data: selectedType === "career_form_response" ? null : row, error: null };
    },
  };
  const admin: any = {
    from() {
      return builder;
    },
    async rpc(_name: string, args: Record<string, unknown>) {
      if (_name === "read_career_form_status") return { data: "open", error: null };
      writes.push(args);
      return {
        data: {
          ...row,
          id: 99,
          role: "user",
          message_type: "career_form_response",
          payload: args.p_payload,
          content: args.p_content,
        },
        error: null,
      };
    },
  };
  const answer = {
    itemId: "scope",
    values: {},
    message:
      "저는 평가 데이터셋 구축을 맡았습니다.\n모델 학습은 다른 팀원이 담당했습니다.",
  };
  const input = {
    conversationId,
    formId: 42,
    revision: 2,
    values: {},
    answers: [answer],
    requestId: "reply-request",
  };
  const message = await respondToCareerForm({
    admin,
    userId: "user",
    conversationId,
    input,
  });
  assert.equal(message.content, `어떤 부분을 맡았나요?\n${answer.message}`);
  assert.equal(message.formResponse?.actionId, undefined);
  assert.equal(message.formResponse?.answers?.[0].message, answer.message);
  assert.deepEqual(toUiMessage(message).formResponse?.formSnapshot, { ...suggestion, state: "open" });
  const providerInput = formatTalentMessageContentForLlmPrompt(message);
  assert.match(providerInput, /User answered 1 items of form 42, revision 2/);
  assert.match(providerInput, /팀 결과와 본인의 기여를 구분해/);
  assert.match(providerInput, /현재 이력서에는 팀 성과만/);
  assert.ok(providerInput.includes(answer.message));
  assert.doesNotMatch(providerInput, /Harper continuation guidance|Save or update/);
  assert.doesNotMatch(message.content, /Harper continuation guidance|Save or update/);
  assert.doesNotMatch(JSON.stringify(toUiMessage(message)), /Harper continuation guidance|Save or update/);
  assert.doesNotMatch(providerInput, /action undefined|"formSnapshot"/);
  const skipped = await respondToCareerForm({
    admin,
    userId: "user",
    conversationId,
    input: {
      ...input,
      requestId: "skip-request",
      answers: [{ ...answer, message: "건너뛰기", skipped: true }],
    },
  });
  assert.equal(skipped.formResponse?.answers?.[0].skipped, true);
  assert.match(
    formatTalentMessageContentForLlmPrompt(skipped),
    /\[scope\] — skipped/
  );
  const before = writes.length;
  for (const invalid of [
    { ...input, answers: [{ ...answer, itemId: "missing" }] },
    { ...input, answers: [{ ...answer, actionId: "invented" }] },
    { ...input, answers: [{ ...answer, message: undefined }] },
  ]) {
    await assert.rejects(
      respondToCareerForm({
        admin,
        userId: "user",
        conversationId,
        input: invalid,
      })
    );
  }
  assert.equal(
    writes.length,
    before,
    "invalid item/action commands cannot write a response"
  );
  row.payload = { ...suggestion, kind: "form" };
  await assert.rejects(
    respondToCareerForm({ admin, userId: "user", conversationId, input }),
    /Review forms use a saved action/
  );
});

test("a required answer is marked for the model and an approval leaving it empty says so", () => {
  const review: CareerForm = { formId: 90, revision: 2, kind: "form", title: "지원 90", items: [
    { id: "salary", label: "희망 연봉", type: "text", content: "", required: true },
    { id: "school", label: "학교", type: "text", content: { value: "서울대학교" }, required: true },
    { id: "photos", label: "사진", type: "multiselect", content: { options: [{ id: "a", label: "A" }] }, required: true },
    { id: "agree", label: "개인정보 동의", type: "consent", content: "약관", required: true },
    { id: "note", label: "메모", type: "textarea", content: "" },
  ], positive: { id: "submit", label: "지원", message: "지원해줘" } };
  assert.deepEqual(emptyRequiredItems(review, { salary: "  ", school: "서울대학교", photos: [], agree: false, note: "" }).map(item => item.id),
    ["salary", "photos", "agree"]);
  assert.deepEqual(emptyRequiredItems(review, { salary: "6000", school: "서울대학교", photos: ["a"], agree: true }), []);
  const text = formatCareerFormResponseForModel({ formId: 90, revision: 2, actionId: "submit", formSnapshot: review,
    values: { salary: "", school: "서울대학교", photos: ["a"], agree: true, note: "" } } as any);
  assert.match(text, /Required answers left empty: 희망 연봉 \[salary\]/);
  assert.match(text, /- salary \| 희망 연봉 \| text \| required/);
});
