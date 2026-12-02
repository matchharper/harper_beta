import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCareerApplicationProgress,
  careerApplicationRoleIds,
  careerApplicationStopRefs,
  type ApplicationDropRow,
  type ApplicationMessageRow,
  type ApplicationOpenForm,
  type ApplicationOperationRow,
  type ApplicationRequestRow,
  type ApplicationRoleRow,
} from "./build";
import { careerApplicationCounts, careerApplicationPercent, type CareerApplicationProgress } from "./types";

const ROLE_A = "00000000-0000-4000-8000-0000000000a1";
const ROLE_B = "00000000-0000-4000-8000-0000000000a2";
const ROLE_C = "00000000-0000-4000-8000-0000000000a3";
const OPPORTUNITY = "00000000-0000-4000-8000-0000000000b1";
const SESSION = "00000000-0000-4000-8000-0000000000c1";
const SESSION_2 = "00000000-0000-4000-8000-0000000000c2";
const WORK = "00000000-0000-4000-8000-0000000000d1";
const WORK_2 = "00000000-0000-4000-8000-0000000000d2";
const at = (minute: number) => new Date(Date.UTC(2026, 10, 26, 0, 0) + minute * 60_000).toISOString();
const NOW = new Date(at(600));
/** What stop_career_conversation writes on each form it closes. */
const STOP_REASON = "User stopped the conversation work";
const roles: ApplicationRoleRow[] = [
  { roleId: ROLE_A, companyName: "A사", title: "백엔드 엔지니어", ended: false },
  { roleId: ROLE_B, companyName: "B사", title: "프로덕트 매니저", ended: false },
];

const START_ITEMS = [
  { id: "salary", label: "희망 연봉", type: "text", content: "" },
  { id: "submit_scope", label: "맡기는 범위", type: "select", content: { options: [{ id: "submit", label: "제출까지" }, { id: "review", label: "제출 전에 보기" }] } },
  { id: "save_login", label: "로그인 기억하기", type: "checkbox", content: { value: true } },
  { id: "note", label: "안내", type: "markdown", content: "언제든 끌 수 있어요." },
];
/** The application form asked once everything is ready (application skill, 2026-12-01). */
const CONFIRM_ITEMS = [
  { id: "apply_postings", label: "지원할 공고", type: "multiselect", content: { options: [{ id: ROLE_A, label: "A사 · 백엔드 엔지니어" }], value: [ROLE_A] } },
  { id: "legal_name", label: "Legal Full Name", type: "text", content: { value: "김하퍼" } },
  { id: "work_auth", label: "미국 내 취업 자격", type: "select", content: { options: [{ id: "yes", label: "예" }, { id: "no", label: "아니요" }] } },
  { id: "why", label: "Why us?", type: "textarea", content: { value: "초안" } },
  { id: "note", label: "제출 전", type: "markdown", content: "아직 아무것도 제출하지 않았어요." },
];
const REVIEW_ITEMS = [
  { id: "why", label: "지원 동기", type: "textarea", content: { value: "초안" } },
  { id: "start_date", label: "입사 가능일", type: "text", content: "" },
];

const form = (formId: number, minute: number, roleIds = [ROLE_A], extra: Partial<ApplicationMessageRow> = {}): ApplicationMessageRow => ({
  messageType: "career_form", createdAt: at(minute), formId, revision: 1, kind: "form",
  relatedRefs: roleIds.map((id) => ({ type: "role", id })), ...extra,
});
const answer = (formId: number, minute: number, extra: Partial<ApplicationMessageRow> = {}): ApplicationMessageRow => ({
  messageType: "career_form_response", createdAt: at(minute), formId, revision: 1, actionId: "approve", negativeActionId: "later", ...extra,
});
/** A form's resolution: by the person's Stop unless another reason is given (Harper's own resolve gives one). */
const closed = (formId: number, minute: number, reason = STOP_REASON): ApplicationMessageRow =>
  ({ messageType: "career_form_resolution", createdAt: at(minute), formId, revision: 1, reason });
const openForm = (formId: number, items: ApplicationOpenForm["items"], roleIds = [ROLE_A]): ApplicationOpenForm => ({
  formId, revision: 1, kind: "form", items, relatedRefs: roleIds.map((id) => ({ type: "role", id })),
});
const session = (id: string, status: string, extra: Partial<ApplicationOperationRow> = {}): ApplicationOperationRow => ({
  id, kind: "browser_session", status, createdAt: at(10), updatedAt: at(10), roleRefs: [ROLE_A], ...extra,
});
let runCount = 0;
const run = (mode: "prepare" | "execute", status: string, created: number, updated: number, extra: Partial<ApplicationOperationRow> = {}): ApplicationOperationRow => ({
  id: `00000000-0000-4000-8000-${String(++runCount).padStart(12, "0")}`, kind: "browser_run", parentId: SESSION, status, mode,
  createdAt: at(created), updatedAt: at(updated), roleRefs: [ROLE_A], startUrl: "https://boards.greenhouse.io/a/jobs/1",
  ...(status === "completed" ? { needsUser: false, submitted: "no", verificationCode: "none" } : {}), ...extra,
});

function build(messages: ApplicationMessageRow[], operations: ApplicationOperationRow[], openForms: ApplicationOpenForm[] = [],
  extra: { roles?: ApplicationRoleRow[]; now?: Date; turnStartedAt?: string; waitingForReply?: boolean; closingBrowserSessionIds?: string[];
    requests?: ApplicationRequestRow[]; drops?: ApplicationDropRow[] } = {}) {
  return buildCareerApplicationProgress({ now: extra.now ?? NOW, messages, operations, openForms, roles: extra.roles ?? roles,
    turnStartedAt: extra.turnStartedAt, waitingForReply: extra.waitingForReply, closingBrowserSessionIds: extra.closingBrowserSessionIds,
    requests: extra.requests, drops: extra.drops });
}
const only = (list: CareerApplicationProgress[]) => {
  assert.equal(list.length, 1);
  return list[0];
};
const states = (progress: CareerApplicationProgress) => progress.steps.map((item) => `${item.key}:${item.state}`).join(" ");
const sub = (progress: CareerApplicationProgress, key: string) =>
  progress.steps.flatMap((item) => (item.subSteps ?? []).map((value) => ({ ...value, step: item.key }))).find((value) => value.key === key);

test("one confirmation: Harper prepares everything, the person confirms once, then it is submitted", () => {
  const confirmForm = form(1, 3);
  const turn = { turnStartedAt: at(0) };
  // A public ATS form came with the posting read: no browser before the form.
  const read = [
    build([confirmForm], [], [openForm(1, CONFIRM_ITEMS)], turn),
    build([confirmForm, answer(1, 8, { postings: [ROLE_A] })], [], [], { turnStartedAt: at(8) }),
    build([confirmForm, answer(1, 8, { postings: [ROLE_A] })], [session(SESSION, "running"), run("execute", "running", 9, 9)], [], { turnStartedAt: at(8) }),
    build([confirmForm, answer(1, 8, { postings: [ROLE_A] })], [session(SESSION, "idle"), run("execute", "completed", 9, 12, { submitted: "yes" })]),
  ].map(only);
  const [asking, approved, submitting, submitted] = read;
  assert.equal(states(asking), "fill:done confirm:current submit:todo");
  assert.equal(asking.status, "needs_you");
  assert.deepEqual(asking.action, { kind: "answer_form", formId: 1 });
  assert.equal(asking.steps[1].questions, 4, "the markdown note is not a question");
  assert.equal(asking.steps[0].at, at(3), "prepared when the form was asked");
  assert.equal(states(approved), "fill:done confirm:done submit:todo");
  assert.equal(approved.steps[1].answeredAt, at(8));
  assert.equal(approved.status, "waiting");
  assert.equal(states(submitting), "fill:done confirm:done submit:current");
  assert.equal(submitted.status, "submitted");
  assert.deepEqual(read.map(careerApplicationPercent), [33, 67, 67, 100]);

  // A site whose form only a browser shows: the preparation run comes first, then the one form.
  const prepare = run("prepare", "running", 1, 1);
  const prepared = { ...prepare, status: "completed", updatedAt: at(4), needsUser: false };
  const viaBrowser = [
    build([], [session(SESSION, "running"), prepare], [], turn),
    build([], [session(SESSION, "idle"), prepared], [], turn),
    build([form(1, 6)], [session(SESSION, "idle"), prepared], [openForm(1, CONFIRM_ITEMS)], turn),
    build([form(1, 6), answer(1, 9)], [session(SESSION, "running"), prepared, run("execute", "running", 10, 10)], [], { turnStartedAt: at(9) }),
  ].map(only);
  assert.deepEqual(viaBrowser.map(states), ["fill:current confirm:todo submit:todo", "fill:done confirm:todo submit:todo",
    "fill:done confirm:current submit:todo", "fill:done confirm:done submit:current"]);
  assert.deepEqual(viaBrowser.map(careerApplicationPercent), [0, 33, 33, 67]);

  // A site that shows its form only after signing in: the sign-in comes first, inside preparing.
  const signIn = run("prepare", "completed", 1, 2, { needsUser: true, url: "https://a.wd1.myworkdayjobs.com/login", startUrl: "https://a.wd1.myworkdayjobs.com/job/1" });
  const waiting = only(build([], [session(SESSION, "human"), signIn], [], { now: new Date(at(5)) }));
  assert.equal(states(waiting), "fill:current confirm:todo submit:todo");
  assert.deepEqual(sub(waiting, "login"), { key: "login", state: "current", site: "Workday", at: at(2), expiresAt: at(32), step: "fill" });
  assert.deepEqual(waiting.action, { kind: "open_browser", sessionId: SESSION });
  assert.ok([...read, ...viaBrowser, waiting].every((progress) => progress.steps.length === 3 && progress.id === ROLE_A));
});

