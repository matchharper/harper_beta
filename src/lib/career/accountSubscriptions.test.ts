import assert from "node:assert/strict";
import test from "node:test";
import { resolveAllContact } from "./accountSubscriptions";

test("stopping all contact pauses the run and stops sharing the profile", () => {
  assert.deepEqual(
    resolveAllContact({ on: false, currentProfileVisibility: "open_to_matches" }),
    { periodicOn: false, profileVisibility: "dont_share" }
  );
});

test("resuming brings back a profile that was not shared to the default", () => {
  assert.deepEqual(
    resolveAllContact({ on: true, currentProfileVisibility: "dont_share" }),
    { periodicOn: true, profileVisibility: "exceptional_only" }
  );
  assert.deepEqual(
    resolveAllContact({ on: true, currentProfileVisibility: "open_to_matches" }),
    { periodicOn: true, profileVisibility: "open_to_matches" }
  );
});

