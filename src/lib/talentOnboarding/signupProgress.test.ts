import assert from "node:assert/strict";
import test from "node:test";
import { hasRecommendableMaterial, readRecommendableMaterial } from "./recommendableMaterial";
import {
  formatUnfinishedSignupFacts, isSignupUnfinished, normalizeOnboardingProgressStep, parseOnboardingProgress, saveOnboardingProgress,
} from "./signupProgress";

const FORM = "https://matchharper.com/career/onboarding";
const none = readRecommendableMaterial(null);

test("Harper recommends from what it could read: resume text, a read-in profile, or a few lines about their work", () => {
  assert.equal(hasRecommendableMaterial(none), false);
  // A link that was never read in, or whitespace, is nothing to search from.
  assert.equal(hasRecommendableMaterial(readRecommendableMaterial({ resume_links: ["https://linkedin.com/in/a"], bio: " ", resume_text: "" })), false);
  assert.equal(hasRecommendableMaterial(readRecommendableMaterial({ resume_text: "Backend engineer, 5 years" })), true);
  assert.equal(hasRecommendableMaterial(readRecommendableMaterial({ bio: "결제 서버를 5년 만들었어요" })), true);
  assert.equal(hasRecommendableMaterial(readRecommendableMaterial({ headline: "Backend Engineer at Daon" })), true);
  assert.equal(hasRecommendableMaterial(readRecommendableMaterial({}, 2)), true, "experience rows Harper saved count");
  assert.deepEqual(readRecommendableMaterial({ resume_links: [" https://linkedin.com/in/a ", ""] }).links, ["https://linkedin.com/in/a"]);
});

test("only the form's own steps and choices are kept", () => {
  assert.equal(normalizeOnboardingProgressStep("visibility"), "visibility");
  assert.equal(normalizeOnboardingProgressStep("profile_manual"), "profile_manual");
  assert.equal(normalizeOnboardingProgressStep("guide"), null);
  assert.deepEqual(parseOnboardingProgress({ step: "profile", engagementTypes: ["full_time", 3], profileVisibility: "dont_share" }),
    { step: "profile", engagementTypes: ["full_time", "3"], profileVisibility: null });
  assert.deepEqual(parseOnboardingProgress(null), { step: null, engagementTypes: [], profileVisibility: null });
});