test("an earlier-flow application (start form, preparation, review form) reads in the same three steps", () => {
  const start = form(1, 0);
  const prepare = run("prepare", "running", 6, 6);
  const review = form(2, 12);
  // Harper's turn runs from the start answer on, so between steps the row waits for it.
  const turn = { turnStartedAt: at(5) };
  const snapshots = [
    build([start], [], [openForm(1, START_ITEMS)]),
    build([start, answer(1, 5, { submitScope: "review", saveLogin: false })], [], [], turn),
    build([start, answer(1, 5, { submitScope: "review" })], [session(SESSION, "running"), prepare], [], turn),
    build([start, answer(1, 5, { submitScope: "review" })], [session(SESSION, "idle"), { ...prepare, status: "completed", updatedAt: at(10), needsUser: false, submitted: "no" }], [], turn),
    build([start, answer(1, 5, { submitScope: "review" }), review], [session(SESSION, "idle"), { ...prepare, status: "completed", updatedAt: at(10), needsUser: false }], [openForm(2, REVIEW_ITEMS)], turn),
    build([start, answer(1, 5, { submitScope: "review" }), review, answer(2, 15)], [session(SESSION, "idle"), { ...prepare, status: "completed", updatedAt: at(10), needsUser: false }], [], turn),
    build([start, answer(1, 5, { submitScope: "review" }), review, answer(2, 15)], [session(SESSION, "running"), { ...prepare, status: "completed", updatedAt: at(10), needsUser: false },
      run("execute", "running", 16, 16)], [], turn),
    build([start, answer(1, 5, { submitScope: "review" }), review, answer(2, 15)], [session(SESSION, "idle"), { ...prepare, status: "completed", updatedAt: at(10), needsUser: false },
      run("execute", "completed", 16, 20, { submitted: "yes" })], [], turn),
  ].map(only);

  const [asked, confirmed, preparing, prepared, reviewing, approved, submitting, submitted] = snapshots;
  // The start form was asked before preparing: the person's turn, but nothing is prepared yet.
  assert.equal(asked.status, "needs_you");
  assert.deepEqual(asked.action, { kind: "answer_form", formId: 1 });
  assert.equal(states(asked), "fill:todo confirm:current submit:todo");
  assert.equal(asked.steps[1].questions, 3, "the markdown note is not a question");
  assert.equal(asked.companyName, "A사");
  assert.equal(asked.title, "백엔드 엔지니어");
  // Its answer was a go-ahead to prepare, not the confirmation of what goes out.
  assert.equal(confirmed.status, "waiting");
  assert.equal(states(confirmed), "fill:todo confirm:todo submit:todo");
  assert.equal(states(preparing), "fill:current confirm:todo submit:todo");
  assert.equal(preparing.status, "running");
  assert.equal(states(prepared), "fill:done confirm:todo submit:todo");
  assert.equal(prepared.status, "waiting");
  assert.equal(states(reviewing), "fill:done confirm:current submit:todo");
  assert.deepEqual(reviewing.action, { kind: "answer_form", formId: 2 });
  assert.equal(reviewing.steps[1].questions, 2);
  assert.equal(states(approved), "fill:done confirm:done submit:todo");
  assert.equal(approved.steps[1].answeredAt, at(15));
  assert.equal(states(submitting), "fill:done confirm:done submit:current");
  assert.equal(submitting.status, "running");
  assert.equal(submitted.status, "submitted");
  assert.equal(submitted.submittedAt, at(20));
  assert.equal(careerApplicationPercent(submitted), 100);
  assert.deepEqual(snapshots.map(careerApplicationPercent), [0, 0, 0, 33, 33, 67, 67, 100]);
  assert.ok(snapshots.every((progress) => progress.steps.length === 3 && progress.id === ROLE_A));
});

