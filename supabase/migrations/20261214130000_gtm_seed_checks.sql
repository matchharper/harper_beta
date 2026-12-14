-- gtm agent seed checks (Shaun 12/14, E: the spam restart): each sending mailbox sends a real first mail's copy to
-- MailReach's seed mailboxes and reads where each copy landed (agent/seedChecks.ts, seedChecks.server.ts). Additive
-- only: the code treats the missing table as "no check yet".

create table if not exists public.gtm_seed_checks (
  id uuid primary key default gen_random_uuid(),
  -- The mailbox the seeds were sent from (lower-case address).
  mailbox text not null,
  -- Korea-time day the check started on, and its try that day (1, or 2 after a check that failed before sending).
  check_day date not null,
  attempt int not null default 1,
  -- The HTML shape sent (F): styled (today's mail) or plain (the same words and links without inline styles).
  shape text not null check (shape in ('styled', 'plain')),
  -- MailReach's seedlist (1–4) and its test: public_id reads it back, public_full_id goes in the mail's body.
  seedlist int,
  provider_test_id text,
  public_full_id text,
  -- starting → sending (seeds going out, a few a tick) → waiting (all out, reading MailReach) → done; or failed.
  status text not null check (status in ('starting', 'sending', 'waiting', 'done', 'failed')),
  -- The seeds our mails went to.
  sent_count int not null default 0,
  -- The personal Gmail seeds (gmail.com / googlemail.com) our mails went to, and where they landed.
  personal_gmail_total int,
  personal_gmail_inbox int,
  personal_gmail_tabs int,
  personal_gmail_spam int,
  personal_gmail_missing int,
  -- Every seed: [{ "email", "provider", "sent", "receivedIn" }], and MailReach's scores.
  results jsonb not null default '[]'::jsonb,
  btoc_score numeric,
  btob_score numeric,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- When the last seed went out (the wait for MailReach counts from it), and a tick's hold on the row while it sends.
  last_sent_at timestamptz,
  claimed_until timestamptz,
  completed_at timestamptz,
  unique (mailbox, check_day, attempt)
);

create index if not exists gtm_seed_checks_mailbox_created_idx on public.gtm_seed_checks (mailbox, created_at desc);
create index if not exists gtm_seed_checks_open_idx on public.gtm_seed_checks (status) where status in ('starting', 'sending', 'waiting');

alter table public.gtm_seed_checks enable row level security;
