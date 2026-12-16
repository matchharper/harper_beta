import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { enqueueHeadhunterEvent, headhunterSlug, hhQuery, hhTransaction, ingestHeadhunterMessage, nextHeadhunterId, type Query } from "./db.server";

/**
 * 팀 화면(/ops/headhunter)이 읽고 쓰는 것. 팀은 책상의 파일과 대화를 읽고, 보류된 메시지를 내보내거나 버리고,
 * 책상이 물은 말에 답하고, 실패한 사건을 다시 돌린다. 보내기와 깨우기는 실행기(headhunter/)가 한다.
 */

export async function headhunterOverview() {
  const [searches, people, held, asks, failed, spend, runner] = await Promise.all([
    hhQuery(
      `select s.id, s.company, s.origin, s.created_at, s.closed_at, s.suppressed_at, s.contacts,
              (select count(*)::int from public.headhunter_links l where l.search_id = s.id) as people,
              (select count(*)::int from public.headhunter_links l where l.search_id = s.id and (l.consent->>'named')::boolean) as cleared,
              (select max(m.ts) from public.headhunter_messages m where m.desk = 'searches/' || s.id) as last_message,
              (select count(*)::int from public.headhunter_events e where e.desk = 'searches/' || s.id and e.status = 'pending' and not e.quiet and e.due_at <= now()) as due
         from public.headhunter_searches s order by s.created_at desc limit 200`,
    ),
    hhQuery(
      `select p.id, p.name, p.created_at, p.suppressed_at, p.talent_id is not null as career,
              array(select l.search_id from public.headhunter_links l where l.person_id = p.id) as searches,
              (select max(m.ts) from public.headhunter_messages m where m.desk = 'people/' || p.id and m.dir = 'in') as last_reply
         from public.headhunter_people p order by p.created_at desc limit 500`,
    ),
    hhQuery("select id, ts, desk, party, who, channel, subject, body, to_emails, intro_for from public.headhunter_messages where delivery = 'held' order by ts"),
    hhQuery(
      `select m.id, m.ts, m.desk, m.body from public.headhunter_messages m
        where m.party = 'team' and m.dir = 'out' and coalesce(m.meta->>'kind', 'ask') <> 'report'
          and not exists (select 1 from public.headhunter_messages a where a.desk = m.desk and a.party = 'team' and a.dir = 'in' and a.ts > m.ts)
        order by m.ts desc limit 100`,
    ),
    hhQuery("select id, desk, due_at, kind, from_label, body, attempts, wake_id from public.headhunter_events where status = 'failed' order by due_at desc limit 100"),
    hhQuery(
      "select count(*)::int as n from public.headhunter_wakes where at > now() - interval '7 days'",
    ),
    hhQuery("select max(finished_at) as last_finished, max(started_at) as last_started from public.headhunter_wakes"),
  ]);
  const [lookups] = await hhQuery("select coalesce(sum(cost_usd), 0)::numeric as usd, count(*)::int as n from public.headhunter_lookups where at > now() - interval '7 days'");
  // 만나자고 한 쪽이 실제로 만났는지를 회사 쪽과 후보 쪽으로 따로 센다(뷰: 20261215160000_headhunter_ledger.sql).
  const [connections] = await hhQuery("select * from public.headhunter_connection_counts");
  return { searches, people, held, asks, failed, connections, spend: { ...spend[0], lookups: lookups.usd, lookupCount: lookups.n }, runner: runner[0] };
}

