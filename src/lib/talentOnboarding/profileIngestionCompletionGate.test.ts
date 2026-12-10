import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

// The 5-step form (/career/onboarding) is gone since 12/10; /career/join is where signup finishes.
const joinPage = readFileSync(path.resolve(process.cwd(), "src/pages/career/join.tsx"), "utf8");

test("signup waits for the profile read before it finishes", () => {
  assert.match(joinPage, /await waitForProfile\(conversationId\);\s*finishOnboarding\(\);/);
});
