import assert from "node:assert/strict";
import test from "node:test";
import {
  addTalentGtmDateDays,
  agentSourcingAccounts,
  buildTalentGtmReportFromRows,
  classifyTalentGtmChannel,
  type TalentGtmReport,
} from "@/lib/growthTalentGtmReport";

test("uses same-weekday date arithmetic across month boundaries", () => {
  assert.equal(addTalentGtmDateDays("2026-09-03", -7), "2026-08-27");
});

test("classifies broad GTM channels without losing legacy content sources", () => {
  assert.equal(classifyTalentGtmChannel({ source: "official_jobs" }), "jobs");
  assert.equal(
    classifyTalentGtmChannel({
      source: "official_jobs",
      utmSource: "linkedin",
    }),
    "linkedin"
  );
  assert.equal(
    classifyTalentGtmChannel({
      source: "official_jobs",
      utmSource: "instagram",
    }),
    "instagram_content"
  );
  assert.equal(classifyTalentGtmChannel({ source: "Threads" }), "threads");
  assert.equal(
    classifyTalentGtmChannel({ source: "contents06" }),
    "instagram_content"
  );
  assert.equal(classifyTalentGtmChannel({ source: "seo" }), "seo");
  assert.equal(classifyTalentGtmChannel({ source: "career" }), "other");
});

/** Signups by row on the report's day (or another day of its 14). */
function signupRows(report: TalentGtmReport, date = report.date) {
  const rows: Record<string, number> = {};
  for (const signup of report.signups) {
    if (signup.date === date) rows[signup.row] = (rows[signup.row] ?? 0) + 1;
  }
  return rows;
}

function visitorRows(report: TalentGtmReport) {
  return Object.fromEntries(
    Object.entries(report.visitors).filter(([, count]) => count > 0)
  );
}

test("builds one-channel-per-metric daily report with job and UTM details", () => {
  const report = buildTalentGtmReportFromRows({
    targetDate: "2026-09-15",
    excludedEmails: ["@matchharper.com"],
    excludedUserIds: new Set<string>(),
    entryLogs: [
      {
        created_at: "2026-09-14T15:10:00.000Z",
        local_id: "threads-1",
        type: "new_visit:threads",
      },
      {
        created_at: "2026-09-14T16:10:00.000Z",
        local_id: "instagram-1",
        type: "new_visit:instagram",
      },
      {
        created_at: "2026-09-14T17:10:00.000Z",
        local_id: "job-1",
        type: "new_visit:official_jobs",
      },
      {
        created_at: "2026-09-14T18:10:00.000Z",
        local_id: "direct-1",
        type: "new_visit:career",
      },
      {
        created_at: "2026-09-07T15:10:00.000Z",
        local_id: "threads-prev",
        type: "new_visit:threads",
      },
    ],
    identityLogs: [
      {
        created_at: "2026-09-14T15:20:00.000Z",
        local_id: "threads-1",
        type: "login_email:threads@example.com:threads",
      },
      {
        created_at: "2026-09-14T17:20:00.000Z",
        local_id: "job-1",
        type: "login_email:job@example.com:official_jobs",
      },
      {
        created_at: "2026-09-07T15:20:00.000Z",
        local_id: "threads-prev",
        type: "login_email:prev@example.com:threads",
      },
    ],
    utmLogs: [
      {
        created_at: "2026-09-14T16:09:00.000Z",
        local_id: "instagram-1",
        type: "utm:utm_source=instagram&utm_medium=reels&utm_campaign=creator_collab&utm_content=contents06",
      },
    ],
    signupLogs: [
      {
        created_at: "2026-09-14T15:30:00.000Z",
        user_id: "user-threads",
      },
      {
        created_at: "2026-09-14T17:30:00.000Z",
        user_id: "user-job",
      },
      {
        created_at: "2026-09-07T15:30:00.000Z",
        user_id: "user-prev",
      },
    ],
    officialJobIntentEvents: [],
    talentUsers: [
      { email: "threads@example.com", user_id: "user-threads" },
      { email: "job@example.com", user_id: "user-job" },
      { email: "prev@example.com", user_id: "user-prev" },
    ],
    jobEventLogs: [
      {
        created_at: "2026-09-14T17:11:00.000Z",
        local_id: "job-1",
        type: "official_jobs:job_view:linkedin-role",
      },
      {
        created_at: "2026-09-14T17:15:00.000Z",
        local_id: "job-1",
        type: "official_jobs:talk_click:linkedin-role",
      },
    ],
    jobs: [
      {
        company_name: "Acme",
        is_published: true,
        role_title: "AI Engineer",
        slug: "linkedin-role",
      },
      {
        company_name: "Beta",
        is_published: true,
        role_title: "Product Engineer",
        slug: "web-role",
      },
    ],
  });

  assert.deepEqual(signupRows(report), { jobs: 1, threads: 1 });
  assert.deepEqual(signupRows(report, "2026-09-08"), { threads: 1 });
  assert.deepEqual(visitorRows(report), {
    instagram_content: 1,
    jobs: 1,
    threads: 1,
    unknown: 1,
  });
  assert.equal(report.jobRows.length, 2);
  assert.deepEqual(report.jobRows[0], {
    companyName: "Acme",
    isPublished: true,
    roleTitle: "AI Engineer",
    signups: 1,
    slug: "linkedin-role",
    uniqueUsers: 1,
  });
});

