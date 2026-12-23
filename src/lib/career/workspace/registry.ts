/**
 * Which adapter owns a path, and the folders no single adapter owns: the root, records/ and shared/.
 */
import { companiesAdapter, userAdapter } from "./adapters/userContext";
import { bringUpFileAdapter, harperFileAdapter, preferencesFileAdapter } from "./adapters/selfFiles";
import { goalsAdapter, searchesAdapter, workNotesAdapter } from "./adapters/notes";
import { journalAdapter } from "./adapters/journal";
import { conversationAdapter } from "./adapters/conversation";
import { actionItemsAdapter, appointmentsAdapter, followsAdapter, formsAdapter, homeAdapter, schedulesAdapter } from "./adapters/home";
import { activityAdapter, applicationsAdapter, messagesAdapter, recommendationsAdapter } from "./adapters/records";
import { documentsAdapter, profileAdapter, profilesAdapter } from "./adapters/profile";
import { sharedCompaniesAdapter } from "./adapters/shared";
import { companyWeightsAdapter } from "./adapters/companyWeights";
import { asksAdapter, matchingFileAdapter, openAdapter, requestsAdapter, roomsAdapter } from "./adapters/connections";
import { foundAdapter } from "./adapters/found";
import { categoriesAdapter } from "./adapters/categories";
import { calendarAdapter, mailAdapter } from "./adapters/external";
import { docsAdapter, skillsAdapter, toolResultsAdapter } from "./adapters/static";
import { asFolder } from "./paths";
import type { WorkspaceAdapter, WorkspaceListing, WorkspaceListPage, WorkspaceScope } from "./types";

/** The order the root lists them in: the files Harper keeps first, then records, then reference material. */
export const WORKSPACE_ADAPTERS: WorkspaceAdapter[] = [
  userAdapter,
  harperFileAdapter,
  preferencesFileAdapter,
  bringUpFileAdapter,
  matchingFileAdapter,
  actionItemsAdapter,
  profileAdapter,
  homeAdapter,
  appointmentsAdapter,
  followsAdapter,
  companyWeightsAdapter,
  goalsAdapter,
  searchesAdapter,
  workNotesAdapter,
  journalAdapter,
  categoriesAdapter,
  requestsAdapter,
  asksAdapter,
  openAdapter,
  foundAdapter,
  roomsAdapter,
  companiesAdapter,
  documentsAdapter,
  profilesAdapter,
  schedulesAdapter,
  formsAdapter,
  recommendationsAdapter,
  applicationsAdapter,
  messagesAdapter,
  activityAdapter,
  conversationAdapter,
  sharedCompaniesAdapter,
  mailAdapter,
  calendarAdapter,
  skillsAdapter,
  docsAdapter,
  toolResultsAdapter,
];

/** Folders made of other folders. */
export const PARENT_FOLDERS: Record<string, { description: string; children: string[] }> = {
  "records/": {
    description: "What the server recorded: recommendations and reactions, applications, messages with companies, activity and your conversation with the person. Read-only, newest first.",
    children: ["records/recommendations/", "records/applications/", "records/messages/", "records/activity/", "records/conversation/"],
  },
  "shared/": {
    description: "Material every user shares: public company research with sources and company cards.",
    children: ["shared/companies/"],
  },
};

const isFolderAdapter = (adapter: WorkspaceAdapter) => adapter.prefix.endsWith("/");

/** The adapter that owns a path, by the longest matching prefix. */
export function adapterFor(path: string): WorkspaceAdapter | undefined {
  let best: WorkspaceAdapter | undefined;
  for (const adapter of WORKSPACE_ADAPTERS) {
    const owns = isFolderAdapter(adapter)
      ? path === adapter.prefix.slice(0, -1) || path.startsWith(adapter.prefix)
      : path === adapter.prefix;
    if (owns && (!best || adapter.prefix.length > best.prefix.length)) best = adapter;
  }
  return best;
}

/** Adapters a search path covers: those inside it and the one that contains it. */
export function adaptersUnder(path: string) {
  if (!path) return WORKSPACE_ADAPTERS;
  const folder = asFolder(path);
  return WORKSPACE_ADAPTERS.filter(adapter => adapter.prefix.startsWith(folder) || path === adapter.prefix || path.startsWith(adapter.prefix));
}

export function rootListing(scope?: WorkspaceScope): WorkspaceListPage {
  const entries: WorkspaceListing[] = [];
  const seenParents = new Set<string>();
  for (const adapter of WORKSPACE_ADAPTERS) {
    if (scope && adapter.hidden?.(scope)) continue;
    const parent = Object.keys(PARENT_FOLDERS).find(name => PARENT_FOLDERS[name].children.includes(adapter.prefix));
    if (parent) {
      if (seenParents.has(parent)) continue;
      seenParents.add(parent);
      entries.push({ path: parent, kind: "folder", tokens: 0, updatedAt: null, description: PARENT_FOLDERS[parent].description });
      continue;
    }
    entries.push({
      path: adapter.prefix,
      kind: isFolderAdapter(adapter) ? "folder" : "file",
      tokens: -1,
      updatedAt: null,
      description: adapter.description ?? "",
    });
  }
  return { entries, total: entries.length, nextCursor: null };
}

/** A parent folder: its folders, each followed by its own first entries (depth 2). */
export async function parentListing(folder: string, list: (folder: string) => Promise<WorkspaceListPage>): Promise<WorkspaceListing[]> {
  const parent = PARENT_FOLDERS[folder];
  const groups = await Promise.all(parent.children.map(async child => {
    const adapter = adapterFor(child);
    let page: WorkspaceListPage | null = null;
    try {
      page = await list(child);
    } catch {
      page = null;
    }
    const children = (page?.entries ?? []).filter(entry => entry.depth !== 2).map(entry => ({ ...entry, depth: 2 as const }));
    return [
      {
        path: child,
        kind: "folder" as const,
        tokens: 0,
        updatedAt: children[0]?.updatedAt ?? null,
        description: page ? adapter?.description ?? "" : `${adapter?.description ?? ""} (could not be listed now)`,
        ...(page ? { count: page.total } : {}),
        depth: 1 as const,
      },
      ...children,
    ];
  }));
  return groups.flat();
}
