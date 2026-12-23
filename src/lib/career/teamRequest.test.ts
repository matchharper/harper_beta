import assert from "node:assert/strict";
import test from "node:test";
import { CAREER_TEAM_REQUEST_TOOLS, CONTACT_HARPER_TEAM_TOOL_NAME } from "./teamRequest";
import { formatCareerToolFailure } from "./toolFailure";

// Only the two reads the tool makes before it reaches the team.
function admin() {
  const row = (data: unknown) => {
    const chain: Record<string, unknown> = {};
    for (const step of ["select", "eq", "like", "limit"]) chain[step] = () => chain;
    chain.maybeSingle = async () => ({ data, error: null });
    return chain;
  };
  return { from: (table: string) => row(table === "talent_users" ? { name: "강태윤", email: "taeyun@example.com" } : null) };
}

test("when the team can't be reached, what Harper reads says first that nothing was passed on", async () => {
  const saved = process.env.SLACK_BOT_TOKEN;
  delete process.env.SLACK_BOT_TOKEN;
  try {
    const tool = CAREER_TEAM_REQUEST_TOOLS[CONTACT_HARPER_TEAM_TOOL_NAME];
    const input = { message: "계약서는 언제 받나요?" };
    let error: unknown;
    try {
      await tool.execute!(input, { admin: admin(), userId: "a1000035-0000-4000-8000-000000000035" } as never);
    } catch (thrown) {
      error = thrown;
    }
    assert.ok(error instanceof Error, "the failure reaches the runtime as an error");
    const read = formatCareerToolFailure({ name: "message", callId: "call_1", input, error });
    const lines = read.split("\n");
    assert.match(lines[1], /^Nothing was passed to the Harper team/);
    // Which setting is missing depends on where the test runs; the reason is kept either way.
    assert.match(lines[1], /\([A-Z_]+ is required\)/);
    assert.match(lines[1], /reached nobody/);
  } finally {
    if (saved === undefined) delete process.env.SLACK_BOT_TOKEN;
    else process.env.SLACK_BOT_TOKEN = saved;
  }
});
