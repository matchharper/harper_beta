/**
 * #5 A/B tests (Shaun 12/9): which arm a person's mail takes and when each test runs. Pure: the send, the report and
 * the tests share it.
 *
 * - A person's arm is a fixed hash of their row id and the test's key, so a mail rendered twice (a send asked again,
 *   a follow-up) takes the same arm, and the arms of two tests do not line up with each other.
 * - A test assigns arms only while it runs ([from, from + days) in Korea time); before and after, every mail takes the
 *   test's `fallback` arm (what goes out until the result is decided). The arm a mail took is kept on its "sent" line
 *   (gtm_agent_people.events[].ab), and the report reads only those: a mail sent before the deploy has none.
 * - The report goes to #gtm-talent with Shaun tagged on `reportOn` (the daily report's cron, 09:00 KST), once
 *   (agent/experimentReport.server.ts), with every mail of the test at least MATURE_HOURS old.
 */
import { isCustomerRolePerson } from "./customerRoles";
import { storedOffer } from "./channels";
import type { AgentMethod } from "./types";

export type AgentExperiment = {
  /** Kept on the mails (events[].ab) and the report's log row. */
  key: string;
  /** What Slack calls it. */
  title: string;
  /** First Korea-time day it assigns arms, and for how many days. */
  from: string;
  days: number;
  /** Arms and their shares (they add up to 1), in order. */
  arms: ReadonlyArray<{ arm: string; share: number; label: string }>;
  /** The arm every mail takes outside the test's days. */
  fallback: string;
  /** Korea-time day the result is posted. */
  reportOn: string;
};

/**
 * 첫 메일 문구 A/B (Shaun 12/9: "50:50으로 2주"): A is Chris's copy as it is; B says what Harper does (matches people
 * with teams; joining keeps roles coming and Harper applies for them) in two lines (render.ts COPY_B). Only the
 * posting mail of an external posting (no customer Role, no job-page request, no coaching or general mail).
 *
 * Ended early (Shaun 12/14: "A 안대로 진행하자"): first mails stopped after 12/12 (the spam stop), and in those three
 * days A led on both page visits (15.1% vs 9.2% in 24h) and replies (6.1% vs 2.8% in 48h). So the test covers 12/10-12/12
 * only, every later mail takes A, and its report posts the day after the bundle's deploy.
 */
export const FIRST_MAIL_COPY_TEST: AgentExperiment = {
  key: "first_mail_copy_v1",
  title: "첫 메일 문구 A/B",
  from: "2026-12-10",
  days: 3,
  arms: [
    { arm: "a", share: 0.5, label: "A · 지금 문구" },
    { arm: "b", share: 0.5, label: "B · 하는 일을 말하는 문구" },
  ],
  fallback: "a",
  reportOn: "2026-12-18",
};

/**
 * 보내는 시간 (Shaun 12/9: "현재 주어진 정보만을 기준으로 최적의 시간을 설정 … 2주 뒤 판단"): a recipient outside Korea
 * whose time zone is known gets the first mail in their own morning (primary, 80%) or late afternoon (comparison,
 * 20%), on their own weekdays (agent/sendZones.ts). Korea and the unknown keep their windows.
 */
export const SEND_TIME_TEST: AgentExperiment = {
  key: "send_time_v1",
  title: "현지 시간 발송",
  from: "2026-12-10",
  days: 14,
  arms: [
    { arm: "primary", share: 0.8, label: "현지 오전 8~11시" },
    { arm: "comparison", share: 0.2, label: "현지 오후 3~7시" },
  ],
  fallback: "primary",
  reportOn: "2026-12-28",
};

/**
 * 공고 목록 A/B (Shaun 12/9, after the copy test so the two do not mix): A lists the 2-3 postings alike; B shows the
 * first one with its why and the others on one line each (render.ts). The same postings either way.
 *
 * Cancelled before it ran (Shaun 12/14: "굳이 할 필요가 없을듯"): the restart rotates the first mail's sentences and
 * HTML style (F), which would mix with it. It assigns no arms (0 days) and is out of AGENT_EXPERIMENTS, so no report
 * posts: every mail lists its postings alike (A).
 */
