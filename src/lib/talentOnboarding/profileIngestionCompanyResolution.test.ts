import assert from "node:assert/strict";
import test from "node:test";
import type { TalentExperienceCompanyResolutionInput } from "@/lib/talentOnboarding/companyResolution";
import { resolveExperienceCompaniesSafely } from "@/lib/talentOnboarding/profileIngestionCompanyResolution";
import { extractTalentProfileDraftFromSources } from "@/lib/talentOnboarding/profileIngestion";

function experience(): TalentExperienceCompanyResolutionInput {
  return {
    company_name: "Example",
    company_location: null,
    company_id: null,
    company_link: null,
    company_logo: null,
  };
}

type Row = Record<string, unknown>;

const storageBase = "https://zzojrniuppueizhnmqfd.supabase.co/storage/v1/object/public/company_logo";

// Answers the company_db reads and writes ingestion makes, and the logo bucket.
function companyDbAdmin(rows: Row[]) {
  const uploads: string[] = [];
  return {
    uploads,
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string) => {
          assert.equal(bucket, "company_logo");
          uploads.push(path);
          return { error: null };
        },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `${storageBase}/${path}` } }),
      }),
    },
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      let patch: Row | null = null;
      const matching = () => (table === "company_db" ? rows.filter((row) => filters.every((filter) => filter(row))) : []);
      const builder = {
        select: () => builder,
        limit: () => builder,
        update(values: Row) {
          patch = values;
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push((row) => String(row[column]) === String(value));
          return builder;
        },
        is(column: string, value: unknown) {
          filters.push((row) => (row[column] ?? null) === value);
          return builder;
        },
        in(column: string, values: unknown[]) {
          filters.push((row) => values.map(String).includes(String(row[column])));
          return builder;
        },
        ilike(column: string, pattern: string) {
          const needle = pattern.replaceAll("%", "").replace(/\\(.)/g, "$1").toLowerCase();
          filters.push((row) => String(row[column] ?? "").toLowerCase().includes(needle));
          return builder;
        },
        maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
        then(resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) {
          const data = matching();
          if (patch) for (const row of data) Object.assign(row, patch);
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

test("LinkedIn logos replace company_db logos outside Harper Storage and fill unlinked experiences", async (t) => {
  const oldKey = process.env.APIFY_CLIENT_KEY;
  process.env.APIFY_CLIENT_KEY = "synthetic-no-network";
  t.after(() => { if (oldKey === undefined) delete process.env.APIFY_CLIENT_KEY; else process.env.APIFY_CLIENT_KEY = oldKey; });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  const downloads: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    const href = String(url);
    if (href.startsWith("https://media.licdn.com/")) {
      downloads.push(href);
      return new Response(href.includes("studio") ? png : jpeg);
    }
    return init?.method === "POST"
      ? Response.json({ data: { id: "run", status: "SUCCEEDED", defaultDatasetId: "dataset" } })
      : Response.json([{ experience: [
          { companyName: "Example Labs", position: "Engineer", companyLinkedinUrl: "https://www.linkedin.com/company/example-labs/",
            companyLogo: { url: "https://media.licdn.com/labs.jpg?e=1", sizes: [] } },
          { companyName: "Other Co", position: "Designer", companyId: "888", companyLogo: { url: "https://media.licdn.com/other.jpg?e=1" } },
          { companyName: "Unknown Studio", position: "Founder", companyLogo: { sizes: [{ url: "https://media.licdn.com/studio.png?e=1" }] } },
          { companyName: "No Logo Inc", position: "Intern" },
        ] }]);
  });
  const storedOther = `${storageBase}/88800.jpg`;
  const rows = [
    { id: 5001, name: "Example Labs", linkedin_company_id: null, linkedin_url: "https://www.linkedin.com/company/example-labs/", website_url: null, logo: "https://media.licdn.com/expired.jpg?e=0" },
    { id: 5002, name: "Other Co", linkedin_company_id: 888, linkedin_url: null, website_url: null, logo: storedOther },
  ];
  const admin = companyDbAdmin(rows);

  const result = await extractTalentProfileDraftFromSources({
    admin, userId: "synthetic-owner", links: ["https://www.linkedin.com/in/synthetic-profile"], resumeText: null,
  });

  const [labs, other, studio, noLogo] = result.experiences;
  assert.match(labs.company_logo ?? "", /^https:\/\/zzojrniuppueizhnmqfd\.supabase\.co\/storage\/v1\/object\/public\/company_logo\/career-profile\/company-logo\/[a-f0-9]{64}\.jpg$/);
  assert.equal(other.company_logo, storedOther, "a logo already in Harper Storage stays");
  assert.match(studio.company_logo ?? "", /\/career-profile\/company-logo\/[a-f0-9]{64}\.png$/);
  assert.equal(studio.company_id, null);
  assert.equal(noLogo.company_logo, null);
  assert.ok(result.experiences.every((row) => !("linkedin_logo_url" in row)), "the LinkedIn source URL is not persisted");
  assert.deepEqual(downloads, ["https://media.licdn.com/labs.jpg?e=1", "https://media.licdn.com/studio.png?e=1"]);

  // The company_db write runs after ingestion returns.
  for (let tries = 0; tries < 20 && rows[0].logo !== labs.company_logo; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(rows[0].logo, labs.company_logo);
  assert.equal(rows[1].logo, storedOther);
});

test("LinkedIn-only ingestion links companies by LinkedIn URL or id and keeps their logos", async (t) => {
  const oldKey = process.env.APIFY_CLIENT_KEY;
  process.env.APIFY_CLIENT_KEY = "synthetic-no-network";
  t.after(() => { if (oldKey === undefined) delete process.env.APIFY_CLIENT_KEY; else process.env.APIFY_CLIENT_KEY = oldKey; });
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) =>
    init?.method === "POST"
      ? Response.json({ data: { id: "run", status: "SUCCEEDED", defaultDatasetId: "dataset" } })
      : Response.json([{ experience: [
          { companyName: "Example Labs", position: "Engineer", companyLinkedinUrl: "https://www.linkedin.com/company/example-labs/", companyId: "777" },
          { companyName: "Other Co", position: "Designer", companyId: "888" },
          { companyName: "Unknown Studio", position: "Founder" },
        ] }]));

  const result = await extractTalentProfileDraftFromSources({
    admin: companyDbAdmin([
      { id: 5001, name: "Example Labs", linkedin_company_id: null, linkedin_url: "https://www.linkedin.com/company/example-labs/", website_url: null, logo: "https://logo.example/labs.png" },
      { id: 5002, name: "Other Co", linkedin_company_id: 888, linkedin_url: null, website_url: null, logo: "https://logo.example/other.png" },
    ]),
    userId: "synthetic-owner",
    links: ["https://www.linkedin.com/in/synthetic-profile"],
    resumeText: null,
  });

  assert.deepEqual(result.experiences.map((row) => [row.company_name, row.company_id, row.company_logo]), [
    ["Example Labs", 5001, "https://logo.example/labs.png"],
    ["Other Co", 5002, "https://logo.example/other.png"],
    ["Unknown Studio", null, null],
  ]);
});