test("a login site waits for the person in the browser, then continues", () => {
  const messages = [form(1, 0), answer(1, 5, { saveLogin: true })];
  const loginRun = run("prepare", "completed", 6, 8, { needsUser: true, url: "https://id.wanted.co.kr/login", startUrl: "https://www.wanted.co.kr/wd/1" });
  const waiting = only(build(messages, [session(SESSION, "human"), loginRun]));
  assert.equal(waiting.status, "needs_you");
  assert.deepEqual(waiting.action, { kind: "open_browser", sessionId: SESSION });
  assert.equal(states(waiting), "fill:current confirm:todo submit:todo");
  // The provider stops an idle browser 30 minutes after its run ended: the row can say how long it still waits.
  assert.deepEqual(sub(waiting, "login"), { key: "login", state: "current", site: "원티드", at: at(8), expiresAt: at(38), step: "fill" });
  // The row stands for that open browser, so the composer does not float its card as well.
  assert.equal(waiting.browserSessionId, SESSION);

  // The provider stopped that browser (its idle timeout): nothing was submitted and nothing failed. The person can
  // have the window opened again; the step it waited in stays where it was.
  const stopped = only(build(messages, [session(SESSION, "human", { browserAvailability: "stopped" }), loginRun]));
  assert.equal(stopped.status, "needs_you");
  assert.deepEqual(stopped.action, { kind: "reopen_browser", sessionId: SESSION });
  assert.equal(states(stopped), "fill:current confirm:todo submit:todo");
  assert.equal(sub(stopped, "login")?.state, "failed");
  assert.equal(stopped.failure, undefined);
  assert.equal(stopped.browserSessionId, undefined);
  // A Harper turn that began once the browser had stopped (its row's last change) may open one again itself: nothing is
  // asked yet, and nothing failed (#5).
  const closed = session(SESSION, "human", { browserAvailability: "stopped", updatedAt: at(38) });
  const reading = only(build(messages, [closed, loginRun], [], { turnStartedAt: at(39) }));
  assert.equal(reading.status, "waiting");
  assert.equal(reading.action, undefined);
  assert.equal(reading.failure, undefined);
  // A turn already under way when it stopped (one request for many postings, busy with the others) is not about to:
  // the window is offered again at once, not left reading "preparing" while that turn runs (11/27 re-measure).
  const busy = only(build(messages, [closed, loginRun], [], { turnStartedAt: at(1) }));
  assert.equal(busy.status, "needs_you");
  assert.deepEqual(busy.action, { kind: "reopen_browser", sessionId: SESSION });
  assert.equal(sub(busy, "login")?.state, "failed");
  assert.equal(busy.failure, undefined);

  // The same after Harper handed over a finished preparation (the run itself does not say it needs the person).
  const handoffStopped = only(build(messages, [session(SESSION, "human", { requestedAction: "handoff", browserAvailability: "stopped" }),
    run("prepare", "completed", 6, 8)]));
  assert.equal(handoffStopped.status, "needs_you");
  assert.equal(handoffStopped.action?.kind, "reopen_browser");
  assert.equal(sub(handoffStopped, "login")?.state, "failed");

  // A restart after an earlier preparation finished: its login browser stopped, and that is the one to reopen.
  const restarted = only(build(messages, [session("s-old", "idle"), run("prepare", "completed", 6, 8, { parentId: "s-old" }),
    session(SESSION, "human", { browserAvailability: "stopped" }), run("prepare", "completed", 30, 32, { needsUser: true, url: "https://id.wanted.co.kr/login" })]));
  assert.equal(states(restarted), "fill:done confirm:todo submit:todo");
  assert.equal(sub(restarted, "login")?.state, "failed");
  assert.deepEqual(restarted.action, { kind: "reopen_browser", sessionId: SESSION });
  // The application's browser is its newest run's, and that one stopped: the older one is no "보기".
  assert.equal(restarted.browserSessionId, undefined);

  // Harper drafted the review form while the login browser waited: that form is not a sign-in.
  const drafted = only(build([...messages, form(2, 12), answer(2, 14)], [session(SESSION, "human", { browserAvailability: "stopped" }), loginRun]));
  assert.equal(sub(drafted, "login")?.state, "failed");
  assert.equal(drafted.action?.kind, "reopen_browser");

  // Returned with Done and the next run is still at it: signing in, not done until that run gets past it.
  const resumed = only(build(messages, [session(SESSION, "running", { requestedAction: "resume" }), loginRun, run("prepare", "running", 20, 20)]));
  assert.equal(resumed.status, "running");
  assert.deepEqual(sub(resumed, "login"), { key: "login", state: "current", site: "원티드", at: at(20), step: "fill" });
  assert.equal(sub(resumed, "retry"), undefined, "a login is not a retry");
  assert.equal(states(resumed), "fill:current confirm:todo submit:todo");

  // Harper handed over the browser after a preparation finished: fill stays done, the login is still asked.
  const handedOff = only(build(messages, [session(SESSION, "human", { requestedAction: "handoff" }), run("prepare", "completed", 6, 8)]));
  assert.equal(states(handedOff), "fill:done confirm:todo submit:todo");
  assert.equal(sub(handedOff, "login")?.state, "current");
  assert.equal(sub(handedOff, "login")?.site, "Greenhouse");
  assert.equal(handedOff.status, "needs_you");

  // The person closed the browser while it waited (in the viewer), or a Stop's cleanup is closing it, or closed it (the
  // Stop's record then lists the run that handed it over): the person stopped it.
  const viewerClosed = session(SESSION, "closed", { requestedAction: "close", controlSource: "user" });
  for (const ops of [[viewerClosed, loginRun], [session(SESSION, "human"), loginRun],
    [session(SESSION, "closed", { requestedAction: "close", controlSource: "assistant" }), { ...loginRun, stopped: true, stoppedAt: at(30) }]]) {
    const closed = only(build(messages, ops, [], { closingBrowserSessionIds: ops[0].status === "human" ? [SESSION] : [] }));
    assert.equal(closed.status, "failed");
    assert.equal(sub(closed, "login")?.state, "failed");
    assert.deepEqual(closed.failure, { reason: "stopped" });
    assert.deepEqual(closed.action, { kind: "continue" });
    assert.equal(states(closed), "fill:current confirm:todo submit:todo");
  }
  // Harper closed it itself (it gave up on that login, or cancelled the work with manage_work): no Stop of the
  // person's. Nothing moves it, so the person can ask Harper to go on.
  const byHarper = only(build(messages, [session(SESSION, "closed", { requestedAction: "close", controlSource: "assistant" }), loginRun]));
  assert.equal(sub(byHarper, "login")?.state, "failed");
  assert.equal(byHarper.failure, undefined);
  assert.equal(byHarper.status, "needs_you");
  assert.deepEqual(byHarper.action, { kind: "continue" });
});

test("a login is done only once a later run on that browser or site gets past it", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit", saveLogin: true })];
  const loginRun = run("prepare", "completed", 6, 8, { needsUser: true, url: "https://id.wanted.co.kr/login", startUrl: "https://www.wanted.co.kr/wd/1" });
  // Returned with Done, nothing ran since: as far as the records go, the sign-in is still under way.
  const returned = only(build(messages, [session(SESSION, "idle", { requestedAction: "resume" }), loginRun], [], { turnStartedAt: at(9) }));
  assert.deepEqual(sub(returned, "login"), { key: "login", state: "current", site: "원티드", at: at(8), step: "fill" });
  assert.equal(returned.status, "waiting");
  assert.equal(returned.action, undefined);

  // The next run on that browser ended without needing the person: the login is done.
  const passed = only(build(messages, [session(SESSION, "idle"), loginRun, run("prepare", "completed", 20, 25, { url: "https://www.wanted.co.kr/wd/1/apply" })]));
  assert.deepEqual(sub(passed, "login"), { key: "login", state: "done", site: "원티드", at: at(20), step: "fill" });
  // On another browser of the same site, too.
  const elsewhere = only(build(messages, [session(SESSION, "closed"), session(SESSION_2, "idle"), loginRun,
    run("prepare", "completed", 20, 25, { parentId: SESSION_2, url: "https://www.wanted.co.kr/wd/1/apply" })]));
  assert.equal(sub(elsewhere, "login")?.state, "done");

  // After the review was approved, the submission stopped at the same login: the fill step's login was never passed,
  // so only the submit step shows it (not fill "done" and submit "current" at once).
  const again = only(build([...messages, form(2, 12), answer(2, 14)], [session(SESSION, "human"), loginRun,
    run("execute", "completed", 15, 17, { needsUser: true, url: "https://id.wanted.co.kr/login" })]));
  assert.equal(again.steps[0].subSteps, undefined);
  assert.deepEqual(sub(again, "login"), { key: "login", state: "current", site: "원티드", at: at(17), expiresAt: at(47), step: "submit" });
  assert.equal(states(again), "fill:done confirm:done submit:current");
  assert.equal(again.status, "needs_you");
  assert.deepEqual(again.action, { kind: "open_browser", sessionId: SESSION });
  // The submission's browser closed before the person signed in: the submit step waits for a reopen, not "failed".
  const lost = only(build([...messages, form(2, 12), answer(2, 14)], [session(SESSION, "human", { browserAvailability: "stopped" }), loginRun,
    run("execute", "completed", 15, 17, { needsUser: true, url: "https://id.wanted.co.kr/login" })]));
  assert.equal(states(lost), "fill:done confirm:done submit:current");
  assert.deepEqual(lost.action, { kind: "reopen_browser", sessionId: SESSION });
  assert.equal(lost.failure, undefined);
});

test("once submitting runs on the browser the preparation signed in on, the fill step's login is done, not under way", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" })];
  const loginRun = run("prepare", "completed", 6, 8, { needsUser: true });
  const extra = { now: new Date(at(14)), turnStartedAt: at(11) };
  const submitting = only(build(messages, [session(SESSION, "running", { updatedAt: at(12) }), loginRun, run("execute", "running", 12, 13)], [], extra));
  assert.equal(submitting.status, "running");
  assert.equal(states(submitting), "fill:done confirm:skipped submit:current");
  assert.deepEqual(submitting.steps[0].subSteps, [{ key: "login", state: "done", site: "Greenhouse", at: at(12) }]);
  // Another preparation working after the login still has it under way: the fill step is not done yet.
  const preparing = only(build(messages, [session(SESSION, "running"), loginRun, run("prepare", "running", 12, 13)], [], extra));
  assert.equal(states(preparing), "fill:current confirm:todo submit:todo");
  assert.equal(sub(preparing, "login")?.state, "current");
});

