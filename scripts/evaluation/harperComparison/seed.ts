/**
 * Turns a case of docs/evaluation/harper-redesign-comparison/cases-*.json into the rows both runtimes
 * read. The same rows are built for each arm, so a difference in the reply comes from the runtime.
 */
import { randomUUID } from "node:crypto";
import type { EvalAdmin, Row, Rpc } from "./admin";
import type { ApplicationFixture, CalendarFixture, MailFixture } from "./network";

export type Dataset = {
  version: string;
  companies: Array<{ id: string; name: string; description: string; homepage?: string; internal?: boolean; location?: string }>;
  /** source: internal is a Harper-connected Role (company-side selection, introductions); external is a public posting in the index. */
  roles: Array<{ id: string; source?: "internal" | "external"; company: string; name: string; location: string; workMode: string; salary?: [number, number]; posted: string; description: string; url?: string; country?: string }>;
  market: Array<{ url: string; title: string; text: string; publishedDate?: string; company?: string }>;
  personas: Record<string, Persona>;
  cases: Case[];
};

export type Persona = {
  userId: string; email: string; onboardingActive?: boolean;
  profile: Row; experiences: Row[]; setting: Row;
  contexts: Array<{ collection: "brief" | "memory"; key?: string; label?: string; content: string; importance?: number; company?: string }>;
  notes: Array<{ kind: string; title: string; content: string }>;
  recommendations: Array<{ role: string; recommended: string; feedback?: string; feedback_at?: string; feedback_reason?: string; saved_stage?: string; fit_summary?: string }>;
  history: Array<{ role: "user" | "assistant"; at: string; content: string; type?: string }>;
};

export type Case = {
  id: string; persona: string; kind?: "chat" | "periodic" | "email_reply" | "session_return";
  theme: string; message?: string; subject?: string; history?: Persona["history"]; extraMarket?: Dataset["market"];
  /** Rows an earlier turn of this case would have written (a Memory saved minutes ago). */
  contexts?: Persona["contexts"];
  /** A scenario (scenarios-v2): this person's differences from the base persona, extra rows, and the steps that happen in order. */
  personaPatch?: Partial<Persona>;
  tables?: Record<string, Row[]>;
  steps?: Row[];
  /** The person's Gmail, Google Calendar and the application forms a browser finds (network.ts Scope, providers.ts). */
  mailbox?: MailFixture[];
  calendar?: CalendarFixture[];
  applications?: Record<string, ApplicationFixture>;
};

/** A scenario's persona: the base one with the scenario's fields replaced and its lists extended ({ replace: [...] } replaces one). */
export function scenarioPersona(base: Persona, patch: Partial<Persona> | undefined): Persona {
  if (!patch) return base;
  const merged: Row = { ...base };
  for (const [key, value] of Object.entries(patch))
    merged[key] = Array.isArray(merged[key]) && value && typeof value === "object" && "replace" in value ? value.replace
      : Array.isArray(value) && Array.isArray(merged[key]) ? [...merged[key], ...value]
      : value && typeof value === "object" && !Array.isArray(value) && merged[key] && typeof merged[key] === "object" ? { ...merged[key], ...value } : value;
  return merged as Persona;
}

/** "-3d", "-2h", "-10m", "+1d" from `now`. */
export function at(offset: string, now: Date) {
  const match = /^([+-])(\d+)([dhm])$/.exec(offset);
  if (!match) return new Date(offset).toISOString();
  const unit = { d: 86_400_000, h: 3_600_000, m: 60_000 }[match[3] as "d" | "h" | "m"];
  return new Date(now.getTime() + (match[1] === "-" ? -1 : 1) * Number(match[2]) * unit).toISOString();
}

export const CONVERSATION = (userId: string) => `${userId.slice(0, 24)}9${userId.slice(25)}`;

/**
 * What production stores for a company and a posting, read from the fixture's own text: LinkedIn's headcount band
 * from "직원 N명" / "N employees", and the years asked as the collector writes them ("5년 이상"). Unknown stays null,
 * as in production, rather than a made-up value every company shares.
 */
