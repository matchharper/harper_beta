import "server-only";
import { getCareerDevSqlClient } from "@/lib/career/devSql";
import { readDemoFixture, type RecommendationFixture } from "./demoFixtures.server";
import { insertReplyMessages, readLiveTurn, stopLiveTurn } from "./demoReplay.server";

/** Ends the live recommendation turn and shows the result of a completed real run:
 * the reply with its work log, the saved opportunities and the reviewed list. */
export async function skipCareerDemoRecommendation(userId: string) {
  const fixture = await readDemoFixture<RecommendationFixture>("recommendation");
  if (!fixture) throw new Error("추천 결과 데이터가 없습니다.");
  const sql = getCareerDevSqlClient();
  const turn = await readLiveTurn(sql, userId);
  await stopLiveTurn(turn, sql);
  await insertReplyMessages({ turn, messages: fixture.messages, sql });

  let matchingId: string | null = null;
  if (fixture.matching) {
    const [matching] = await sql`insert into public.talent_matchings (talent_id, title, description, criteria)
      values (${userId}::uuid, ${fixture.matching.title}, ${fixture.matching.description},
        ${sql.json(fixture.matching.criteria as never)}) returning id`;
    matchingId = String(matching.id);
    // One statement: the reviewed list has about 1,500 entries.
    await sql`insert into public.talent_matching_candidates
        (matching_id, number, talent_id, role_id, company_workspace_id, first_seen_at, angles, latest_score)
      select ${matchingId}::uuid, c.number, ${userId}::uuid, c.role_id, c.company_workspace_id, now(), c.angles, c.latest_score
      from jsonb_to_recordset(${sql.json(fixture.matching.candidates as never)}::jsonb)
        as c(number int, role_id uuid, company_workspace_id uuid, angles text[], latest_score real)
      where (c.role_id is null or exists(select 1 from public.company_roles r where r.role_id = c.role_id))
        and (c.company_workspace_id is null or exists(select 1 from public.company_workspace w where w.company_workspace_id = c.company_workspace_id))`;
  }

  let saved = 0;
  for (const opportunity of fixture.opportunities) {
    const [existing] = opportunity.roleId
      ? await sql`select id from public.talent_opportunity_recommendation where talent_id = ${userId}::uuid and role_id = ${opportunity.roleId}::uuid`
      : await sql`select id from public.talent_opportunity_recommendation where talent_id = ${userId}::uuid
          and role_id is null and company_workspace_id = ${opportunity.companyWorkspaceId}::uuid`;
    let recommendationId = existing?.id as string | undefined;
    if (!recommendationId) {
      const [row] = await sql`insert into public.talent_opportunity_recommendation
          (talent_id, role_id, company_workspace_id, kind, opportunity_type, rank, fit_summary, evidence)
        values (${userId}::uuid, ${opportunity.roleId}, ${opportunity.companyWorkspaceId}, 'career_agent',
          ${opportunity.opportunityType}, ${opportunity.rank}, ${opportunity.explanation},
          ${sql.json({ replyId: turn.replyId } as never)}) returning id`;
      recommendationId = String(row.id);
    }
    // Harper's list is the set of active memberships (the career_agent kind gets no automatic one).
    await sql`insert into public.talent_opportunity_memberships
        (talent_id, matching_id, recommendation_id, role_id, company_workspace_id, explanation, rank)
      values (${userId}::uuid, ${matchingId}, ${recommendationId}::uuid, ${opportunity.roleId},
        ${opportunity.companyWorkspaceId}, ${opportunity.explanation}, ${opportunity.rank})`;
    saved += 1;
  }
  return { replyId: turn.replyId, opportunities: saved, matchingId };
}
