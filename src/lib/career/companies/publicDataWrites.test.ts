import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { upsertPublicCompany } from "./publicData";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("writes about different companies run together; one company's entries stay in order", async () => {
  const log: string[] = [];
  let inFlight = 0, peak = 0;
  const admin = {
    async rpc(_name: string, args: { p_target: { id: string }; p_label: string }) {
      const key = `${args.p_target.id.slice(-1)}:${args.p_label}`;
      peak = Math.max(peak, ++inFlight);
      log.push(`start ${key}`);
      await delay(args.p_label === "first" ? 30 : 5);
      log.push(`end ${key}`);
      inFlight--;
      if (args.p_label === "broken") return { data: null, error: { message: "write refused" } };
      return { data: { status: "saved", companyRef: { kind: "company_workspace", id: args.p_target.id } }, error: null };
    },
  };
  const entry = (company: number, label: string) => ({
    target: { kind: "company_workspace", id: id(company) }, label, content: label,
    sourceRefs: [{ kind: "web_resource", id: "1" }],
  });

  const result: any = await upsertPublicCompany(
    { entries: [entry(1, "first"), entry(2, "other"), entry(1, "second"), entry(3, "broken")] },
    { admin: admin as never, userId: id(9) },
    { resumeRequestId: "reply-1" } as never
  );

  assert.deepEqual(result.results.map((r: any) => [r.index, r.ok]), [[0, true], [1, true], [2, true], [3, false]]);
  assert.ok(peak > 1, "different companies are written together");
  assert.ok(log.indexOf("end 1:first") < log.indexOf("start 1:second"), "the same company waits for its earlier entry");
});
