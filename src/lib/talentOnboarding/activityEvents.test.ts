import assert from "node:assert/strict";
import test from "node:test";
import {
  buildProfileVisibilityActivity,
  fetchRecentTalentActivitySummaries,
  fetchTalentActivityEvents,
  formatOpportunityFeedbackPromptContext,
  PROFILE_VISIBILITY_SIGNUP_DEFAULT_SOURCE,
} from "./activityEvents";

test("feedback context preserves source facts, every supplied event and formatted times", () => {
  const reason = "저번 주에 지원했어. 회사는 좋아하지만 이 공고는 이미 닫혔네.";
  const items = Array.from({ length: 10 }, (_, i) => ({ action: "negative" as const, createdAt: "2026-08-26T01:02:03.000Z", eventId: `event-${i}`, summary: reason, fitSummary: "Public role context", hasFeedbackReason: true }));
  const prompt = formatOpportunityFeedbackPromptContext(items);
  for (const item of items) assert.ok(prompt.includes(item.eventId));
  assert.ok(prompt.includes(reason));
  assert.ok(prompt.includes("2026-08-26 10:02"));
  assert.ok(prompt.includes("Asia/Seoul"));
  assert.ok(prompt.includes("Public role context"));
  assert.ok(!prompt.includes("2026-08-26T"));
  assert.ok(!prompt.includes("Operational feedback exception"));
});

test("feedback does not inject a semantic branch for selected reason keywords", () => {
  const item = { action: "positive" as const, createdAt: "2026-10-30T07:00:00Z", eventId: "same", summary: "이미 지원했던 회사/역할입니다." };
  const withLegacyCategory = formatOpportunityFeedbackPromptContext([{ ...item, operationalFeedbackKinds: ["already_applied"] }]);
  assert.equal(withLegacyCategory, formatOpportunityFeedbackPromptContext([item]));
  assert.equal(formatOpportunityFeedbackPromptContext([]), "");
});

test("a profile visibility that sign-up set by default reads as a default, not as the person's change", () => {
  const activity = buildProfileVisibilityActivity({
    requestedSource: PROFILE_VISIBILITY_SIGNUP_DEFAULT_SOURCE,
    from: "exceptional_only",
    to: "open_to_matches",
  });
  assert.deepEqual(activity, {
    source: "signup_default",
    summary: 'Profile visibility set to "open_to_matches" by default at sign-up (not chosen by the user).',
  });
  assert.doesNotMatch(activity.summary, /User changed/);
});

test("a later change in settings, or an earlier sign-up choice, still reads as the person's change", () => {
  assert.deepEqual(
    buildProfileVisibilityActivity({ requestedSource: "profile_settings", from: "open_to_matches", to: "exceptional_only" }),
    {
      source: "profile_settings",
      summary: 'User changed profile visibility from "open_to_matches" to "exceptional_only".',
    }
  );
  // A choice made on the sign-up form before, applied at sign-up: the person's, as before.
  assert.equal(
    buildProfileVisibilityActivity({ requestedSource: "onboarding", from: "exceptional_only", to: "open_to_matches" }).summary,
    'User changed profile visibility from "exceptional_only" to "open_to_matches".'
  );
  // Anything else (no source, an unknown one) is the settings screen, as before.
  assert.equal(buildProfileVisibilityActivity({ requestedSource: undefined, from: "a", to: "b" }).source, "profile_settings");
  assert.equal(buildProfileVisibilityActivity({ requestedSource: "Signup_Default ", from: "a", to: "b" }).source, "profile_settings");
});

/** An admin client whose every query answers `rows` for talent_activity_events and nothing for other tables. */
function activityAdmin(rows: Record<string, unknown>[]) {
  return {
    from(table: string) {
      const result = { data: table === "talent_activity_events" ? rows : [], error: null };
      const chain: unknown = new Proxy(
        {},
        {
          get: (_target, key) =>
            key === "then"
              ? (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
                  Promise.resolve(result).then(resolve, reject)
              : () => chain,
        }
      );
      return chain;
    },
  } as never;
}

test("Harper reads each profile visibility row as it was written: older rows as before, a sign-up default as one", async () => {
  const signupDefault = {
    id: "e2",
    talent_id: "user-1",
    created_at: "2026-12-10T09:40:00Z",
    event_type: "profile_visibility_changed",
    source: "signup_default",
    impact_level: "medium",
    summary: buildProfileVisibilityActivity({ requestedSource: "signup_default", from: "exceptional_only", to: "open_to_matches" }).summary,
  };
  // Written before 12/10: no sign-up default source, the old line.
  const older = {
    id: "e1",
    talent_id: "user-1",
    created_at: "2026-11-20T01:00:00Z",
    event_type: "profile_visibility_changed",
    source: "onboarding",
    impact_level: "medium",
    summary: 'User changed profile visibility from "exceptional_only" to "open_to_matches".',
  };
  const admin = activityAdmin([signupDefault, older]);

  // The prompt's recent activity.
  const recent = await fetchRecentTalentActivitySummaries({ admin, userId: "user-1" });
  assert.deepEqual(
    recent.items.map((item) => item.summary),
    [
      'Profile visibility set to "open_to_matches" by default at sign-up (not chosen by the user).',
      'User changed profile visibility from "exceptional_only" to "open_to_matches".',
    ]
  );
  // The activity files and the read tool.
  const events = await fetchTalentActivityEvents({ admin, userId: "user-1" });
  assert.deepEqual(
    events.map((event) => [event.source, event.summary]),
    [
      ["signup_default", signupDefault.summary],
      ["onboarding", older.summary],
    ]
  );
});
