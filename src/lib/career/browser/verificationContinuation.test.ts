import assert from "node:assert/strict";
import test from "node:test";
import { browserRoleRefs, continuedVerification, executeUseBrowser, formatBrowserToolResult } from "./tool";
import type { ExternalOperation } from "../externalOperations/store";

const userId = "00000000-0000-4000-8000-000000000001";
const conversationId = "00000000-0000-4000-8000-000000000099";
const sessionId = "00000000-0000-4000-8000-0000000000a1";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = Date.now();
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

function operation(fields: Partial<ExternalOperation> & Pick<ExternalOperation, "id" | "kind">): ExternalOperation {
  return {
    user_id: userId, conversation_id: conversationId, parent_id: null, idempotency_key: fields.id, status: "completed", revision: 1,
    request: {}, result: {}, provider_refs: {}, created_at: minutesAgo(60), updated_at: minutesAgo(60), ...fields,
  };
}
const browserSession = (extra: Partial<ExternalOperation> = {}) => operation({
  id: sessionId, kind: "browser_session", status: "idle", request: { role_refs: ["role-a"] },
  provider_refs: { session_id: "live-1" }, ...extra,
});
/** A run of the browser that ended `ago` minutes ago, on the live browser `live`. */
const run = (n: number, mode: string, roles: string[], result: Record<string, unknown>, ago: number, live = "live-1") => operation({
  id: uuid(n), kind: "browser_run", parent_id: sessionId, request: { mode, role_refs: roles }, result,
  provider_refs: { session_id: live, run_id: `r${n}` }, created_at: minutesAgo(ago + 2), updated_at: minutesAgo(ago),
});
const codeScreen = { submitted: "unclear", verificationCode: "email", summary: "Clicked submit once; the site asks for an emailed code." };

test("a run that names no role is for the posting its browser is on", () => {
  const named = run(2, "execute", ["role-b"], {}, 5);
  assert.deepEqual(browserRoleRefs(browserSession(), [run(3, "execute", [], {}, 1), named, run(1, "prepare", ["role-a"], {}, 9)]), ["role-b"]);
  assert.deepEqual(browserRoleRefs(browserSession(), [run(3, "execute", [], {}, 1)]), ["role-a"]);
  assert.deepEqual(browserRoleRefs(browserSession({ request: {} }), []), []);
});

test("a submit goes on at the verification screen only while the browser that showed it runs", () => {
  const bound = run(1, "execute", ["role-a"], codeScreen, 10);
  assert.deepEqual(continuedVerification(bound, browserSession(), [bound]), { screen: bound });
  // A later code that the site refused leaves a newer screen: the code goes on from there.
  const retried = run(2, "execute", [], { ...codeScreen, submitted: "no" }, 3);
  assert.deepEqual(continuedVerification(bound, browserSession(), [retried, bound]), { screen: retried });
  // Another posting's receipt on the same browser says nothing about this one.
  const other = run(4, "execute", ["role-z"], { submitted: "yes", verificationCode: "none" }, 2);
  assert.deepEqual(continuedVerification(bound, browserSession(), [other, bound]), { screen: bound });

  // The site received it since: that receipt answers the submit.
  const looked = run(3, "prepare", [], { submitted: "yes", verificationCode: "none" }, 2);
  assert.deepEqual(continuedVerification(bound, browserSession(), [looked, bound]), { received: looked });

  // A stopped, restarted or idle-closed browser reopens on a fresh form: a submit there is a second one.
  assert.equal(continuedVerification(bound, browserSession({ result: { browser_availability: "stopped" } }), [bound]), null);
  assert.equal(continuedVerification(bound, browserSession({ provider_refs: { session_id: "live-2" } }), [bound]), null);
  const old = run(1, "execute", ["role-a"], codeScreen, 40);
  assert.equal(continuedVerification(old, browserSession(), [old]), null);
  // Only an unclear receipt at a screen that waits: "no" releases in the database, "none" is no screen.
  for (const result of [{ ...codeScreen, submitted: "no" }, { ...codeScreen, verificationCode: "none" }]) {
    const other = run(1, "execute", ["role-a"], result, 10);
    assert.equal(continuedVerification(other, browserSession(), [other]), null);
  }
});

test("a run left at a verification screen says what the site sent and that this session's submit carries it", () => {
  const stopped = run(1, "execute", ["role-a"], { submitted: "no", verificationCode: "email_link" }, 10);
  assert.match(formatBrowserToolResult([browserSession(), stopped]),
    /The site's verification screen is open in this browser: it sent a verification link to the applicant's email\. A submit on this session that carries the link opens it in a new tab and returns to the application\. The screen lasts until the browser closes, 30 minutes after its last run\./);
  const code = run(2, "execute", ["role-a"], { submitted: "unclear", verificationCode: "phone" }, 10);
  assert.match(formatBrowserToolResult([code]), /it sent a one-time code to the applicant's phone\. A submit on this session that carries the code enters it there\./);
  assert.match(formatBrowserToolResult([browserSession({ result: { browser_availability: "stopped" } }), code]),
    /This run left the site's verification screen open \(it sent a one-time code to the applicant's phone\), but that browser has since stopped: the screen is gone, and the site has to send a new one\./);
  assert.doesNotMatch(formatBrowserToolResult([run(3, "execute", ["role-a"], { submitted: "no", verificationCode: "none" }, 10)]), /verification screen/);
});

