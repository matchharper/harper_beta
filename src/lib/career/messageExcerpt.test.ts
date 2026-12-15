import assert from "node:assert/strict";
import test from "node:test";
import { appendCareerOpportunityMentionMetadata } from "./opportunityMentionText";
import { CAREER_MESSAGE_EXCERPT_CHARS, careerMessageExcerpt } from "./messageExcerpt";

test("a reply excerpt is the message as it read on screen, cut to one passage", () => {
  // Harper's bubbles, buttons and cards are markers in the stored text; none of them is what the person read.
  assert.equal(
    careerMessageExcerpt({
      role: "assistant",
      content:
        '**화요일** 오후 2시에 통화 어떠세요?[[bubble]][공고 보기](https://example.com/jobs/1)도 같이 봐 주세요.\n[[form:12]]\n[[CAREER_CHOICE_BUTTONS]]{"choices":["좋아요","다른 시간"]}[[/CAREER_CHOICE_BUTTONS]]',
    }),
    "화요일 오후 2시에 통화 어떠세요? 공고 보기도 같이 봐 주세요."
  );
  // The person's message keeps the opportunity's name and drops the IDs stored beside it.
  assert.equal(
    careerMessageExcerpt({
      role: "user",
      content: appendCareerOpportunityMentionMetadata("Acme · Product Engineer 연봉이\n궁금해요", [
        { label: "Acme · Product Engineer", roleId: "role-1" },
      ]),
    }),
    "Acme · Product Engineer 연봉이 궁금해요"
  );
  const long = careerMessageExcerpt({ role: "assistant", content: "가".repeat(400) });
  assert.equal(long, `${"가".repeat(CAREER_MESSAGE_EXCERPT_CHARS)}…`);
  assert.equal(careerMessageExcerpt({ role: "assistant", content: "[[form:12]]" }), "");
});