export const POSTING_FORM_TEST: AgentExperiment = {
  key: "posting_form_v1",
  title: "공고 목록 A/B",
  from: "2026-12-24",
  days: 0,
  arms: [
    { arm: "a", share: 0.5, label: "A · 공고를 똑같이 나열" },
    { arm: "b", share: 0.5, label: "B · 대표 공고 하나 + 나머지 한 줄" },
  ],
  fallback: "a",
  reportOn: "2027-01-11",
};

export const AGENT_EXPERIMENTS: readonly AgentExperiment[] = [FIRST_MAIL_COPY_TEST, SEND_TIME_TEST];

/** The report counts what happened within this many hours of each mail, so the last mails count like the first. */
export const MATURE_HOURS = 72;

const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

/** The test's days as moments: [start, end). */
export function experimentSpan(test: Pick<AgentExperiment, "from" | "days">): { start: Date; end: Date } {
  const start = new Date(Date.parse(`${test.from}T00:00:00Z`) - KST_OFFSET_MS);
  return { start, end: new Date(start.getTime() + test.days * DAY_MS) };
}

/** Whether the test assigns arms at this moment. */
export function experimentRunning(test: Pick<AgentExperiment, "from" | "days">, at: Date): boolean {
  const { start, end } = experimentSpan(test);
  return at.getTime() >= start.getTime() && at.getTime() < end.getTime();
}

/** FNV-1a (32 bits) of the text as a number in [0, 1): the same on every machine. */
export function stableUnit(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash / 0x1_0000_0000;
}

/** The person's arm by the hash alone (whether or not the test runs). */
export function hashedArm(test: Pick<AgentExperiment, "key" | "arms">, personId: string): string {
  const unit = stableUnit(`${test.key}:${personId}`);
  let edge = 0;
  for (const { arm, share } of test.arms) {
    edge += share;
    if (unit < edge) return arm;
  }
  return test.arms[test.arms.length - 1].arm;
}

/**
 * The arm a mail takes now: the hashed arm while the test runs (`assigned`: kept on the mail), the fallback otherwise
 * (`assigned` false: nothing to keep).
 */
export function armAt(test: AgentExperiment, personId: string, at: Date): { arm: string; assigned: boolean } {
  return experimentRunning(test, at) ? { arm: hashedArm(test, personId), assigned: true } : { arm: test.fallback, assigned: false };
}

/** Whether the posting-mail copy and form tests apply to this mail: an external posting's first mail. */
export function postingMailTested(person: { method: AgentMethod; messageKind: string | null; searchGroup?: string | null }): boolean {
  return person.method !== "request" && storedOffer(person.messageKind) === "posting" && !isCustomerRolePerson(person);
}

export type AgentCopyArm = "a" | "b";
export type AgentFormArm = "a" | "b";

/** The posting mail's copy and form at `at`, and the arms to keep on its "sent" line. */
export function postingMailArms(person: { id: string; method: AgentMethod; messageKind: string | null; searchGroup?: string | null }, at: Date): {
  copy: AgentCopyArm; form: AgentFormArm; kept: Record<string, string>;
} {
  if (!postingMailTested(person)) return { copy: "a", form: "a", kept: {} };
  const copy = armAt(FIRST_MAIL_COPY_TEST, person.id, at);
  const form = armAt(POSTING_FORM_TEST, person.id, at);
  return {
    copy: copy.arm === "b" ? "b" : "a",
    form: form.arm === "b" ? "b" : "a",
    kept: {
      ...(copy.assigned ? { [FIRST_MAIL_COPY_TEST.key]: copy.arm } : {}),
      ...(form.assigned ? { [POSTING_FORM_TEST.key]: form.arm } : {}),
    },
  };
}
