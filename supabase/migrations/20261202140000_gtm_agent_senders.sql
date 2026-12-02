-- gtm agent sending mailboxes (Shaun 12/2): the agent sends from more than one mailbox (ashley@matchharper.com through
-- Resend, ashley@talentharper.com through the Gmail API, more later). Additive only: the code before it never reads
-- these, and until Ops saves a list the agent sends from sender_email / sender_name as before (agent/senders.ts).

-- The mailboxes, in order: [{ "email", "name", "enabled", "dailyCap" }] (dailyCap null: only the day's cap).
alter table public.gtm_agent_settings add column if not exists senders jsonb not null default '[]'::jsonb;

-- Why and when the brake stopped a mailbox, by address: { "<email>": { "reason", "at", "since" } } (since: when Ops
-- turned it on again; its bounces and complaints count from then).
alter table public.gtm_agent_settings add column if not exists sender_brakes jsonb not null default '{}'::jsonb;