test("keeps the signups of the 14 days ending on the report's day, one per person and day", () => {
  const signupLogs = [
    { created_at: "2026-09-15T14:59:00.000Z", user_id: "last" },
    { created_at: "2026-09-15T01:00:00.000Z", user_id: "twice" },
    { created_at: "2026-09-15T02:00:00.000Z", user_id: "twice" },
    { created_at: "2026-09-01T15:00:00.000Z", user_id: "first" },
    { created_at: "2026-09-01T14:59:59.000Z", user_id: "before" },
  ];
  const report = buildTalentGtmReportFromRows({
    targetDate: "2026-09-15",
    excludedEmails: [],
    excludedUserIds: new Set<string>(),
    entryLogs: [],
    identityLogs: [],
    utmLogs: [],
    signupLogs,
    officialJobIntentEvents: [],
    talentUsers: [...new Set(signupLogs.map((row) => row.user_id))].map(
      (user_id) => ({ email: `${user_id}@example.com`, user_id })
    ),
    jobEventLogs: [],
    jobs: [],
  });
  assert.deepEqual(
    report.signups.map((row) => [row.date, row.userId]).sort(),
    [
      ["2026-09-02", "first"],
      ["2026-09-15", "last"],
      ["2026-09-15", "twice"],
    ]
  );
});

// Shaun 12/15: the browser's sign-in record often comes after the server's signup record.
test("reads the sign-in record written up to 10 minutes after the signup, and nothing the browser did later", () => {
  const build = (signInAt: string, later: string | null = null) =>
    buildTalentGtmReportFromRows({
      targetDate: "2026-09-15",
      excludedEmails: [],
      excludedUserIds: new Set<string>(),
      entryLogs: [],
      identityLogs: [
        {
          created_at: signInAt,
          local_id: "late",
          type: "login_email:late@example.com:official_jobs",
        },
      ],
      officialJobEvents: [
        {
          anonymous_id: "late",
          created_at: "2026-09-15T00:55:00Z",
          path: "/jobs/a",
          referrer: later ? null : "https://www.linkedin.com/",
        },
        ...(later
          ? [
              {
                anonymous_id: "late",
                created_at: later,
                path: "/jobs/b",
                referrer: "https://www.linkedin.com/",
              },
            ]
          : []),
      ],
      utmLogs: [],
      signupLogs: [{ created_at: "2026-09-15T01:00:00Z", user_id: "late" }],
      officialJobIntentEvents: [],
      talentUsers: [{ email: "late@example.com", user_id: "late" }],
      jobEventLogs: [],
      jobs: [],
    });
  assert.deepEqual(signupRows(build("2026-09-15T01:00:37Z")), { linkedin: 1 });
  assert.deepEqual(signupRows(build("2026-09-15T01:10:00Z")), { linkedin: 1 });
  assert.deepEqual(signupRows(build("2026-09-15T01:10:01Z")), { unknown: 1 });
  // A LinkedIn visit after the signup does not change where the signup came from.
  assert.deepEqual(
    signupRows(build("2026-09-15T01:05:00Z", "2026-09-15T01:02:00Z")),
    { jobs: 1 }
  );
});

