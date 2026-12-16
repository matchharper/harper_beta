import "server-only";

import { hhQuery, hhTransaction, ingestHeadhunterMessage } from "./db.server";
import { postHeadhunterTeamSlack, slackApi } from "./slack.server";

type SlackUser = { real_name?: string; name?: string; profile?: { email?: string; real_name?: string; display_name?: string } };

async function slackUser(id: string): Promise<SlackUser | null> {
  const result = await slackApi<{ user?: SlackUser }>("users.info", { user: id }).catch(() => null);
  return result?.ok ? (result.user ?? null) : null;
}

const displayName = (user: SlackUser | null, fallback: string) =>
  user?.profile?.real_name || user?.real_name || user?.profile?.display_name || user?.name || fallback;

/**
 * Harper의 봇이 채널에 들어왔을 때(회사가 Slack Connect로 채널을 공유하고 봇을 넣었을 때). 채널에 있는 사람의 메일
 * 주소가 어느 검색의 연락처와 같으면 그 검색에 잇는다. 정할 수 없으면 팀 채널에 알리고 팀 화면에서 잇게 한다.
 */
export async function bindJoinedChannel(channel: string, team: string | null) {
  const [bound] = await hhQuery("select search_id from public.headhunter_slack_channels where channel_id = $1", [channel]);
  if (bound?.search_id) return bound.search_id as string;
  const members = await slackApi<{ members?: string[] }>("conversations.members", { channel, limit: "200" });
  const emails = new Set<string>();
  for (const id of members.members ?? []) {
    const email = (await slackUser(id))?.profile?.email?.trim().toLowerCase();
    if (email) emails.add(email);
  }
  const info = await slackApi<{ channel?: { name?: string } }>("conversations.info", { channel }).catch(() => null);
  const name = info?.channel?.name ?? null;
  const matches = emails.size
    ? await hhQuery(
        `select distinct s.id from public.headhunter_searches s, jsonb_array_elements(s.contacts) c
          where s.closed_at is null and lower(c->>'email') = any($1::text[])`,
        [[...emails]],
      )
    : [];
  const searchId = matches.length === 1 ? String(matches[0].id) : null;
  await hhQuery(
    `insert into public.headhunter_slack_channels (channel_id, team_id, search_id, name, bound_by, bound_at)
     values ($1, $2, $3, $4, $5, case when $3::text is null then null else now() end)
     on conflict (channel_id) do update set team_id = excluded.team_id, name = excluded.name,
       search_id = coalesce(public.headhunter_slack_channels.search_id, excluded.search_id),
       bound_by = coalesce(public.headhunter_slack_channels.bound_by, excluded.bound_by),
       bound_at = coalesce(public.headhunter_slack_channels.bound_at, excluded.bound_at)`,
    [channel, team, searchId, name, searchId ? "member address" : null],
  );
  if (!searchId) {
    await postHeadhunterTeamSlack(
      `:link: 헤드헌터 봇이 #${name ?? channel} 채널에 들어왔는데 어느 건의 채널인지 정하지 못했어요${matches.length > 1 ? `(후보 건 ${matches.length}개)` : ""}. 팀 화면에서 건에 이어 주세요.`,
    ).catch(() => {});
  }
  return searchId;
}

/**
 * 팀 채널에서 건의 스레드에 단 답. 그 스레드에서 답을 기다리는 책상이 하나면 그 책상을(사람 책상이 물었을 수 있다),
 * 없거나 여럿이면 건 책상을 깨운다. 여럿일 때는 무엇이 답을 기다리는지 함께 적어 Harper가 나눠 전하게 한다.
 * 스레드 밖의 글이나 다른 스레드는 받지 않는다.
 */
export async function ingestTeamThreadReply(args: { eventId: string; channel: string; user: string; text: string; ts: string; threadTs: string; files?: { name?: string }[] }) {
  const [thread] = await hhQuery("select desk from public.headhunter_team_threads where channel = $1 and ts = $2", [args.channel, args.threadTs]);
  if (!thread) return false;
  const home = String(thread.desk);
  const files = (args.files ?? []).map((f) => f.name).filter(Boolean);
  const text = [args.text.trim(), files.length ? `[Attached in Slack: ${files.join(", ")}]` : ""].filter(Boolean).join("\n\n");
  if (!text) return false;
  const name = displayName(await slackUser(args.user), "a teammate");
  // 이 건에 속한 책상: 건 자신과, 이 건이 마지막으로 찾은 사람들(headhunter/src/live/slack.ts teamThreadDesk와 같다).
  const waiting = await hhQuery(
    `with desks as (
       select $1::text as desk
       union select 'people/' || person_id from (
         select distinct on (person_id) person_id, search_id from public.headhunter_links order by person_id, opened_at desc) last
        where 'searches/' || last.search_id = $1)
     select m.desk, m.body from public.headhunter_messages m join desks d on d.desk = m.desk
      where m.party = 'team' and m.dir = 'out' and coalesce(m.meta->>'kind', 'ask') <> 'report'
        and not exists (select 1 from public.headhunter_messages a where a.desk = m.desk and a.party = 'team' and a.dir = 'in' and a.ts > m.ts)
      order by m.ts`,
    [home],
  );
  const desks = [...new Set(waiting.map((w) => String(w.desk)))];
  const desk = desks.length === 1 ? desks[0] : home;
  const open = desks.length > 1 ? `\n\n(In this search's Slack thread, where these were waiting for an answer:\n${waiting.map((w) => `- ${w.desk}: ${String(w.body).split("\n")[0].slice(0, 200)}`).join("\n")}\nPass on what belongs to another desk.)` : "";
  await hhTransaction((query) =>
    ingestHeadhunterMessage(query, {
      desk, party: "team", who: `${name} (Harper team)`, channel: "team", text: `${name}: ${text}${open}`, dedupeKey: `slack:${args.eventId}`, providerId: args.ts,
      meta: { slackChannel: args.channel, slackUser: args.user }, at: new Date(Number(args.ts) * 1000).toISOString(),
    }),
  );
  return true;
}

/** 이어진 채널에서 회사 사람이 쓴 메시지. 봇 자신의 메시지와 편집·삭제 같은 하위 종류는 받지 않는다. */
export async function ingestSlackMessage(args: { eventId: string; channel: string; user: string; text: string; ts: string; files?: { name?: string }[] }) {
  const [bound] = await hhQuery(
    "select c.search_id, s.company from public.headhunter_slack_channels c join public.headhunter_searches s on s.id = c.search_id where c.channel_id = $1",
    [args.channel],
  );
  if (!bound) return false;
  const user = await slackUser(args.user);
  const files = (args.files ?? []).map((f) => f.name).filter(Boolean);
  const text = [args.text.trim(), files.length ? `[Attached: ${files.join(", ")}]` : ""].filter(Boolean).join("\n\n");
  if (!text) return false;
  await hhTransaction((query) =>
    ingestHeadhunterMessage(query, {
      desk: `searches/${bound.search_id}`, party: "client", who: `${displayName(user, "someone")} (${bound.company}, on Slack)`, channel: "slack",
      text, fromEmail: user?.profile?.email ?? null, dedupeKey: `slack:${args.eventId}`, providerId: args.ts,
      meta: { slackChannel: args.channel, slackUser: args.user },
      at: new Date(Number(args.ts) * 1000).toISOString(),
    }),
  );
  return true;
}
