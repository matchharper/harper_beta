import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const DESK_SRC = path.join(ROOT, "desk");
export const TIME_ZONE = "Asia/Seoul";

export const config = {
  models: {
    search: process.env.HH_SEARCH_MODEL ?? "claude-opus-5-5",
    person: process.env.HH_PERSON_MODEL ?? "claude-opus-5-5",
    researcher: process.env.HH_RESEARCHER_MODEL ?? "claude-sonnet-5-5",
    persona: process.env.HH_PERSONA_MODEL ?? "claude-sonnet-5-5",
  },
  // Resource limits for one wake. They stop a runaway loop; they are not a quality control.
  wake: { maxTurns: 80, maxBudgetUsd: 6, maxMinutes: 15 },
  research: { maxTurns: 60, maxBudgetUsd: 3, maxMinutes: 20 },
  // New people Harper may approach in one day, across all searches. A new sending domain
  // that mails more cold recipients than this is treated as a bulk sender.
  limits: { newPeoplePerDay: 30 },
  // Desks woken at the same time by one runner, and how often it looks for due work.
  runner: { concurrency: Number(process.env.HH_CONCURRENCY ?? 4), pollSeconds: Number(process.env.HH_POLL_SECONDS ?? 20) },
  // Always-loaded files are shown up to this many characters; the header says so when cut.
  coreFileChars: 14_000,
  threadChars: 30_000,
};

// The Claude Code process started by the SDK reads only these from the environment.
// The key is taken from the process environment, or from harper_beta/.env.local when the
// harness runs from this checkout. It is never printed.
export function loadEnv() {
  const wanted = [
    "ANTHROPIC_API_KEY", "DATABASE_URL", "HEADHUNTER_DATABASE_URL", "HEADHUNTER_DELIVERY", "RESEND_API_KEY", "EMAIL_REPLY_DOMAIN",
    "NEXT_PUBLIC_SITE_URL", "SLACK_BOT_TOKEN", "HEADHUNTER_SLACK_BOT_TOKEN", "HEADHUNTER_TEAM_SLACK_CHANNEL", "TREG_API_KEY", "HEADHUNTER_RESEARCH_DATABASE_URL",
  ];
  const file = path.resolve(ROOT, "..", ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match || !wanted.includes(match[1]) || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

// A config directory of its own keeps the operator's personal Claude Code settings,
// plugins, memory and connectors out of Harper's sessions.
export function agentEnv(): Record<string, string | undefined> {
  const configDir = path.join(ROOT, ".runtime", "claude-config");
  fs.mkdirSync(configDir, { recursive: true });
  return {
    ...process.env,
    CLAUDE_CONFIG_DIR: configDir,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_AGENT_SDK_CLIENT_APP: "harper-headhunter/0.1",
  };
}
