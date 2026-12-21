import assert from "node:assert/strict";
import test from "node:test";
import { careerReplyInvocationId, careerReplyOfferedEmail, changeCareerReplyRequest } from "./replyEmailChoice";
import { recoverCareerCompletionEmails, scheduleCareerCompletionEmail, sendCareerCompletionEmail, type CareerCompletionEmailDeps } from "./replyCompletionEmail";
import { careerExecutionEnvironment } from "../executionEnvironment";

const id = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const [user, other, conversation, invocationId, roleId] = [1, 2, 3, 4, 5].map(id);
type Row = Record<string, any>;

/** Just the query shapes these modules use, over rows in memory. */
function client(tables: Record<string, Row[]>) {
  const value = (row: Row, column: string) => {
    const [name, key] = column.split("->>");
    if (!key) return row[name];
    return row[name]?.[key] === undefined ? null : String(row[name][key]);
  };
  const audits: Row[] = [];
  const admin = {
    rpc: async (_name: string, args: { p_row: Row }) => { audits.push(args.p_row); return { error: null }; },
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      let patch: Row | undefined, descending = false;
      const run = () => {
        const rows = (tables[table] ??= []).filter(row => filters.every(keep => keep(row)));
        if (patch) rows.forEach(row => Object.assign(row, structuredClone(patch)));
        return descending ? [...rows].sort((a, b) => b.id - a.id) : rows;
      };
      const where = (column: string, keep: (found: any) => boolean) => { filters.push(row => keep(value(row, column))); return query; };
      const query: any = {
        select: () => query,
        update: (next: Row) => { patch = next; return query; },
        eq: (column: string, expected: unknown) => where(column, found => found === expected),
        is: (column: string, expected: unknown) => where(column, found => found === expected),
        gt: (column: string, expected: any) => where(column, found => found > expected),
        lt: (column: string, expected: any) => where(column, found => found < expected),
        lte: (column: string, expected: any) => where(column, found => found <= expected),
        in: (column: string, expected: unknown[]) => where(column, found => expected.includes(found)),
        filter: (column: string, _op: string, expected: string) => where(column, found => JSON.stringify(found) === expected),
        order: (_column: string, options?: { ascending?: boolean }) => { descending = options?.ascending === false; return query; },
        limit: () => query,
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        then: (resolve: (result: unknown) => unknown) => resolve({ data: run(), error: null }),
      };
      return query;
    },
  } as any;
  return { admin, audits };
}

function fixture(request: Row = {}, status = "completed") {
  const tables: Record<string, Row[]> = {
    talent_external_operations: [{ id: invocationId, user_id: user, conversation_id: conversation, kind: "career_invocation", status,
      updated_at: new Date(Date.now() - 10 * 60_000).toISOString(),
      request: { source_message_id: 10, execution_environment: careerExecutionEnvironment(), ...request } }],
    talent_messages: [
      { id: 10, user_id: user, conversation_id: conversation, role: "user", message_type: "chat", payload: null },
      { id: 12, user_id: user, conversation_id: conversation, role: "assistant", message_type: "chat", content: `찾았어요.\n\n[posting](${roleId})`,
        payload: { careerTextReplyId: `invocation:${invocationId}`, workPlan: [{ id: "1", text: "찾기", status: "done" }] } },
    ],
    career_conversation_seen: [{ user_id: user, conversation_id: conversation, message_id: 10 }],
    talent_users: [{ user_id: user, email: "someone@example.org", deleted_at: null }],
    talent_setting: [{ user_id: user, setting_locale: "ko" }],
    company_roles: [{ role_id: roleId, name: "Backend Engineer", company_workspace: { company_name: "Cedar" } }],
  };
  const { admin, audits } = client(tables);
  const sent: any[] = [];
  const deps: CareerCompletionEmailDeps = {
    send: async email => { sent.push(email); return { id: "provider-1" }; },
    replyAlias: async () => "reply+abc@example.org",
    isTestAccount: async () => false,
  };
  process.env.EMAIL_REPLY_TOKEN_SECRET ||= "fixture-secret";
  const request_ = () => tables.talent_external_operations[0].request as Row;
  return { tables, admin, audits, sent, deps, owner: { admin, userId: user }, request: request_ };
}

test("an unseen finished reply they asked about is emailed once", async () => {
  const f = fixture({ completionEmail: true });
  await sendCareerCompletionEmail(f.owner, invocationId, f.deps);
  await sendCareerCompletionEmail(f.owner, invocationId, f.deps);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].to, "someone@example.org");
  assert.equal(f.sent[0].idempotencyKey, `career-completion/${invocationId}`);
  assert.match(f.sent[0].text, /Cedar · Backend Engineer \(https:/);
  assert.match(f.sent[0].text, /Harper에서 보기 \(https:\/\/.+\/career\/chat\)/);
  assert.equal(f.request().completionEmailSettled, "sent");
  assert.equal(f.audits[0].talent_message_id, 12);
});

