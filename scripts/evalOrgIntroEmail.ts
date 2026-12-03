/**
 * Replays Harper's introduction mail for connections a company already
 * accepted: reads the same input the accept path reads
 * (`loadOrgIntroEmailContext`), writes a new draft with the current prompt, and
 * prints it next to the mail that was sent. Reads only; sends and stores nothing.
 *
 *   node --env-file=.env.local --import tsx scripts/evalOrgIntroEmail.ts <recommendationId> [...]
 *
 * With no ids, it replays the five most recent sent introduction mails.
 */
import { createClient } from "@supabase/supabase-js";
import { buildOrgIntroEmailDraft } from "@/lib/org/introEmail";
import { loadOrgIntroEmailContext } from "@/lib/org/introEmailContext.server";

const supabaseUrl = String(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
const serviceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
if (!supabaseUrl || !serviceRoleKey) {
  throw new Error("Supabase admin environment is unavailable");
}
const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) =>
    typeof item === "string"
      ? [item]
      : item && typeof item === "object" && typeof (item as any).reason === "string"
        ? [(item as any).reason]
        : []
  );
}

async function sentIntroMails(recommendationIds: string[]) {
  let query = admin
    .from("career_email_messages")
    .select("subject, body_text, metadata, occurred_at")
    .eq("status", "sent")
    .eq("metadata->>emailKind", "orgIntro")
    .order("occurred_at", { ascending: false });
  query = recommendationIds.length
    ? query.in("metadata->>recommendationId", recommendationIds)
    : query.limit(5);
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

async function replay(sent: { subject: string | null; body_text: string | null; metadata: any }) {
  const recommendationId = String(sent.metadata?.recommendationId ?? "");
  const { data: recommendation, error: recommendationError } = await admin
    .from("talent_opportunity_recommendation")
    .select("id, talent_id, role_id, fit_reasons")
    .eq("id", recommendationId)
    .single();
  if (recommendationError) throw recommendationError;
  const [{ data: role, error: roleError }, { data: talent, error: talentError }] =
    await Promise.all([
      admin
        .from("company_roles")
        .select("role_id, name, description, company_workspace_id")
        .eq("role_id", recommendation.role_id)
        .single(),
      admin
        .from("talent_users")
        .select("user_id, email, name")
        .eq("user_id", recommendation.talent_id)
        .single(),
    ]);
  if (roleError) throw roleError;
  if (talentError) throw talentError;
  const { data: workspace, error: workspaceError } = await admin
    .from("company_workspace")
    .select("company_workspace_id, company_name, company_description, pitch")
    .eq("company_workspace_id", role.company_workspace_id)
    .single();
  if (workspaceError) throw workspaceError;

  const context = await loadOrgIntroEmailContext({
    admin,
    bookingLink: String(sent.body_text ?? "").includes("/meeting/"),
    candidate: {
      email: String(talent.email ?? ""),
      name: talent.name,
      talentId: talent.user_id,
    },
    companyUser: {
      name: String(sent.metadata?.companyUserName ?? ""),
      role: sent.metadata?.companyUserRole ?? null,
    },
    fitReasons: stringList(recommendation.fit_reasons),
    recommendationId,
    role: {
      description: role.description,
      name: String(role.name ?? ""),
      role_id: role.role_id,
    },
    workspace: {
      company_description: workspace.company_description,
      company_name: String(workspace.company_name ?? ""),
      company_workspace_id: workspace.company_workspace_id,
      pitch: workspace.pitch,
    },
  });
  const draft = await buildOrgIntroEmailDraft(context);
  return {
    recommendationId,
    locale: context.locale,
    introductions: context.candidateIntroductions?.length ?? 0,
    sent: { subject: sent.subject, body: sent.body_text },
    replay: { subject: draft.subject, body: draft.body, model: draft.model },
  };
}

async function main() {
  const mails = await sentIntroMails(process.argv.slice(2));
  for (const mail of mails) {
    const result = await replay(mail);
    console.log(`\n=== ${result.recommendationId} (${result.locale}, introductions: ${result.introductions})`);
    console.log(`--- sent\n${result.sent.subject}\n\n${result.sent.body}`);
    console.log(`--- replay (${result.replay.model})\n${result.replay.subject}\n\n${result.replay.body}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
