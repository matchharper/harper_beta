-- A talent can stop the emails Harper's career agent sends on its own (scheduled and background updates,
-- talent_opportunity_delivery with runContract career_agent_v1) with one click, from the List-Unsubscribe header or
-- the link in the mail's footer, or from the Account settings toggle. Null means subscribed. Replies to the talent's
-- own emails and the chat in Harper are not affected. Additive: existing rows stay subscribed.
alter table public.talent_setting
  add column if not exists career_email_unsubscribed_at timestamptz;
