// Local end-to-end check of the web side against a throwaway Postgres and a loopback mail stub
// (e2e/mail-stub.mjs). Run from harper_beta/ with e2e/env.example.sh sourced, in this order:
//   node --import tsx headhunter/e2e/web.ts intake   form → confirmation mail → link → search opened
//   a Claude Code session takes `hh next`            the search desk wakes; its first mail is held
//   node --import tsx headhunter/e2e/web.ts after    the team screen reads the desk and releases it
//   (cd headhunter && npm run hh -- tick)            the runner sends it through the stub
//   node --import tsx headhunter/e2e/web.ts reply    reply, bounce, Slack, team actions, unsubscribe
// The web tsconfig resolves "@/"; the runner's own tsconfig leaves this folder out.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { NextRequest } from "next/server";

// `server-only` is resolved by Next's bundler; a plain Node script stands in an empty module.
const nodeModule = Module as typeof Module & { _load: (name: string, parent: unknown, isMain: boolean) => unknown };
const load = nodeModule._load;
nodeModule._load = function (name, parent, isMain) {
  return name === "server-only" ? {} : load.call(this, name, parent, isMain);
};

const STUB = process.env.MAIL_STUB_FILE!;
const mails = () => readFileSync(STUB, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const req = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost:3620${path}`, {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", ...headers },
  });
const ok = (label: string) => console.log(`ok   ${label}`);

const { hhQuery } = await import("@/lib/headhunter/db.server");
const phase = process.argv[2];

// The team's Slack thread for a search: a reply wakes the desk that is waiting for an answer.
async function teamThread(id: string) {
  const { ingestTeamThreadReply } = await import("@/lib/headhunter/slackInbound.server");
  const desk = `searches/${id}`;
  const now = () => new Date().toISOString();
  const run = Date.now();
  const add = (mid: string, d: string, kind: string, body: string) =>
    hhQuery("insert into public.headhunter_messages (id, ts, desk, dir, party, who, channel, body, delivery, meta) values ($1, $2, $3, 'out', 'team', 'Harper team', 'team', $4, 'sent', $5)", [`${mid}-${run}`, now(), d, body, JSON.stringify({ kind })]);
  const last = async () => (await hhQuery("select desk, body from public.headhunter_messages where party = 'team' and dir = 'in' order by ts desc, id desc limit 1"))[0];
  let n = Date.now();
  let later = 0;
  const reply = (text: string, threadTs = "1700000000.000100") => {
    n += 1;
    later += 1;
    return ingestTeamThreadReply({ eventId: `EvTeam${n}`, channel: "C0TEAM", user: "U9", text, ts: `${Math.floor(Date.now() / 1000) + later}.000200`, threadTs });
  };
  await hhQuery("insert into public.headhunter_team_threads (desk, channel, ts) values ($1, 'C0TEAM', '1700000000.000100') on conflict (desk) do update set channel = excluded.channel, ts = excluded.ts", [desk]);
  assert.equal(await reply("다른 이야기", "1600000000.000100"), false);
  await add("tt-report", desk, "report", "보고");
  assert.equal(await reply("확인했습니다"), true);
  assert.equal((await last()).desk, desk);
  ok("a reply in another thread is ignored; with nothing waiting the search desk wakes");
  await hhQuery("insert into public.headhunter_people (id, name, refs, emails, reply_token, created_at) values ('tt-kim', 'Kim', '{}', '{}', 'tt-kim-token', now()) on conflict do nothing");
  await hhQuery("insert into public.headhunter_links (search_id, person_id, opened_at) values ($1, 'tt-kim', now()) on conflict do nothing", [id]);
  await add("tt-ask1", "people/tt-kim", "ask", "통화해 주세요");
  assert.equal(await reply("제가 통화할게요"), true);
  assert.equal((await last()).desk, "people/tt-kim");
  ok("an answer goes to the one desk that asked, even a person's");
  await new Promise((r) => setTimeout(r, 5000)); // past the replies' own timestamps
  await add("tt-ask2", "people/tt-kim", "ask", "메모를 주세요");
  await add("tt-ask3", desk, "ask", "수수료를 정해 주세요");
  assert.equal(await reply("둘 다 좋습니다"), true);
  const both = await last();
  assert.equal(both.desk, desk);
  assert.match(both.body, /메모를 주세요[\s\S]*수수료를 정해/);
  ok("with two waiting, the search desk gets the answer and the list of what was waiting");
}

if (phase === "intake") {
  const intake = await import("@/app/api/headhunter/intake/route");
  const confirm = await import("@/app/api/headhunter/intake/confirm/route");
  let r = await intake.POST(req("/api/headhunter/intake", { email: "someone@gmail.com", request: "ML 엔지니어 한 명" }));
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, "company_email_required");
  ok("free mail address refused");
  r = await intake.POST(req("/api/headhunter/intake", { email: "ceo@tidepool.example.com", request: "   " }));
  assert.equal((await r.json()).error, "empty_request");
  ok("empty request refused");
  const before = mails().length;
  r = await intake.POST(
    req("/api/headhunter/intake", {
      email: "CEO@tidepool.example.com", name: "강이든", company: "타이드풀 로보틱스",
      request: "물류 피킹 셀의 파지 모델을 맡을 시니어 ML 엔지니어를 찾습니다. 실제 로봇에서 학습 기반 파지를 운영해 본 분이면 좋겠습니다. 성수 사무실 출근, 기본급 1억 안팎.",
    }),
  );
  assert.equal(r.status, 200, await r.clone().text());
  const sent = mails().slice(before);
  assert.equal(sent.length, 1);
  const mail = sent[0].body;
  assert.deepEqual(mail.to, ["ceo@tidepool.example.com"]);
  const link = String(mail.html).match(/href="([^"]*\/hire\/confirm\?t=([a-f0-9]{48}))"/);
  assert.ok(link, "confirm link in the mail");
  ok(`confirm mail went to the stub only (${sent[0].path}), link ${link![1].slice(0, 40)}…`);
  const [row] = await hhQuery("select verified_at, search_id from public.headhunter_intakes order by created_at desc limit 1");
  assert.equal(row.verified_at, null);
  assert.equal((await hhQuery("select count(*)::int n from public.headhunter_searches"))[0].n, 0);
  ok("nothing opened before the link is used");
  r = await confirm.POST(req("/api/headhunter/intake/confirm", { token: "0".repeat(48) }));
  assert.ok(r.status >= 400);
  ok(`unknown token refused (${r.status})`);
  r = await confirm.POST(req("/api/headhunter/intake/confirm", { token: link![2] }));
  const confirmed = await r.json();
  assert.equal(r.status, 200, JSON.stringify(confirmed));
  r = await confirm.POST(req("/api/headhunter/intake/confirm", { token: link![2] }));
  assert.equal(r.status, 200);
  const searches = await hhQuery("select id, company, contacts, origin from public.headhunter_searches");
  assert.equal(searches.length, 1, "a second click opens nothing new");
  assert.equal(searches[0].origin, "request");
  assert.equal(searches[0].contacts[0].email, "ceo@tidepool.example.com");
  const events = await hhQuery("select kind, desk, body from public.headhunter_events");
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "request");
  ok(`confirmed: searches/${searches[0].id} opened once with a request event (${confirmed.email})`);
  process.exit(0);
}

if (phase === "team-thread") {
  const [search] = await hhQuery("select id from public.headhunter_searches limit 1");
  await teamThread(search.id);
  process.exit(0);
}

if (phase === "after") {
  const ops = await import("@/lib/headhunter/ops.server");
  const [search] = await hhQuery("select * from public.headhunter_searches limit 1");
  const desk = `searches/${search.id}`;
  const held = await hhQuery("select * from public.headhunter_messages where delivery = 'held' order by ts");
  const sentBefore = await hhQuery("select * from public.headhunter_messages where dir = 'out' and delivery = 'sent'");
  console.log(`after the wake: ${held.length} held, ${sentBefore.length} sent`);
  for (const m of held) console.log(`  held ${m.id} → ${m.who} [${m.channel}] ${String(m.subject ?? "").slice(0, 60)} (${m.body.length} chars)`);
  const overview = await ops.headhunterOverview();
  assert.equal(overview.held.length, held.length);
  const view = await ops.headhunterDesk(desk);
  assert.ok(view && view.files.some((f) => f.path.endsWith("STATUS.md")), "the desk wrote its STATUS.md");
  ok(`team screen reads the desk: ${view!.files.length} files, ${view!.messages.length} messages, ${view!.wakes.length} wakes`);
  const toCompany = held.find((m) => m.party === "client" && m.channel === "email");
  assert.ok(toCompany, "the first wake wrote to the company and it was held");
  assert.equal(await ops.releaseHeldMessage(toCompany.id, "e2e@matchharper.com"), true);
  assert.equal(await ops.releaseHeldMessage(toCompany.id, "e2e@matchharper.com"), false);
  ok("held reply released once");
  process.exit(0);
}

if (phase === "reply") {
  const { processHeadhunterEmailReply } = await import("@/lib/headhunter/inbound.server");
  const { recordHeadhunterDelivery } = await import("@/lib/headhunter/delivery.server");
  const ops = await import("@/lib/headhunter/ops.server");
  const unsub = await import("@/app/api/email/headhunter-unsubscribe/route");
  const [search] = await hhQuery("select * from public.headhunter_searches limit 1");
  const desk = `searches/${search.id}`;
  const [sent] = await hhQuery("select * from public.headhunter_messages where desk = $1 and dir = 'out' and delivery = 'sent' order by ts desc limit 1", [desk]);
  assert.ok(sent?.provider_id, "the released mail was sent and has the provider id");
  const stubbed = mails().find((m) => m.id === sent.provider_id)!.body;
  const replyTo: string[] = [stubbed.reply_to].flat();
  assert.ok(replyTo.some((a) => a.startsWith("hh+") && a.includes(search.reply_token)), `reply-to carries the search token: ${replyTo}`);
  assert.equal(stubbed.headers?.["List-Unsubscribe"], undefined, "a mail the company asked for has no unsubscribe header");
  ok(`sent through the stub: to ${stubbed.to}, reply-to ${replyTo.join(", ")}, subject "${stubbed.subject}"`);

  const jobs: unknown[] = [];
  const admin = {
    from: () => ({
      update: (patch: unknown) => {
        jobs.push(patch);
        const chain: any = { eq: () => chain, select: () => chain, maybeSingle: async () => ({ data: { id: "job" }, error: null }) };
        return chain;
      },
    }),
  };
  const ctx = (over: Record<string, unknown>) => ({
    admin, job: { id: "job-1" }, owner: "e2e", inbound: { id: "row-1", provider_email_id: "inbound-1", message_id: "<r1@tidepool>" }, automated: null,
    received: { from: "강이든 <ceo@tidepool.example.com>", headers: { "message-id": "<r1@tidepool>", "in-reply-to": sent.rfc_message_id }, email_id: "inbound-1" },
    subject: `Re: ${stubbed.subject}`, sender: "ceo@tidepool.example.com",
    recipients: [replyTo.find((a) => a.startsWith("hh+"))!, "cto@tidepool.example.com"],
    body: "답장 고맙습니다. CTO 류하진도 함께 봅니다. 현장 배포 경험이 제일 중요합니다.",
    ...over,
  }) as any;
  await processHeadhunterEmailReply(ctx({}));
  await processHeadhunterEmailReply(ctx({}));
  const ins = await hhQuery("select * from public.headhunter_messages where desk = $1 and dedupe_key = 'email:inbound-1'", [desk]);
  assert.equal(ins.length, 1, "the same inbound mail is taken once");
  assert.equal(ins[0].party, "client");
  const [after] = await hhQuery("select contacts from public.headhunter_searches where id = $1", [search.id]);
  assert.ok(after.contacts.some((c: any) => c.email === "cto@tidepool.example.com"), "a colleague on cc becomes a contact");
  const waking = await hhQuery("select * from public.headhunter_events where desk = $1 and status = 'pending' and kind = 'message'", [desk]);
  assert.equal(waking.length, 1);
  ok(`reply taken once as "${ins[0].who}", colleague added, desk will wake (job: ${JSON.stringify(jobs.at(-1))})`);

  await processHeadhunterEmailReply(ctx({ recipients: [`hh+${"0".repeat(32)}@reply.matchharper.com`], inbound: { id: "row-2", provider_email_id: "inbound-2" }, received: { from: "x <x@y.com>", headers: {} } }));
  assert.match(JSON.stringify(jobs.at(-1)), /alias_not_found/);
  await assert.rejects(processHeadhunterEmailReply(ctx({ recipients: ["hh+nosuchtoken@reply.matchharper.com"], inbound: { id: "row-3", provider_email_id: "inbound-3" } })), /invalid_headhunter_reply_alias/);
  await assert.rejects(processHeadhunterEmailReply(ctx({ automated: "auto_submitted", inbound: { id: "row-4", provider_email_id: "inbound-4" } })), /auto_submitted/);
  ok("unknown address skipped, malformed address and auto-reply refused");

  const bounce = { created_at: new Date().toISOString(), type: "email.bounced", data: { email_id: sent.provider_id, from: "Harper <hello@matchharper.com>", to: ["ceo@tidepool.example.com"], tags: { mail_kind: "reply-headhunter" }, bounce: { type: "Permanent", subType: "General", message: "Mailbox does not exist" } } };
  assert.equal((await recordHeadhunterDelivery(bounce as any)).handled, true);
  const [bounced] = await hhQuery("select delivery, delivery_detail from public.headhunter_messages where id = $1", [sent.id]);
  assert.equal(bounced.delivery, "bounced");
  const [contactsAfter] = await hhQuery("select contacts from public.headhunter_searches where id = $1", [search.id]);
  assert.ok(!contactsAfter.contacts.some((c: any) => c.email === "ceo@tidepool.example.com"), "bounced address removed");
  assert.equal((await recordHeadhunterDelivery({ ...bounce, data: { ...bounce.data, email_id: "not-ours" } } as any)).handled, false);
  // Another kind of mail's event never reads the headhunter tables.
  assert.equal((await recordHeadhunterDelivery({ ...bounce, data: { ...bounce.data, tags: { mail_kind: "service-career" } } } as any)).handled, false);
  ok("permanent bounce recorded, address dropped, desk told; other mail ignored");

  // Slack: signature, a channel the bot joins, binding it on the team screen, a message in it.
  const { verifySlackSignature } = await import("@/lib/headhunter/slack.server");
  const { bindJoinedChannel, ingestSlackMessage } = await import("@/lib/headhunter/slackInbound.server");
  const ts = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ type: "event_callback" });
  const sig = `v0=${createHmac("sha256", "local-test-secret").update(`v0:${ts}:${body}`).digest("hex")}`;
  assert.equal(verifySlackSignature({ body, timestamp: ts, signature: sig }), true);
  assert.equal(verifySlackSignature({ body: body + " ", timestamp: ts, signature: sig }), false);
  assert.equal(verifySlackSignature({ body, timestamp: String(Number(ts) - 600), signature: sig }), false);
  ok("Slack signature: good accepted, altered body and old timestamp refused");
  assert.equal(await bindJoinedChannel("C0TEST", "T0TEST"), null);
  assert.ok((await ops.unboundSlackChannels()).some((c) => c.channel_id === "C0TEST"));
  assert.equal(await ops.bindSlackChannel("C0TEST", search.id, "e2e@matchharper.com"), true);
  const event = { eventId: "Ev1", channel: "C0TEST", user: "U1", text: "슬랙으로도 연락 주세요", ts: `${ts}.000100` };
  assert.equal(await ingestSlackMessage(event), true);
  assert.equal(await ingestSlackMessage(event), true);
  assert.equal((await hhQuery("select count(*)::int n from public.headhunter_messages where channel = 'slack' and dir = 'in'"))[0].n, 1);
  ok("Slack channel bound from the team screen; its message taken once");

  await teamThread(search.id);

  // Team screen: a note to the desk, a failed event retried, a proposal accepted.
  await ops.teamMessageToDesk(desk, "회사 쪽은 메일이 편하다고 합니다.", "e2e@matchharper.com");
  await hhQuery("insert into public.headhunter_events (id, desk, due_at, kind, from_label, body, status, attempts, created_at) values ('e-failed-1', $1, now(), 'note', 'x', 'y', 'failed', 2, now())", [desk]);
  assert.equal(await ops.retryFailedEvents(["e-failed-1"]), 1);
  await hhQuery("insert into public.headhunter_files (path, body, updated_at) values ('playbook/proposals/opening-lines.md', '# Opening lines\n\nLead with their deployment.', now())");
  await assert.rejects(ops.acceptProposal("playbook/proposals/opening-lines.md", "playbook/../searches/x.md", "x"));
  await ops.acceptProposal("playbook/proposals/opening-lines.md", "playbook/opening-lines.md", "# Opening lines\n\nLead with their deployment.");
  const files = await hhQuery("select path from public.headhunter_files where path like 'playbook/%' order by path");
  assert.deepEqual(files.map((f) => f.path), ["playbook/opening-lines.md"]);
  ok("team note queued, failed event retried, proposal became playbook/opening-lines.md");
  const teamDesk = await ops.openTeamSearch({ company: "Acme", contacts: [{ name: "Kim", email: "kim@acme.example.com" }], note: "Acme이 ML 리드를 찾는다는 공고가 있습니다.", by: "e2e@matchharper.com" });
  ok(`team opened ${teamDesk}`);

  // Unsubscribe: the confirmation page does nothing; the button (or one-click POST) stops the desk.
  const token = search.reply_token;
  let r = await unsub.GET(req(`/api/email/headhunter-unsubscribe?t=${token}`));
  assert.equal(r.status, 200);
  assert.equal((await hhQuery("select suppressed_at from public.headhunter_searches where id = $1", [search.id]))[0].suppressed_at, null);
  r = await unsub.POST(req(`/api/email/headhunter-unsubscribe?t=${token}`, "List-Unsubscribe=One-Click", { "content-type": "application/x-www-form-urlencoded" }));
  assert.ok(r.status < 400);
  assert.notEqual((await hhQuery("select suppressed_at from public.headhunter_searches where id = $1", [search.id]))[0].suppressed_at, null);
  ok("unsubscribe: GET shows a page only, one-click POST stops the desk");
  process.exit(0);
}