test("a current step is timed from the work now under way, not from its first try", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" })];
  const nextDay = 24 * 60 + 10;
  // The first attempt stopped at 00:14; the one running now started a day later.
  const retrying = only(build(messages, [session(SESSION, "running"), run("prepare", "completed", 6, 10),
    run("execute", "completed", 11, 14, { submitted: "no" }), run("execute", "running", nextDay, nextDay)], [], { now: new Date(at(nextDay + 2)) }));
  assert.equal(retrying.steps[2].state, "current");
  assert.equal(retrying.steps[2].at, at(nextDay));
  const refilling = only(build(messages, [session(SESSION, "running"), run("prepare", "failed", 6, 7), run("prepare", "running", 30, 30)],
    [], { now: new Date(at(32)) }));
  assert.equal(refilling.steps[0].state, "current");
  assert.equal(refilling.steps[0].at, at(30));
});

test("an application the person dropped from the panel is left out until something follows for it", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "review" })];
  const operations = [session(SESSION, "idle"), run("prepare", "completed", 6, 10)];
  const drops = [{ applicationId: ROLE_A, createdAt: at(20) }];
  assert.equal(build(messages, operations, [], { now: new Date(at(30)), drops }).length, 0);
  // Another application's drop leaves this one as it was.
  assert.equal(only(build(messages, operations, [], { now: new Date(at(30)), drops: [{ applicationId: ROLE_B, createdAt: at(20) }] })).status, "needs_you");
  // Harper takes it up again (a new run after the drop): it shows again.
  const resumed = only(build(messages, [...operations, run("prepare", "running", 40, 40)], [], { now: new Date(at(41)), drops }));
  assert.equal(resumed.status, "running");
  // A request about it that a Harper turn holds brings it back too.
  const asked = build(messages, operations, [], { now: new Date(at(41)), turnStartedAt: at(40), drops,
    requests: [{ createdAt: at(40), roleIds: [ROLE_A] }] });
  assert.equal(asked.length, 1);
  // A row waiting on an open form drops too; only a new form, revision or answer after the drop brings it back.
  const waiting = [form(2, 0)];
  const startForm = [openForm(2, START_ITEMS)];
  assert.equal(only(build(waiting, [], startForm, { now: new Date(at(30)) })).status, "needs_you");
  assert.equal(build(waiting, [], startForm, { now: new Date(at(30)), drops }).length, 0);
  assert.equal(build([...waiting, answer(2, 25)], [], [], { now: new Date(at(30)), drops }).length, 1);
});

test("nothing moving an application any more is a pause the person can continue", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "review" })];
  const operations = [session(SESSION, "idle"), run("prepare", "completed", 6, 10)];
  // 11/27: a preparation finished with nothing after it, and the row read "preparing" for three hours.
  const paused = only(build(messages, operations, [], { now: new Date(at(15)) }));
  assert.equal(states(paused), "fill:done confirm:todo submit:todo");
  assert.equal(paused.status, "needs_you");
  assert.deepEqual(paused.action, { kind: "continue" });
  assert.equal(paused.kind, "role");
  assert.equal(careerApplicationCounts([paused]).needsYou, 1);
  // Harper's turn runs, or the record is new enough that its next turn may not have started: Harper is between steps.
  assert.equal(only(build(messages, operations, [], { now: new Date(at(15)), turnStartedAt: at(14) })).status, "waiting");
  assert.equal(only(build(messages, operations, [], { now: new Date(at(12)) })).status, "waiting");
  // A Harper turn here is on hold in the chat: the row points there instead of asking Harper again.
  const asked = only(build(messages, operations, [], { now: new Date(at(15)), waitingForReply: true }));
  assert.equal(asked.status, "needs_you");
  assert.deepEqual(asked.action, { kind: "reply_in_chat" });
  // A form tied only to an opportunity has no role to name in chat; the panel reads its kind.
  const opportunityForm = form(4, 0, [], { relatedRefs: [{ type: "opportunity", id: OPPORTUNITY }] });
  assert.equal(only(build([opportunityForm, answer(4, 1)], [], [], { now: new Date(at(15)) })).kind, "opportunity");
});

test("a Stop reads as stopped, not as a question or a failure, until something newer happens", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "review", saveLogin: true })];
  const loginRun = run("prepare", "completed", 6, 8, { needsUser: true, url: "https://id.wanted.co.kr/login", startUrl: "https://www.wanted.co.kr/wd/1" });
  // The 11/26 Stop shape: the login browser waited and a review form was open. Stop resolved the form, flagged the
  // request and queued the browser's cleanup; the session is still "human" until that runs.
  const resolved: ApplicationMessageRow = { messageType: "career_form_resolution", createdAt: at(30), formId: 2, revision: 1,
    reason: STOP_REASON };
  const stopping = only(build([...messages, form(2, 9), resolved], [session(SESSION, "human"), { ...loginRun, stopped: true }], [],
    { closingBrowserSessionIds: [SESSION] }));
  assert.equal(stopping.status, "failed");
  assert.deepEqual(stopping.failure, { reason: "stopped" });
  assert.deepEqual(stopping.action, { kind: "continue" });
  assert.equal(sub(stopping, "login")?.state, "failed", "no browser to open: it is closing");
  assert.equal(stopping.browserSessionId, undefined);
  assert.equal(stopping.steps[1].state, "current", "closed by the Stop, never answered: still to review");
  assert.equal(stopping.steps[1].answeredAt, undefined);
  // The cleanup alone (the request's flag not read yet) already closes that login.
  assert.deepEqual(only(build(messages, [session(SESSION, "human"), loginRun], [], { closingBrowserSessionIds: [SESSION] })).failure,
    { reason: "stopped" });

  // A submission the Stop cut off is stopped, not "couldn't submit".
  const start = [form(1, 0), answer(1, 5, { submitScope: "submit" })];
  const cut = [session(SESSION, "idle"), run("prepare", "completed", 6, 10), { ...run("execute", "failed", 20, 22), stopped: true }];
  const stopped = only(build(start, cut));
  assert.equal(stopped.status, "failed");
  assert.deepEqual(stopped.failure, { reason: "stopped" });
  assert.deepEqual(stopped.action, { kind: "continue" });
  // Anything newer for it clears it: another run, a new question, or the person's request about it.
  const resumed = only(build(start, [...cut, run("execute", "running", 40, 40)]));
  assert.equal(resumed.status, "running");
  assert.equal(resumed.failure, undefined);
  // The person asked Harper to go on (a message naming it, its turn running): it carries on with that step, nothing failed.
  const goOn = { turnStartedAt: at(30), requests: [{ createdAt: at(30), roleIds: [ROLE_A] }] };
  const continued = only(build(start, cut, [], goOn));
  assert.equal(continued.status, "waiting");
  assert.equal(continued.failure, undefined);
  assert.equal(states(continued), "fill:done confirm:skipped submit:current");
  // A preparation the Stop cut off reads the same way.
  const cutPrep = [session(SESSION, "idle"), { ...run("prepare", "failed", 6, 8), stopped: true }];
  const prepStopped = only(build(start, cutPrep));
  assert.equal(prepStopped.status, "failed");
  assert.deepEqual(prepStopped.failure, { reason: "stopped" });
  const prepContinued = only(build(start, cutPrep, [], goOn));
  assert.equal(prepContinued.status, "waiting");
  assert.equal(states(prepContinued), "fill:current confirm:todo submit:todo");
  const asked = only(build([...start, form(3, 35)], cut, [openForm(3, REVIEW_ITEMS)]));
  assert.equal(asked.status, "needs_you");
  assert.deepEqual(asked.action, { kind: "answer_form", formId: 3 });
  // A Stop on a request that already submitted changes nothing.
  assert.equal(only(build(start, [session(SESSION, "idle"), { ...run("execute", "completed", 20, 22, { submitted: "yes" }), stopped: true }])).status,
    "submitted");
});

