import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { getCareerDevSqlClient } from "@/lib/career/devSql";
import type { CareerDemoStatus } from "./demoContract";

// Real, completed runs of the same person's profile (Hojin Kim persona test
// accounts), saved outside git because they hold real profile text.
const FIXTURE_DIR = path.join(process.cwd(), ".local/demo");
const fixturePath = (name: "recommendation" | "application") =>
  path.join(FIXTURE_DIR, `${name}.json`);

export type DemoMessage = {
  role: string;
  message_type: string;
  content: string;
  thinking_logs: unknown;
  payload: Record<string, any>;
  created_at: string;
  sourceId: number;
};

export type DemoOpportunity = {
  roleId: string | null;
  companyWorkspaceId: string | null;
  opportunityType: string;
  rank: number | null;
  explanation: string | null;
};

export type RecommendationFixture = {
  capturedAt: string;
  source: { userId: string; requestMessageId: number };
  messages: DemoMessage[];
  opportunities: DemoOpportunity[];
  matching: {
    title: string;
    description: string | null;
    criteria: unknown;
    candidates: Array<Record<string, unknown>>;
  } | null;
};

export type ApplicationFixture = {
  capturedAt: string;
  source: { userId: string; requestMessageId: number };
  roleId: string | null;
  companyName: string | null;
  roleName: string | null;
  /** The captured account's address, which Harper filled into the forms. */
  sourceEmail: string | null;
  messages: DemoMessage[];
  email: { subject: string; body: string };
};

async function save(name: "recommendation" | "application", data: unknown) {
  await mkdir(FIXTURE_DIR, { recursive: true, mode: 0o700 });
  await writeFile(fixturePath(name), JSON.stringify(data), { mode: 0o600 });
}

export async function readDemoFixture<T>(name: "recommendation" | "application") {
  try {
    return JSON.parse(await readFile(fixturePath(name), "utf8")) as T;
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return null;
    throw error;
  }
}

export async function readCareerDemoStatus(): Promise<CareerDemoStatus> {
  const recommendation = await readDemoFixture<RecommendationFixture>("recommendation");
  const application = await readDemoFixture<ApplicationFixture>("application");
  return {
    recommendationFixture: recommendation
      ? { capturedAt: recommendation.capturedAt, opportunities: recommendation.opportunities.length }
      : null,
    applicationFixture: application
      ? { capturedAt: application.capturedAt, companyName: application.companyName, roleName: application.roleName }
      : null,
  };
}

/** The assistant rows one completed reply wrote after the request, without its
 * preface (the live turn shows its own) and without cards tied to that account's
 * browser sessions. */
async function readReplyMessages(userId: string, requestMessageId: number) {
  const sql = getCareerDevSqlClient();
  const [request] = await sql`select conversation_id from public.talent_messages
    where id = ${requestMessageId} and user_id = ${userId}::uuid and role = 'user'`;
  if (!request) throw new Error("요청 메시지를 찾지 못했습니다.");
  const [next] = await sql`select min(id) id from public.talent_messages
    where user_id = ${userId}::uuid and conversation_id = ${request.conversation_id}::uuid
      and role = 'user' and id > ${requestMessageId} and message_type <> 'career_turn_stop'`;
  const rows = await sql`select id, role, message_type, content, thinking_logs, payload, created_at
    from public.talent_messages where user_id = ${userId}::uuid and conversation_id = ${request.conversation_id}::uuid
      and id > ${requestMessageId} and (${next?.id ?? null}::bigint is null or id < ${next?.id ?? null}::bigint)
      and role = 'assistant' and message_type in ('chat', 'career_turn_activity', 'career_form')
      and not coalesce(payload, '{}') ? 'careerPrefaceReplyId'
    order by id`;
  const final = rows.findLast((row) => row.message_type === "chat" && row.payload?.workPending === false);
  if (!final) throw new Error("요청에 대한 완료된 답을 찾지 못했습니다.");
  return {
    conversationId: String(request.conversation_id),
    messages: rows.filter((row) => Number(row.id) <= Number(final.id)).map((row) => ({
      role: row.role,
      message_type: row.message_type,
      content: row.content,
      thinking_logs: row.thinking_logs,
      payload: row.payload ?? {},
      created_at: new Date(row.created_at).toISOString(),
      sourceId: Number(row.id),
    })) satisfies DemoMessage[],
    startedAt: rows[0]?.created_at,
    finishedAt: final.created_at,
  };
}

