/**
 * Files that are not the person's records: skills (the team's methods), docs/product.md and the
 * large tool results this run saved (tool-results/).
 */
import { listSkillFiles, listSkills, readSkillFile } from "@/lib/career/skills";
import { PRODUCT_DOC_DESCRIPTION, PRODUCT_DOC_PATH, renderProductDoc } from "@/lib/career/docs/product";
import { notFound, readOnly } from "../errors";
import { asFolder, contentRevision } from "../paths";
import { fileTokens, pageEntries } from "../readContract";
import type { WorkspaceAdapter, WorkspaceListing, WorkspaceScope } from "../types";

// skills/

function skillEntries(folder: string, pace: WorkspaceScope["recommendationPace"], connections: boolean): WorkspaceListing[] {
  const skills = listSkills(pace, connections);
  const files = listSkillFiles(pace, connections);
  const fileEntry = (path: string, text: string, depth: 1 | 2): WorkspaceListing => {
    const name = path.split("/")[1];
    const skill = skills.find(item => item.name === name);
    return {
      path, kind: "file", tokens: fileTokens(text), updatedAt: null, depth,
      description: path.endsWith("/SKILL.md") ? skill?.description ?? "" : `reference of ${name}`,
    };
  };
  if (folder === "skills/") {
    return skills.flatMap(skill => {
      const own = files.filter(file => file.path.startsWith(`skills/${skill.name}/`));
      const references = own.filter(file => file.path.includes("/references/"));
      return [
        { path: `skills/${skill.name}/`, kind: "folder" as const, tokens: 0, updatedAt: null, description: skill.description, count: own.length, depth: 1 as const },
        ...own.filter(file => !file.path.includes("/references/")).map(file => fileEntry(file.path, file.text, 2)),
        ...(references.length ? [{ path: `skills/${skill.name}/references/`, kind: "folder" as const, tokens: 0, updatedAt: null, description: "longer material of this skill", count: references.length, depth: 2 as const }] : []),
      ];
    });
  }
  const own = files.filter(file => file.path.startsWith(folder));
  if (!own.length) throw notFound(folder);
  return own.map(file => fileEntry(file.path, file.text, file.path.slice(folder.length).includes("/") ? 2 : 1));
}

export const skillsAdapter: WorkspaceAdapter = {
  prefix: "skills/",
  description: "How to do each kind of work well: one folder per skill with SKILL.md and longer references. Read-only.",
  async list(scope, folder, cursor) {
    return pageEntries(skillEntries(asFolder(folder), scope.recommendationPace, Boolean(scope.connections)), cursor);
  },
  async read(scope, path) {
    const text = readSkillFile(path, scope.recommendationPace, Boolean(scope.connections));
    if (text === undefined) throw notFound(path);
    const skill = listSkills(scope.recommendationPace, Boolean(scope.connections)).find(item => path.startsWith(`skills/${item.name}/`));
    return { path, text: text.endsWith("\n") ? text : `${text}\n`, revision: skill?.version ?? contentRevision(text), updatedAt: null, writable: "none" };
  },
  async write(_scope, path) { throw readOnly(path, "the team keeps skills"); },
  async edit(_scope, path) { throw readOnly(path, "the team keeps skills"); },
};

// docs/

export const docsAdapter: WorkspaceAdapter = {
  prefix: "docs/",
  description: "Harper's product facts: screens, labels and where settings live.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== "docs/") throw notFound(folder);
    const text = renderProductDoc(scope.locale);
    return pageEntries([{ path: PRODUCT_DOC_PATH, kind: "file", tokens: fileTokens(text), updatedAt: null, description: PRODUCT_DOC_DESCRIPTION }], cursor);
  },
  async read(scope, path) {
    if (path !== PRODUCT_DOC_PATH) throw notFound(path);
    const text = renderProductDoc(scope.locale);
    return { path, text, revision: contentRevision(text), updatedAt: null, writable: "none" };
  },
  async write(_scope, path) { throw readOnly(path, "the team keeps the product docs"); },
  async edit(_scope, path) { throw readOnly(path, "the team keeps the product docs"); },
};

// tool-results/

export const toolResultsAdapter: WorkspaceAdapter = {
  prefix: "tool-results/",
  description: "Large tool results of this run, saved whole; each result names its file.",
  async list(_scope, folder, cursor) {
    if (asFolder(folder) !== "tool-results/") throw notFound(folder);
    // The session passes this run's store; see WorkspaceSession.
    throw notFound(folder);
  },
  async read(_scope, path, options) {
    const entry = options?.offloads?.read(path);
    if (!entry) throw notFound(path);
    return { path, text: entry.text, revision: null, updatedAt: entry.createdAt, writable: "none" };
  },
  async write(_scope, path) { throw readOnly(path, "tools save their own results here"); },
  async edit(_scope, path) { throw readOnly(path, "tools save their own results here"); },
};

export function toolResultEntries(offloads: { list(): Array<{ path: string; tool: string; createdAt: string; text: string }> } | undefined): WorkspaceListing[] {
  return (offloads?.list() ?? []).map(entry => ({
    path: entry.path, kind: "file", tokens: fileTokens(entry.text), updatedAt: entry.createdAt,
    description: `${entry.tool} result · ${entry.text.length.toLocaleString("en-US")} chars`,
  }));
}