test("a Stop holds through Harper's turns on other things; asking about that application picks it up while that turn runs", () => {
  const start = [form(1, 0, [ROLE_A, ROLE_B]), answer(1, 5, { submitScope: "submit" })];
  // One Stop cut off A's submission and B's preparation.
  const cut = [session(SESSION, "idle"), run("prepare", "completed", 6, 10), { ...run("execute", "failed", 20, 22), stopped: true },
    session(SESSION_2, "idle", { roleRefs: [ROLE_B] }), { ...run("prepare", "failed", 6, 22, { parentId: SESSION_2, roleRefs: [ROLE_B] }), stopped: true }];
  const byId = (list: CareerApplicationProgress[]) => new Map(list.map((item) => [item.id, item]));
  const stoppedAll = (list: CareerApplicationProgress[]) => list.length === 2 && list.every((item) =>
    item.status === "failed" && item.failure?.reason === "stopped" && item.action?.kind === "continue");
  // The person asks something else at 00:60: nothing is recorded for either application, during that turn or after.
  assert.ok(stoppedAll(build(start, cut, [], { now: new Date(at(60)) })));
  assert.ok(stoppedAll(build(start, cut, [], { now: new Date(at(61)), turnStartedAt: at(60) })), "an unrelated turn is not a go-on");
  assert.ok(stoppedAll(build(start, cut, [], { now: new Date(at(63)) })));
  assert.ok(stoppedAll(build(start, cut, [], { now: new Date(at(70)), waitingForReply: true })));
  // A message from before the Stop asked for nothing after it.
  assert.ok(stoppedAll(build(start, cut, [], { now: new Date(at(70)), requests: [{ createdAt: at(21), roleIds: [ROLE_A, ROLE_B] }] })));

  // "이어서 하기" on A at 00:64 names A only.
  const goOn = [{ createdAt: at(64), roleIds: [ROLE_A] }];
  const running = byId(build(start, cut, [], { now: new Date(at(65)), turnStartedAt: at(64), requests: goOn }));
  assert.equal(running.get(ROLE_A)?.status, "waiting");
  assert.equal(running.get(ROLE_A)?.failure, undefined);
  assert.equal(running.get(ROLE_A)?.steps[2].state, "current");
  assert.deepEqual(running.get(ROLE_B)?.failure, { reason: "stopped" });
  // The finishing turn handed the request to the next one, which started after it: still held, still under way.
  assert.equal(byId(build(start, cut, [], { now: new Date(at(67)), turnStartedAt: at(66), requests: goOn })).get(ROLE_A)?.status, "waiting");
  // That turn ended with nothing recorded for A, or a later turn runs on something else (or is on hold): no turn holds
  // the request any more (the reader passes only held ones), so the Stop holds again and the person can ask once more.
  for (const extra of [{}, { waitingForReply: true }, { turnStartedAt: at(66) }]) {
    const after = build(start, cut, [], { now: new Date(at(70)), ...extra });
    assert.ok(stoppedAll(after), JSON.stringify(extra));
    assert.equal(careerApplicationPercent(byId(after).get(ROLE_A)!), 67, "its percentage holds through all of it");
  }
  assert.equal(careerApplicationPercent(running.get(ROLE_A)!), 67);
  // A question about A ("A사는 왜 멈췄어?") is no different: under way while its turn holds it, stopped again after it.
  const question = [{ createdAt: at(80), roleIds: [ROLE_A] }];
  assert.equal(byId(build(start, cut, [], { now: new Date(at(81)), turnStartedAt: at(80), requests: question })).get(ROLE_A)?.status, "waiting");
  assert.ok(stoppedAll(build(start, cut, [], { now: new Date(at(120)) })));
});

test("a form the person's Stop closed unanswered stays to do, so the percentage never goes back", () => {
  const start = [form(1, 0), answer(1, 5, { submitScope: "review" })];
  const prepared = run("prepare", "completed", 6, 10);
  const percent = (list: CareerApplicationProgress[]) => careerApplicationPercent(only(list));
  // The review form is open; the person presses Stop (it closes the form and stops the request); then asks to go on
  // and Harper asks the review again; then the person approves it.
  const asking = build([...start, form(2, 12)], [session(SESSION, "idle"), prepared], [openForm(2, REVIEW_ITEMS)]);
  const stopped = only(build([...start, form(2, 12), closed(2, 30)], [session(SESSION, "idle"), { ...prepared, stopped: true, stoppedAt: at(30) }]));
  const goOn = { requests: [{ createdAt: at(40), roleIds: [ROLE_A] }], turnStartedAt: at(40) };
  const askedAgain = build([...start, form(2, 12), closed(2, 30), form(3, 50)], [session(SESSION, "idle"), { ...prepared, stopped: true, stoppedAt: at(30) }],
    [openForm(3, REVIEW_ITEMS)], goOn);
  const approved = build([...start, form(2, 12), closed(2, 30), form(3, 50), answer(3, 55)],
    [session(SESSION, "idle"), { ...prepared, stopped: true, stoppedAt: at(30) }], [], goOn);
  assert.deepEqual([percent(asking), careerApplicationPercent(stopped), percent(askedAgain), percent(approved)], [33, 33, 33, 67]);
  assert.equal(states(stopped), "fill:done confirm:current submit:todo");
  assert.deepEqual(stopped.failure, { reason: "stopped" });
  assert.deepEqual(only(askedAgain).action, { kind: "answer_form", formId: 3 });
  // Harper closing it itself (the person answered in chat) still reads as reviewed.
  assert.equal(only(build([...start, form(2, 12), closed(2, 30, "Handled in the conversation")], [session(SESSION, "idle"), prepared]))
    .steps[1].state, "done");

  // The same for the one confirmation asked with nothing run before it.
  const confirmAsked = build([form(1, 0)], [], [openForm(1, CONFIRM_ITEMS)]);
  const confirmClosed = only(build([form(1, 0), closed(1, 3)], []));
  const confirmAgain = build([form(1, 0), closed(1, 3), form(4, 9)], [], [{ ...openForm(4, CONFIRM_ITEMS), createdAt: at(9) }]);
  assert.deepEqual([percent(confirmAsked), careerApplicationPercent(confirmClosed), percent(confirmAgain)], [33, 33, 33]);
  assert.equal(confirmClosed.steps[1].state, "current");
  // An earlier-flow start form asked again after a Stop is still before preparing.
  const startAsked = build([form(1, 0)], [], [openForm(1, START_ITEMS)]);
  const startAgain = build([form(1, 0), closed(1, 3), form(4, 9)], [], [{ ...openForm(4, START_ITEMS), createdAt: at(9) }]);
  assert.equal(percent(startAsked), 0);
  assert.equal(states(only(startAsked)), "fill:todo confirm:current submit:todo");
  assert.deepEqual(only(startAgain).action, { kind: "answer_form", formId: 4 });
});

test("closing the login browser stops the application from when it closed: a request before that does not undo it", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "review" })];
  const loginRun = run("prepare", "completed", 6, 8, { needsUser: true });
  // The run ended at 00:08 with the browser handed to the person; they closed it in the viewer at 00:40.
  const closedAt40 = [session(SESSION, "closed", { updatedAt: at(40), requestedAction: "close", controlSource: "user" }), loginRun];
  assert.deepEqual(only(build(messages, closedAt40, [], { now: new Date(at(45)) })).failure, { reason: "stopped" });
  // They had asked Harper about it at 00:20, and that turn still runs: the closing came after, so it still holds.
  const asked = only(build(messages, closedAt40, [], { now: new Date(at(45)), turnStartedAt: at(20), requests: [{ createdAt: at(20), roleIds: [ROLE_A] }] }));
  assert.deepEqual(asked.failure, { reason: "stopped" });
  assert.equal(sub(asked, "login")?.state, "failed");
  // Asked after closing it: under way while that turn runs.
  assert.equal(only(build(messages, closedAt40, [], { now: new Date(at(45)), turnStartedAt: at(42),
    requests: [{ createdAt: at(42), roleIds: [ROLE_A] }] })).status, "waiting");
});

