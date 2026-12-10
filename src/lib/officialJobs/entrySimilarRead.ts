import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readPreparedForPosting } from "@/lib/career/postOnboardingContext";
import { PREPARED_PUBLIC_POSTINGS, pickEntrySimilarPlaces } from "./preparedRoles";

/**
 * The similar roles a card sign-up on this posting would save now; empty when none is prepared. It picks from the whole
 * prepared list: the ten Harper's prompt shows can be mostly postings on job boards Harper cannot apply to.
 *
 * Read only, and kept apart from entrySimilar.server.ts (which saves them through Career's opportunity store): the
 * posting page (a Pages Router page) reads it in getServerSideProps, and the Pages Router build refuses any module
 * whose imports reach "server-only" or next/server's after (12/10: the Vercel build failed on that chain).
 */
export async function readOfficialJobSimilarPlaces(
  admin: TalentAdminClient,
  officialJobId: string,
  exclude?: ReadonlySet<string>
) {
  const prepared = await readPreparedForPosting({ admin, publicLimit: PREPARED_PUBLIC_POSTINGS }, officialJobId);
  return pickEntrySimilarPlaces(prepared, undefined, exclude);
}
