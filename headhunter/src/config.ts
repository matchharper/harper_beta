import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const DESK_SRC = path.join(ROOT, "desk");
export const TIME_ZONE = "Asia/Seoul";

export const config = {
  // Research inside one wake may run for an hour; the desk is kept longer than that after the
  // session's last command, so that it is still held when the research comes back.
  session: { leaseMinutes: 90, refireMinutes: 20, researchMinutes: 60 },
  // New people Harper may approach in one day, across all searches. A new sending domain
  // that mails more cold recipients than this is treated as a bulk sender.
  limits: { newPeoplePerDay: 30 },
  // How often the runner looks for due work.
  runner: { pollSeconds: Number(process.env.HH_POLL_SECONDS ?? 20) },
  // Always-loaded files are shown up to this many characters; the header says so when cut.
  coreFileChars: 14_000,
  threadChars: 30_000,
};

// Taken from the process environment, or from harper_beta/.env.local and .env.meet.local when the harness runs from
// this checkout. No model key is among them: Harper is woken as a Claude Code session.
export function loadEnv() {
  const wanted = [
    "DATABASE_URL", "HEADHUNTER_DATABASE_URL", "HEADHUNTER_DELIVERY", "RESEND_API_KEY", "EMAIL_REPLY_DOMAIN",
    "NEXT_PUBLIC_SITE_URL", "SLACK_BOT_TOKEN", "HEADHUNTER_SLACK_BOT_TOKEN", "HEADHUNTER_TEAM_SLACK_CHANNEL", "TREG_API_KEY", "OPENALEX_API_KEY", "HEADHUNTER_RESEARCH_DATABASE_URL",
    "HEADHUNTER_WAKE", "HEADHUNTER_ROUTINE_URL", "HEADHUNTER_ROUTINE_TOKEN",
    "HEADHUNTER_MEET_USER", "HEADHUNTER_GOOGLE_SERVICE_ACCOUNT_EMAIL", "HEADHUNTER_GOOGLE_PRIVATE_KEY", "RECALL_API_KEY", "RECALL_REGION",
    "GTM_OUTREACH_GMAIL_USER", "GTM_OUTREACH_GMAIL_SERVICE_ACCOUNT_EMAIL", "GTM_OUTREACH_GMAIL_PRIVATE_KEY",
  ];
  // The meeting keys (Recall, Google) live in .env.meet.local, beside the rest.
  for (const name of [".env.local", ".env.meet.local"]) {
    const file = path.resolve(ROOT, "..", name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (!match || !wanted.includes(match[1]) || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  }
}