test("a Stop that only closed the open form reads as the person's Stop, until something follows", () => {
  // No run yet: the person stops while the form waits.
  const start = only(build([form(1, 0), closed(1, 3)], []));
  assert.equal(start.status, "failed");
  assert.deepEqual(start.failure, { reason: "stopped" });
  assert.deepEqual(start.action, { kind: "continue" });
  assert.equal(states(start), "fill:done confirm:current submit:todo");
  // The preparation's request had ended (the Stop lists none of its work); the Stop closed the open review form.
  const messages = [form(1, 0), answer(1, 5, { submitScope: "review" }), form(2, 12)];
  const prepared = [session(SESSION, "idle"), run("prepare", "completed", 6, 10)];
  const review = only(build([...messages, closed(2, 30)], prepared));
  assert.deepEqual(review.failure, { reason: "stopped" });
  assert.equal(states(review), "fill:done confirm:current submit:todo");
  assert.equal(careerApplicationPercent(review), 33);
  // Harper closing the form itself is no Stop; nor is a Stop's closing once something newer happened for it.
  assert.equal(only(build([...messages, closed(2, 30, "Handled in the conversation")], prepared)).failure, undefined);
  const askedAgain = only(build([...messages, closed(2, 30), form(3, 40)], prepared, [openForm(3, REVIEW_ITEMS)]));
  assert.equal(askedAgain.failure, undefined);
  assert.deepEqual(askedAgain.action, { kind: "answer_form", formId: 3 });
  assert.equal(only(build([...messages, closed(2, 30)], [...prepared, run("prepare", "running", 35, 35)])).status, "running");
});

test("a later Stop that closed only the newest form counts from then, though an earlier Stop cut off the newest work", () => {
  // Stop 1 at 00:20 cut off the submission. The person asked to go on; Harper asked a question (form 2), the person
  // answered it at 00:28, Harper asked another (form 3), and Stop 2 at 00:40 closed it: A's newest record.
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" }), form(2, 26), answer(2, 28), form(3, 30), closed(3, 40)];
  const ops = [session(SESSION, "closed", { updatedAt: at(21) }), run("prepare", "completed", 6, 10),
    { ...run("execute", "failed", 11, 14), stopped: true, stoppedAt: at(20) }];
  const stopped = only(build(messages, ops, [], { now: new Date(at(60)) }));
  assert.deepEqual(stopped.failure, { reason: "stopped" }, "the 00:28 answer came before Stop 2");
  assert.deepEqual(stopped.action, { kind: "continue" });
  // Something after Stop 2 still picks it up.
  assert.equal(only(build([...messages, form(4, 45)], ops, [openForm(4, REVIEW_ITEMS)], { now: new Date(at(60)) })).failure, undefined);
});

test("a later Stop that ended only the turn of the newest answer counts from then", () => {
  // Review 11/27: Stop 1 at 00:20 cut off the submission. The person asked to go on; Harper asked a question (form 2),
  // the person answered at 00:28, and Stop 2 at 00:29 ended the turn that answer started before it recorded anything.
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" }), form(2, 26)];
  const ops = [session(SESSION, "closed", { updatedAt: at(21) }), run("prepare", "completed", 6, 10),
    { ...run("execute", "failed", 11, 14), stopped: true, stoppedAt: at(20) }];
  for (const minutes of [30, 60]) {
    const stopped = only(build([...messages, answer(2, 28, { stoppedAt: at(29) })], ops, [], { now: new Date(at(minutes)) }));
    assert.deepEqual(stopped.failure, { reason: "stopped" }, `${minutes} minutes in: the answer's own turn was stopped`);
    assert.deepEqual(stopped.action, { kind: "continue" });
  }
  // The same answer without a Stop goes on (Harper's next step is under way); so does one whose turn began a run.
  assert.equal(only(build([...messages, answer(2, 28)], ops, [], { now: new Date(at(30)) })).failure, undefined);
  const began = only(build([...messages, answer(2, 28, { stoppedAt: at(29) })], [...ops, run("execute", "running", 28.5, 28.5)], [],
    { now: new Date(at(30)) }));
  assert.equal(began.failure, undefined, "the run the answer's turn began is not stopped");
});

test("a question found while submitting that was closed unanswered is not shown as answered", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" }), form(3, 15)];
  const base = [session(SESSION, "idle"), run("prepare", "completed", 6, 10)];
  const exec = run("execute", "completed", 11, 14, { submitted: "no" });
  assert.equal(sub(only(build(messages, [...base, exec], [openForm(3, REVIEW_ITEMS)])), "new_question")?.state, "current");
  // The person's Stop at 00:30 closed it and ended the run's request.
  const stopped = only(build([...messages, closed(3, 30)], [...base, { ...exec, stopped: true, stoppedAt: at(30) }]));
  assert.deepEqual(stopped.failure, { reason: "stopped" });
  assert.equal(sub(stopped, "new_question"), undefined, "never answered: the Stop closed it");
  // Harper closed it as no longer needed: not answered either.
  assert.equal(sub(only(build([...messages, closed(3, 30, "Handled in the conversation")], [...base, exec])), "new_question"), undefined);
  // Answered: done when the person answered.
  assert.deepEqual(sub(only(build([...messages, answer(3, 17)], [...base, exec])), "new_question"),
    { key: "new_question", state: "done", at: at(17), step: "submit" });
});

test("the cancelled-work lookup names only the work behind each application's newest run or send", () => {
  const older = run("prepare", "completed", 6, 10, { sourceMessageId: "101", workId: WORK });
  const newer = run("execute", "completed", 11, 14, { sourceMessageId: "102", workId: WORK_2 });
  const other = run("prepare", "running", 20, 20, { roleRefs: [ROLE_B], parentId: SESSION_2, sourceMessageId: "not-an-id", workId: "work" });
  assert.deepEqual(careerApplicationStopRefs({ now: NOW, messages: [form(1, 0)], openForms: [],
    operations: [session(SESSION, "idle"), session(SESSION_2, "running", { roleRefs: [ROLE_B] }), older, newer, other] }),
  { workIds: [WORK_2] });
});

test("submitting an earlier-flow delegation with nothing new to ask skips the confirmation", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" })];
  const prepared = run("prepare", "completed", 6, 10);
  const running = only(build(messages, [session(SESSION, "running"), prepared, run("execute", "running", 11, 11)]));
  assert.equal(states(running), "fill:done confirm:skipped submit:current");
  assert.equal(running.steps[1].at, at(11));
  assert.equal(careerApplicationPercent(running), 67);
  const done = only(build(messages, [session(SESSION, "idle"), prepared, run("execute", "completed", 11, 14, { submitted: "Yes" })]));
  assert.equal(done.status, "submitted");
  assert.equal(careerApplicationPercent(done), 100);

  // A chat delegation that went straight to the submission: no form, no preparation.
  const direct = only(build([], [session(SESSION, "idle"), run("execute", "completed", 11, 14, { submitted: "yes" })]));
  assert.equal(states(direct), "fill:skipped confirm:skipped submit:done");
  assert.equal(direct.steps[0].at, at(11));
});

test("a posting the person took out of the form's postings list leaves the panel", () => {
  const start = form(1, 0, [ROLE_A, ROLE_B]);
  const kept = answer(1, 5, { submitScope: "submit", postings: [ROLE_A] });
  const list = build([start, kept], [session(SESSION, "running"), run("prepare", "running", 6, 6)]);
  assert.deepEqual(list.map((app) => app.id), [ROLE_A]);
  // Before the answer, both postings wait for the person.
  assert.equal(build([start], [], [openForm(1, START_ITEMS, [ROLE_A, ROLE_B])]).length, 2);
  // Taken out, then asked for again in chat: its own records bring it back.
  const later = { ...run("prepare", "running", 20, 20), roleRefs: [ROLE_B], parentId: SESSION_2 };
  assert.deepEqual(build([start, kept], [session(SESSION, "running"), session(SESSION_2, "running", { roleRefs: [ROLE_B] }), later])
    .map((app) => app.id).sort(), [ROLE_A, ROLE_B]);
  // No list in the answer (an older form): every role of the form stays.
  assert.equal(build([start, answer(1, 5, { submitScope: "submit" })], []).length, 2);
});