test("uses an attached UTM source when the entry row still says career", () => {
  const report = buildTalentGtmReportFromRows({
    targetDate: "2026-09-15",
    excludedEmails: [],
    excludedUserIds: new Set<string>(),
    entryLogs: [
      {
        created_at: "2026-09-14T15:10:00.000Z",
        local_id: "linkedin-local-id",
        type: "new_visit:career",
      },
    ],
    identityLogs: [
      {
        created_at: "2026-09-14T15:20:00.000Z",
        local_id: "linkedin-local-id",
        type: "login_email:linkedin@example.com:career",
      },
    ],
    utmLogs: [
      {
        created_at: "2026-09-14T15:09:00.000Z",
        local_id: "linkedin-local-id",
        type: "utm:utm_source=linkedin&utm_medium=social",
      },
    ],
    signupLogs: [
      { created_at: "2026-09-14T15:30:00.000Z", user_id: "linkedin" },
    ],
    officialJobIntentEvents: [],
    talentUsers: [{ email: "linkedin@example.com", user_id: "linkedin" }],
    jobEventLogs: [],
    jobs: [],
  });

  assert.deepEqual(signupRows(report), { linkedin: 1 });
  assert.deepEqual(visitorRows(report), { linkedin: 1 });
});

test("attributes Jobs arrivals and conversions to recorded sources across all comparison days", () => {
  type Input = Parameters<typeof buildTalentGtmReportFromRows>[0];
  const input: Input = {
    targetDate: "2026-09-15",
    excludedEmails: [],
    excludedUserIds: new Set(),
    entryLogs: [],
    identityLogs: [],
    utmLogs: [],
    signupLogs: [],
    officialJobIntentEvents: [],
    officialJobEvents: [],
    talentUsers: [],
    jobEventLogs: [],
    jobs: [
      {
        company_name: "Example",
        is_published: true,
        role_title: "Engineer",
        slug: "engineer",
      },
    ],
  };
  const cases = [
    {
      name: "linkedin-web",
      path: "/jobs/engineer",
      referrer: "https://www.linkedin.com/",
      channel: "linkedin",
    },
    {
      name: "linkedin-app",
      path: "/jobs/engineer",
      referrer: "android-app://com.linkedin.android/",
      channel: "linkedin",
    },
    {
      name: "linkedin-utm",
      path: "/jobs/engineer?utm_source=linkedin",
      referrer: null,
      channel: "linkedin",
    },
    { name: "direct", path: "/jobs/engineer", referrer: null, channel: "jobs" },
    {
      name: "internal",
      path: "/jobs/engineer",
      referrer: "https://matchharper.com/jobs",
      channel: "jobs",
    },
    {
      name: "search",
      path: "/jobs/engineer",
      referrer: "https://www.google.com/",
      channel: "seo",
    },
    {
      name: "utm-wins",
      path: "/jobs/engineer?utm_source=instagram&utm_content=contents99",
      referrer: "https://www.linkedin.com/",
      channel: "instagram_content",
    },
    {
      name: "legacy-source",
      path: "/jobs/engineer?source=threads",
      referrer: null,
      channel: "threads",
    },
    {
      name: "other-campaign",
      path: "/jobs/engineer?utm_source=newsletter",
      referrer: null,
      channel: "other",
    },
  ];
  for (const date of ["2026-09-15", "2026-09-14", "2026-09-08"]) {
    for (const item of cases) {
      const id = `${date}-${item.name}`;
      input.entryLogs.push({
        created_at: `${date}T00:00:00Z`,
        local_id: id,
        type: "new_visit:official_jobs",
      });
      input.officialJobEvents!.push(
        {
          anonymous_id: id,
          created_at: `${date}T00:00:01Z`,
          path: item.path,
          referrer: item.referrer,
        },
        {
          anonymous_id: id,
          created_at: `${date}T00:20:00Z`,
          path: "/jobs/engineer",
          referrer: "https://matchharper.com/jobs",
        },
        {
          anonymous_id: id,
          created_at: `${date}T00:40:00Z`,
          path: "/career?source=official_jobs",
          referrer: "https://matchharper.com/jobs/engineer",
        }
      );
      input.identityLogs.push({
        created_at: `${date}T00:40:01Z`,
        local_id: id,
        type: `login_email:${id}@example.com:official_jobs`,
      });
      input.utmLogs.push({
        created_at: `${date}T00:40:00Z`,
        local_id: id,
        type: "utm:utm_source=official_jobs",
      });
      input.signupLogs.push({ created_at: `${date}T00:41:00Z`, user_id: id });
      input.talentUsers.push({ email: `${id}@example.com`, user_id: id });
      input.jobEventLogs.push({
        created_at: `${date}T00:00:01Z`,
        local_id: id,
        type: "official_jobs:job_view:engineer",
      });
    }
  }
  const report = buildTalentGtmReportFromRows(input);
  const expected: Record<string, number> = {};
  for (const item of cases) {
    expected[item.channel] = (expected[item.channel] ?? 0) + 1;
  }
  assert.deepEqual(visitorRows(report), expected);
  for (const date of ["2026-09-15", "2026-09-14", "2026-09-08"]) {
    assert.deepEqual(signupRows(report, date), expected, date);
  }
  assert.equal(
    report.signups.find((row) => row.row === "other")?.source,
    "newsletter"
  );
  assert.equal(report.jobRows[0]?.uniqueUsers, cases.length);
  assert.equal(report.jobRows[0]?.signups, cases.length);
});

