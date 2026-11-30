import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

// Web and DB can roll out separately. A missing routine is the only case that
// uses the earlier path: a connection error may follow a successful commit.
// All three routines are installed by the same migration.
let unavailableUntil = 0;

export async function callCareerChatRpc<T>(
  admin: TalentAdminClient,
  name: "admit_career_chat_input" | "claim_career_chat_inputs" | "commit_career_chat_reply",
  args: Record<string, unknown>,
): Promise<T | undefined> {
  if (unavailableUntil > Date.now()) return undefined;
  const { data, error } = await admin.rpc(name as never, args as never);
  if (error?.code === "PGRST202") {
    unavailableUntil = Date.now() + 60_000;
    return undefined;
  }
  if (error) throw new Error(error.message);
  return data as T;
}