test("returns the resolver's company links", async () => {
  const experiences = [experience()];
  let calls = 0;

  const result = await resolveExperienceCompaniesSafely({
    admin: { source: "test" },
    experiences,
    resolveCompanies: async (args) => {
      calls += 1;
      assert.equal(args.admin.source, "test");
      assert.strictEqual(args.experiences, experiences);
      return {
        diagnostics: [],
        experiences: args.experiences.map((item) => ({
          ...item,
          company_id: 42,
        })),
        summary: {
          exaCostUsd: 0,
          exaSearches: 0,
          llmCalls: 0,
          llmCostUsd: 0,
          llmInputTokens: 0,
          llmModel: "test",
          llmOutputTokens: 0,
          matched: 1,
          total: 1,
          unresolved: 0,
          wallTimeMs: 1,
        },
      };
    },
  });

  assert.equal(calls, 1);
  assert.equal(result[0].company_id, 42);
});

test("Harper runtime links only confident identity matches; legacy keeps the judge", async () => {
  const seen: Array<boolean | undefined> = [];
  const resolveCompanies = async (args: any) => {
    seen.push(args.enableLlmResolution);
    return {
      diagnostics: [],
      experiences: args.experiences,
      summary: {
        exaCostUsd: 0, exaSearches: 0, llmCalls: 0, llmCostUsd: 0, llmInputTokens: 0,
        llmModel: null, llmOutputTokens: 0, matched: 0, total: 1, unresolved: 1, wallTimeMs: 1,
      },
    };
  };
  const previous = process.env.CAREER_AGENT_RUNTIME;
  try {
    process.env.CAREER_AGENT_RUNTIME = "harper";
    await resolveExperienceCompaniesSafely({ admin: {}, experiences: [experience()], resolveCompanies });
    process.env.CAREER_AGENT_RUNTIME = "legacy";
    await resolveExperienceCompaniesSafely({ admin: {}, experiences: [experience()], resolveCompanies });
  } finally {
    if (previous === undefined) delete process.env.CAREER_AGENT_RUNTIME;
    else process.env.CAREER_AGENT_RUNTIME = previous;
  }
  assert.deepEqual(seen, [false, undefined]);
});