const HEADCOUNT_BANDS: Array<[number, number | null]> = [[1, 10], [11, 50], [51, 200], [201, 500], [501, 1000], [1001, 5000], [5001, 10000], [10001, null]];
function headcountRange(description: string) {
  const match = description.match(/직원\s*([\d,]+)\s*명|([\d,]+)\s+employees/);
  if (!match) return null;
  const count = Number((match[1] ?? match[2]).replace(/,/g, ""));
  const [start, end] = HEADCOUNT_BANDS.find(([low, high]) => count >= low && (high === null || count <= high)) ?? HEADCOUNT_BANDS[0];
  return { start, end };
}
function requiredYears(description: string) {
  const match = description.match(/(\d+)\s*년 이상|(\d+)\+\s*years/);
  return match ? `${match[1] ?? match[2]}년 이상` : null;
}

export const CHECK_IN_ID = "d3000001-0000-4000-8000-000000000001";

/**
 * The default reservation an onboarded account has, as each runtime's migrations write it
 * (legacy: 20261124180000 ensure_career_check_in; Harper: 20261125100000).
 */
export function checkInSchedule(runtime: "legacy" | "harper", userId: string, conversationId: string, everyDays: number, iso: (offset: string) => string) {
  const harper = runtime === "harper";
  return {
    id: CHECK_IN_ID, talent_id: userId, conversation_id: conversationId, source_message_id: null, schedule_key: "career_check_in",
    title: harper ? "Harper periodic run" : "External opportunity discovery",
    instruction: harper
      ? "Harper's default periodic run; the person did not ask for it. Do what would help this person most now. Doing nothing is also a result: the final text records why and where the next run picks up."
      : "Review suitable external opportunities using the current Brief, saved evaluations and contact history. Respect external recommendation settings; no generic Career check-in is requested.",
    target_refs: harper ? { periodicMandate: true } : {}, timezone: "Asia/Seoul", next_run_at: iso(`+${everyDays}d`), recurrence: null,
    status: "active", revision: 1, directive_revision: 1, interval_days: everyDays, last_run_id: null, last_operation_id: null,
    last_run_at: iso(`-${everyDays}d`), created_at: iso("-30d"), updated_at: iso(`-${everyDays}d`),
  };
}

