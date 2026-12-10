import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RoleStateNotice, showsRoleStateNotice } from "@/components/jobs/oneScreen/RoleStateNotice";
import { getOneScreenCopy } from "@/lib/officialJobs/oneScreenCopy";

test("a paused or closed role says so in one line; other postings show nothing", () => {
  for (const locale of ["ko", "en"] as const) {
    const copy = getOneScreenCopy(locale);
    const paused = renderToStaticMarkup(<RoleStateNotice kind="paused" locale={locale} />);
    assert.match(paused, /role="note"/);
    assert.ok(paused.includes(copy.notice.paused));
    const closed = renderToStaticMarkup(<RoleStateNotice kind="closed" locale={locale} className="lg:hidden" />);
    assert.ok(closed.includes(copy.notice.closed));
    assert.match(closed, /lg:hidden/);
    assert.equal(renderToStaticMarkup(<RoleStateNotice kind="role" locale={locale} />), "");
    assert.equal(renderToStaticMarkup(<RoleStateNotice kind="bundle" locale={locale} />), "");
  }
  assert.deepEqual(
    (["role", "bundle", "paused", "closed"] as const).map(showsRoleStateNotice),
    [false, false, true, true]
  );
});

test("the card's no-similar line does not repeat the line under its title", () => {
  for (const locale of ["ko", "en"] as const) {
    const copy = getOneScreenCopy(locale);
    // The line under the title says what signing up does; the line above the button only says nothing is ready yet.
    assert.ok(!copy.noSimilar.includes(locale === "ko" ? "여쭤보고" : "ask what you're looking for"));
  }
});
