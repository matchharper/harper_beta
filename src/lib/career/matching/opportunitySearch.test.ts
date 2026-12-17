import assert from "node:assert/strict";
import test from "node:test";

// The module reaches the database client through the search code; it only needs keys to load.
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "fixture-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "fixture-service-key";
process.env.OPENAI_API_KEY ??= "fixture-key";
const loaded = import("./opportunitySearch.server");
const USER = "00000000-0000-4000-8000-000000000001";

test("words reach the SQL only as escaped literals", async () => {
  const { buildOpportunitySearchSql } = await loaded;
  const sql = buildOpportunitySearchSql({ tokens: ["o'reilly", "100%_x"], userId: USER, roleLimit: 50, companyLimit: 10 });
  assert.match(sql, /'%o''reilly%'/);
  assert.match(sql, /strpos\([^)]*, '100%_x'\)/);
  assert.match(sql, /'%100\\%\\_x%'/);
  assert.doesNotMatch(sql, /[^']'reilly/);
});

test("the longest word finds candidates; a short one is matched without the trigram indexes", async () => {
  const { buildOpportunitySearchSql } = await loaded;
  const long = buildOpportunitySearchSql({ tokens: ["토스", "백엔드"], userId: USER, roleLimit: 50, companyLimit: 10 });
  assert.match(long, /company_name ilike '%백엔드%'/);
  assert.match(long, /coalesce\(cr\.is_expired, false\) = false/);
  // The other word is looked up in company names only for postings whose title has the longest one.
  assert.match(long, /others_named/);
  assert.match(long, /lower\(company_name\) like '%토스%'/);

  const short = buildOpportunitySearchSql({ tokens: ["토스"], userId: USER, roleLimit: 50, companyLimit: 10 });
  assert.doesNotMatch(short, /ilike/);
  assert.doesNotMatch(short, /others_named/);
  assert.match(short, /cr\.is_expired is not true/);
});

test("an empty query is not sent to the database", async () => {
  const { searchOpenOpportunities } = await loaded;
  const admin = { rpc: () => { throw new Error("should not query"); } } as never;
  assert.deepEqual(await searchOpenOpportunities(admin, USER, " · "), { roles: [], companies: [] });
});
