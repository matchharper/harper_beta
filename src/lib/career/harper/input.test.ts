import assert from "node:assert/strict";
import { test } from "node:test";

// The input module's imports build a model client when they load; no model is called here.
process.env.OPENAI_API_KEY ??= "fixture-key";
const loadInput = () => import("./input");

const RESUME = {
  id: "11111111-1111-4111-8111-111111111111", kind: "resume", file_name: "resume.pdf", description: null, is_primary: true,
  created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", revision: 1,
  extracted_text: "Built a sound generation model from scratch.", origin_type: "upload", structured_content: null,
};

/** An admin client that holds one resume in talent_documents and nothing else. */
function resumeOnly() {
  const query: any = {
    then: (resolve: (value: unknown) => unknown) => resolve({ data: [RESUME], error: null }),
    maybeSingle: async () => ({ data: RESUME, error: null }),
  };
  for (const method of ["select", "eq", "in", "or", "order", "limit"]) query[method] = () => query;
  return { from: (table: string) => { assert.equal(table, "talent_documents"); return query; } };
}

const RESUME_SECTION = /Their resume \(documents\/[^)]+\):/;

const bundleFor = async (kind: "company" | "schedule" | undefined, skills: ("application" | "outreach")[]) => (await loadInput()).buildWorkBundle({
  scope: { admin: resumeOnly(), userId: "user-1" } as any,
  targets: kind ? [{ kind, id: "target-1" }] : [],
  skills,
  contacts: false,
});

test("application work on a company starts from their resume, as it does on a role", async () => {
  const { namesApplicationTarget } = await loadInput();
  assert.equal(namesApplicationTarget([{ kind: "company", id: "c" }]), true);
  assert.equal(namesApplicationTarget([{ kind: "role", id: "r" }]), true);
  assert.equal(namesApplicationTarget([{ kind: "recommendation", id: "o" }]), true);
  assert.equal(namesApplicationTarget([{ kind: "schedule", id: "s" }, { kind: "matching", id: "m" }]), false);
  const bundle = await bundleFor("company", ["application"]);
  assert.match(bundle, RESUME_SECTION);
  assert.match(bundle, /Built a sound generation model from scratch\./);
});

test("the resume comes only with application work that names its target", async () => {
  assert.doesNotMatch(await bundleFor("company", ["outreach"]), RESUME_SECTION);
  assert.doesNotMatch(await bundleFor("schedule", ["application"]), RESUME_SECTION);
  assert.doesNotMatch(await bundleFor(undefined, ["application"]), RESUME_SECTION);
});
