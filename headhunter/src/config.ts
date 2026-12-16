import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const DESK_SRC = path.join(ROOT, "desk");
export const TIME_ZONE = "Asia/Seoul";

export const config = {
  // A Claude Code session keeps a desk this long after its last command.
  session: { leaseMinutes: 60, refireMinutes: 20 },
  // New people Harper may approach in one day, across all searches. A new sending domain
  // that mails more cold recipients than this is treated as a bulk sender.
  limits: { newPeoplePerDay: 30 },
  // How often the runner looks for due work.
  runner: { pollSeconds: Number(process.env.HH_POLL_SECONDS ?? 20) },
  // Always-loaded files are shown up to this many characters; the header says so when cut.
  coreFileChars: 14_000,
  threadChars: 30_000,
};

// Taken from the process environment, or from harper_beta/.env.local when the harness runs from
// this checkout. No model key is among them: Harper is woken as a Claude Code session.
export function loadEnv() {
  const wanted = [
    "DATABASE_URL", "HEADHUNTER_DATABASE_URL", "HEADHUNTER_DELIVERY", "RESEND_API_KEY", "EMAIL_REPLY_DOMAIN",
    "NEXT_PUBLIC_SITE_URL", "SLACK_BOT_TOKEN", "HEADHUNTER_SLACK_BOT_TOKEN", "HEADHUNTER_TEAM_SLACK_CHANNEL", "TREG_API_KEY", "HEADHUNTER_RESEARCH_DATABASE_URL",
    "HEADHUNTER_WAKE", "HEADHUNTER_ROUTINE_URL", "HEADHUNTER_ROUTINE_TOKEN",
  ];
  const file = path.resolve(ROOT, "..", ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match || !wanted.includes(match[1]) || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}
