import assert from "node:assert/strict";
import test from "node:test";
import {
  CAREER_JOIN_MATERIAL_DONE_LOG,
  CAREER_JOIN_NAME_DONE_LOG,
  claimCareerJoinStepLog,
  SIGNUP_PROGRESS_PAST_NAME_STEPS,
} from "./joinStepLogs";

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
};

test("a step is logged once per account in a browser", () => {
  const storage = memoryStorage();

  assert.equal(claimCareerJoinStepLog(storage, "talent-1", CAREER_JOIN_NAME_DONE_LOG), true);
  assert.equal(claimCareerJoinStepLog(storage, "talent-1", CAREER_JOIN_NAME_DONE_LOG), false);
  assert.equal(claimCareerJoinStepLog(storage, "talent-1", CAREER_JOIN_MATERIAL_DONE_LOG), true);
  assert.equal(claimCareerJoinStepLog(storage, "talent-2", CAREER_JOIN_NAME_DONE_LOG), true);
});

test("no account, no log; storage that is missing or blocked still lets the step through", () => {
  assert.equal(claimCareerJoinStepLog(memoryStorage(), "", CAREER_JOIN_NAME_DONE_LOG), false);
  assert.equal(claimCareerJoinStepLog(null, "talent-1", CAREER_JOIN_NAME_DONE_LOG), true);

  const blocked = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("SecurityError");
    },
  };
  assert.equal(claimCareerJoinStepLog(blocked, "talent-1", CAREER_JOIN_NAME_DONE_LOG), true);
});

test("the progress steps after the name are the old form's later steps and /career/join's 자료", () => {
  assert.deepEqual(
    Array.from(SIGNUP_PROGRESS_PAST_NAME_STEPS).sort(),
    ["engagement", "profile", "profile_manual", "visibility"]
  );
  assert.equal(SIGNUP_PROGRESS_PAST_NAME_STEPS.has("basic"), false);
});
