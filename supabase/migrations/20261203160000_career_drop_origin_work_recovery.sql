-- Ending a turn no longer wakes its conversation again for its own unfinished origin work
-- (docs/career-agent-harness-ko.md, 2026-12-03).
--
-- 20261113155021 added career_recover_origin_work: whenever a Career invocation of a conversation
-- completed, every origin-route delegated work of that conversation still running or ready got a new
-- revision and a work_update event, which started another invocation. Under the previous runtime this
-- resumed an origin turn that ended before it reported the work with manage_work wait or finish.
--
-- The Harper runtime (production since 2026-11-30) has no manage_work. Its delegate starts independent
-- work only, and its replaces sends an update to an older origin work back to the same conversation as
-- a ready work. Nothing in that conversation can then mark the work waiting or finished, so each woken
-- turn ended, the trigger woke the next one, and the loop ran once a minute without end. In production
-- six such works in five conversations ran from 2026-11-30 until they were set to waiting by hand on
-- 2026-12-03 14:55 KST: about 10,000 model calls and $130 on 12-02 alone, each turn ending in
-- [[NO_REPLY]] and an empty assistant row.
--
-- Origin work the Harper runtime still keeps is the mail-thread wait, and code manages it end to end
-- (src/lib/career/harper/mailWait.ts: start then wait, re-armed before a woken turn ends, finished when
-- it can't be). A Harper reply cut off mid-turn resumes from its checkpoint. An update to an origin work
-- still wakes its conversation once through manage_career_work's work_update event.
begin;
drop trigger if exists career_recover_origin_work on public.talent_external_operations;
drop function if exists public.career_recover_origin_work_v1();
commit;