test("does not carry a LinkedIn visit into a later direct Jobs session or an earlier conversion", () => {
  const report = buildTalentGtmReportFromRows({
    targetDate: "2026-09-15",
    excludedEmails: [],
    excludedUserIds: new Set(),
    entryLogs: [
      {
        created_at: "2026-09-15T02:00:00Z",
        local_id: "returning",
        type: "new_session:official_jobs",
      },
    ],
    identityLogs: [
      {
        created_at: "2026-09-15T02:02:00Z",
        local_id: "returning",
        type: "login_email:returning@example.com:official_jobs",
      },
    ],
    officialJobEvents: [
      {
        anonymous_id: "returning",
        created_at: "2026-09-15T00:00:00Z",
        path: "/jobs/a",
        referrer: "https://www.linkedin.com",
      },
      {
        anonymous_id: "returning",
        created_at: "2026-09-15T02:00:01Z",
        path: "/jobs/b",
        referrer: null,
      },
      {
        anonymous_id: "returning",
        created_at: "2026-09-15T02:10:00Z",
        path: "/jobs/c",
        referrer: "https://www.linkedin.com",
      },
    ],
    utmLogs: [],
    signupLogs: [{ created_at: "2026-09-15T02:03:00Z", user_id: "returning" }],
    officialJobIntentEvents: [],
    jobEventLogs: [],
    jobs: [],
    talentUsers: [{ email: "returning@example.com", user_id: "returning" }],
  });
  assert.deepEqual(signupRows(report), { jobs: 1 });
  assert.deepEqual(visitorRows(report), { jobs: 1 });
});

test("does not replace a Jobs acquisition with the Google OAuth referrer", () => {
  const report = buildTalentGtmReportFromRows({
    targetDate: "2026-09-15",
    excludedEmails: [],
    excludedUserIds: new Set(),
    entryLogs: [
      {
        created_at: "2026-09-15T00:00:00Z",
        local_id: "oauth-return",
        type: "new_visit:official_jobs",
      },
    ],
    identityLogs: [
      {
        created_at: "2026-09-15T00:01:00Z",
        local_id: "oauth-return",
        type: "login_email:oauth@example.com:official_jobs",
      },
      {
        created_at: "2026-09-15T00:03:01Z",
        local_id: "oauth-return",
        type: "login_email:oauth@example.com:official_jobs",
      },
    ],
    officialJobEvents: [
      {
        anonymous_id: "oauth-return",
        created_at: "2026-09-15T00:00:01Z",
        path: "/jobs/engineer",
        referrer: "https://www.linkedin.com/feed/",
      },
      {
        anonymous_id: "oauth-return",
        created_at: "2026-09-15T00:03:00Z",
        path: "/jobs/engineer",
        referrer: "https://accounts.google.com/o/oauth2/v2/auth",
      },
    ],
    utmLogs: [],
    signupLogs: [
      { created_at: "2026-09-15T00:02:00Z", user_id: "oauth-user" },
    ],
    officialJobIntentEvents: [],
    jobEventLogs: [],
    jobs: [],
    talentUsers: [{ email: "oauth@example.com", user_id: "oauth-user" }],
  });

  assert.deepEqual(signupRows(report), { linkedin: 1 });
  assert.deepEqual(visitorRows(report), { linkedin: 1 });
});