test("a mail verification code holds the submission until the next run uses it", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" })];
  const base = [session(SESSION, "idle"), run("prepare", "completed", 6, 10)];
  const codeRun = run("execute", "completed", 11, 14, { verificationCode: "email", submitted: "no", url: "https://job-boards.greenhouse.io/a/jobs/1/verify" });
  const waiting = only(build(messages, [...base, codeRun]));
  assert.equal(states(waiting), "fill:done confirm:skipped submit:current");
  assert.deepEqual(sub(waiting, "verification_code"), { key: "verification_code", state: "current", site: "Greenhouse", at: at(14), expiresAt: at(44), step: "submit" });
  assert.equal(waiting.status, "needs_you", "the turn ended with the code still missing: Harper asked for it in chat");
  assert.equal(waiting.action, undefined, "the code goes in the composer, not a form or a browser");
  assert.equal(waiting.failure, undefined);
  const reading = only(build(messages, [...base, codeRun], [], { turnStartedAt: at(11) }));
  assert.equal(reading.status, "waiting", "while the turn runs, Harper reads the code from mail or is about to ask");
  // A code screen handed to the person is entered in that browser.
  const handed = only(build(messages, [session(SESSION, "human", { requestedAction: "verification_code" }), base[1],
    { ...codeRun, needsUser: true }]));
  assert.equal(handed.status, "needs_you");

  const unclear = only(build(messages, [...base, { ...codeRun, submitted: "unclear" }]));
  assert.equal(sub(unclear, "verification_code")?.state, "current");
  assert.notEqual(unclear.status, "failed");

  const entered = only(build(messages, [...base, codeRun, run("execute", "running", 16, 16)]));
  assert.equal(sub(entered, "verification_code")?.state, "done");
  assert.equal(entered.status, "running");
  assert.equal(sub(entered, "retry"), undefined, "a code is not a retry");
});

test("a mail link holds the submission like a code, read case-insensitively", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" })];
  const base = [session(SESSION, "idle"), run("prepare", "completed", 6, 10)];
  const linkRun = run("execute", "completed", 11, 14, { verificationCode: " Email_Link ", submitted: "no", url: "https://job-boards.greenhouse.io/a/jobs/1/verify" });
  const waiting = only(build(messages, [...base, linkRun]));
  assert.equal(states(waiting), "fill:done confirm:skipped submit:current");
  assert.deepEqual(sub(waiting, "email_link"), { key: "email_link", state: "current", site: "Greenhouse", at: at(14), expiresAt: at(44), step: "submit" });
  assert.equal(sub(waiting, "verification_code"), undefined);
  assert.equal(waiting.status, "needs_you", "the link is in the person's mail");
  assert.equal(waiting.action, undefined);
  assert.equal(waiting.failure, undefined);
  assert.equal(only(build(messages, [...base, linkRun], [], { turnStartedAt: at(11) })).status, "waiting");
  const opened = only(build(messages, [...base, linkRun, run("execute", "running", 30, 30)]));
  assert.equal(sub(opened, "email_link")?.state, "done");
  assert.equal(sub(opened, "retry"), undefined, "a link is not a retry");
  assert.equal(only(build(messages, [...base, { ...linkRun, submitted: "yes" }])).status, "submitted");
});

test("a mail's form written before its send is the confirmation, after an earlier-flow start form", () => {
  const start = form(1, 0, [ROLE_A, ROLE_B]);
  const mail = form(2, 6, [ROLE_A], { relatedRefs: [{ type: "role", id: ROLE_A }, { type: "opportunity", id: OPPORTUNITY }] });
  const messages = [start, answer(1, 5, { submitScope: "submit" }), mail];
  const asking = build(messages, [], [openForm(2, REVIEW_ITEMS)]).find((app) => app.id === ROLE_A)!;
  assert.equal(states(asking), "fill:done confirm:current submit:todo");
  assert.equal(asking.steps[0].at, at(6), "prepared when the mail was ready to confirm");
  assert.equal(asking.status, "needs_you");
});

test("a submission that did not go through fails with its reason", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" })];
  const base = [session(SESSION, "idle"), run("prepare", "completed", 6, 10)];
  const notSubmitted = only(build(messages, [...base, run("execute", "completed", 11, 14, { submitted: "no" })]));
  assert.equal(notSubmitted.status, "failed");
  assert.deepEqual(notSubmitted.failure, { reason: "not_submitted" });
  assert.equal(states(notSubmitted), "fill:done confirm:skipped submit:failed");
  assert.deepEqual(only(build(messages, [...base, run("execute", "completed", 11, 14, { submitted: "unclear" })])).failure, { reason: "not_submitted" });
  const crashed = only(build(messages, [...base, run("execute", "failed", 11, 14)]));
  assert.deepEqual(crashed.failure, { reason: "error" });

  // The turn that ran it is still deciding (retry or ask), so the run is not a failure yet; an older stop is.
  const deciding = only(build(messages, [...base, run("execute", "completed", 11, 14, { submitted: "no" })], [], { turnStartedAt: at(9) }));
  assert.equal(deciding.status, "waiting");
  assert.equal(deciding.failure, undefined);
  assert.equal(states(deciding), "fill:done confirm:skipped submit:current");
  assert.equal(only(build(messages, [...base, run("execute", "completed", 11, 14, { submitted: "no" })], [], { turnStartedAt: at(30) })).status, "failed");

  // A question found while submitting reopens the step instead of failing it.
  const asked = only(build([...messages, form(3, 15)], [...base, run("execute", "completed", 11, 14, { submitted: "no" })], [openForm(3, REVIEW_ITEMS)]));
  assert.equal(asked.status, "needs_you");
  assert.deepEqual(asked.action, { kind: "answer_form", formId: 3 });
  assert.equal(states(asked), "fill:done confirm:skipped submit:current");
  assert.equal(sub(asked, "new_question")?.state, "current");
  assert.equal(asked.steps[2].questions, 2);
  const answered = only(build([...messages, form(3, 15), answer(3, 17)], [...base, run("execute", "completed", 11, 14, { submitted: "no" })], [],
    { turnStartedAt: at(17) }));
  assert.equal(sub(answered, "new_question")?.state, "done");
  assert.equal(answered.status, "waiting");
  const resubmitted = only(build([...messages, form(3, 15), answer(3, 17)], [...base, run("execute", "completed", 11, 14, { submitted: "no" }),
    run("execute", "completed", 18, 22, { submitted: "yes" })]));
  assert.equal(resubmitted.status, "submitted");
  assert.equal(sub(resubmitted, "retry"), undefined, "the new run answered a question; it is not a retry");
});

test("a failed run followed by another one is a retry", () => {
  const messages = [form(1, 0), answer(1, 5, { submitScope: "submit" })];
  const failedPrep = run("prepare", "failed", 6, 7);
  const failed = only(build(messages, [session(SESSION, "idle"), failedPrep]));
  assert.equal(failed.status, "failed");
  assert.deepEqual(failed.failure, { reason: "error" });
  assert.equal(states(failed), "fill:failed confirm:todo submit:todo");

  const retried = only(build(messages, [session(SESSION, "idle"), session(SESSION_2, "running"), failedPrep, run("prepare", "running", 9, 9, { parentId: SESSION_2 })]));
  assert.equal(retried.status, "running");
  assert.equal(states(retried), "fill:current confirm:todo submit:todo");
  assert.deepEqual(sub(retried, "retry"), { key: "retry", state: "done", at: at(9), step: "fill" });

  const resubmit = only(build(messages, [session(SESSION, "idle"), run("prepare", "completed", 6, 10),
    run("execute", "completed", 11, 14, { submitted: "no" }), run("execute", "running", 20, 20)]));
  assert.equal(resubmit.status, "running");
  assert.equal(sub(resubmit, "retry")?.step, "submit");
  assert.equal(sub(resubmit, "retry")?.at, at(20));
});