test("an unfinished signup says where they stopped, what they chose after passing it, and what gets them recommendations", () => {
  const facts = formatUnfinishedSignupFacts({
    progress: { step: "profile", engagementTypes: ["full_time"], profileVisibility: "open_to_matches" },
    material: readRecommendableMaterial({ resume_links: ["https://linkedin.com/in/a"] }),
    formUrl: FORM,
  }).join("\n");
  assert.match(facts, /stopped at the last step, adding a LinkedIn profile or a resume/);
  assert.match(facts, /Kinds of work they chose: full_time\./);
  assert.match(facts, /applied when they submit the form: Harper may share their profile first/);
  assert.match(facts, /a LinkedIn profile link or a resume, sent as a reply to Harper's email or added on the signup form/);
  assert.match(facts, /a few lines about what they do are enough too/);
  assert.match(facts, /Links on their profile that Harper has not read: https:\/\/linkedin\.com\/in\/a\./);
  assert.match(facts, new RegExp(`opens where they stopped, with what they already chose: ${FORM}`));
});

test("a choice is named only once its step was passed, and an unknown step doesn't claim where the form opens", () => {
  const facts = formatUnfinishedSignupFacts({
    progress: { step: "engagement", engagementTypes: ["full_time"], profileVisibility: "exceptional_only" },
    material: none,
    formUrl: FORM,
  }).join("\n");
  assert.match(facts, /stopped at the step choosing the kinds of work/);
  assert.doesNotMatch(facts, /Kinds of work they chose|Profile sharing they chose/);
  const unknown = formatUnfinishedSignupFacts({ progress: null, material: none, formUrl: FORM }).join("\n");
  assert.match(unknown, /Where they stopped in the signup form is not recorded\./);
  assert.match(unknown, new RegExp(`The signup form: ${FORM}`));
  assert.doesNotMatch(unknown, /opens where they stopped/);
});

test("someone who went on without a resume is told a few lines are enough; material Harper read is named as enough", () => {
  const manual = formatUnfinishedSignupFacts({ progress: { step: "profile_manual", engagementTypes: [], profileVisibility: null }, material: none, formUrl: FORM }).join("\n");
  assert.match(manual, /went on without a LinkedIn profile or a resume, and stopped at the screen asking them to describe their work/);
  const read = formatUnfinishedSignupFacts({ progress: null, material: readRecommendableMaterial({ resume_text: "CV" }), formUrl: FORM }).join("\n");
  assert.match(read, /already holds a resume Harper read: enough for Harper to recommend from now\. Their signup finishes when they complete the form\./);
  assert.doesNotMatch(read, /What lets Harper recommend/);
});

type Call = { table: string; op: string; fields?: Record<string, unknown>; filters: Array<[string, unknown]> };
/** A minimal query builder: answers reads by table, records updates and their filters. */
function fakeAdmin(rows: Record<string, unknown>, failUpdate?: string) {
  const calls: Call[] = [];
  const admin = {
    from(table: string) {
      const call: Call = { table, op: "select", filters: [] };
      calls.push(call);
      const result = () => (call.op === "update"
        ? { error: failUpdate ? { message: failUpdate } : null }
        : { data: rows[table] ?? null, error: null });
      const chain: any = new Proxy({}, {
        get(_target, prop: string) {
          if (prop === "then") return (resolve: (value: unknown) => void) => resolve(result());
          if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve(result());
          if (prop === "update") return (fields: Record<string, unknown>) => { call.op = "update"; call.fields = fields; return chain; };
          if (prop === "eq") return (column: string, value: unknown) => { call.filters.push([column, value]); return chain; };
          return () => chain;
        },
      });
      return chain;
    },
  };
  return { admin: admin as never, calls };
}

test("progress goes into the progress record only, guarded by an unfinished signup, never into live settings", async () => {
  const ok = fakeAdmin({});
  assert.equal(await saveOnboardingProgress({ admin: ok.admin, userId: "u-1", step: "visibility", engagementTypes: ["full_time"], profileVisibility: "open_to_matches" }), true);
  const update = ok.calls.find((call) => call.op === "update")!;
  assert.deepEqual(Object.keys(update.fields!), ["onboarding_progress"]);
  assert.deepEqual(update.fields!.onboarding_progress, { step: "visibility", engagementTypes: ["full_time"], profileVisibility: "open_to_matches" });
  assert.deepEqual(update.filters, [["user_id", "u-1"], ["is_onboarding_done", false]]);
  const missing = fakeAdmin({}, "column onboarding_progress does not exist");
  assert.equal(await saveOnboardingProgress({ admin: missing.admin, userId: "u-1", step: "profile" }), false);
  assert.equal(missing.calls.filter((call) => call.op === "update").length, 1, "no fallback write to live settings");
});

test("an unfinished signup is one with no receipt whose latest conversation is still at the form", async () => {
  const fresh = fakeAdmin({ talent_setting: { is_onboarding_done: false }, talent_messages: null, talent_conversations: { stage: "profile" } });
  assert.equal(await isSignupUnfinished(fresh.admin, "u-1"), true);
  const noConversation = fakeAdmin({ talent_setting: { is_onboarding_done: false }, talent_messages: null, talent_conversations: null });
  assert.equal(await isSignupUnfinished(noConversation.admin, "u-1"), true);
  // Older accounts: not marked done, but they submitted a profile long ago and use Career.
  const submitted = fakeAdmin({ talent_setting: { is_onboarding_done: false }, talent_messages: { id: 9 }, talent_conversations: { stage: "profile" } });
  assert.equal(await isSignupUnfinished(submitted.admin, "u-1"), false);
  const chatting = fakeAdmin({ talent_setting: { is_onboarding_done: false }, talent_messages: null, talent_conversations: { stage: "chat" } });
  assert.equal(await isSignupUnfinished(chatting.admin, "u-1"), false);
  const done = fakeAdmin({ talent_setting: { is_onboarding_done: true }, talent_messages: null, talent_conversations: { stage: "profile" } });
  assert.equal(await isSignupUnfinished(done.admin, "u-1"), false);
});
