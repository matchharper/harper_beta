import assert from "node:assert/strict";
import test from "node:test";
import { ensureEmailConversation } from "./store";

/** talent_conversations and talent_setting as ensureEmailConversation reads them; inserts are recorded. */
function fakeAdmin(args: { conversation?: { id: string } | null; setting?: { is_onboarding_done: boolean } | null }) {
  const inserted: Array<Record<string, unknown>> = [];
  const answer = (data: unknown) => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "limit"]) builder[method] = () => builder;
    builder.maybeSingle = async () => ({ data, error: null });
    builder.single = async () => ({ data, error: null });
    return builder;
  };
  const admin = {
    from(table: string) {
      if (table === "talent_conversations")
        return {
          select: () => answer(args.conversation ?? null),
          insert: (row: Record<string, unknown>) => {
            inserted.push(row);
            return answer({ id: "new-conversation" });
          },
        };
      if (table === "talent_setting") return { select: () => answer(args.setting ?? null) };
      throw new Error(`unexpected read of ${table}`);
    },
  };
  return { admin: admin as never, inserted };
}

test("an existing conversation is used as it is", async () => {
  const { admin, inserted } = fakeAdmin({ conversation: { id: "c1" }, setting: { is_onboarding_done: false } });
  assert.equal(await ensureEmailConversation(admin, "u1"), "c1");
  assert.deepEqual(inserted, []);
});

test("a first conversation for someone who hasn't finished signing up stays at the signup form", async () => {
  // An account made with Google on a /jobs posting's card has no conversation before its first default run.
  for (const setting of [{ is_onboarding_done: false }, null]) {
    const { admin, inserted } = fakeAdmin({ conversation: null, setting });
    assert.equal(await ensureEmailConversation(admin, "u1"), "new-conversation");
    assert.deepEqual(inserted, [{ user_id: "u1", stage: "profile" }]);
  }
  const { admin, inserted } = fakeAdmin({ conversation: null, setting: { is_onboarding_done: true } });
  await ensureEmailConversation(admin, "u1");
  assert.deepEqual(inserted, [{ user_id: "u1", stage: "chat" }]);
});