test("에이전트 소싱: #5 mail arrivals and signups leave 출처 모름", () => {
  assert.equal(
    classifyTalentGtmChannel({ source: "career", utmSource: "harper_gtm" }),
    "agent_sourcing"
  );
  const report = buildTalentGtmReportFromRows({
    targetDate: "2026-09-15",
    excludedEmails: [],
    excludedUserIds: new Set<string>(),
    entryLogs: [
      {
        created_at: "2026-09-14T15:10:00.000Z",
        local_id: "mail-local-id",
        type: "new_visit:career",
      },
    ],
    // The signup record comes before the login record (seen 11/19), so only the mail link tells where it came from.
    identityLogs: [
      {
        created_at: "2026-09-14T15:30:05.000Z",
        local_id: "mail-local-id",
        type: "login_email:mail@example.com:career",
      },
    ],
    utmLogs: [
      {
        created_at: "2026-09-14T15:09:00.000Z",
        local_id: "mail-local-id",
        type: "utm:utm_source=harper_gtm&utm_medium=email&utm_campaign=agent",
      },
    ],
    signupLogs: [
      { created_at: "2026-09-14T15:30:00.000Z", user_id: "mail" },
      { created_at: "2026-09-14T15:40:00.000Z", user_id: "direct" },
    ],
    agentSourcingAccounts: [
      { mailSentAt: "2026-09-14T15:00:00.000Z", userId: "mail" },
    ],
    officialJobIntentEvents: [],
    talentUsers: [
      { email: "mail@example.com", user_id: "mail" },
      { email: "direct@example.com", user_id: "direct" },
    ],
    jobEventLogs: [],
    jobs: [],
  });

  assert.deepEqual(signupRows(report), { agent_sourcing: 1, unknown: 1 });
  assert.deepEqual(visitorRows(report), { agent_sourcing: 1 });
});

// Shaun 11/22 (/ops와 같게): 에이전트 소싱 is the set /ops #5 counts as 가입, made after its mail went out.
const MAIL = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("에이전트 소싱 accounts: /ops #5's 가입 (link signup or claim, follow-up too), never a test person or a job-page request", () => {
  const accounts = agentSourcingAccounts({
    mails: [
      { agent_person_id: "p1", claimed_talent_id: "a", created_at: "2026-11-20T01:00:00.000Z", id: MAIL(1) },
      { agent_person_id: "p2", claimed_talent_id: "b", created_at: "2026-11-20T01:05:00.000Z", id: MAIL(2) },
      { agent_person_id: "p3", claimed_talent_id: "t", created_at: "2026-11-20T01:10:00.000Z", id: MAIL(3) },
      { agent_person_id: "p4", claimed_talent_id: null, created_at: "2026-11-13T01:00:00.000Z", id: MAIL(4) },
      { agent_person_id: "p4", claimed_talent_id: "f", created_at: "2026-11-20T01:15:00.000Z", id: MAIL(5) },
      // A job-page request's mail: someone who came to /jobs and asked, not agent sourcing.
      { agent_person_id: "p5", claimed_talent_id: "r", created_at: "2026-11-20T01:20:00.000Z", id: MAIL(6) },
    ],
    people: [
      { followup_mail_id: null, id: "p1", is_test: false, mail_id: MAIL(1) },
      { followup_mail_id: null, id: "p2", is_test: false, mail_id: MAIL(2) },
      { followup_mail_id: null, id: "p3", is_test: true, mail_id: MAIL(3) },
      { followup_mail_id: MAIL(5), id: "p4", is_test: false, mail_id: MAIL(4) },
      { followup_mail_id: null, id: "p5", is_test: false, mail_id: MAIL(6), method: "request" },
    ],
    linkSignupLogs: [
      { created_at: "2026-11-20T02:00:01.000Z", landingPath: `/career?utm_source=harper_gtm&gtm=${MAIL(1)}`, user_id: "a" },
      // A second account from the same link: /ops #5 counts the mail's first signup only.
      { created_at: "2026-11-20T03:00:00.000Z", landingPath: `/career?gtm=${MAIL(1)}`, user_id: "a2" },
      { created_at: "2026-11-20T02:10:00.000Z", landingPath: `/career?gtm=${MAIL(3).toUpperCase()}`, user_id: "t" },
      // Not a #5 person's mail (another play's link).
      { created_at: "2026-11-20T02:20:00.000Z", landingPath: `/career?gtm=${MAIL(9)}`, user_id: "x" },
    ],
  });

  assert.deepEqual(
    accounts.map((account) => [account.userId, account.mailSentAt]).sort(),
    [
      ["a", "2026-11-20T01:00:00.000Z"],
      ["a", "2026-11-20T01:00:00.000Z"],
      ["b", "2026-11-20T01:05:00.000Z"],
      ["f", "2026-11-20T01:15:00.000Z"],
    ]
  );
});

