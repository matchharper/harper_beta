/**
 * /network 대화를 처음부터 끝까지 실제 DB와 실제 모델로 돌린다. 메일과 Slack은 밖으로 나가지 않고 파일에 적힌다.
 * 받는 사람 역할을 하며 한 단계씩 진행하고, Harper가 보낸 메일과 Slack 기록을 그대로 읽는 데 쓴다.
 *
 *   HARPER_LOCAL_E2E=1 HARPER_LOCAL_MAIL_URL=http://127.0.0.1:9 RESEND_API_KEY=re_dryrun SLACK_BOT_TOKEN=xoxb-dryrun \
 *   NODE_ENV=development NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *   npx tsx --env-file=.env.local --tsconfig scripts/tsconfig.json scripts/networkDryRun.ts <dir> <명령> …
 *
 * 메일은 로컬 메일 경로(src/lib/email/transport.ts)로만 갈 수 있고, 그 주소를 이 스크립트가 받는다. 키도 가짜라
 * 무언가 새어 나가도 Resend·Slack이 받지 않는다. 위 값이 하나라도 다르면 시작하지 않는다.
 * DB에는 실제로 쓴다(.env.local이 가리키는 DB). 끝나면 `cleanup`으로 이 실행이 만든 줄을 지운다.
 *
 * 명령 (<name>은 대화 하나의 이름, 상태는 <dir>/state.json):
 *   outreach <name> <posts.json> <글 번호> <받는 주소>   글을 넣고 Harper가 첫 메일을 써서 보낸다
 *   open|visit|cta <name>                              메일 열람, 메일 속 링크 방문, 요청 버튼
 *   form <name> <요청.json>                             /network 제출({ email, kind, subject, body })
 *   reply <name> <보낸 주소> <본문.txt> [참조,참조]       메일 답장
 *   team <name> <본문.txt>                               팀원이 직접 쓰는 메일
 *   unsub <name>                                        메일 프로그램의 수신거부 버튼
 *   show <name>                                         대화 기록과 메모
 *   detail <name>                                       /ops 상세 패널이 받는 값을 <dir>/<name>.detail.json에
 *   cleanup                                             이 실행이 만든 글·대화·수신거부 줄을 지운다
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const env = process.env;
const mailUrl = env.HARPER_LOCAL_MAIL_URL ?? "";
if (
  env.HARPER_LOCAL_E2E !== "1" || !/^http:\/\/127\.0\.0\.1:\d+$/.test(mailUrl) ||
  env.RESEND_API_KEY !== "re_dryrun" || env.SLACK_BOT_TOKEN !== "xoxb-dryrun"
) {
  console.error("메일·Slack을 막는 값이 없어 시작하지 않아요 (파일 위 설명 참고).");
  process.exit(1);
}

const [dir, command, name, ...rest] = process.argv.slice(2);
const logFile = join(dir, "outbound.jsonl");
const stateFile = join(dir, "state.json");
type Saved = { threadId: string; postId?: string; code?: string | null; replyToken?: string; email: string };
const state: Record<string, Saved> = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2));
const printed: string[] = [];
const record = (entry: Record<string, unknown>) => {
  appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  printed.push(entry.kind === "mail"
    ? `\n📧 메일 → ${entry.to}${entry.cc ? ` (참조 ${entry.cc})` : ""}\nFrom: ${entry.from}\nReply-To: ${entry.replyTo}\nSubject: ${entry.subject}\nHeaders: ${JSON.stringify(entry.headers)}\n\n${entry.text}\n`
    : `\n💬 Slack${entry.threadTs ? (entry.broadcast ? " (글타래 + 채널)" : " (글타래)") : " (새 글)"}\n${entry.text}\n`);
};

// 밖으로 나가는 요청은 여기서 받는다. 나머지(DB, 모델)는 그대로 간다.
const realFetch = globalThis.fetch;
const messageIds = new Map<string, string>();
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  if (url.startsWith(mailUrl)) {
    const path = new URL(url).pathname;
    if ((init?.method ?? "GET") === "POST" && path === "/emails") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const id = `dry_${randomUUID()}`;
      messageIds.set(id, `<${id}@dryrun.matchharper.com>`);
      record({ kind: "mail", id, to: body.to, cc: body.cc, from: body.from, replyTo: body.reply_to, subject: body.subject, text: body.text, html: body.html, headers: body.headers, tags: body.tags });
      return json({ id });
    }
    const id = decodeURIComponent(path.split("/").pop() ?? "");
    return json({ id, message_id: messageIds.get(id) ?? `<${id}@dryrun.matchharper.com>` });
  }
  if (url.startsWith("https://slack.com/api/chat.postMessage")) {
    const body = JSON.parse(String(init?.body)) as { text: string; thread_ts?: string; reply_broadcast?: boolean };
    record({ kind: "slack", text: body.text, threadTs: body.thread_ts ?? null, broadcast: body.reply_broadcast === true });
    return json({ ok: true, ts: (Date.now() / 1000 + Math.random() / 1000).toFixed(6) });
  }
  if (/resend\.com|slack\.com|treg\.to/.test(url)) throw new Error(`dry run: ${url}에는 보내지 않아요`);
  return realFetch(input, init);
};

async function main() {
  const turn = await import("@/lib/network/outreach/turn.server");
  const store = await import("@/lib/network/outreach/store.server");
  const ops = await import("@/lib/network/outreach/ops.server");
  const track = await import("@/lib/network/outreach/track.server");
  const { getSupabaseAdmin } = await import("@/lib/server/candidateAccess");
  const { externalEmailHash } = await import("@/lib/org/agent/externalInvite.server");
  const saved = () => {
    const found = state[name];
    if (!found) throw new Error(`${name} 대화가 없어요`);
    return found;
  };

  if (command === "outreach") {
    const [file, index, toEmail] = rest;
    const yes = (value: unknown) => value === true || value === "True";
    const rows = (JSON.parse(readFileSync(file, "utf8")) as Array<Record<string, string>>).filter((row) =>
      yes(row.seeks_people) && ["파트타임", "외주"].includes(row.category) && row.text.length > 200 && row.text.length < 1800 &&
      (row.text.match(/[가-힣]/g) ?? []).length > 120);
    const row = rows[Number(index)];
    const url = row.url.split(/[?#]/)[0].replace(/\/+$/, "");
    const [post] = await store.insertNewPosts([{
      url, authorName: row.author || null, authorHeadline: row.headline || null, authorUrl: row.authorUrl || null, content: row.text,
      postedAt: new Date(row.postedAt).toISOString(), searchQuery: row.query || null, emails: [],
    }]);
    if (!post) throw new Error("이미 있는 글이에요");
    await store.updatePost(post.id, {
      seeks_people: true, category: row.category, poster: row.poster, organization: row.organization || null, roles: row.roles || null,
      location: row.location || null, korea: yes(row.korea), summary: row.summary || null,
    });
    const draft = await ops.draftOutreach({ postId: post.id, toEmail });
    console.log(`[요청 초안] ${draft.request.kind} · ${draft.request.subject}\n${draft.request.body}\n\n[팀 메모]\n${draft.note}`);
    const thread = await ops.sendDraft(draft, "00000000-0000-0000-0000-000000000000");
    const full = await store.getThread(thread.id);
    state[name] = { threadId: thread.id, postId: post.id, code: draft.code, replyToken: full?.replyToken, email: draft.toEmail };
    save();
    console.log(`링크: ${draft.link}`);
  } else if (command === "open") {
    const events = await store.listEvents(saved().threadId);
    const resendId = String(events.filter((event) => event.type === "mail_out").at(-1)?.meta.resendId ?? "");
    console.log(await track.recordMailOpened({ type: "email.opened", created_at: new Date().toISOString(), data: { email_id: resendId } }));
  } else if (command === "visit" || command === "cta") {
    console.log(await track.recordPageEvent(String(saved().code), command));
  } else if (command === "form") {
    const request = JSON.parse(readFileSync(rest[0], "utf8")) as { email: string; kind: "parttime"; subject: string; body: string };
    const { threadId, eventId } = await turn.recordFormRequest({
      ...request, code: state[name]?.code ?? null, pagePath: "/network", visitorId: null,
    });
    const thread = await store.getThread(threadId);
    state[name] ??= { threadId, replyToken: thread?.replyToken, email: request.email, code: null };
    save();
    await turn.answerFormRequest(threadId, eventId);
  } else if (command === "reply") {
    const [from, file, cc] = rest;
    const { threadId } = saved();
    const thread = await store.getThread(threadId);
    if (!thread) throw new Error("대화가 없어요");
    const last = (await store.listEvents(threadId)).filter((event) => event.type === "mail_out" && event.subject).at(-1);
    await turn.handleInboundMail({
      thread, jobId: `dryrun-${randomUUID()}`, from, subject: last?.subject?.startsWith("Re:") ? last.subject : `Re: ${last?.subject ?? ""}`,
      body: readFileSync(file, "utf8").trim(), messageId: `<${randomUUID()}@mail.dryrun.test>`, attachments: [],
      cc: cc ? cc.split(",") : [],
    });
  } else if (command === "team") {
    await ops.teamMail({ threadId: saved().threadId, body: readFileSync(rest[0], "utf8").trim(), sendId: randomUUID() }, "00000000-0000-0000-0000-000000000000");
  } else if (command === "unsub") {
    const slack = (await import("@/lib/network/outreach/slack.server")).networkSlackLog(saved().threadId);
    console.log(await turn.stopThread(saved().threadId, "mail_app", slack));
    await slack.done();
  } else if (command === "show") {
    const thread = await store.getThread(saved().threadId);
    console.log(JSON.stringify({ ...thread, draft: undefined }, null, 1));
    for (const event of await store.listEvents(saved().threadId)) {
      const meta = Object.keys(event.meta).length ? ` ${JSON.stringify(event.meta).slice(0, 220)}` : "";
      console.log(`- ${event.createdAt.slice(11, 19)} ${event.type}${meta}${event.subject ? `\n  제목: ${event.subject}` : ""}`);
    }
  } else if (command === "detail") {
    writeFileSync(join(dir, `${name}.detail.json`), JSON.stringify(await ops.threadDetail(saved().threadId)));
  } else if (command === "cleanup") {
    const admin = getSupabaseAdmin() as unknown as import("@supabase/supabase-js").SupabaseClient;
    for (const item of Object.values(state)) {
      await admin.from("network_threads").delete().eq("id", item.threadId);
      if (item.postId) await admin.from("network_posts").delete().eq("id", item.postId);
      await admin.from("external_contact_suppressions").delete().eq("email_hash", externalEmailHash(item.email));
    }
    console.log(`지움: 대화 ${Object.keys(state).length}개`);
  } else {
    throw new Error(`모르는 명령: ${command}`);
  }
  console.log(printed.join(""));
}

main().catch((error) => {
  console.log(printed.join(""));
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