export function seedTables(dataset: Dataset, testCase: Case, now: Date, runtime: "legacy" | "harper") {
  const persona = scenarioPersona(dataset.personas[testCase.persona], testCase.personaPatch);
  const userId = persona.userId, conversationId = CONVERSATION(userId);
  const iso = (offset: string) => at(offset, now);
  let messageId = 500;
  const history = [...persona.history, ...(testCase.history ?? [])];
  // A company whose Roles are Harper-connected is an internal workspace: external discovery leaves it out.
  const connected = new Set(dataset.roles.filter(role => role.source === "internal").map(role => role.company));
  const companyDb = dataset.companies.map((company, index) => ({
    id: 9100 + index, name: company.name, description: company.description, short_description: company.description.slice(0, 80),
    location: company.location ?? "Seoul, South Korea", website_url: company.homepage ?? null, employee_count_range: headcountRange(company.description),
  }));
  const workspaces = dataset.companies.map((company, index) => ({
    company_workspace_id: company.id, company_name: company.name, published_name: company.name,
    company_description: company.description, brief: company.description, homepage_url: company.homepage ?? null,
    is_internal: connected.has(company.id), company_db_id: companyDb[index].id, locale: "ko", created_at: iso("-200d"), updated_at: iso("-20d"),
  }));
  const workspaceOf = (id: string) => workspaces.find(row => row.company_workspace_id === id) ?? null;
  const roles = dataset.roles.map(role => ({
    role_id: role.id, company_workspace_id: role.company, name: role.name, description: role.description,
    description_summary: role.description.slice(0, 160), summary: role.description.slice(0, 160),
    location_text: role.location, work_mode: role.workMode, country_code: role.country ?? "KR",
    salary_min: role.salary?.[0] ?? null, salary_max: role.salary?.[1] ?? null, salary_currency: role.salary ? "KRW" : null,
    salary_period: role.salary ? "year" : null, salary_is_predicted: false,
    // The display text production keeps beside the numbers (company_roles.salary_range); role context reads only this.
    salary_range: role.salary ? `${role.salary[0]} ~ ${role.salary[1]} KRW / year` : null,
    status: "active", is_expired: false, expires_at: null, expired_at: null, type: role.type ?? ["full_time"], source_type: role.source ?? "external",
    source_provider: role.source === "internal" ? null : "linkedin", source_job_id: role.source === "internal" ? null : role.id,
    external_jd_url: role.url ?? null, information: {}, request: null, priority: null, seniority_level: requiredYears(role.description),
    posted_at: iso(role.posted), created_at: iso(role.posted), updated_at: iso(role.posted),
    company_workspace: workspaceOf(role.company),
  }));
  const tables: Record<string, Row[]> = {
    talent_users: [{
      user_id: userId, email: persona.email, name: persona.profile.name ?? null, headline: persona.profile.headline ?? null,
      bio: persona.profile.bio ?? null, location: persona.profile.location ?? null, current_location: persona.profile.location ?? null,
      resume_file_name: persona.profile.resume_file_name ?? null, resume_links: persona.profile.resume_links ?? [],
      resume_text: persona.profile.resume_text ?? null, resume_storage_path: null, profile_picture: null, phone_number: null,
      career_context_revision: randomUUID(), deleted_at: null, created_at: iso("-30d"), updated_at: iso("-2d"), last_logined_at: iso("-1h"),
    }],
    talent_setting: [{ user_id: userId, created_at: iso("-30d"), updated_at: iso("-5d"), status_updated_at: iso("-30d"), setting_locale: null,
      recommendation_source_conversation_id: conversationId, crm_broadcast_unsubscribed_at: null, ...persona.setting }],
    // Career opens on the signup form until it is finished (the onboarding redirect reads stage "profile").
    talent_conversations: [{ id: conversationId, user_id: userId, stage: persona.setting?.is_onboarding_done === false ? "profile" : "chat", created_at: iso("-30d"), updated_at: iso("-1h"),
      career_coaching_activity_message_id: null, profile_ingestion_status: "completed", profile_ingestion_error: null, relief_nudge_sent: false }],
    talent_messages: history.map(entry => ({
      id: ++messageId, user_id: userId, conversation_id: conversationId, role: entry.role, content: entry.content,
      message_type: entry.type ?? "chat", payload: {}, thinking_logs: null, is_mobile: false, created_at: iso(entry.at),
    })),
    talent_contexts: [...persona.contexts, ...(testCase.contexts ?? [])].map((context, index) => ({
      id: 9000 + index, ref: index + 1, talent_id: userId, collection: context.collection, key: context.key ?? null, label: context.label ?? null,
      content: context.content, importance: context.collection === "memory" ? context.importance ?? 2 : null,
      company_workspace_id: context.company ?? null, company: context.company ? { company_name: workspaceOf(context.company)?.company_name } : null,
      source_refs: [{ type: "conversation_message" }], revision: 1, deleted_at: null, embedding: null,
      created_at: iso("-12d"), updated_at: iso("-4d"),
    })),
    talent_notes: persona.notes.map(note => ({
      id: randomUUID(), talent_id: userId, kind: note.kind, title: note.title, content: note.content, matching_id: null,
      company_workspace_id: null, source_refs: [], revision: 1, created_at: iso("-10d"), updated_at: iso("-4d"),
    })),
    talent_experiences: persona.experiences.map((row, index) => ({ id: 7000 + index, talent_id: userId, created_at: iso("-30d"), ...row })),
    talent_educations: [], talent_extras: [],
    company_workspace: workspaces,
    company_db: companyDb,
    // Company search reads this index; the runner fills each embedding from the description.
    career_company_search: workspaces.map(workspace => ({ company_workspace_id: workspace.company_workspace_id, body: workspace.company_description,
      body_hash: workspace.company_workspace_id, embedding: null, embedding_model: null, updated_at: iso("-7d") })),
    company_roles: roles,
    company_internal_roles: dataset.roles.filter(role => role.source === "internal").map(role => ({ role_id: role.id, is_anonymous: false, created_at: iso(role.posted) })),
    talent_opportunity_recommendation: persona.recommendations.map(rec => {
      const role = roles.find(row => row.role_id === rec.role);
      return {
        id: randomUUID(), talent_id: userId, role_id: rec.role, company_workspace_id: role?.company_workspace_id ?? null,
        kind: "recommendation", opportunity_type: role?.source_type === "internal" ? "internal_recommendation" : "external", recommended_at: iso(rec.recommended), created_at: iso(rec.recommended), updated_at: iso(rec.feedback_at ?? rec.recommended),
        feedback: rec.feedback ?? null, feedback_at: rec.feedback_at ? iso(rec.feedback_at) : null, feedback_reason: rec.feedback_reason ?? null,
        saved_stage: rec.saved_stage ?? null, fit_summary: rec.fit_summary ?? null, fit_reasons: [], tradeoffs: [], evidence: null,
        viewed_at: iso(rec.recommended), clicked_at: null, dismissed_at: null, processed_stage: null, rank: null, score: null, talent_memo: null,
        company_roles: role ?? null,
      };
    }),
    // The uploaded file has a storage path, so it can be attached; admin.ts storage serves its extracted text as the file.
    talent_documents: persona.profile.resume_text ? [{
      id: randomUUID(), talent_id: userId, file_name: persona.profile.resume_file_name ?? "resume.pdf", kind: "resume",
      origin_type: "user_upload", origin_id: null, revision: 1, extracted_text: persona.profile.resume_text, structured_content: null,
      is_deleted: false, is_primary: true, is_public: false, content_type: "application/pdf", size_bytes: 120_000,
      storage_path: `${userId}/seed_${persona.profile.resume_file_name ?? "resume.pdf"}`,
      description: null, content_sha256: null, created_at: iso("-30d"), updated_at: iso("-30d"),
    }] : [],
    career_action_items: [], logs: [],
    talent_agent_schedules: persona.setting.is_onboarding_done
      ? [checkInSchedule(runtime, userId, conversationId, Number((persona as { everyDays?: number }).everyDays ?? 3), iso)] : [],
  };
  // Every account has a default profile with its first revision (ensure_talent_profile_v1 at signup).
  const profileId = `${userId.slice(0, 24)}7${userId.slice(25)}`;
  const user = tables.talent_users[0];
  tables.talent_profiles = [{ id: profileId, talent_id: userId, title: "기본 프로필", purpose: null, current_revision: 1, is_default: true,
    is_archived: false, creation_operation_id: "initial_snapshot", created_at: iso("-30d"), updated_at: iso("-30d") }];
  tables.talent_profile_revisions = [{ profile_id: profileId, revision: 1, source: { kind: "existing_profile" }, operation_id: "initial_snapshot", created_at: iso("-30d"),
    snapshot: {
      talentUser: Object.fromEntries(["user_id", "name", "headline", "bio", "location", "current_location", "email", "phone_number", "profile_picture",
        "resume_links", "resume_file_name", "resume_storage_path", "resume_text"].map(key => [key, user[key] ?? null])),
      talentExperiences: tables.talent_experiences, talentEducations: [], talentExtras: [],
    } }];
  // A scenario's own rows; "@-1d" style values are times from now.
  for (const [table, rows] of Object.entries(testCase.tables ?? {}))
    (tables[table] ??= []).push(...rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
      [key, typeof value === "string" && value.startsWith("@") ? iso(value.slice(1)) : value]))));
  return { tables, userId, conversationId, persona, authUsers: { [userId]: { id: userId, email: persona.email, user_metadata: { name: persona.profile.name } } } };
}