test("에이전트 소싱 signups: login seconds after the account, a later claim; not an older account or a test person", () => {
  const mails = [
    { agent_person_id: "p1", claimed_talent_id: "plus22", created_at: "2026-11-20T01:00:00.000Z", id: MAIL(1) },
    { agent_person_id: "p2", claimed_talent_id: "claimed", created_at: "2026-11-20T01:00:00.000Z", id: MAIL(2) },
    { agent_person_id: "p3", claimed_talent_id: "older", created_at: "2026-11-20T01:00:00.000Z", id: MAIL(3) },
    { agent_person_id: "p4", claimed_talent_id: "tester", created_at: "2026-11-20T01:00:00.000Z", id: MAIL(4) },
  ];
  const people = mails.map((mail) => ({
    followup_mail_id: null,
    id: String(mail.agent_person_id),
    is_test: mail.agent_person_id === "p4",
    mail_id: mail.id,
  }));
  const agentSourcing = agentSourcingAccounts({
    linkSignupLogs: [
      // The signup log follows the account by a second; its login record comes 22 s after the account.
      { created_at: "2026-11-20T02:00:01.000Z", landingPath: `/career?gtm=${MAIL(1)}`, user_id: "plus22" },
      { created_at: "2026-11-20T04:00:01.000Z", landingPath: `/career?gtm=${MAIL(4)}`, user_id: "tester" },
    ],
    mails,
    people,
  });
  const harperGtmUtm = (localId: string, at: string) => ({
    created_at: at,
    local_id: localId,
    type: "utm:utm_source=harper_gtm&utm_medium=email&utm_campaign=agent",
  });
  // The /ops/metrics chart's input: each signup at its account's creation (attributeTalentSignups).
  const report = buildTalentGtmReportFromRows({
    targetDate: "2026-11-20",
    excludedEmails: [],
    excludedUserIds: new Set<string>(),
    entryLogs: [],
    identityLogs: [
      { created_at: "2026-11-20T02:00:22.000Z", local_id: "plus22-local", type: "login_email:a@example.com:career" },
      // Made an account at 03:00 and claimed the mail 2 minutes later; the login record names no source.
      { created_at: "2026-11-20T03:02:00.000Z", local_id: "claimed-local", type: "login_email:b@example.com:career" },
      // A LinkedIn signup the day before the mail; it claimed the mail later.
      { created_at: "2026-11-19T00:59:58.000Z", local_id: "older-local", type: "login_email:c@example.com:linkedin" },
      { created_at: "2026-11-20T03:59:55.000Z", local_id: "tester-local", type: "login_email:d@example.com:career" },
    ],
    utmLogs: [
      harperGtmUtm("plus22-local", "2026-11-20T01:59:00.000Z"),
      harperGtmUtm("tester-local", "2026-11-20T03:59:00.000Z"),
    ],
    signupLogs: [
      { created_at: "2026-11-20T02:00:00.000Z", user_id: "plus22" },
      { created_at: "2026-11-20T03:00:00.000Z", user_id: "claimed" },
      { created_at: "2026-11-19T01:00:00.000Z", user_id: "older" },
      { created_at: "2026-11-20T04:00:00.000Z", user_id: "tester" },
    ],
    agentSourcingAccounts: agentSourcing,
    officialJobIntentEvents: [],
    talentUsers: [
      { created_at: "2026-11-20T02:00:00.000Z", email: "a@example.com", user_id: "plus22" },
      { created_at: "2026-11-20T03:00:00.000Z", email: "b@example.com", user_id: "claimed" },
      { created_at: "2026-11-19T01:00:00.000Z", email: "c@example.com", user_id: "older" },
      { created_at: "2026-11-20T04:00:00.000Z", email: "d@example.com", user_id: "tester" },
    ],
    jobEventLogs: [],
    jobs: [],
  });
  // The test person's harper_gtm link is not /ops #5's 가입, so nothing says where they came from.
  assert.deepEqual(signupRows(report), { agent_sourcing: 2, unknown: 1 });
  assert.deepEqual(signupRows(report, "2026-11-19"), { linkedin: 1 });
});
