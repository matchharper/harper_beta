/**
 * Dev controls: clear a test account's recommendations, searches and chat so the
 * "기회 더 찾아줘" button can be pressed again from a clean slate.
 *
 * Only accounts in talent_test_accounts. Harper-connected recommendations stay: they carry
 * company-side state (introductions, meetings). User-imported links stay too.
 * Profile, Brief, Memory and goal (think) notes stay, so Harper still knows the person.
 */
import { CareerRoleResetConflict } from "./devWonderfulRoleReset";

type Query = (sql: string, parameters?: string[]) => Promise<Record<string, any>[]>;

export type OpportunityTestResetResult = {
  recommendations: number;
  searches: number;
  searchNotes: number;
  deletedMessageIds: number[];
};

// Transaction supplied by the caller. The account comes from the session, never from HTTP.
export async function resetOpportunityTest(
  query: Query,
  talentId: string,
  conversationId: string
): Promise<OpportunityTestResetResult> {
  const [test] = await query(`select public.is_talent_test_account($1::uuid) as ok`, [talentId]);
  if (!test?.ok)
    throw new CareerRoleResetConflict("테스트 계정(페르소나)에서만 쓸 수 있어요.");
  await query(
    `select pg_advisory_xact_lock(hashtextextended('talent-role-recommendation-change:' || $1, 0))`,
    [talentId]
  );
  const [conversation] = await query(
    `select id from public.talent_conversations where id=$1::uuid and user_id=$2::uuid for update`,
    [conversationId, talentId]
  );
  if (!conversation) throw new CareerRoleResetConflict("이 계정의 대화가 아니에요.");

  // Work notes of a search go with the search; goal notes keep the direction.
  const searchNotes = await query(
    `delete from public.talent_notes where talent_id=$1::uuid and kind='work' and matching_id is not null returning id`,
    [talentId]
  );
  // Candidates and memberships go with their matching (on delete cascade).
  const searches = await query(
    `delete from public.talent_matchings where talent_id=$1::uuid returning id`,
    [talentId]
  );
  const recommendations = await query(
    `delete from public.talent_opportunity_recommendation r
     where r.talent_id=$1::uuid
       and r.opportunity_type in ('external_jd','company')
       and r.kind is distinct from 'user_link_import'
       and not exists (select 1 from public.meeting_schedules x where x.recommendation_id=r.id)
       and not exists (select 1 from public.company_talent_relays x where x.recommendation_id=r.id)
       and not exists (select 1 from public.company_intro_candidates x where x.recommendation_id=r.id)
       and not exists (select 1 from public.career_opportunities x where x.recommendation_id=r.id)
     returning r.id`,
    [talentId]
  );
  // Earlier replies shape how Harper writes the next one, so the conversation starts empty.
  const messages = await query(
    `delete from public.talent_messages m
     where m.conversation_id=$1::uuid and m.user_id=$2::uuid
       and not exists (select 1 from public.company_talent_relays x where x.source_talent_message_id=m.id)
       and not exists (select 1 from public.talent_simulate_application x where x.message_id=m.id or x.start_offer_message_id=m.id)
     returning m.id`,
    [conversationId, talentId]
  );
  return {
    recommendations: recommendations.length,
    searches: searches.length,
    searchNotes: searchNotes.length,
    deletedMessageIds: messages.map((row) => Number(row.id)),
  };
}