/** Reads rows by column or one JSON path, and stops at the first operation it would create, reporting what it was. */
function database(rows: ExternalOperation[], effects: Record<string, ExternalOperation>, calls: { name: string; args: any }[]) {
  return {
    from: (table: string) => {
      const filters: ((row: Record<string, any>) => boolean)[] = [];
      const value = (row: Record<string, any>, key: string) => {
        const [column, field] = key.split("->>");
        return field ? row[column]?.[field] : row[column];
      };
      const found = () => (table === "talent_external_operations" ? rows : []).filter((row) => filters.every((keep) => keep(row)));
      const chain: any = {
        select: () => chain, order: () => chain,
        eq: (key: string, wanted: unknown) => { filters.push((row) => value(row, key) === wanted); return chain; },
        in: (key: string, wanted: unknown[]) => { filters.push((row) => wanted.includes(value(row, key))); return chain; },
        limit: async () => ({ data: found(), error: null }),
        maybeSingle: async () => ({ data: found()[0] ?? null, error: null }),
        insert: (row: Record<string, unknown>) => ({ select: () => ({ single: async () => ({
          data: { id: 1, created_at: new Date(now).toISOString(), ...row }, error: null,
        }) }) }),
      };
      return chain;
    },
    rpc: async (name: string, args: any) => {
      calls.push({ name, args });
      if (name === "create_talent_external_operation" && args.p_kind === "work_effect")
        return { data: effects[args.p_idempotency_key] ?? operation({ id: uuid(900), kind: "work_effect", status: "reserved" }), error: null };
      throw new Error(`reached ${name} ${args?.p_kind ?? ""}`.trim());
    },
  } as any;
}

test("the submit that brings the code goes on at the screen, for the browser's posting, as its own effect", async () => {
  const bound = run(1, "execute", ["role-a"], codeScreen, 10);
  const attempt = operation({ id: uuid(800), kind: "work_effect", status: "dispatching", result: { operation_id: bound.id } });
  const context = (rows: ExternalOperation[], calls: { name: string; args: any }[]) => ({
    admin: database(rows, { [`${conversationId}:apply:role-a`]: attempt }, calls),
    userId, conversationId, requestId: "code", claimId: "claim",
  });
  const enterCode = { action: "run", submit: true, session_id: sessionId, effect_key: "apply:role-a", task: "Enter the code 7Q2K9XPA on the open screen." };

  const calls: { name: string; args: any }[] = [];
  await assert.rejects(executeUseBrowser(enterCode, context([browserSession(), bound], calls)), /reached create_talent_external_operation browser_run/);
  const effects = calls.filter((call) => call.args.p_kind === "work_effect").map((call) => call.args.p_idempotency_key);
  assert.deepEqual(effects, [`${conversationId}:apply:role-a`, `${conversationId}:apply:role-a#verification:${bound.id}`]);
  const created = calls.find((call) => call.args.p_kind === "browser_run")!;
  assert.deepEqual(created.args.p_request.role_refs, ["role-a"]);
  assert.equal(created.args.p_request.mode, "execute");

  // Once the site received it, the submit is answered by that receipt; after the browser restarted, the attempt holds.
  const received = run(2, "prepare", [], { submitted: "yes", verificationCode: "none" }, 2);
  const answered = await executeUseBrowser(enterCode, context([browserSession(), received, bound], [])) as any;
  assert.equal(answered.modelOutput, `Not started: this application was already sent as browser_run ${received.id} (status completed). Its receipt says it was submitted. Report that receipt; do not submit again.`);
  const restarted = await executeUseBrowser(enterCode, context([browserSession({ provider_refs: { session_id: "live-2" } }), bound], [])) as any;
  assert.match(restarted.modelOutput, new RegExp(`^Not started: this application was already sent as browser_run ${bound.id} \\(status completed\\)\\. Whether it reached the company is unknown\\.`));
});

test("a conversation waits at a verification screen while its browser's newest run left one open", async () => {
  const { conversationAwaitsVerification } = await import("./submissionReceipt");
  const read = (rows: Record<string, unknown>[]) => conversationAwaitsVerification({ userId, admin: {
    from: () => {
      const chain: any = { select: () => chain, eq: () => chain, gte: () => chain, order: () => chain,
        limit: async () => ({ data: rows, error: null }) };
      return chain;
    },
  } as any }, conversationId, now);
  const screen = { parent_id: "browser-1", status: "completed", result: { submitted: "no", verificationCode: "email" } };
  assert.equal(await read([screen]), true);
  // The code went in since (newest first), or the run is still going, or no screen waits.
  assert.equal(await read([{ ...screen, result: { submitted: "yes", verificationCode: "none" } }, screen]), false);
  assert.equal(await read([{ ...screen, status: "running", result: {} }]), false);
  assert.equal(await read([{ ...screen, result: { submitted: "no", verificationCode: "none" } }]), false);
  // Another application's browser waiting still counts.
  assert.equal(await read([{ ...screen, parent_id: "browser-2", result: { submitted: "yes" } }, screen]), true);
});
