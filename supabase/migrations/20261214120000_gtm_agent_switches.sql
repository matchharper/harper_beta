-- gtm agent switches (Shaun 12/14, the spam restart): three switches under the agent's 켜짐/꺼짐, and the restart's
-- 2-week window for follow-ups (agent/switches.ts). Additive only: the code before it never reads these, and the code
-- after it treats a row without them as before (all three follow 켜짐/꺼짐).

-- 첫 메일: candidate and customer-Role first mails, and finding and writing new people.
alter table public.gtm_agent_settings add column if not exists first_mail_enabled boolean not null default true;

-- 후속 메일: follow-ups.
alter table public.gtm_agent_settings add column if not exists followup_enabled boolean not null default true;

-- Ashley 답장 is the existing reply_agent_enabled (11/21, not read since 11/22, true on 12/14); read again from here.

-- Until when follow-ups have no 30% share of a mailbox's day (agent/followupGate.ts); set to 14 days ahead when
-- follow-ups come back on. Null: no window.
alter table public.gtm_agent_settings add column if not exists followup_share_free_until timestamptz;
