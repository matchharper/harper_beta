import { HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import { formatToolResultText } from "@/lib/llm/promptText";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import {
  ALL_CHANNELS, HarperToolInputError, bool, combine, harperToolDeps, legacy, list, objectItems, oneOf, owner,
  params, readRows, record, resolveDocument, resolveProfile, str, strings, table, text, withoutUndefined, type Row,
} from "./shared";

// --- update_profile ------------------------------------------------------------------
const ROW_KEYS = new Set(["row", "section", "delete"]);

/** rows of every section in one shape: basics fields go to the profile itself, the others to its rows. */
export async function profileInput(input: Record<string, unknown>, context: HarperToolContext) {
  const ref = text(input.profile);
  const { profileId, revision } = ref ? await resolveProfile(context, ref) : { profileId: undefined, revision: undefined };
  const links = input.links === undefined ? undefined : strings(input.links);
  const basics: Row = {};
  const rows: Row[] = [];
  (Array.isArray(input.rows) ? input.rows : []).forEach((raw, index) => {
    const row = record(raw);
    const section = text(row.section);
    if (!section) throw new HarperToolInputError(`rows[${index}]: section is needed (basics, experience, education or extra).`);
    const fields = Object.fromEntries(Object.entries(row).filter(([key]) => !ROW_KEYS.has(key)));
    if (section === "basics") return void Object.assign(basics, fields);
    const rowId = text(row.row) ?? (typeof row.row === "number" ? String(row.row) : undefined);
    const operation = row.delete === true ? "delete" : rowId ? "update" : "add";
    if (operation === "delete" && !rowId) throw new HarperToolInputError(`rows[${index}]: row is needed to delete it.`);
    rows.push(withoutUndefined({ type: section, operation, rowId, fields: operation === "delete" ? undefined : fields }));
  });
  return withoutUndefined({
    action: text(input.action) ?? "update",
    profileId,
    expectedRevision: revision,
    title: text(input.title),
    purpose: text(input.purpose),
    talentUser: Object.keys(basics).length || links ? { ...basics, ...(links ? { resume_links: links } : {}) } : undefined,
    rows: rows.length ? rows : undefined,
  });
}

/**
 * When Harper saves what someone with an unfinished signup told it about their work (their introduction or experience)
 * and their profile now holds what Harper recommends from, their signup is finished there, as the form would, and their
 * first search runs, so the same reply can bring recommendations (Shaun 12/01). Only in a reply to them (email or
 * chat): a background run never finishes a signup. A link saved here doesn't count until its profile is read in. For
 * anyone else this is a few reads and nothing more (signupCompletion.server.ts).
 */
export async function finishSignupAfterProfileSave(result: Row, context: HarperToolContext): Promise<Row> {
  if (result.ok === false || context.delegated || context.preview) return result;
  if (context.harperChannel !== "email" && context.harperChannel !== "web_chat") return result;
  const { admin, userId } = owner(context);
  const { completeSignupFromMaterial, signupCompletedFacts } = await import("@/lib/talentOnboarding/signupCompletion.server");
  const completion = await completeSignupFromMaterial({
    admin, userId,
    channel: context.harperChannel === "email" ? "email" : "chat",
    conversationId: context.conversationId,
  }).catch((error) => {
    console.error("[harper:update_profile] signup not finished after saving material", { userId, error: String(error) });
    return null;
  });
  if (completion?.status === "already_done" && context.harperChannel === "email")
    return withFirstSearchAfterLaterSignup(result, admin, userId);
  if (completion?.status !== "completed") return result;
  const { firstRecommendationsInput } = await import("@/lib/career/background/firstSearch");
  const { getConfiguredPublicSiteUrl } = await import("@/lib/siteUrl");
  return {
    ...result,
    modelOutput: [
      typeof result.modelOutput === "string" ? result.modelOutput : formatToolResultText(result),
      ...signupCompletedFacts(completion, new URL("/career", getConfiguredPublicSiteUrl()).href),
      ...(await firstRecommendationsInput({ admin, userId })),
    ].filter(Boolean).join("\n\n"),
  };
}

/**
 * An email reply finishes a signup even without material (signupCompletion.server.ts withoutMaterial); when Harper
 * then saves what they told it in that thread, their first search runs, as it would have if the material had finished
 * the signup.
 */
async function withFirstSearchAfterLaterSignup(result: Row, admin: ReturnType<typeof owner>["admin"], userId: string): Promise<Row> {
  const [{ needsFirstSearch, firstRecommendationsInput }, { hasRecommendableMaterial, readRecommendableMaterialFor }] = await Promise.all([
    import("@/lib/career/background/firstSearch"), import("@/lib/talentOnboarding/recommendableMaterial"),
  ]);
  const material = await readRecommendableMaterialFor(admin, userId).catch(() => null);
  if (!material || !hasRecommendableMaterial(material) || !(await needsFirstSearch(admin, userId).catch(() => false))) return result;
  return {
    ...result,
    modelOutput: [
      typeof result.modelOutput === "string" ? result.modelOutput : formatToolResultText(result),
      ...(await firstRecommendationsInput({ admin, userId })),
    ].filter(Boolean).join("\n\n"),
  };
}

// --- upsert_document -----------------------------------------------------------------
export async function documentInput(input: Record<string, unknown>, context: HarperToolContext) {
  const ref = text(input.document);
  const action = text(input.action) ?? (ref ? "update" : "create");
  const edits = Array.isArray(input.edits)
    ? input.edits.map(record).map(edit => ({ old_text: String(edit.old ?? ""), new_text: String(edit.new ?? "") })) : undefined;
  let documentId: string | undefined, expected: number | undefined;
  if (ref) {
    const resolved = await resolveDocument(context, ref);
    documentId = resolved.documentId;
    expected = resolved.revision;
    // A whole new body replaces what was read, so it needs the revision read; scoped edits name their own passages.
    if (expected === undefined && action === "update" && input.markdown !== undefined)
      throw new HarperToolInputError("Replacing a whole body needs the revision you read: document as ID@revision.");
    if (expected === undefined) {
      const [row] = await readRows(table(context, "talent_documents").select("revision").eq("talent_id", owner(context).userId).eq("id", documentId).limit(1));
      expected = row?.revision == null ? undefined : Number(row.revision);
    }
  } else if (action !== "create") throw new HarperToolInputError(`document is needed to ${action} one.`);
  const builtFrom = input.built_from === undefined ? undefined
    : await Promise.all(strings(input.built_from).map(async value => (await resolveDocument(context, value)).documentId));
  return withoutUndefined({
    action,
    type: text(input.type),
    document_id: documentId,
    expected_revision: expected,
    title: text(input.title),
    description: input.description === null ? null : typeof input.description === "string" ? input.description : undefined,
    markdown: typeof input.markdown === "string" ? input.markdown : undefined,
    edits: edits?.length ? edits : undefined,
    content: input.content === undefined ? undefined : record(input.content),
    changes: Array.isArray(input.changes) ? input.changes : undefined,
    source_document_ids: builtFrom,
    is_public: typeof input.public === "boolean" ? input.public : undefined,
    is_primary: typeof input.primary === "boolean" ? input.primary : undefined,
    is_deleted: typeof input.deleted === "boolean" ? input.deleted : undefined,
  });
}

// --- update_settings -----------------------------------------------------------------
/**
 * Each choice is the state it names, made from today's update_setting actions: resume turns profile sharing
 * and public postings on, stop_external turns public postings off, stop_all turns all Harper email and matching contact off.
 */
const RECOMMENDATIONS: Record<string, string[]> = {
  all: ["resume"],
  connected_only: ["resume", "stop_external"],
  none: ["stop_external", "stop_all"],
};

/** The default run's cadence: its schedule's interval, and with a message of theirs behind the turn their setting too. */
async function changeCadence(context: HarperToolContext, days: number) {
  const saved = await harperToolDeps.saveCadence(context, days);
  return {
    ok: true,
    modelOutput: [
      saved.schedule ? `Default run saved.\n${saved.schedule}` : "There is no default run to change.",
      saved.settingKept
        ? `Their own cadence setting is unchanged: every ${saved.settingDays} days.`
        : `Cadence setting: every ${saved.settingDays} days.`,
    ].join("\n"),
  };
}

function settingFacts(result: Row) {
  const settings = record(result.settings);
  return `Settings saved: public postings ${settings.getExternalRecommendation === false ? "off" : "on"}; profile sharing ${settings.profileVisibility ?? "unchanged"}. Existing introductions and saved opportunities are unchanged.`;
}

export async function executeSettings(input: Record<string, unknown>, context: HarperToolContext) {
  const parts: Array<{ label?: string; result: Row }> = [];
  const recommendations = text(input.recommendations);
  if (recommendations) {
    const actions = RECOMMENDATIONS[recommendations];
    if (!actions) throw new HarperToolInputError("recommendations is all, connected_only or none.");
    let result: Row = {};
    for (const action of actions) result = await legacy("update_setting", { action }, context);
    parts.push({ label: "Recommendations", result: { ...result, modelOutput: settingFacts(result) } });
  }
  const language = text(input.language);
  if (language) {
    const result = await legacy("update_language_setting", { language }, context);
    parts.push({ label: "Language", result: { ...result, modelOutput: `Language saved: ${result.language ?? language}.` } });
  }
  if (input.every_days !== undefined) {
    const days = Number(input.every_days);
    if (!Number.isFinite(days) || days <= 0) throw new HarperToolInputError("every_days is a positive number of days.");
    parts.push({ label: "Cadence", result: await changeCadence(context, days) });
  }
  if (!parts.length) throw new HarperToolInputError("recommendations, language or every_days is needed.");
  return combine(parts.length === 1 ? [{ result: parts[0].result }] : parts);
}

const rowItem = {
  ...objectItems({ section: oneOf(["basics", "experience", "education", "extra"]), row: str(), delete: bool() }, ["section"]),
  additionalProperties: { type: ["string", "integer", "null"] },
  description: "Other keys are fields. basics: name, headline, bio, location, current_location, phone_number. experience: role, company_name, company_link, company_location, employment_type, start_date, end_date, months, description, memo. education: school, degree, field, start_date, end_date, url, description, memo. extra: title, date, description, memo.",
};

export const PROFILE_TOOLS: HarperToolDefinition[] = [
  {
    name: "update_profile",
    description: D.update_profile,
    parameters: params({
      profile: str(),
      action: oneOf(["update", "copy", "set_default", "archive", "restore"]),
      title: str(), purpose: str(),
      links: list("All profile links."),
      rows: list(undefined, rowItem),
    }),
    channels: ALL_CHANNELS,
    legacy: ["update_talent_profile"],
    execute: async (input, context) =>
      finishSignupAfterProfileSave(await legacy("update_talent_profile", await profileInput(input, context), context), context),
  },
  {
    name: "upsert_document",
    description: D.upsert_document,
    parameters: params({
      document: str(),
      action: oneOf(["create", "update", "copy"]),
      type: oneOf(["resume", "markdown"]),
      title: str(),
      description: { type: ["string", "null"] },
      markdown: str(),
      edits: list(undefined, objectItems({ old: str(), new: str() }, ["old", "new"])),
      content: { type: "object" },
      changes: list(undefined, { type: "object" }),
      built_from: list("Source document IDs."),
      public: bool(), primary: bool(), deleted: bool(),
    }),
    channels: ALL_CHANNELS,
    legacy: ["upsert_document", "generate_resume"],
    execute: async (input, context) => legacy("upsert_document", await documentInput(input, context), context),
  },
  {
    name: "update_settings",
    description: D.update_settings,
    parameters: params({
      recommendations: oneOf(["all", "connected_only", "none"]),
      language: oneOf(["ko", "en"]),
      every_days: { type: "number" },
    }),
    channels: ALL_CHANNELS,
    legacy: ["update_setting", "update_language_setting"],
    execute: executeSettings,
  },
];