test("applications are ordered needs-you, running, waiting, then finished newest first, within the windows", () => {
  const C_PLUS = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
  const messages = [
    form(1, 0, [ROLE_A]), // needs you: open start form
    form(2, 0, [ROLE_C]), answer(2, 598, { submitScope: "submit" }), // waiting: confirmed two minutes ago, nothing runs yet
  ];
  const operations = [
    session(SESSION, "running", { roleRefs: [ROLE_B] }),
    run("prepare", "running", 30, 30, { roleRefs: [ROLE_B] }),
    // Submitted 2 hours ago: shown.
    session(SESSION_2, "idle", { roleRefs: [C_PLUS(1)] }),
    run("execute", "completed", 100, 480, { parentId: SESSION_2, roleRefs: [C_PLUS(1)], submitted: "yes" }),
    // Submitted 2 days ago: left out.
    run("execute", "completed", -3000, -2880, { parentId: SESSION_2, roleRefs: [C_PLUS(2)], submitted: "yes" }),
    // Waiting, but the newest record is 8 days old: left out.
    run("prepare", "completed", -12000, -11520, { parentId: SESSION_2, roleRefs: [C_PLUS(3)] }),
  ];
  const list = build(messages, operations, [openForm(1, START_ITEMS, [ROLE_A])]);
  assert.deepEqual(list.map((item) => [item.id, item.status]), [
    [ROLE_A, "needs_you"], [ROLE_B, "running"], [ROLE_C, "waiting"], [C_PLUS(1), "submitted"],
  ]);
  assert.equal(list[2].companyName, null, "an unnamed role keeps the progress");

  // More than ten (one 16-posting batch): every application stays, so the summary counts the submitted ones too.
  const many = Array.from({ length: 14 }, (_, index) => run("prepare", "running", 40 + index, 40 + index, { parentId: null, roleRefs: [C_PLUS(10 + index)] }));
  const all = build(messages, [...operations, ...many], [openForm(1, START_ITEMS, [ROLE_A])]);
  assert.equal(all.length, list.length + 14);
  assert.equal(all[0].id, ROLE_A);
  assert.equal(all[1].id, C_PLUS(23), "newest first within a status");
  assert.ok(all.some((item) => item.id === C_PLUS(1) && item.status === "submitted"), "a submitted one is not pushed out");
  assert.equal(careerApplicationCounts(all).submitted, 1);
  assert.deepEqual(careerApplicationRoleIds({ now: NOW, messages, operations, openForms: [] }).sort(),
    [ROLE_A, ROLE_B, ROLE_C, C_PLUS(1), C_PLUS(2)].sort(), "names are read only inside the 7-day window");
});

test("the percentage never goes down across one application's snapshots", () => {
  // Start form, login, preparation, review, a question found while submitting, a retry, a mail code, submitted.
  const steps: { messages: ApplicationMessageRow[]; operations: ApplicationOperationRow[]; open?: ApplicationOpenForm[] }[] = [];
  const messages: ApplicationMessageRow[] = [];
  const operations: ApplicationOperationRow[] = [];
  const snap = (open?: ApplicationOpenForm[]) => steps.push({ messages: [...messages], operations: operations.map((row) => ({ ...row })), open });
  // Harper's turn runs from minute 15 to 30, reading each receipt and asking or retrying.
  const setSession = (status: string, extra: Partial<ApplicationOperationRow> = {}) => {
    const index = operations.findIndex((row) => row.id === SESSION);
    const row = session(SESSION, status, extra);
    if (index < 0) operations.push(row); else operations[index] = row;
  };
  const finish = (row: ApplicationOperationRow, updated: number, extra: Partial<ApplicationOperationRow>) =>
    Object.assign(row, { status: "completed", updatedAt: at(updated), needsUser: false, submitted: "no", verificationCode: "none", ...extra });

  messages.push(form(1, 0)); snap([openForm(1, START_ITEMS)]);
  messages.push(answer(1, 2, { submitScope: "review", saveLogin: true })); snap();
  setSession("running"); const login = run("prepare", "running", 3, 3); operations.push(login); snap();
  finish(login, 5, { needsUser: true }); setSession("human"); snap();
  setSession("idle", { requestedAction: "resume" }); snap();
  setSession("running"); const prepare = run("prepare", "running", 8, 8); operations.push(prepare); snap();
  finish(prepare, 10, {}); setSession("idle"); snap();
  messages.push(form(2, 11)); snap([openForm(2, REVIEW_ITEMS)]);
  messages.push(answer(2, 13, { actionId: "later" })); snap(); // changes requested
  messages.push({ ...form(2, 14), revision: 2 }); snap([{ ...openForm(2, REVIEW_ITEMS), revision: 2 }]);
  messages.push(answer(2, 15, { revision: 2 })); snap();
  setSession("running"); const first = run("execute", "running", 16, 16); operations.push(first); snap();
  finish(first, 18, { submitted: "no" }); setSession("idle"); snap();
  messages.push(form(3, 19)); snap([openForm(3, REVIEW_ITEMS)]);
  messages.push(answer(3, 20)); snap();
  const second = run("execute", "running", 21, 21); operations.push(second); snap();
  finish(second, 23, { submitted: "no" }); snap();
  const third = run("execute", "running", 24, 24); operations.push(third); snap();
  finish(third, 26, { submitted: "no", verificationCode: "email" }); snap();
  const fourth = run("execute", "running", 27, 27); operations.push(fourth); snap();
  finish(fourth, 29, { submitted: "yes" }); snap();

  const list = steps.map((item) => only(build(item.messages, item.operations, item.open ?? [], { turnStartedAt: at(15) })));
  const percents = list.map(careerApplicationPercent);
  for (let index = 1; index < percents.length; index += 1)
    assert.ok(percents[index] >= percents[index - 1], `snapshot ${index}: ${percents[index - 1]} -> ${percents[index]} (${states(list[index])})`);
  assert.equal(percents.at(-1), 100);
  const finalSubSteps = list.at(-1)!.steps[2].subSteps?.map((item) => `${item.key}:${item.state}`);
  assert.deepEqual(finalSubSteps, ["new_question:done", "retry:done", "verification_code:done"]);
  assert.deepEqual(list.at(-1)!.steps[0].subSteps?.map((item) => `${item.key}:${item.state}`), ["login:done"]);
  assert.ok(list.every((item) => item.status !== "failed"), list.map((item) => item.status).join(","));
});

test("records tie to an application through the browser, an opportunity, or an ended role", () => {
  // A run that names no role belongs to the roles its browser was opened for.
  const inherited = only(build([], [session(SESSION, "running", { roleRefs: [ROLE_B] }), run("prepare", "running", 5, 5, { roleRefs: [] })]));
  assert.equal(inherited.id, ROLE_B);

  // A mail application: the send names the opportunity that the reviewed form ties to the role.
  const mailForm = form(4, 0, [], { relatedRefs: [{ type: "role", id: ROLE_A }, { type: "opportunity", id: OPPORTUNITY }] });
  const sent = only(build([mailForm, answer(4, 3)], [{ id: "00000000-0000-4000-8000-0000000000e1", kind: "email_send", status: "succeeded",
    createdAt: at(4), updatedAt: at(5), opportunityId: OPPORTUNITY }]));
  assert.equal(sent.status, "submitted");
  assert.equal(states(sent), "fill:done confirm:done submit:done");
  const sending = only(build([mailForm, answer(4, 3)], [{ id: "00000000-0000-4000-8000-0000000000e1", kind: "email_send", status: "dispatching",
    createdAt: at(4), updatedAt: at(4), opportunityId: OPPORTUNITY }]));
  assert.equal(sending.status, "running");

  // The posting check opens no browser for a role that already ended in Harper.
  const closed = only(build([form(1, 0), answer(1, 2, { submitScope: "submit" })], [], [], { roles: [{ ...roles[0], ended: true }] }));
  assert.equal(closed.status, "closed");
  assert.deepEqual(closed.failure, { reason: "closed" });
  assert.equal(closed.steps[0].state, "failed");
  // An ended role still waiting for the person's answer is not closed yet.
  assert.equal(only(build([form(1, 0)], [], [openForm(1, START_ITEMS)], { roles: [{ ...roles[0], ended: true }] })).status, "needs_you");

  // Suggestions, hidden forms and itemwise answers are not applications or answers.
  assert.deepEqual(build([form(5, 0, [ROLE_A], { kind: "suggestion" }), form(6, 0, [ROLE_B], { hidden: true })], []), []);
  const itemwise = only(build([form(1, 0), answer(1, 2, { itemId: "salary" })], [], [openForm(1, START_ITEMS)]));
  assert.equal(itemwise.steps[1].state, "current");
});
