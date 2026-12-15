// Slack out. A company that works in Slack shares a channel with Harper's own workspace
// (Slack Connect); the bot of that workspace posts there. The same bot tells the Harper team
// when a desk asks them something.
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

// A line for the Harper team's channel, with a link to the desk on the team screen.
export async function notifyTeam(text: string) {
  const channel = process.env.HEADHUNTER_TEAM_SLACK_CHANNEL?.trim();
  if (!channel) return null;
  return postSlack(channel, text);
}
