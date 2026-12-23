/**
 * profile.md (the profile and settings as today's starting input shows them) and documents/
 * (the person's resumes and materials, read by page when the extracted text has page breaks).
 */
import { ENGAGEMENT_MEANING, buildProfileContextBlock } from "@/lib/career/prompts/conversationSections";
import { fetchTalentStructuredProfile, fetchTalentUserProfile, buildTalentProfileContext } from "@/lib/talentOnboarding/profileStore";
import { fetchTalentSetting } from "@/lib/talentOnboarding/stateStore";
import { fetchActiveTalentGmailIntegration } from "@/lib/integrations/gmail";
import { fetchTalentDocument } from "@/lib/talentOnboarding/documentStore";
import { GENERATED_RESUME_ORIGIN, readResumeContent } from "@/lib/resumes/schema";
import { resumeFieldText } from "@/lib/resumes/template";
import type { TalentUserProfileRow } from "@/lib/talentOnboarding/models";
import { readProfileSnapshot } from "@/lib/career/profiles/store";
import { db } from "../deps";
import { WorkspaceError, notFound, readOnly } from "../errors";
import { asFolder, contentRevision, matchesId, parseRecordName, recordName } from "../paths";
import { fileTokens, ilikeAny, locateMatches, newestFirst, pageEntries, pagedText } from "../readContract";
import type { WorkspaceAdapter, WorkspaceFile, WorkspaceListing, WorkspaceScope } from "../types";

type Row = Record<string, any>;

const RECENT_RECOMMENDATIONS = "\n## Recent recommended opportunities";

/**
 * Sign-up saves full_time alone for everyone. It says nothing of what this person would take on, and read as their
 * words it kept side work from people who had never been asked (src/lib/connections; left as it is for everyone else).
 */
export const onlySignupKind = (types: readonly string[]) => types.length === 1 && types[0] === "full_time";

/** Facts of the person's settings, as they are saved. */
function settingLines(setting: Row | null, gmailConnected: boolean | null, connections: boolean) {
  if (!setting) return ["Settings are not saved yet."];
  return [
    `- Preferred language: ${setting.preferred_locale ?? "not set"}`,
    Array.isArray(setting.engagement_types) && setting.engagement_types.length && !(connections && onlySignupKind(setting.engagement_types)) ? `- Kinds of work they are open to: ${setting.engagement_types.map((type: string) => ENGAGEMENT_MEANING[type] ?? type).join("; ")}` : "",
    gmailConnected === null ? "- Gmail: unknown" : `- Gmail: ${gmailConnected ? "connected" : "not connected"}`,
  ].filter(Boolean);
}

type ProfileRow = { id: string; title: string | null; purpose: string | null; current_revision: number | null; is_default: boolean; is_archived: boolean; created_at: string; updated_at: string | null };

