import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

/** The switch under a reply's checklist: email them the answer if they do not see it. Off unless they turn it on.
 * Kept on the reply's invocation request, which survives the reply's completion (its result does not). */
export type CareerReplyEmailOwner = { admin: TalentAdminClient; userId: string };
type Request = Record<string, unknown>;
export type CareerReplyInvocation = { status: string; conversationId: string; request: Request };

const INVOCATION_REPLY = /^invocation:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const careerReplyInvocationId = (replyId: unknown) =>
  typeof replyId === "string" ? INVOCATION_REPLY.exec(replyId)?.[1] : undefined;

const operations = (admin: TalentAdminClient) => (admin.from as any)("talent_external_operations");

/** Null when the reply is not theirs. */
export async function readCareerReplyInvocation(
  { admin, userId }: CareerReplyEmailOwner, invocationId: string,
): Promise<CareerReplyInvocation | null> {
  const { data, error } = await operations(admin).select("status,conversation_id,request").eq("id", invocationId)
    .eq("user_id", userId).eq("kind", "career_invocation").maybeSingle();
  if (error) throw error;
  return data ? { status: data.status, conversationId: data.conversation_id, request: data.request ?? {} } : null;
}

/** The executor adds its own keys to the same column, so a change is written only over the value just read. */
export async function changeCareerReplyRequest(
  owner: CareerReplyEmailOwner, invocationId: string, change: (request: Request) => Request,
): Promise<CareerReplyInvocation | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const invocation = await readCareerReplyInvocation(owner, invocationId);
    if (!invocation) return null;
    const request = change(invocation.request);
    const { data, error } = await operations(owner.admin).update({ request })
      .eq("id", invocationId).eq("user_id", owner.userId).eq("kind", "career_invocation")
      .filter("request", "eq", JSON.stringify(invocation.request)).select("id");
    if (error) throw error;
    if (data?.length) return { ...invocation, request };
  }
  throw new Error("The reply changed while saving its email choice");
}

/** True when a reply to their latest message, up to the unseen one, showed the checklist with this switch.
 * Whether to email such a request is their switch's decision, so the other unseen-reply email stays out. */
export async function careerReplyOfferedEmail(
  owner: CareerReplyEmailOwner, conversationId: string, unseen: { messageId: number; sourceMessageId: number },
): Promise<boolean> {
  const { data, error } = await (owner.admin.from as any)("talent_messages").select("payload")
    .eq("user_id", owner.userId).eq("conversation_id", conversationId).eq("role", "assistant")
    .gt("id", unseen.sourceMessageId).lte("id", unseen.messageId);
  if (error) throw error;
  return (data ?? []).some((row: { payload?: { careerTextReplyId?: unknown; workPlan?: unknown } | null }) =>
    careerReplyInvocationId(row.payload?.careerTextReplyId) !== undefined &&
    Array.isArray(row.payload?.workPlan) && row.payload.workPlan.length > 0);
}