export async function captureCareerDemoRecommendation(args: { userId: string; requestMessageId: number }) {
  const sql = getCareerDevSqlClient();
  const reply = await readReplyMessages(args.userId, args.requestMessageId);
  const final = reply.messages.at(-1)!;
  const [request] = await sql`select created_at from public.talent_messages where id = ${args.requestMessageId}`;
  const recommendations = await sql`select r.id, r.role_id, r.company_workspace_id, r.opportunity_type, r.rank, r.fit_summary,
      (select m.explanation from public.talent_opportunity_memberships m where m.recommendation_id = r.id and m.explanation is not null order by m.created_at limit 1) explanation,
      (select m.matching_id from public.talent_opportunity_memberships m where m.recommendation_id = r.id and m.matching_id is not null order by m.created_at limit 1) matching_id
    from public.talent_opportunity_recommendation r
    where r.talent_id = ${args.userId}::uuid and r.created_at between ${request.created_at} and ${final.created_at}
    order by r.rank nulls last, r.created_at`;
  const matchingId = recommendations.find((row) => row.matching_id)?.matching_id;
  let matching: RecommendationFixture["matching"] = null;
  if (matchingId) {
    const [row] = await sql`select title, description, criteria from public.talent_matchings where id = ${matchingId}::uuid`;
    const candidates = await sql`select number, role_id, company_workspace_id, first_seen_at, angles, latest_score
      from public.talent_matching_candidates where matching_id = ${matchingId}::uuid order by number`;
    matching = row
      ? { title: row.title, description: row.description, criteria: row.criteria, candidates: candidates.map((c) => ({ ...c })) }
      : null;
  }
  const fixture: RecommendationFixture = {
    capturedAt: new Date().toISOString(),
    source: args,
    messages: reply.messages,
    opportunities: recommendations.map((row) => ({
      roleId: row.role_id,
      companyWorkspaceId: row.company_workspace_id,
      opportunityType: row.opportunity_type,
      rank: row.rank,
      explanation: row.explanation ?? row.fit_summary,
    })),
    matching,
  };
  await save("recommendation", fixture);
  return { messages: fixture.messages.length, opportunities: fixture.opportunities.length, candidates: matching?.candidates.length ?? 0 };
}

export async function captureCareerDemoApplication(args: {
  userId: string;
  requestMessageId: number;
  email: { subject: string; body: string };
}) {
  const sql = getCareerDevSqlClient();
  const reply = await readReplyMessages(args.userId, args.requestMessageId);
  const form = reply.messages.find((row) => row.message_type === "career_form");
  const roleId =
    (form?.payload?.relatedRefs as Array<{ type: string; id: string }> | undefined)?.find((ref) => ref.type === "role")?.id ?? null;
  const [role] = roleId
    ? await sql`select r.name, w.company_name from public.company_roles r
        left join public.company_workspace w on w.company_workspace_id = r.company_workspace_id where r.role_id = ${roleId}::uuid`
    : [];
  const [login] = await sql`select email from public.talent_users where user_id = ${args.userId}::uuid`;
  const fixture: ApplicationFixture = {
    capturedAt: new Date().toISOString(),
    source: { userId: args.userId, requestMessageId: args.requestMessageId },
    sourceEmail: login?.email ?? null,
    roleId,
    companyName: role?.company_name ?? null,
    roleName: role?.name ?? null,
    messages: reply.messages,
    email: args.email,
  };
  await save("application", fixture);
  return { messages: fixture.messages.length, roleId, company: fixture.companyName, hasForm: Boolean(form) };
}
