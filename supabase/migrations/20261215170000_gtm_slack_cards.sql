-- Slack #gtm-talent (Shaun 12/15): one card per person who answers Ashley, and one alert message a day. Additive only.

-- The person's card: where it is ({ ts, thread }), what it showed ({ stamp, lastId, waiting, postedAt }), and the lines
-- Ashley wrote about them ({ notes }) (src/lib/gtmPlays/agent/replyCards.server.ts).
alter table public.gtm_agent_people add column if not exists reply_card jsonb;

-- Today's alert message ({ day, ts, notices }) (src/lib/gtmPlays/agent/alerts.server.ts).
alter table public.gtm_agent_settings add column if not exists alert_digest jsonb;