/** The saved profile versions (talent_profiles): the default one and copies made for a role or purpose. */
async function readProfileRows(scope: WorkspaceScope, filter?: { isDefault?: boolean }) {
  let query = db(scope.admin, "talent_profiles").select("id,title,purpose,current_revision,is_default,is_archived,created_at,updated_at")
    .eq("talent_id", scope.userId);
  if (filter?.isDefault !== undefined) query = query.eq("is_default", filter.isDefault);
  const { data, error } = await query.order("updated_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as ProfileRow[];
}

/** One version's identity, as update_profile takes it: ID, revision, and what the version is. */
const profileHeader = (row: ProfileRow) => [`profile ${row.id}`, row.title ?? "", row.current_revision != null ? `revision ${row.current_revision}` : "",
  row.is_default ? "default" : "", row.is_archived ? "archived" : ""].filter(Boolean).join(" · ") + (row.purpose ? ` — ${row.purpose}` : "");

export type WorkspaceProfileInputs = {
  setting: Awaited<ReturnType<typeof fetchTalentSetting>>;
  gmailConnected: boolean;
};

export async function readProfileFile(scope: WorkspaceScope, inputs?: WorkspaceProfileInputs): Promise<WorkspaceFile> {
  const [profile, setting, gmail, versions] = await Promise.all([
    fetchTalentUserProfile({ admin: scope.admin, userId: scope.userId }),
    inputs ? inputs.setting : fetchTalentSetting({ admin: scope.admin, userId: scope.userId }).catch(() => null),
    inputs ? inputs.gmailConnected : fetchActiveTalentGmailIntegration({ admin: scope.admin, talentId: scope.userId }).then(Boolean).catch(() => null),
    // Profiles saved before versions existed have no row; the profile itself still reads.
    readProfileRows(scope, { isDefault: true }).catch(() => [] as ProfileRow[]),
  ]);
  const structuredProfile = await fetchTalentStructuredProfile({ admin: scope.admin, userId: scope.userId, talentUser: profile });
  const structuredProfileText = buildTalentProfileContext({ profile, structuredProfile, setting, maxResumeChars: 3000 });
  const block = buildProfileContextBlock({ profile, structuredProfileText, recentRecommendedOpportunitiesText: null });
  const cut = block.indexOf(RECENT_RECOMMENDATIONS);
  const text = `${[
    "# profile.md",
    (cut >= 0 ? block.slice(0, cut) : block).trimEnd(),
    "",
    "## Settings",
    ...settingLines(setting as Row | null, gmail, Boolean(scope.connections)),
  ].join("\n")}\n`;
  return {
    path: "profile.md",
    text,
    revision: contentRevision(text),
    updatedAt: (profile as Row | null)?.updated_at ?? null,
    writable: "none",
    ...(versions[0] ? { header: profileHeader(versions[0]) } : {}),
  };
}

/** Today's text of one saved version, in profile.md's shape. */
async function readVersionText(scope: WorkspaceScope, row: ProfileRow) {
  const stored = await readProfileSnapshot({ admin: scope.admin, userId: scope.userId, profileId: row.id });
  return `${buildTalentProfileContext({ profile: stored.snapshot.talentUser as TalentUserProfileRow | null, structuredProfile: stored.snapshot,
    setting: null, maxResumeChars: 3000 }).trim()}\n`;
}

export const profilesAdapter: WorkspaceAdapter = {
  prefix: "profiles/",
  description: "Every saved version of the profile: the default one (profile.md shows it) and copies made for a role or purpose, archived ones included. Read-only; update_profile changes them.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== "profiles/") throw notFound(folder);
    const rows = await readProfileRows(scope);
    return pageEntries(newestFirst(rows.map((row): WorkspaceListing => ({
      path: `profiles/${recordName(row.title || "profile", row.id)}`,
      kind: "file",
      // Its text is built from the saved snapshot when read.
      tokens: -1,
      updatedAt: row.updated_at ?? row.created_at,
      description: profileHeader(row),
    }))), cursor);
  },
  async read(scope, path) {
    const { id } = parseRecordName(path.slice("profiles/".length));
    if (!id) throw notFound(path);
    const rows = (await readProfileRows(scope)).filter(row => matchesId(row.id, id));
    if (rows.length !== 1) throw rows.length ? new WorkspaceError(`${id} starts more than one profile id.`) : notFound(path);
    const text = await readVersionText(scope, rows[0]);
    return {
      path,
      text,
      revision: rows[0].current_revision != null ? String(rows[0].current_revision) : contentRevision(text),
      updatedAt: rows[0].updated_at ?? rows[0].created_at,
      writable: "none",
      header: profileHeader(rows[0]),
    };
  },
  async write(_scope, path) { throw readOnly(path, "update_profile changes it"); },
  async edit(_scope, path) { throw readOnly(path, "update_profile changes it"); },
};

export const profileAdapter: WorkspaceAdapter = {
  prefix: "profile.md",
  description: "The person's profile (experience, education, links, resume status) and settings. Read-only; update_profile and update_settings change them.",
  async read(scope, path) {
    if (path !== "profile.md") throw notFound(path);
    return readProfileFile(scope);
  },
  async write(_scope, path) { throw readOnly(path, "update_profile and update_settings change it"); },
  async edit(_scope, path) { throw readOnly(path, "update_profile and update_settings change it"); },
  async search(scope, query) {
    const file = await readProfileFile(scope);
    return locateMatches(file.text, query.query).map(range => ({ path: file.path, ...range, date: file.updatedAt, dated: false }));
  },
};

// documents/

type DocumentRow = {
  id: string;
  kind: string;
  file_name: string;
  description: string | null;
  is_primary: boolean;
  created_at: string;
  updated_at?: string | null;
  revision?: number | null;
  extracted_text?: string | null;
};

