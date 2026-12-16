// Slack out. A company that works in Slack shares a channel with Harper's own workspace
// (Slack Connect); the bot of that workspace posts there. The same bot tells the Harper team
// when a desk asks them something.
import type { DeskId, Store } from "../store.js";

const escape = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function postSlack(channel: string, text: string, threadTs?: string): Promise<{ ts: string }> {
  const token = process.env.HEADHUNTER_SLACK_BOT_TOKEN?.trim() || process.env.SLACK_BOT_TOKEN?.trim();
  if (!token) throw new Error("HEADHUNTER_SLACK_BOT_TOKEN is not set");
  const response = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ channel, text: escape(text), ...(threadTs ? { thread_ts: threadTs } : {}), unfurl_links: false }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as { ok?: boolean; ts?: string; error?: string };
  if (!data.ok || !data.ts) throw new Error(`Slack answered ${data.error ?? response.status}`);
  return { ts: data.ts };
}

// The team's channel holds one thread per search. Everything Harper asks or reports about the
// search, and about the people in it, goes there; a reply in it wakes Harper
// (src/lib/headhunter/slackInbound.server.ts).
export async function postTeamThread(store: Store, desk: DeskId, text: string, link: (desk: string) => string) {
  const channel = process.env.HEADHUNTER_TEAM_SLACK_CHANNEL?.trim();
  if (!channel) return null;
  const home = await teamThreadDesk(store, desk);
  let thread = await store.teamThread(home);
  if (!thread) {
    const [kind, id] = home.split("/");
    const title = kind === "searches" ? `${(await store.search(id))?.company ?? id} 채용 건` : kind === "people" ? `${(await store.person(id))?.name ?? id} 님과의 대화` : "매주 돌아보기";
    const root = await postSlack(channel, `*${title}*\n이 스레드에 답하면 Harper가 읽고 이어서 일합니다.\n${link(home)}`);
    await store.setTeamThread(home, channel, root.ts);
    thread = (await store.teamThread(home))!;
  }
  return postSlack(thread.channel, text, thread.ts);
}

// Something about the runner itself, outside any search's thread.
export async function notifyTeam(text: string) {
  const channel = process.env.HEADHUNTER_TEAM_SLACK_CHANNEL?.trim();
  if (channel) await postSlack(channel, text);
}

// Where a desk's news belongs: a person's goes with the search that asked for them last.
export async function teamThreadDesk(store: Store, desk: DeskId) {
  if (!desk.startsWith("people/")) return desk;
  const last = (await store.linksOfPerson(desk.split("/")[1])).at(-1);
  return last ? `searches/${last.search}` : desk;
}
