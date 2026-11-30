import assert from "node:assert/strict";
import Module from "node:module";
import test from "node:test";

test("a work note is read again after a search only where a later step shows it", async (t) => {
  const reads: string[] = [];
  const modules = Module as any;
  const original = modules._load;
  t.mock.method(modules, "_load", function (this: unknown, name: string, ...args: any[]) {
    if (name !== "../notes/context") return original.call(this, name, ...args);
    return { readMatchingWorkNoteContext: async (_owner: unknown, id: string) => { reads.push(id); return `note ${id}`; } };
  });
  const { prepareMatchingWorkContext } = await import("./workContext");
  const prepare = (workspacePaths: boolean) => prepareMatchingWorkContext({ admin: {} as never, userId: "u1" },
    { selected: ["m1"], allowConversationFallback: false, workspacePaths });

  // Harper's input is assembled once; its steps read notes as workspace files.
  const harper = await prepare(true);
  await harper.observe("search_opportunities", { matchingId: "m1" });
  assert.deepEqual(reads, ["m1"]);
  assert.equal(harper.researchMatchingId(), "m1");

  reads.length = 0;
  const earlier = await prepare(false);
  await earlier.observe("search_opportunities", { matchingId: "m1" });
  assert.deepEqual(reads, ["m1", "m1"]);
});
