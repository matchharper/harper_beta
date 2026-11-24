/**
 * The workspace: files as views over existing tables (docs/harper-redesign/implementation-plan-ko.md B2).
 * P0 stub. Package P2 implements it; keep these exported names and signatures.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentContextSourceRef } from "@/lib/talentOnboarding/talentContexts";
import type { HarperRunKind } from "@/lib/career/harper/types";
import type { OffloadStore } from "./offloads";

export { OffloadStore, OFFLOAD_PREVIEW_CHARS, OFFLOAD_THRESHOLD_CHARS } from "./offloads";

export type WorkspaceScope = {
  admin: TalentAdminClient;
  userId: string;
  conversationId?: string;
  locale: string;
  timeZone: string;
  runKind: HarperRunKind;
  /** Set once the run read web pages or mail; rows written afterwards carry that source. */
  provenance: { externalRead: boolean; sourceRefs: TalentContextSourceRef[] };
};

export type WorkspaceListing = {
  path: string;
  kind: "file" | "folder";
  tokens: number;
  updatedAt: string | null;
  description: string;
  pages?: number;
};

export type WorkspaceFile = {
  path: string;
  text: string;
  revision: string | null;
  updatedAt: string | null;
  writable: "whole" | "rows" | "none";
  rows?: Array<{ id: string; startLine: number; endLine: number }>;
};

export type WriteReceipt = { path: string; revision: string | null; summary: string };

export type WorkspaceQuery = {
  query: string;
  path?: string;
  since?: string;
  company?: string;
  limit?: number;
};

export type WorkspaceHit = {
  path: string;
  startLine: number;
  endLine: number;
  date: string | null;
  excerpt: string;
  score: number;
};

export interface WorkspaceAdapter {
  prefix: string;
  list?(scope: WorkspaceScope, folder: string, cursor?: string): Promise<{ entries: WorkspaceListing[]; total: number; nextCursor: string | null }>;
  read(scope: WorkspaceScope, path: string): Promise<WorkspaceFile>;
  write?(scope: WorkspaceScope, path: string, content: string, revision: string | null): Promise<WriteReceipt>;
  edit?(scope: WorkspaceScope, path: string, edits: Array<{ old: string; new: string }>): Promise<WriteReceipt>;
  search?(scope: WorkspaceScope, query: WorkspaceQuery): Promise<WorkspaceHit[]>;
}

export type WorkspaceCoreSnapshot = {
  files: Array<{ path: string; text: string; tokens: number }>;
  indexes: string[];
};

function notImplemented(name: string): never {
  throw new Error(`${name} is not implemented yet (workspace package P2).`);
}

/** One run's view of the workspace: reads, writes, the read ledger and offloads. */
export class WorkspaceSession {
  constructor(
    readonly scope: WorkspaceScope,
    readonly options: { offloads: OffloadStore; ledger?: Record<string, string> },
  ) {}

  async read(_input: { path: string; offset?: number; limit?: number; cursor?: string; pages?: string }): Promise<string> {
    return notImplemented("WorkspaceSession.read");
  }

  /** "path" creates; "path@rev" replaces a file read to the end at that revision. */
  async write(_input: { path: string; content: string }): Promise<string> {
    return notImplemented("WorkspaceSession.write");
  }

  async edit(_input: { path: string; edits: Array<{ old: string; new: string }> }): Promise<string> {
    return notImplemented("WorkspaceSession.edit");
  }

  async search(_input: { query: string; path?: string; since?: string; company?: string; limit?: number }): Promise<string> {
    return notImplemented("WorkspaceSession.search");
  }

  ledger(): Record<string, string> {
    return { ...(this.options.ledger ?? {}) };
  }
}

export async function readWorkspaceCore(_scope: WorkspaceScope, _options: { activeGoal?: string } = {}): Promise<WorkspaceCoreSnapshot> {
  return notImplemented("readWorkspaceCore");
}

export function renderWorkspaceCore(core: WorkspaceCoreSnapshot): string {
  return [...core.files.map(file => `### ${file.path}\n${file.text}`), ...core.indexes].join("\n\n");
}

/** User context for the kept evaluation models: USER.md, GOAL.md and the companies' records. */
export async function renderEvaluationUserContext(_args: {
  admin: TalentAdminClient;
  userId: string;
  companyWorkspaceIds?: string[];
}): Promise<{ text: string; version: string }> {
  return notImplemented("renderEvaluationUserContext");
}
