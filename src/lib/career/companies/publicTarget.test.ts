import assert from "node:assert/strict";
import test from "node:test";
import { readWrittenRefTarget, writtenTargetRef } from "./publicTarget";

const ID = "a4dbbcf3-d70d-4269-93ee-ae04ee0b3795";

test("a ref written the way receipts print it is read as that ref, not as a company name", () => {
  assert.deepEqual(writtenTargetRef(`company_workspace:${ID}`), { kind: "company_workspace", id: ID });
  assert.deepEqual(writtenTargetRef(`company_workspace:${ID.toUpperCase()} revision 2`), { kind: "company_workspace", id: ID });
  assert.deepEqual(writtenTargetRef(`company: ${ID}@3`), { kind: "company", id: ID });
  assert.deepEqual(writtenTargetRef(`role:${ID}`), { kind: "role", id: ID });
  assert.equal(writtenTargetRef("Fieldguide"), null);
  assert.equal(writtenTargetRef("company_workspace:not-an-id"), null);
  assert.equal(writtenTargetRef(`Acme company_workspace:${ID}`), null);
});

test("a name target that is a written ref becomes the ref; real names and refs stay", () => {
  assert.deepEqual(readWrittenRefTarget({ name: `company_workspace:${ID}` }), { kind: "company_workspace", id: ID });
  assert.deepEqual(readWrittenRefTarget({ name: "Fieldguide", officialWebsite: "https://fieldguide.io" }), { name: "Fieldguide", officialWebsite: "https://fieldguide.io" });
  assert.deepEqual(readWrittenRefTarget({ kind: "company_workspace", id: ID }), { kind: "company_workspace", id: ID });
});
