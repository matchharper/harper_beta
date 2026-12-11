import "server-only";

import { claimSlackTs, getThread } from "./store.server";
import type { NetworkThread } from "./types";

/**
 * /network 시험의 모든 기록은 이 Slack 채널에 남긴다(2026-12-10 사용자 결정). 대화 하나가 Slack 글타래 하나다:
 * 첫 글에 누구와의 대화인지 적고, 그 뒤 일어난 일(메일, 답장, 제출, 열람, 방문, 오류)을 댓글로 단다.
 *
 * 기록은 상대가 기다리는 일(요청 저장, Harper의 답장)을 늦추지 않는다: 호출한 쪽은 기다리지 않고 일을 계속하고,
 * 끝에서 done()으로 마저 보내지게만 한다. 실패는 로그에만 남긴다.
 */
export const NETWORK_SLACK_CHANNEL_ID = "C0CR3R23F8V";
const POST_TIMEOUT_MS = 5_000;

const escapeSlack = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Slack에 인용으로 넣는 글. 글 하나의 길이 한도(Slack 40,000자) 안에 들도록 자른다. */
export function slackQuote(value: string, limit = 6_000): string {
  const text = value.trim();
  const cut = text.length > limit ? `${text.slice(0, limit)}\n… (${text.length - limit}자 더 있음)` : text;
  return escapeSlack(cut).split("\n").map((line) => `> ${line}`).join("\n");
}

export const slackPlain = escapeSlack;

async function post(text: string, threadTs: string | null, broadcast = false): Promise<string | null> {
  const token = process.env.SLACK_BOT_TOKEN?.trim();
  if (!token) throw new Error("SLACK_BOT_TOKEN이 없어요");
  const response = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      channel: NETWORK_SLACK_CHANNEL_ID, text, mrkdwn: true, unfurl_links: false, unfurl_media: false,
      ...(threadTs ? { thread_ts: threadTs, ...(broadcast ? { reply_broadcast: true } : {}) } : {}),
    }),
    signal: AbortSignal.timeout(POST_TIMEOUT_MS),
  });
  const result = (await response.json().catch(() => null)) as { ok?: boolean; ts?: string; error?: string } | null;
  if (!response.ok || !result?.ok) throw new Error(`Slack chat.postMessage: ${result?.error ?? response.status}`);
  return result.ts ?? null;
}

/** 대화에 묶이지 않는 기록 한 줄(대화를 만들지 못했을 때의 요청 알림). 실패하면 던진다. */
export async function postNetworkSlackMessage(text: string): Promise<void> {
  await post(text, null);
}

function rootText(thread: NetworkThread, postUrl: string | null): string {
  const who = [thread.name, thread.company].filter(Boolean).join(" · ");
  return [
    `*/network* · ${slackPlain(thread.email)}${who ? ` · ${slackPlain(who)}` : ""}`,
    thread.origin === "outreach" ? `Harper가 먼저 보냄${postUrl ? ` · <${postUrl}|LinkedIn 글>` : ""}` : "/network에서 먼저 요청",
  ].join("\n");
}

/**
 * 한 대화의 Slack 기록. say()는 바로 돌아오고 글은 순서대로 나간다. 함수가 끝나기 전에 done()을 한 번 기다린다.
 */
export function networkSlackLog(threadId: string, postUrl: string | null = null) {
  let chain: Promise<void> = Promise.resolve();
  let root: string | null = null;

  const ensureRoot = async () => {
    if (root) return root;
    const thread = await getThread(threadId);
    if (!thread) throw new Error("기록할 대화를 찾지 못했어요");
    if (thread.slackTs) return (root = thread.slackTs);
    const ts = await post(rootText(thread, postUrl), null);
    if (!ts) throw new Error("Slack이 글의 ts를 주지 않았어요");
    return (root = await claimSlackTs(threadId, ts));
  };

  return {
    /** broadcast: 글타래 안에 달면서 채널에도 보인다(팀이 할 일이 생겼을 때). */
    say(text: string, options: { broadcast?: boolean } = {}) {
      chain = chain.then(async () => {
        await post(text, await ensureRoot(), options.broadcast);
      }).catch((error) => {
        console.error("[network/slack] log failed", { threadId, error: error instanceof Error ? error.message : String(error) });
      });
    },
    done: () => chain,
  };
}

export type NetworkSlackLog = ReturnType<typeof networkSlackLog>;
