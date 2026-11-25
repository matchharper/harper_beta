import assert from "node:assert/strict";
import test from "node:test";
import { planMemoryRestore } from "./memoryReview";

const at = (minute: number) => new Date(Date.UTC(2026, 10, 25, 3, minute)).toISOString();
const start = Date.parse(at(10)), end = Date.parse(at(20));

test("undoing a memory review puts back what it changed and leaves later changes alone", () => {
  const context = (id: number, content: string, updated: string, extra: Record<string, unknown> = {}) =>
    ({ id, ref: id, collection: "memory", content, revision: 1, created_at: at(0), updated_at: updated, deleted_at: null, ...extra });
  const note = (id: string, kind: string, title: string, content: string, updated: string, created = at(0)) =>
    ({ id, kind, title, content, revision: 1, created_at: created, updated_at: updated });
  const before = {
    talentContexts: [context(1, "Wants remote", at(0)), context(2, "Current pay 80M", at(0)), context(3, "Likes Acme", at(0))],
    talentNotes: [note("h", "harper", "HARPER.md", "Ask about portfolio", at(0)), note("p", "preferences", "PREFERENCES.md", "Weekly", at(0))],
  };
  const current = {
    talentContexts: [
      context(1, "Wants remote", at(0)), // untouched
      context(2, "Current pay 80M (unit unclear)", at(12), { revision: 2 }), // changed by the run
      context(3, "Likes Acme", at(15), { deleted_at: at(15), revision: 2 }), // removed by the run
      context(4, "Interviews mornings only", at(13), { created_at: at(13) }), // added by the run
      context(5, "Old removed row", at(1), { created_at: at(0), deleted_at: at(1) }), // removed before the run
    ],
    talentNotes: [
      note("h", "harper", "HARPER.md", "Ask about portfolio\nPromise: team lead by 11-25", at(30)), // changed after the run
      note("p", "preferences", "PREFERENCES.md", "Weekly", at(0)),
      note("j", "journal", "Luminous Lab prep", "...", at(14), at(-600)), // journal dated to the review day, written in the run
    ],
  };
  const actions = planMemoryRestore({ before, current, start, end });
  const summary = actions.map(action => [action.table, action.id, action.op]);
  assert.deepEqual(summary, [
    ["talent_contexts", "2", "restore"],
    ["talent_contexts", "3", "restore"],
    ["talent_contexts", "4", "remove"],
    ["talent_notes", "h", "keep"],
    ["talent_notes", "j", "remove"],
  ]);
  const restored = actions.find(action => action.id === "2");
  assert.ok(restored && restored.op === "restore");
  assert.equal(restored.row.content, "Current pay 80M");
  assert.equal(restored.revision, 3, "the revision moves on, never back");
  const undeleted = actions.find(action => action.id === "3");
  assert.ok(undeleted && undeleted.op === "restore" && undeleted.row.deleted_at === null);
});
