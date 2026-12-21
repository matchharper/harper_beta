import { HARPER_TOOL_CHANNEL_NOTES as N, HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import {
  HarperToolInputError, UUID, bool, harperToolDeps, int, legacy, list, oneOf, owner, params, readRows,
  resolveDocument, roleRef, splitRevision, str, strings, table, text,
} from "./shared";

export const TEST_ACCOUNT_REFUSAL = "This is a Harper test account, so nothing was sent, submitted or scheduled outside Harper.";

async function operationKind(context: HarperToolContext, id: string) {
  const [row] = await readRows(table(context, "talent_external_operations").select("kind,request")
    .eq("user_id", owner(context).userId).eq("id", id).limit(1));
  return row as { kind?: string; request?: Record<string, unknown> } | undefined;
}

/** Attachment strings: a document ID (ID@revision, or a documents/ path) or a pinned file ID from a reviewed form. */
export async function attachmentRefs(context: HarperToolContext, values: string[]) {
  return Promise.all(values.map(async value => {
    const { id } = splitRevision(value);
    if (UUID.test(id)) {
      const pinned = await operationKind(context, id);
      if (pinned?.kind === "attachment_snapshot")
        return { document_id: String(pinned.request?.document_id), revision: Number(pinned.request?.revision), snapshot_id: id };
    }
    const { documentId, revision } = await resolveDocument(context, value);
    return { document_id: documentId, ...(revision !== undefined ? { revision } : {}) };
  }));
}

/** The posting an application is for, from its role: the candidate summary link names it. */
export async function postingForRole(context: HarperToolContext, roleId: string | undefined) {
  if (!roleId) throw new HarperToolInputError("summary_link needs the role this application is for (roles).");
  const [role] = await readRows(table(context, "company_roles")
    .select("name,external_jd_url,company_workspace:company_workspace(company_name)").eq("role_id", roleId).limit(1));
  const company = text(role?.company_workspace?.company_name);
  const title = text(role?.name);
  if (!company || !title) throw new HarperToolInputError(`Role ${roleId} has no company name or title for the summary link.`);
  return { company_name: company, posting_title: title, posting_url: text(role?.external_jd_url) ?? null };
}

export async function browserInput(input: Record<string, unknown>, context: HarperToolContext) {
  const action = text(input.action);
  if (!action) throw new HarperToolInputError("action is needed.");
  const session = text(input.session);
  // The printed form (role:<id>) other tools take names the same role.
  const roles = strings(input.roles).map(roleRef);
  const read = action === "read" && session ? await operationKind(context, session) : undefined;
  return {
    action,
    ...(read?.kind === "browser_run" ? { execution_id: session } : session ? { session_id: session } : {}),
    task: text(input.task),
    url: text(input.url),
    mode: input.submit === true ? "execute" : text(input.mode),
    role_refs: roles.length ? roles : undefined,
    effect_key: text(input.key),
    save_login: typeof input.save_login === "boolean" ? input.save_login : undefined,
    ignore_closed: input.ignore_closed === true ? true : undefined,
    resubmit_confirmed_by: typeof input.resubmit_confirmed_by === "number" ? input.resubmit_confirmed_by : undefined,
    offset: typeof input.offset === "number" ? input.offset : undefined,
    documents: input.attachments === undefined ? undefined : await attachmentRefs(context, strings(input.attachments)),
    profile_link: input.summary_link === false ? false : input.summary_link === true ? await postingForRole(context, roles[0]) : undefined,
  };
}

const parameters = params({
  action: oneOf(["run", "read", "list", "handoff", "release", "close", "forget_login"]),
  session: str("Session or run ID."),
  task: str("The outcome wanted, the person's authority, the facts it needs, whether they have an account there."),
  url: str(),
  submit: bool("Submit or send what the person approved."),
  roles: list("Role IDs of this application."),
  attachments: list("With submit: document IDs (ID@revision) or pinned file IDs from the reviewed form."),
  key: str("e.g. apply:<role>"),
  summary_link: bool("Overrides the reviewed form's 'Harper 후보 요약 링크 넣기' box only when the person said so in chat."),
  save_login: bool(),
  ignore_closed: bool(),
  resubmit_confirmed_by: int("Message ID."),
  offset: int(),
}, ["action"]);

export const BROWSER_TOOLS: HarperToolDefinition[] = [
  {
    name: "browser",
    description: `${D.browser}\n${N.browser_chat}`,
    parameters,
    channels: ["web_chat", "email", "background"],
    legacy: ["use_browser"],
    view: channel => ({ description: `${D.browser}\n${channel === "email" ? N.browser_email : N.browser_chat}`, parameters }),
    async execute(input, context) {
      const mapped = await browserInput(input, context);
      // Test accounts never submit applications outside Harper, except to a test-only fixture Role that lists them.
      const userId = owner(context).userId;
      if (mapped.action === "run" && mapped.mode === "execute" && await harperToolDeps.isTestAccount(userId)
        && !await harperToolDeps.testAccountMaySubmit(userId, { roleRefs: mapped.role_refs, url: mapped.url }))
        return { ok: false, status: "not_submitted", modelOutput: TEST_ACCOUNT_REFUSAL };
      return legacy("use_browser", mapped, context);
    },
  },
];
