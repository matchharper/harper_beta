import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { OfficialJobsOneScreenButton } from "./OfficialJobsOneScreenCta";

const button = {
  label: "가입하고 지원하기",
  checking: false,
  cardHref: "/jobs/acme-pm?onescreen=1",
  progressHref: null,
};

test("a page button opens the card, or an applied member's progress, with the card's words", () => {
  const toCard = renderToStaticMarkup(<OfficialJobsOneScreenButton button={button} />);
  assert.match(toCard, /href="\/jobs\/acme-pm\?onescreen=1"/);
  assert.match(toCard, />가입하고 지원하기</);

  const applied = renderToStaticMarkup(
    <OfficialJobsOneScreenButton
      button={{ ...button, label: "진행 상황 보기", progressHref: "/career/history?historyTab=saved&id=role-1" }}
    />
  );
  assert.match(applied, /href="\/career\/history\?historyTab=saved&amp;id=role-1"/);
  assert.doesNotMatch(applied, /onescreen=1/);
  assert.match(applied, />진행 상황 보기</);

  // While the member check runs: the spinner, and the words only for screen readers.
  const checking = renderToStaticMarkup(<OfficialJobsOneScreenButton button={{ ...button, checking: true }} />);
  assert.match(checking, /animate-spin/);
  assert.match(checking, /class="sr-only">가입하고 지원하기</);
});
