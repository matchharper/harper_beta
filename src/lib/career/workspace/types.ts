/**
 * Shared types of the workspace (docs/harper-redesign/implementation-plan-ko.md B2).
 * Every file is a view over an existing table; nothing here adds storage.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentContextSourceRef } from "@/lib/talentOnboarding/talentContexts";
import type { TalentToolExecutionContext } from "@/lib/talentOnboarding/tools";
import type { HarperRunKind } from "@/lib/career/harper/types";
import type { CareerRecommendationPace } from "@/lib/career/recommendationPace";
import type { GmailSearchResult } from "@/lib/integrations/gmail";
import type { TalentOpportunityHistoryItem } from "@/lib/talentOpportunity";

export type WorkspaceScope = {
  admin: TalentAdminClient;
  userId: string;
  conversationId?: string;
  locale: string;
  timeZone: string;
  runKind: HarperRunKind;
  /** The person's own written words started this background run (HarperEvent.theirWord). */
  theirWord?: boolean;
  /** Set once the run read web pages or mail; rows written afterwards carry that source. */
  provenance: { externalRead: boolean; sourceRefs: TalentContextSourceRef[]; /** Brief/Memory refs this run wrote itself. */ writtenRefs?: number[] };
  /** Which text of the recommendation skills `skills/` shows (dev controls); unset is the default. */
  recommendationPace?: CareerRecommendationPace;
  /** Replaces the readers and executors the workspace calls (tests, scripts). Production leaves it unset. */
  deps?: Partial<WorkspaceDeps>;
  /**
   * The person has connections on (src/lib/connections): MATCHING.md, requests/, asks/, open/ and rooms/ exist for
   * them. Unset, those paths do not exist and the root does not list them.
   */
  connections?: boolean;
  /** This run's reply is read in web chat or in a room, where a `[[career_ui:{...}]]` line shows (career/inlineUi.ts). */
  inlineViews?: boolean;
  /**
   * A run kept to one folder, such as `rooms/<room>/` for a room's conversation: every path outside it reads as
   * not there, so nothing of a member's own files can show up in front of the other members.
   */
  within?: string;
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
  /** True when this scope has no such file or folder: the root does not list it. */
  hidden?(scope: WorkspaceScope): boolean;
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
  /** The revision of a whole-text file this reply wrote: a write by its path alone replaces that revision. */
  heldRevision?: string;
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

/** One option of a search's pool as candidates.md shows it. */
export type PoolOptionRow = {
  text: string; companyWorkspaceId: string | null; standing: "open" | "recommended" | "closed";
  /** Which option the line is: its posting or company, number, score and routes. */
  ref?: { roleId: string | null; companyWorkspaceId: string | null; number: number; score: number | null; angles: string[]; companyName: string };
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
  /**
   * For each option, the lines a search result shows under it (the posting's summary, the company's facts, what has
   * passed between the person and the company), without its first line.
   */
  poolOptionDetails(admin: TalentAdminClient, args: { userId: string; options: readonly PoolOptionRow[]; locale?: string | null }): Promise<string[][]>;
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
  /** Every option a search evaluated: not yet recommended (one company per entry), recommended (newest first), then closed postings. */
  poolOptions(admin: TalentAdminClient, args: {
    userId: string;
    matchingId: string;
    timeZone: string;
    /** The conversation's language, for the postings' summaries. */
    locale?: string | null;
    /** Hears the first `count` options not yet recommended once the pool's first page settles them; may never be called. */
    leadingOpen?: { count: number; found: (options: PoolOptionRow[]) => void };
  }): Promise<{ total: number; openOptions?: number; options: PoolOptionRow[] }>;
  /** One line per search of a goal, newest first: when, what it asked, what it found and what was recommended from it. */
  searchHistory(admin: TalentAdminClient, args: { userId: string; matchingId: string; timeZone: string; currentBrief?: ReadonlyArray<{ ref?: number | null; label?: string | null; content?: string | null; updatedAt?: string | null }> | null }): Promise<{ lines: string[]; latestBrief: unknown }>;
  /** Options of the person's searches whose company or role title holds the query's words. */
  poolSearch(admin: TalentAdminClient, args: { userId: string; matchingIds: string[]; query: string; timeZone: string; limit?: number }): Promise<Array<{ matchingId: string; companyWorkspaceId: string | null; text: string; date: string | null; score: number }>>;
  /** Counts for the starting input's goal line: options evaluated, recommended to the person, and the last search. */
  poolCounts(admin: TalentAdminClient, args: { userId: string; matchingId: string; timeZone: string }): Promise<{ evaluated: number; recommended: number; notYet: number; lastSearch: string | null; lastBrief?: unknown }>;
};
