/**
 * The workspace: files as views over existing tables (docs/harper-redesign/implementation-plan-ko.md B2).
 * Paths, read contract and tools are described in README "읽기와 맥락 계약"; nothing here adds storage.
 */
export { OffloadStore, OFFLOAD_PREVIEW_CHARS, OFFLOAD_THRESHOLD_CHARS } from "./offloads";
export type {
  WorkspaceScope,
  WorkspaceListing,
  WorkspaceFile,
  WriteReceipt,
  WorkspaceQuery,
  WorkspaceHit,
  WorkspaceAdapter,
  WorkspaceCoreSnapshot,
  WorkspaceCallOptions,
  WorkspaceDeps,
} from "./types";
export { WorkspaceSession, ledgerKey, type WorkspaceResult } from "./session";
export { readWorkspaceCore, renderWorkspaceCore, CORE_BUDGET } from "./core";
export { renderEvaluationUserContext } from "./evaluation";
export {
  READ_CAP_TOKENS,
  LIST_PAGE,
  SEARCH_DEFAULT,
  SEARCH_MAX,
  EXCERPT_CHARS,
} from "./readContract";
export { WORKSPACE_ADAPTERS, adapterFor } from "./registry";
export { markMailRead } from "./adapters/external";