/** 사람 평가 파일(pool/)은 프로필 주소의 해시로 끝난다. headhunter/src/store.ts의 normalizeRef·poolPath와 같은 계산이다. */
const poolSuffixes = (refs: unknown) =>
  (Array.isArray(refs) ? refs : []).map((ref) => {
    const norm = String(ref).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^(www\.|[a-z]{1,2}\.(?=linkedin\.com))/, "").replace(/[/?#]+$/, "");
    return `${createHash("sha256").update(norm).digest("hex").slice(0, 10)}.md`;
  });

/** 책상 하나: 파일, 대화, 사건, 깨우기 기록(최근 30번). */
export async function headhunterDesk(desk: string) {
  const [kind, id] = desk.split("/");
  if (!["searches", "people"].includes(kind) || !id) throw new Error("책상 이름을 확인해 주세요");
  const prefix = `${desk}/`;
  const [record] = await hhQuery(`select * from public.headhunter_${kind === "searches" ? "searches" : "people"} where id = $1`, [id]);
  if (!record) return null;
  // 사람 책상의 연락처는 팀 화면에서 보인다: 팀이 다른 길로 연락하거나 잘못 찾은 주소를 고칠 때 쓴다.
  const [files, messages, events, wakes, links, slack] = await Promise.all([
    hhQuery(
      `select path, body, updated_at, wake_id from public.headhunter_files where path like $1
          or ($2 and path like 'searches/%/people/' || $3 || '/%')
          or ($2 and path in (select 'searches/' || search_id || '/PITCH.md' from public.headhunter_links where person_id = $3))
          or ($2 and path like 'pool/%' and right(path, 13) = any($4::text[]))
        order by path`,
      [`${prefix.replace(/[%_\\]/g, "\\$&")}%`, kind === "people", id, poolSuffixes(record.refs)],
    ),
    hhQuery("select * from public.headhunter_messages where desk = $1 or intro_for = $1 order by ts, id", [desk]),
    hhQuery("select * from public.headhunter_events where desk = $1 order by due_at desc limit 100", [desk]),
    hhQuery(
      `select id, at, model, events, steps, conclusion, ended, turns, cost_usd, usage, runner, started_at, finished_at
         from public.headhunter_wakes where desk = $1 order by at desc limit 30`,
      [desk],
    ),
    kind === "searches"
      ? hhQuery(
          `select l.*, p.name, p.suppressed_at from public.headhunter_links l join public.headhunter_people p on p.id = l.person_id
            where l.search_id = $1 order by l.opened_at`,
          [id],
        )
      : hhQuery(
          `select l.*, s.company from public.headhunter_links l join public.headhunter_searches s on s.id = l.search_id
            where l.person_id = $1 order by l.opened_at`,
          [id],
        ),
    kind === "searches" ? hhQuery("select * from public.headhunter_slack_channels where search_id = $1", [id]) : Promise.resolve([]),
  ]);
  // 회사가 이 사람(들)에 대해 무엇을 들었고 그 뒤에 어떻게 됐는지.
  const ledger = await hhQuery(
    `select l.*, m.delivery from public.headhunter_ledger l left join public.headhunter_messages m on m.id = l.message_id
      where ${kind === "searches" ? "l.search_id = $1" : "l.person_id = $1"} order by l.at desc, l.id desc limit 200`,
    [id],
  );
  const lookups = kind === "people" ? await hhQuery("select * from public.headhunter_lookups where ref = any($1::text[]) order by at", [record.refs ?? []]) : [];
  const docs = await hhQuery("select id, title, body, version, seen_version, shared, updated_by, updated_at from public.headhunter_docs where desk = $1 order by updated_at desc", [desk]);
  const calls = await hhQuery(
    "select id, with_whom, goal, brief, questions, ending, minutes, planned_at, meet_url, status, transcript, started_at, ended_at, end_reason, created_at from public.headhunter_calls where desk = $1 order by created_at desc",
    [desk],
  );
  return { desk, kind, record, files, messages, events, wakes, links, slack, lookups, ledger, docs, calls };
}

/** 보류된 메시지를 내보낸다(실행기가 다음 차례에 보낸다). 고친 글이 있으면 그 글로 보내고, 원래 글은 돌아보기가 읽게 남긴다. */
export async function releaseHeldMessage(id: string, by: string, edited?: { text?: string; subject?: string }) {
  const rows = await hhQuery(
    `update public.headhunter_messages
        set delivery = 'queued', released_by = $2, body = coalesce($3, body), subject = coalesce($4, subject),
            meta = meta || jsonb_build_object('releasedBy', $2::text, 'editedByTeam', $3::text is not null or $4::text is not null)
                   || case when $3::text is not null and $3 <> body then jsonb_build_object('original', body) else '{}'::jsonb end
      where id = $1 and delivery = 'held' returning id`,
    [id, by, edited?.text?.trim() || null, edited?.subject?.trim() || null],
  );
  return rows.length > 0;
}

/** 보류된 메시지를 버린다. 쓴 책상은 다음에 깰 때 버려진 것과 이유를 본다. */
export async function discardHeldMessage(id: string, by: string, reason: string) {
  return hhTransaction(async (query) => {
    const [msg] = await query(
      "update public.headhunter_messages set delivery = 'discarded', released_by = $2, delivery_detail = $3 where id = $1 and delivery = 'held' returning desk, who, ts",
      [id, by, reason || null],
    );
    if (!msg) return false;
    await enqueueHeadhunterEvent(query, {
      desk: msg.desk, kind: "note", from: "the Harper team", quiet: !reason,
      text: `Your message to ${msg.who} (${new Date(msg.ts).toISOString().slice(0, 16).replace("T", " ")} UTC) was not sent: the Harper team discarded it${reason ? `. Their reason: ${reason}` : "."}`,
    });
    return true;
  });
}

/** 책상에 팀이 쓰는 말. 책상이 물은 말의 답이든, 팀이 먼저 건네는 말이든 같은 길로 간다. */
export async function teamMessageToDesk(desk: string, text: string, by: string) {
  return hhTransaction((query) =>
    ingestHeadhunterMessage(query, { desk, party: "team", who: "Harper team", channel: "team", text, meta: { by } }),
  );
}

/** 실패한 사건을 다시 돌리거나(다음 차례에 깨운다) 치운다. */
export async function retryFailedEvents(ids: string[]) {
  return (await hhQuery("update public.headhunter_events set status = 'pending', attempts = 0, due_at = now() where id = any($1::text[]) and status = 'failed' returning id", [ids])).length;
}
export async function dismissFailedEvents(ids: string[]) {
  return (await hhQuery("update public.headhunter_events set status = 'cancelled' where id = any($1::text[]) and status = 'failed' returning id", [ids])).length;
}

/** Slack 채널을 건에 잇는다(봇이 들어왔지만 어느 건인지 정하지 못한 채널). */
export async function bindSlackChannel(channelId: string, searchId: string, by: string) {
  return (
    await hhQuery(
      "update public.headhunter_slack_channels set search_id = $2, bound_by = $3, bound_at = now() where channel_id = $1 returning channel_id",
      [channelId, searchId, by],
    )
  ).length > 0;
}

export async function unboundSlackChannels() {
  return hhQuery("select * from public.headhunter_slack_channels where search_id is null order by channel_id");
}

/** 팀이 회사에 먼저 연락할 건을 연다(회사가 요청하지 않은 건). 실행기가 팀의 메모로 책상을 깨운다. */
export async function openTeamSearch(input: { company: string; contacts: { name: string; email: string }[]; note: string; by: string }) {
  return hhTransaction(async (query) => {
    let id = headhunterSlug(input.company) || "search";
    const [taken] = await query("select 1 from public.headhunter_searches where id = $1", [id]);
    if (taken) id = `${id}-${await nextHeadhunterId(query, "")}`;
    await query(
      `insert into public.headhunter_searches (id, company, contacts, origin, reply_token, created_at) values ($1, $2, $3, 'team', $4, now())`,
      [id, input.company, JSON.stringify(input.contacts), randomBytes(24).toString("hex").slice(0, 32)],
    );
    await ingestHeadhunterMessage(query, { desk: `searches/${id}`, party: "team", who: "Harper team", channel: "team", text: input.note, meta: { by: input.by } });
    return `searches/${id}`;
  });
}

/** 파일 하나를 쓴다(이전 본문은 이력으로). 실행기 headhunter/src/store.ts writeFile과 같다. */
async function writeFile(query: Query, path: string, body: string | null) {
  const [old] = await query("select body from public.headhunter_files where path = $1 for update", [path]);
  if (old) await query("insert into public.headhunter_file_history (path, body, replaced_at) values ($1, $2, now())", [path, old.body]);
  if (body === null) await query("delete from public.headhunter_files where path = $1", [path]);
  else
    await query(
      `insert into public.headhunter_files (path, body, updated_at) values ($1, $2, now())
       on conflict (path) do update set body = excluded.body, updated_at = now(), wake_id = null`,
      [path, body],
    );
}

/**
 * 책상들이 남긴 일하는 방법 제안(playbook/proposals/). 팀이 받아들이면 playbook/의 정본이 되어 모든 책상이 읽는다.
 */
export async function playbookFiles() {
  return hhQuery("select path, body, updated_at, wake_id from public.headhunter_files where path like 'playbook/%' order by path");
}

export async function acceptProposal(proposalPath: string, targetPath: string, body: string) {
  if (!proposalPath.startsWith("playbook/proposals/") || !/^playbook\/[a-z0-9][a-z0-9._/-]*\.md$/.test(targetPath) || targetPath.startsWith("playbook/proposals/") || targetPath.includes(".."))
    throw new Error("제안과 정본 경로를 확인해 주세요");
  await hhTransaction(async (query) => {
    await writeFile(query, targetPath, body);
    await writeFile(query, proposalPath, null);
  });
}

export async function dismissProposal(proposalPath: string) {
  if (!proposalPath.startsWith("playbook/proposals/") || proposalPath.includes("..")) throw new Error("제안 경로를 확인해 주세요");
  await hhTransaction((query) => writeFile(query, proposalPath, null));
}
