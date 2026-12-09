/**
 * User-authored feedback, inquiries, and customer-support messages always go
 * to this channel. Keep the destination in code so it cannot drift per
 * deployment environment; the bot token remains secret configuration.
 */
export const USER_FEEDBACK_SLACK_CHANNEL_ID = "C0BQWKFD058";

type SlackBlock = Record<string, unknown>;

type UserFeedbackSlackMessage = {
  client_msg_id?: string;
  mrkdwn?: boolean;
  blocks?: SlackBlock[];
  text: string;
};

export async function postUserFeedbackSlackMessage(
  message: UserFeedbackSlackMessage
) {
  return postHarperBotSlackMessage(USER_FEEDBACK_SLACK_CHANNEL_ID, message);
}

/** Harper 워크스페이스 봇으로 보낸다. channel에 사용자 ID를 넣으면 그 사람에게 DM으로 간다. */
export async function postHarperBotSlackMessage(
  channel: string,
  message: UserFeedbackSlackMessage
) {
  const token = process.env.SLACK_BOT_TOKEN?.trim();
  if (!token) {
    throw new Error("SLACK_BOT_TOKEN is required");
  }

  const response = await fetch("https://slack.com/api/chat.postMessage", {
    body: JSON.stringify({
      channel,
      ...message,
    }),
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    method: "POST",
  });
  const result = (await response.json().catch(() => null)) as {
    channel?: string;
    ts?: string;
    error?: string;
    ok?: boolean;
  } | null;

  if (!response.ok || !result?.ok) {
    throw new Error(
      `Slack chat.postMessage failed: ${result?.error ?? response.status}`
    );
  }
  return { channel: result.channel ?? channel, timestamp: result.ts ?? null };
}
