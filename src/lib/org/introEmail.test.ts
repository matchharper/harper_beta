import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderEmailBodyHtml } from "../email/bodyFormat";
import { orgIntroModelInput, orgIntroParagraphs } from "./introEmail";
import { loadOrgIntroEmailContext } from "./introEmailContext.server";
import { buildOrgIntroCandidateProfessionalSummary } from "./introEmailProfessionalSummary";
import {
  appendOrgIntroCaptureDisclosure,
  ORG_INTRO_CAPTURE_DISCLOSURE,
} from "./introEmailDisclosure";

test("does not append an empty organization introduction capture disclosure", () => {
  const first = appendOrgIntroCaptureDisclosure("Best regards,\nHarper");
  const second = appendOrgIntroCaptureDisclosure(first);

  assert.equal(ORG_INTRO_CAPTURE_DISCLOSURE, "");
  assert.equal(first, "Best regards,\nHarper");
  assert.equal(second, first);
});

test("intro source preserves shared achievements and does not infer employment from an absent end date", () => {
  assert.equal(
    buildOrgIntroCandidateProfessionalSummary([
      {
        companyName: "Previous Co",
        endDate: "2025-12-01",
        role: "Product Manager",
        startDate: "2024-01-01",
      },
      {
        companyName: "Current Co",
        endDate: null,
        role: "B2B SaaS Founder",
        startDate: "2026-01-01",
        description: "장애 복구 시간을 45분에서 18분으로 단축했습니다.",
      },
    ]),
    "B2B SaaS Founder · Current Co\n시작: 2026-01-01; 종료: 미기록 (현재 재직 여부 미확인)\n장애 복구 시간을 45분에서 18분으로 단축했습니다.\n\nProduct Manager · Previous Co\n시작: 2024-01-01; 종료: 2025-12-01"
  );
  assert.equal(
    buildOrgIntroCandidateProfessionalSummary([
      {
        companyName: "Previous Co",
        endDate: "2025-12-01",
        role: "Backend Engineer",
        startDate: "2023-01-01",
      },
    ]),
    "Backend Engineer · Previous Co\n시작: 2023-01-01; 종료: 2025-12-01"
  );
  assert.equal(buildOrgIntroCandidateProfessionalSummary([]), null);
});

test("code decides how the mail calls each person", () => {
  // Asked in the prompt alone, the model dropped a Hangul family name, so the
  // model gets the call names and is told to use them as given.
  const context = {
    candidateName: "김하늘", candidateProfessionalSummary: null, companyName: "Company B",
    companyUserName: "Dana Lee", companyUserRole: null, locale: "ko" as const,
    roleTitle: "ML Engineer", senderName: "Harper",
  };
  const called = (candidateName: string, companyUserName: string) => {
    const input = orgIntroModelInput({ ...context, candidateName, companyUserName });
    return [input.candidateCallName, input.companyUserCallName];
  };
  assert.deepEqual(called("김하늘", "Dana Lee"), ["김하늘", "Dana"]);
  assert.deepEqual(called("Kim Minji", "이지훈"), ["Kim Minji", "이지훈"]);
  assert.deepEqual(called("Sam Park", "Alex Kim"), ["Sam", "Alex"]);
  assert.equal(orgIntroModelInput(context).candidateName, "김하늘");
});

test("each line of the intro is its own paragraph, so the mail shows space between them", () => {
  // The model mostly writes single line breaks, and the renderer keeps adjacent lines in one
  // paragraph with no space between them (the team's review of the samples).
  const single =
    "김지수님, 이민호님 안녕하세요, Harper입니다.\n두 분 다 만나보고 싶다고 하셔서 연결해 드려요.\n일정은 이 메일에서 두 분이 바로 잡으시면 돼요.\nHarper 드림";
  assert.equal(renderEmailBodyHtml(single).match(/<p /g)?.length, 1);
  assert.equal(renderEmailBodyHtml(orgIntroParagraphs(single)).match(/<p /g)?.length, 4);
  const messy = "Hi Dana and Min, Harper here.\r\n  You both wanted to meet, so I'm connecting you.\n\n\nMin built Nova's payment ledger.\nHarper\n";
  const body = orgIntroParagraphs(messy);
  assert.equal(
    body,
    "Hi Dana and Min, Harper here.\n\nYou both wanted to meet, so I'm connecting you.\n\nMin built Nova's payment ledger.\n\nHarper"
  );
  assert.equal(orgIntroParagraphs(body), body);
  const source = readFileSync(new URL("./introEmail.ts", import.meta.url), "utf8");
  assert.match(source, /orgIntroParagraphs\(String\(parsed\.body/);
});

/** Answers each table the way the intro context reads it, and records the filters. */
function fakeAdmin(rows: Record<string, unknown>) {
  const calls: Array<{ table: string; filters: string[] }> = [];
  return {
    calls,
    from(table: string) {
      const call = { table, filters: [] as string[] };
      calls.push(call);
      const result = { data: rows[table] ?? null, error: null };
      const builder: any = new Proxy(
        {},
        {
          get(_target, name: string) {
            if (name === "then") {
              return (resolve: (value: unknown) => void) => resolve(result);
            }
            if (name === "maybeSingle") return async () => result;
            return (...args: unknown[]) => {
              call.filters.push(`${name}:${args.map(String).join(",")}`);
              return builder;
            };
          },
        }
      );
      return builder;
    },
  };
}

test("the intro is written from what Harper sent the company for this person", async () => {
  const admin = fakeAdmin({
    talent_users: { user_id: "talent-1" },
    company_roles: { role_id: "role-1" },
    talent_opportunity_recommendation: null,
    talent_setting: { setting_locale: "en" },
    talent_experiences: [
      { company_name: "McKinsey", role: "Associate", start_date: "2023-01-01", end_date: "2025-01-01" },
    ],
    agent_contact_messages: [
      { body: "I'd like to recommend James for the role. He is drawn to AI investing." },
      { body: "A correction: he spent two years at McKinsey." },
    ],
  });
  const context = await loadOrgIntroEmailContext({
    admin,
    bookingLink: true,
    candidate: { email: "james@example.com", name: "James Min", talentId: "talent-1" },
    companyUser: { name: "Jay Choi", role: "Managing Director" },
    fitReasons: [],
    recommendationId: "rec-1",
    role: { description: "Lead diligence.", name: "Associate", role_id: "role-1" },
    workspace: {
      company_description: "Seoul-headquartered venture capital firm.",
      company_name: "SBVA",
      company_workspace_id: "ws-1",
      pitch: null,
    },
  });

  assert.deepEqual(context.candidateIntroductions, [
    "I'd like to recommend James for the role. He is drawn to AI investing.",
    "A correction: he spent two years at McKinsey.",
  ]);
  assert.equal(context.locale, "en");
  assert.equal(context.companySummary, "Seoul-headquartered venture capital firm.");
  assert.equal(context.roleSummary, "Lead diligence.");
  assert.equal(context.bookingLink, true);
  assert.match(context.candidateProfessionalSummary ?? "", /Associate · McKinsey/);
  // Only this recommendation's own messages to the company, not the company's
  // replies, Harper's acknowledgements of them, or withdrawn ones.
  const messages = admin.calls.find((call) => call.table === "agent_contact_messages");
  assert.deepEqual(
    messages?.filters.filter((filter) => /^(eq|is|order):/.test(filter)),
    [
      "eq:recommendation_id,rec-1",
      "eq:direction,to_company",
      "is:reply_to_id,null",
      "is:cancelled_at,null",
      "order:created_at,[object Object]",
    ]
  );
});
