import assert from "node:assert/strict";
import test from "node:test";
import { createCareerResourceFixture } from "./databaseFixture";

test("public source capture writes only a changed version", { timeout: 60000 }, async (t) => {
  const db = await createCareerResourceFixture();
  try {
    const capture = async (url: string, body: string, hash: string, provenance: Record<string, unknown>) =>
      (await db.query<{ result: { documentId: number; observationId: string } }>(
        "select career_capture_public_source_v1($1,$2,$3,$4,$5,$6::jsonb) result",
        [`public:${url}`, url, "Opening", body, hash, JSON.stringify({ scope: "public", provider: "exa_search", ...provenance })],
      )).rows[0].result;
    const search = (url: string, body: string, hash: string, requestedAt = new Date().toISOString()) =>
      capture(url, body, hash, { contract: "exa-search-text-v1", requestedAt });
    const row = async (id: number) => (await db.query<{ xmin: string; markdown: string; current_observation_id: string }>(
      "select xmin::text,markdown,current_observation_id from documents where id=$1", [id])).rows[0];

    await t.test("the same text again returns the current version and writes nothing", async () => {
      const url = "https://example.org/same";
      const first = await search(url, "Hiring engineers.", "s1");
      const before = await row(first.documentId);
      const again = await search(url, "Hiring engineers.", "s1");
      assert.deepEqual([again.documentId, again.observationId], [first.documentId, first.observationId]);
      assert.equal((await row(first.documentId)).xmin, before.xmin);
    });

    await t.test("no public index header is queued", async () => {
      const headers = await db.query("select 1 from career_resource_index where scope='public'");
      assert.equal(headers.rows.length, 0);
    });

    await t.test("a new page version keeps its company link and leaves the company row alone", async () => {
      const url = "https://example.org/linked";
      const company = (await db.query<{ id: number; public_facts_revision: number }>(
        "insert into company_db(name) values('Linked Co') returning id,public_facts_revision")).rows[0];
      const first = await search(url, "Old page.", "l1");
      await db.query("update career_public_observations set about_refs=$2::jsonb where id=$1",
        [first.observationId, JSON.stringify([{ kind: "company", id: String(company.id) }])]);
      const next = await search(url, "New page.", "l2");
      assert.notEqual(next.observationId, first.observationId);
      const refs = (await db.query<{ about_refs: unknown }>(
        "select about_refs from career_public_observations where id=$1", [next.observationId])).rows[0].about_refs;
      assert.deepEqual(refs, [{ kind: "company", id: String(company.id) }]);
      const after = (await db.query<{ public_facts_revision: number }>(
        "select public_facts_revision from company_db where id=$1", [company.id])).rows[0];
      assert.equal(after.public_facts_revision, company.public_facts_revision);
    });

    await t.test("a cited URL neither replaces nor holds off a page body", async () => {
      const cite = (url: string) => capture(url, url, `cited:${url}`, { provider: "cited_url", contract: "cited-url-v1" });
      const read = "https://example.org/read";
      const page = await search(read, "Full search text.", "r1");
      await cite(read);
      assert.equal((await row(page.documentId)).current_observation_id, page.observationId);

      const unread = "https://example.org/unread";
      const searchedEarlier = new Date(Date.now() - 60_000).toISOString();
      const cited = await cite(unread);
      const body = await search(unread, "Search text saved after the citation.", "u1", searchedEarlier);
      const current = await row(cited.documentId);
      assert.equal(current.current_observation_id, body.observationId);
      assert.equal(current.markdown, "Search text saved after the citation.");
    });
  } finally {
    await db.close();
  }
});
