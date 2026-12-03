import {
  CareerRoleResetConflict,
  resetInternalRoleRecommendation,
} from "./devWonderfulRoleReset";

// Demo-only internal Role in Harper's own workspace, so the company side
// (Slack, /org) can be shown after a talent requests an introduction.
// testOnly keeps it out of matching, scheduled fit and real recommendations;
// only accounts that clicked the dev control are added to testTalentIds.
export const HARPER_INTERNAL_TEST_ROLE_ID =
  "4c95b7f5-d35d-4b8c-b595-41abe46153a5";
export const HARPER_INTERNAL_TEST_ROLE_FIXTURE =
  "harper-founding-engineer-internal-v1";
export const HARPER_INTERNAL_TEST_ROLE_LABEL =
  "Harper Founding Engineer (내부)";
// The paused real Harper Role whose JD and hiring criteria the fixture copies.
const HARPER_SOURCE_ROLE_ID = "3bb22f4a-1c13-4bf1-be07-6034605d6840";

type Query = (
  sql: string,
  parameters?: string[]
) => Promise<Record<string, any>[]>;

// Transaction supplied by the caller. Never accept a target account/role from HTTP.
export async function resetHarperInternalRoleRecommendation(
  query: Query,
  talentId: string
) {
  await query(
    `select pg_advisory_xact_lock(hashtextextended('dev-fixture-role:' || $1, 0))`,
    [HARPER_INTERNAL_TEST_ROLE_FIXTURE]
  );
  const created = await query(
    `insert into public.company_roles
       (role_id, company_workspace_id, name, description, description_summary, summary,
        type, location_text, work_mode, country_code, seniority_level, source_type, status, information)
     select $1::uuid, company_workspace_id, name, description, description_summary, summary,
       type, location_text, work_mode, country_code, seniority_level, 'internal', 'active',
       jsonb_build_object('testOnly', true, 'testFixture', $2::text, 'testTalentIds', '[]'::jsonb)
     from public.company_roles where role_id=$3::uuid
     on conflict (role_id) do nothing
     returning role_id`,
    [
      HARPER_INTERNAL_TEST_ROLE_ID,
      HARPER_INTERNAL_TEST_ROLE_FIXTURE,
      HARPER_SOURCE_ROLE_ID,
    ]
  );
  if (created.length) {
    // The insert trigger creates the internal extension row; give it the
    // source Role's hiring criteria so the company-side LLM can use them.
    await query(
      `update public.company_internal_roles target set request=source.request
       from public.company_internal_roles source
       where target.role_id=$1::uuid and source.role_id=$2::uuid`,
      [HARPER_INTERNAL_TEST_ROLE_ID, HARPER_SOURCE_ROLE_ID]
    );
  }
  const [role] = await query(
    `select role_id from public.company_roles where role_id=$1::uuid
     and source_type='internal' and status='active'
     and information->>'testOnly'='true' and information->>'testFixture'=$2 for update`,
    [HARPER_INTERNAL_TEST_ROLE_ID, HARPER_INTERNAL_TEST_ROLE_FIXTURE]
  );
  if (!role)
    throw new CareerRoleResetConflict(
      "Harper 내부 테스트 Role이 없거나 채용 중이 아닙니다."
    );
  // A dev user's explicit click opts only that account into this one fixture.
  await query(
    `update public.company_roles set information=jsonb_set(information,'{testTalentIds}',
     coalesce(information->'testTalentIds','[]'::jsonb) || jsonb_build_array($1::text))
     where role_id=$2::uuid and not coalesce(information->'testTalentIds','[]'::jsonb) ? $1::text`,
    [talentId, HARPER_INTERNAL_TEST_ROLE_ID]
  );
  return resetInternalRoleRecommendation(query, talentId, {
    roleId: HARPER_INTERNAL_TEST_ROLE_ID,
    label: HARPER_INTERNAL_TEST_ROLE_LABEL,
  });
}