test("nothing is sent when it is off, unfinished, seen, stopped, or not theirs", async () => {
  for (const f of [fixture(), fixture({ completionEmail: false }), fixture({ completionEmail: true }, "processing")]) {
    await sendCareerCompletionEmail(f.owner, invocationId, f.deps);
    assert.equal(f.sent.length, 0);
    assert.equal(f.request().completionEmailSettled, undefined);
  }
  const seen = fixture({ completionEmail: true });
  seen.tables.career_conversation_seen[0].message_id = 12;
  await sendCareerCompletionEmail(seen.owner, invocationId, seen.deps);
  assert.deepEqual([seen.sent.length, seen.request().completionEmailSettled], [0, "seen"]);
  const stopped = fixture({ completionEmail: true });
  stopped.tables.talent_messages[0].payload = { careerTurnStopped: true };
  await sendCareerCompletionEmail(stopped.owner, invocationId, stopped.deps);
  assert.deepEqual([stopped.sent.length, stopped.request().completionEmailSettled], [0, "stopped"]);
  const foreign = fixture({ completionEmail: true });
  await sendCareerCompletionEmail({ admin: foreign.admin, userId: other }, invocationId, foreign.deps);
  assert.equal(foreign.sent.length, 0);
});

test("a failed send stays due and retries with the same reply address", async () => {
  const f = fixture({ completionEmail: true });
  let aliases = 0;
  f.deps.replyAlias = async () => `reply+${++aliases}@example.org`;
  await assert.rejects(sendCareerCompletionEmail(f.owner, invocationId, { ...f.deps, send: async () => { throw new Error("provider down"); } }));
  assert.equal(f.request().completionEmailSettled, undefined);
  await sendCareerCompletionEmail(f.owner, invocationId, f.deps);
  assert.deepEqual([aliases, f.sent[0].replyTo], [1, "reply+1@example.org"]);
});

test("the check is scheduled 30 seconds out, and the minute scan finds a lost one", async () => {
  const published: any[] = [];
  const publish = async (job: unknown, options: unknown) => { published.push([job, options]); };
  const off = fixture();
  assert.equal(await scheduleCareerCompletionEmail(off.owner, invocationId, "completed", publish), false);
  const on = fixture({ completionEmail: true });
  assert.equal(await scheduleCareerCompletionEmail(on.owner, invocationId, "completed", publish), true);
  assert.equal(published[0][0].completionEmailFor, invocationId);
  assert.deepEqual(published[0][1], { delaySeconds: 30 });
  assert.deepEqual(await recoverCareerCompletionEmails(on.admin, publish), { due: 1, deferred: 0 });
  on.request().completionEmailSettled = "sent";
  assert.deepEqual(await recoverCareerCompletionEmails(on.admin, publish), { due: 0, deferred: 0 });
  const elsewhere = fixture({ completionEmail: true, execution_environment: "development:someone-else" });
  assert.deepEqual(await recoverCareerCompletionEmails(elsewhere.admin, publish), { due: 0, deferred: 0 });
});

test("the switch keeps the executor's keys, and a checklist request leaves the other unseen email out", async () => {
  for (const value of ["background:x", `invocation:${invocationId}x`, null]) assert.equal(careerReplyInvocationId(value), undefined);
  const f = fixture();
  await changeCareerReplyRequest(f.owner, invocationId, request => ({ ...request, completionEmail: true }));
  assert.equal(f.request().source_message_id, 10);
  assert.equal(await changeCareerReplyRequest({ admin: f.admin, userId: other }, invocationId, request => request), null);
  const unseen = { messageId: 12, sourceMessageId: 10 };
  assert.equal(await careerReplyOfferedEmail(f.owner, conversation, unseen), true);
  delete f.tables.talent_messages[1].payload.workPlan;
  assert.equal(await careerReplyOfferedEmail(f.owner, conversation, unseen), false);
});

test("a posting link names the company by its real name, as the chat card does, not by its posting alias", async () => {
  const f = fixture({ completionEmail: true });
  f.tables.company_roles[0].company_workspace = { company_name: "Northwind Labs", published_name: "Seoul AI agent startup" };
  await sendCareerCompletionEmail(f.owner, invocationId, f.deps);
  assert.equal(f.sent.length, 1);
  assert.match(f.sent[0].text, /Northwind Labs · Backend Engineer \(https:/);
  assert.doesNotMatch(`${f.sent[0].text}\n${f.sent[0].html}`, /Seoul AI agent startup/);
});
