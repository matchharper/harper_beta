/**
 * Shared types of the workspace (docs/harper-redesign/implementation-plan-ko.md B2).
 * Every file is a view over an existing table; nothing here adds storage.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentContextSourceRef } from "@/lib/talentOnboarding/talentContexts";
import type { TalentToolExecutionContext } from "@/lib/talentOnboarding/tools";
import type { HarperRunKind } from "@/lib/career/harper/types";
import type { GmailSearchResult } from "@/lib/integrations/gmail";
import type { TalentOpportunityHistoryItem } from "@/lib/talentOpportunity";

export type WorkspaceScope = {
  admin: TalentAdminClient;
  userId: string;
  conversationId?: string;
  locale: string;
  timeZone: string;
  runKind: HarperRunKind;
  /** Set once the run read web pages or mail; rows written afterwards carry that source. */
  provenance: { externalRead: boolean; sourceRefs: TalentContextSourceRef[]; /** Brief/Memory refs this run wrote itself. */ writtenRefs?: number[] };
  /** Replaces the readers and executors the workspace calls (tests, scripts). Production leaves it unset. */
  deps?: Partial<WorkspaceDeps>;
};

export type WorkspaceListing = {
  path: string;
  kind: "file" | "folder";
  tokens: number;
  updatedAt: string | null;
  description: string;
  pages?: number;
  /** Folders only: how many entries they hold, when known. */
  count?: number;
  /** 1 for the folder's own entries, 2 for the entries of its subfolders. */
  depth?: 1 | 2;
};

export type WorkspaceFile = {
  path: string;
  text: string;
  revision: string | null;
  updatedAt: string | null;
  writable: "whole" | "rows" | "none";
  rows?: Array<{ id: string; startLine: number; endLine: number }>;
  /** Facts about the file shown above its lines; not part of the text, its line numbers or edits. */
  header?: string;
  pages?: number;
  /** The file does not exist yet; a write or an `old: ""` edit creates it. */
  missing?: boolean;
  /** A dated record: older ones rank lower in search. */
  dated?: boolean;
};

export type WriteReceipt = { path: string; revision: string | null; summary: string };

export type WorkspaceQuery = {
  query: string;
  path?: string;
  since?: string;
  company?: string;
  limit?: number;
  /** The company filter resolved to its workspace and name. */
  companyWorkspaceId?: string;
  companyName?: string;
};

export type WorkspaceHit = {
  path: string;
  startLine: number;
  endLine: number;
  date: string | null;
  excerpt: string;
  score: number;
  /** Dated records lose rank with age; facts the person confirmed do not. */
  dated?: boolean;
};

export type WorkspaceListPage = { entries: WorkspaceListing[]; total: number; nextCursor: string | null };

export interface WorkspaceAdapter {
  prefix: string;
  /** One line for the listing of the folder that holds this file or folder. */
  description?: string;
  list?(scope: WorkspaceScope, folder: string, cursor?: string): Promise<WorkspaceListPage>;
  read(scope: WorkspaceScope, path: string, options?: WorkspaceCallOptions): Promise<WorkspaceFile>;
  write?(scope: WorkspaceScope, path: string, content: string, revision: string | null, options?: WorkspaceCallOptions): Promise<WriteReceipt>;
  edit?(scope: WorkspaceScope, path: string, edits: Array<{ old: string; new: string }>, options?: WorkspaceCallOptions): Promise<WriteReceipt>;
  search?(scope: WorkspaceScope, query: WorkspaceQuery): Promise<WorkspaceHit[]>;
}

export type WorkspaceCoreSnapshot = {
  files: Array<{ path: string; text: string; tokens: number; revision?: string | null; complete?: boolean }>;
  indexes: string[];
};

/** What one tool call adds to a session method: its id and the executor context of the reply. */
export type WorkspaceCallOptions = {
  callId?: string;
  toolContext?: TalentToolExecutionContext;
  /** Large tool results of this run (`tool-results/`). */
  offloads?: import("./offloads").OffloadStore;
  /** Read windows: 1-based first line and line count, or a page range of a paged document. */
  window?: { offset?: number; limit?: number; pages?: string };
};

export type GmailSearchArgs = {
  admin: TalentAdminClient;
  includeContent: boolean;
  maxResults: number;
  pageToken?: string;
  query: string;
  threadId?: string;
  talentId: string;
};

export type AgentContactRow = {
  id: string;
  root_id: string;
  role_id: string | null;
  recommendation_id: string | null;
  company_workspace_id: string;
  direction: string;
  body: string;
  created_at: string;
  reply_to_id?: string | null;
  material_id?: string | null;
  receiver_status?: string | null;
  cancelled_at?: string | null;
  document_refs?: Array<{ documentId: string; revision: number }>;
  [key: string]: unknown;
};

/** Readers and executors the workspace calls. Each default is the existing production path. */
export type WorkspaceDeps = {
  now(): Date;
  /** The existing write_talent_context executor (talentOnboarding/tools.ts). */
  writeTalentContext(input: Record<string, unknown>, context: TalentToolExecutionContext): Promise<unknown>;
  /** The existing manage_content_suggestions executor. */
  manageContentSuggestions(input: Record<string, unknown>, context: TalentToolExecutionContext): Promise<unknown>;
  /** The existing Career home to-do executor (manage_action_items), behind action_items.md. */
  manageActionItems(input: Record<string, unknown>, context: TalentToolExecutionContext): Promise<unknown>;
  /** The existing upsert_talent_schedules executor. */
  upsertTalentSchedules(input: Record<string, unknown>, context: TalentToolExecutionContext): Promise<unknown>;
  renderCompanyCards(admin: TalentAdminClient, ids: readonly string[], options: { userId: string; locale?: string | null }): Promise<Map<string, string>>;
  /** Query embedding for Memory search, or null when none can be made. */
  embed(text: string): Promise<number[] | null>;
  gmailSearch(args: GmailSearchArgs): Promise<GmailSearchResult>;
  /** Records a mail search as today's search receipt does. */
  recordMailReceipt(input: Record<string, unknown>, result: GmailSearchResult, context: TalentToolExecutionContext): Promise<void>;
  readCalendar(input: Record<string, unknown>, context: { admin: TalentAdminClient; userId: string }): Promise<unknown>;
  readAgentContacts(args: { talentId: string; conversationId: string; workspaceId?: string; messageId?: string; offset?: number; limit?: number }): Promise<{ messages: AgentContactRow[]; nextOffset: number | null }>;
  formatAgentContacts(rows: AgentContactRow[]): string;
  /** Companies and roles the person is connected with through Harper, as read_company_connections reads them. */
  companyConnections(admin: TalentAdminClient, args: { userId: string }): Promise<string>;
  explorationSummary(admin: TalentAdminClient, args: { userId: string; matchingId: string }): Promise<string | undefined>;
  /** Every recommendation of the person, newest first (the reader behind read_recommended_opportunities). */
  opportunityHistory(admin: TalentAdminClient, args: { userId: string; locale?: string | null }): Promise<TalentOpportunityHistoryItem[]>;
  /** The same items with their activity timeline. */
  opportunityHistoryByIds(admin: TalentAdminClient, args: { userId: string; ids: string[]; locale?: string | null }): Promise<TalentOpportunityHistoryItem[]>;
  poolOptions(admin: TalentAdminClient, args: { userId: string; matchingId: string; limit: number }): Promise<{ total: number; options: Array<{ text: string; companyWorkspaceId: string | null; recommended: string | null }> }>;
};
