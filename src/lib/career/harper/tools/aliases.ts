/**
 * Old tool name → fixed Harper tool name (docs/harper-redesign/implementation-plan-ko.md B6).
 * No imports, so logs, cost views and other client code can read it without loading the executors.
 * Which old names a new tool replaces is each definition's `legacy` list (registry.harperToolLegacyNames);
 * this table agrees with those lists and also answers for an old name alone.
 */
export const TOOL_NAME_ALIASES: Record<string, string> = {
  // Files: workspace reads, writes and searches.
  read_talent_context: "read", read_notes: "read", read_recommended_opportunities: "read",
  read_talent_activity_events: "read", read_agent_messages: "read", read_company_connections: "read",
  read_profile: "read", list_profiles: "read", read_document: "read", list_documents: "read",
  read_talent_schedules: "read", list_schedules: "read", read_schedule: "read",
  list_matchings: "read", read_matching: "read", read_career_coaching_list: "read", read_calendar: "read",
  upsert_note: "write", upsert_matching: "write",
  write_talent_context: "edit", upsert_talent_schedules: "edit", manage_content_suggestions: "edit",
  search_connected_gmail: "search",
  // Web and browser.
  web_search: "web_search", open_url: "open_url", use_browser: "browser",
  // Reaching people.
  contact_user: "message", deliver_career_email: "message", suggest_form: "message",
  contact_harper_team: "message", manage_career_coaching_activity: "message",
  contact_company: "contact_company", assign_to_role: "contact_company",
  write_email: "send_as_user", write_calendar: "send_as_user",
  // Future work.
  upsert_schedule: "schedule", manage_work: "delegate", upsert_plan: "upsert_plan",
  // Opportunities and companies.
  get_role_context: "get_role_context", get_internal_roles: "get_role_context",
  search_opportunities: "search_opportunities",
  upsert_opportunities: "upsert_opportunities", update_recommended_opportunity_feedback: "upsert_opportunities",
  apply_to_internal_role: "upsert_opportunities",
  read_companies: "read_companies", upsert_company: "upsert_company", save_job_posting: "save_job_posting",
  // The person's records and settings.
  update_talent_profile: "update_profile", upsert_document: "upsert_document", generate_resume: "upsert_document",
  update_setting: "update_settings", update_language_setting: "update_settings",
  follow_company: "follow_company", manage_action_items: "manage_action_items",
};

/** The new name for an old one; a new or unknown name is returned as is. */
export function harperToolName(name: string) {
  return TOOL_NAME_ALIASES[name] ?? name;
}

/** Whether a logged name is this tool, under its new or an old name. */
export function isHarperTool(name: string, newName: string) {
  return name === newName || TOOL_NAME_ALIASES[name] === newName;
}

/** Old names that map to a new one, from this table alone. */
export function aliasedOldNames(newName: string) {
  return Object.keys(TOOL_NAME_ALIASES).filter(old => TOOL_NAME_ALIASES[old] === newName);
}