export const documentPath = (row: Pick<DocumentRow, "id" | "file_name">) => `documents/${recordName(row.file_name, row.id)}`;

/** Today's document index line: name, kind, revision, primary, description. */
export function documentIndexLine(row: DocumentRow) {
  return `- ${documentPath(row)} · document ${row.id} · ${row.file_name} · ${row.kind}${row.revision != null ? ` · revision ${row.revision}` : ""}${row.is_primary ? " · primary" : ""}${row.description ? ` — ${row.description}` : ""}`;
}

export async function readDocumentRows(scope: WorkspaceScope, options: { text?: boolean; limit?: number; filter?: string } = {}) {
  let query = db(scope.admin, "talent_documents")
    .select(`id,kind,file_name,description,is_primary,created_at,updated_at,revision${options.text ? ",extracted_text" : ""}`)
    .eq("talent_id", scope.userId).eq("is_deleted", false).in("kind", ["resume", "document"]);
  if (options.filter) query = query.or(options.filter);
  const { data, error } = await query
    .order("is_primary", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).order("id", { ascending: false })
    .limit(options.limit ?? 200);
  if (error) throw new Error(error.message);
  return (data ?? []) as DocumentRow[];
}

/** Saved JSON that no longer reads as a resume falls back to its text, which has no paths. */
function editableResumeText(structured: unknown) {
  try {
    return resumeFieldText(readResumeContent(structured));
  } catch {
    return null;
  }
}

function documentText(row: DocumentRow) {
  const text = String(row.extracted_text ?? "").trim();
  return pagedText(text || "(no text was extracted from this document)");
}

export const documentsAdapter: WorkspaceAdapter = {
  prefix: "documents/",
  description: "The person's resumes and materials: name, kind, revision, primary, description. A PDF reads by page.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== "documents/") throw notFound(folder);
    const rows = await readDocumentRows(scope, { text: true });
    const entries = rows.map((row): WorkspaceListing => {
      const paged = documentText(row);
      return {
        path: documentPath(row),
        kind: "file",
        tokens: fileTokens(paged.text),
        updatedAt: row.updated_at ?? row.created_at,
        description: [row.file_name, row.kind, row.revision != null ? `revision ${row.revision}` : "", row.is_primary ? "primary" : "", row.description ?? ""].filter(Boolean).join(" · "),
        ...(paged.pages ? { pages: paged.pages } : {}),
      };
    });
    return pageEntries(newestFirst(entries), cursor);
  },
  async read(scope, path) {
    const { id } = parseRecordName(path.slice("documents/".length));
    if (!id) throw notFound(path);
    const rows = (await readDocumentRows(scope)).filter(row => matchesId(row.id, id));
    if (rows.length !== 1) throw rows.length ? new WorkspaceError(`${id} starts more than one document id.`) : notFound(path);
    const document = await fetchTalentDocument({ admin: scope.admin, documentId: rows[0].id, userId: scope.userId });
    if (!document) throw notFound(path);
    // A resume Harper wrote reads as its fields, each with the path upsert_document changes it by.
    const resume = document.origin_type === GENERATED_RESUME_ORIGIN ? editableResumeText(document.structured_content) : null;
    const row = { ...rows[0], extracted_text: resume ?? document.extracted_text } as DocumentRow;
    const paged = documentText(row);
    return {
      path,
      text: paged.text,
      revision: row.revision != null ? String(row.revision) : null,
      updatedAt: row.updated_at ?? row.created_at,
      writable: "none",
      header: [`document ${row.id}`, row.file_name, row.kind, row.revision != null ? `revision ${row.revision}` : "", row.is_primary ? "primary" : "", row.description ?? ""].filter(Boolean).join(" · "),
      ...(paged.pages ? { pages: paged.pages } : {}),
    };
  },
  async write(_scope, path) { throw readOnly(path, "upsert_document saves documents"); },
  async edit(_scope, path) { throw readOnly(path, "upsert_document saves documents"); },
  async search(scope, query) {
    const filter = ilikeAny(["file_name", "description", "extracted_text"], query.query);
    if (!filter) return [];
    const rows = await readDocumentRows(scope, { text: true, limit: 50, filter });
    return rows.flatMap(row => locateMatches(documentText(row).text, query.query)
      .map(range => ({ path: documentPath(row), ...range, date: row.updated_at ?? row.created_at, dated: false })));
  },
};
