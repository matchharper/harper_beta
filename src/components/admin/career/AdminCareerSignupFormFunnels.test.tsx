import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import AdminCareerSignupFormFunnels from "@/components/admin/career/AdminCareerSignupFormFunnels";
import {
  buildSignupFormView,
  countSignupFormSteps,
  createSignupFormEvidence,
} from "@/lib/adminCareerAnalytics/signupFormSteps";

test("each group is shown with its own sign-ups as the base; nothing when the funnel holds the steps", () => {
  const view = buildSignupFormView(
    countSignupFormSteps([
      createSignupFormEvidence({ signupAt: "2026-12-10T02:00:00.000Z", progressPastName: true }),
      createSignupFormEvidence({ signupAt: "2026-12-10T03:00:00.000Z", completedAt: "2026-12-10T03:09:00.000Z" }),
      createSignupFormEvidence({ signupAt: "2026-12-05T03:00:00.000Z" }),
    ])
  );
  const html = renderToStaticMarkup(<AdminCareerSignupFormFunnels forms={view.separate} />);

  assert.ok(html.includes("12/10부터 새 가입 화면"));
  assert.ok(html.includes("가입 2명 기준"));
  assert.ok(html.includes("12/10 전 옛 가입 양식"));
  assert.ok(html.includes("가입 1명 기준"));
  assert.ok(html.includes("이력서·LinkedIn"));
  assert.ok(html.includes("기본 정보 통과"));
  // 이름: 2 of 2 (one from the progress record, one finished); 이력서·LinkedIn: 1 of 2.
  assert.ok(html.includes("가입 대비 100% · prev 100%"));
  assert.ok(html.includes("가입 대비 50% · prev 50%"));
  assert.ok(html.includes('style="width:100%"'));

  assert.equal(renderToStaticMarkup(<AdminCareerSignupFormFunnels forms={[]} />), "");
});
