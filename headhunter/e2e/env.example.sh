# Source from harper_beta/ before headhunter/e2e/web.ts and `npm run hh -- tick`. Everything stays
# on this machine: a throwaway Postgres on 55432 (`npm run hh -- migrate` sets up the tables) and
# `node headhunter/e2e/mail-stub.mjs "$MAIL_STUB_FILE"` on 55025 standing in for Resend.
export HEADHUNTER_DATABASE_URL=postgres://postgres@127.0.0.1:55432/hh
export HARPER_LOCAL_E2E=1 HARPER_LOCAL_MAIL_URL=http://127.0.0.1:55025 RESEND_API_KEY=local-e2e-test
export NEXT_PUBLIC_SITE_URL=http://localhost:3620 HEADHUNTER_TEAM_SLACK_CHANNEL=
export HEADHUNTER_SLACK_SIGNING_SECRET=local-test-secret HEADHUNTER_SLACK_BOT_TOKEN=xoxb-local-test
export OPENAI_API_KEY=unused-in-e2e GEMINI_API_KEY=unused-in-e2e   # web modules build clients at import
export MAIL_STUB_FILE="${MAIL_STUB_FILE:-$PWD/headhunter/workspace/e2e-mail.jsonl}"
export TSX_TSCONFIG_PATH="$PWD/tsconfig.json"