/** RPCs both runtimes call; each answers from the same rows the tables hold. */
/**
 * RPCs answered in memory. Every other RPC, the reply claim included, runs its migration definition in
 * PGlite (sql.ts), so background runs and chat turns share one claim state as in production.
 */
export function fixtureRpcs(): Record<string, Rpc> {
  return {
    // Memory rows carry no embeddings here, so the vector match finds nothing either way.
    match_talent_context_memories: () => [],
  };
}

/** Views the app reads like tables, computed from the rows they select (supabase/migrations). */
export const FIXTURE_VIEWS: Record<string, (tables: Record<string, Row[]>) => Row[]> = {
  talent_effective_opportunity_recommendations_v1: tables =>
    (tables.talent_opportunity_recommendation ?? []).map(row => ({ ...row, list_position: "current", list_explanation: null })),
  // The conversation the model reads (20261130072855): without it every turn saw only the message that woke it.
  career_model_messages: tables => (tables.talent_messages ?? []).map(row => {
    const payload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
      ? Object.fromEntries(Object.entries(row.payload as Row).filter(([key]) => !["agentTurn", "careerCapabilityTurn", "workEvents", "workFinalEvent"].includes(key)))
      : row.payload;
    return { ...row, payload };
  }),
};

export type SeededCase = ReturnType<typeof seedTables> & { admin: EvalAdmin };
