/**
 * shared/companies/<company>/: public company material every user shares (`company_datas`, public
 * sources only) and the company card. Read-only here; upsert_company saves new material.
 */
import { db, workspaceDeps } from "../deps";
import { WorkspaceError, notFound, readOnly } from "../errors";
import { asFolder, formatTime, matchesId, parseRecordName, recordName, slugify, uuidPrefixRange, UUID } from "../paths";
import { fileTokens, locateMatches, newestFirst, pageEntries } from "../readContract";
import type { WorkspaceAdapter, WorkspaceFile, WorkspaceHit, WorkspaceListing, WorkspaceScope } from "../types";

type Row = Record<string, any>;

type Datum = { label: string; content: string; checkedAt: string | null; sources: Array<{ url: string; title?: string | null }>; sourceRefs: Array<{ kind: string; id: string }> };
type Bundle = { companyId: string; requestedId: string; name: string; website: string | null; labels: Array<{ label: string; count: number; checkedAt: string | null }>; summary: Datum | null; items: Datum[] };

const BATCH = 100;

function toDatum(value: Row | null | undefined): Datum | null {
  if (!value || typeof value.content !== "string") return null;
  return {
    label: String(value.label ?? ""),
    content: value.content,
    checkedAt: value.checkedAt ?? null,
    sources: Array.isArray(value.sources) ? value.sources : [],
    sourceRefs: Array.isArray(value.sourceRefs) ? value.sourceRefs : [],
  };
}

/** The shared material of each company, as the company data RPC holds it for the requested workspace. */
async function readBundles(scope: WorkspaceScope, ids: string[], labels: string[] | null): Promise<Bundle[]> {
  const bundles: Bundle[] = [];
  for (let start = 0; start < ids.length; start += BATCH) {
    const { data, error } = await (scope.admin.rpc as any)("career_read_company_datas_v2", {
      p_workspaces: ids.slice(start, start + BATCH), p_labels: labels, p_offset: 0, p_limit: 200,
    });
    if (error) {
      if (["PGRST202", "42883"].includes(error.code ?? "")) return bundles;
      throw new Error(error.message);
    }
    for (const value of (data ?? []) as Row[]) {
      bundles.push({
        companyId: String(value.companyRef?.id ?? value.requestedId ?? ""),
        requestedId: String(value.requestedId ?? value.companyRef?.id ?? ""),
        name: String(value.name ?? ""),
        website: value.website ?? null,
        labels: Array.isArray(value.labels) ? value.labels : [],
        summary: toDatum(value.summary),
        items: (Array.isArray(value.items) ? value.items : []).map(toDatum).filter((item: Datum | null): item is Datum => Boolean(item)),
      });
    }
  }
  return bundles;
}

/** Companies this person has a relation with: recommended, followed, remembered or written about. */
async function relatedCompanyIds(scope: WorkspaceScope) {
  const [recommendations, memories, notes, follows] = await Promise.all([
    db(scope.admin, "talent_opportunity_recommendation").select("role_id,company_workspace_id,updated_at").eq("talent_id", scope.userId)
      .order("updated_at", { ascending: false }).limit(300),
    db(scope.admin, "talent_contexts").select("company_workspace_id").eq("talent_id", scope.userId).is("deleted_at", null).not("company_workspace_id", "is", null),
    db(scope.admin, "talent_notes").select("company_workspace_id").eq("talent_id", scope.userId).not("company_workspace_id", "is", null),
    db(scope.admin, "talent_company_follow").select("company_workspace_id").eq("talent_id", scope.userId).is("unfollowed_at", null).not("company_workspace_id", "is", null),
  ]);
  const roleIds = [...new Set(((recommendations.data ?? []) as Row[]).flatMap(row => row.role_id ? [String(row.role_id)] : []))];
  const roles = roleIds.length
    ? await db(scope.admin, "company_roles").select("role_id,company_workspace_id").in("role_id", roleIds.slice(0, 300))
    : { data: [] };
  const roleCompany = new Map<string, string>(((roles.data ?? []) as Row[]).map(row => [String(row.role_id), String(row.company_workspace_id ?? "")]));
  const ordered = [
    ...((recommendations.data ?? []) as Row[]).map(row => row.company_workspace_id ?? (row.role_id ? roleCompany.get(String(row.role_id)) : null)),
    ...((follows.data ?? []) as Row[]).map(row => row.company_workspace_id),
    ...((memories.data ?? []) as Row[]).map(row => row.company_workspace_id),
    ...((notes.data ?? []) as Row[]).map(row => row.company_workspace_id),
  ].filter((id): id is string => typeof id === "string" && UUID.test(id));
  return [...new Set(ordered)];
}

export const sharedCompanyFolder = (id: string, name: string) => `shared/companies/${recordName(name || "company", id)}/`;
const labelFile = (label: string) => label === "summary" ? "summary.md" : `${slugify(label)}.md`;

function datumText(name: string, label: string, items: Datum[], timeZone: string) {
  return `${[
    `# ${name} · ${label}`,
    ...items.map(item => [
      items.length > 1 ? `## Checked ${formatTime(item.checkedAt, timeZone)}` : `Checked ${formatTime(item.checkedAt, timeZone)}`,
      item.content.trim(),
      item.sources.length ? `Sources: ${item.sources.map(source => source.url).join(" · ")}` : "",
    ].filter(Boolean).join("\n")),
  ].join("\n\n")}\n`;
}

async function resolveCompany(scope: WorkspaceScope, segment: string) {
  const { id } = parseRecordName(segment);
  if (!id) throw new WorkspaceError(`shared/companies/${segment} names no company; folders are <name>--<id8>.`);
  const related = (await relatedCompanyIds(scope)).filter(candidate => matchesId(candidate, id));
  if (related.length === 1) return related[0];
  if (UUID.test(id)) return id;
  const [low, high] = uuidPrefixRange(id);
  const { data, error } = await db(scope.admin, "company_workspace").select("company_workspace_id")
    .gte("company_workspace_id", low).lte("company_workspace_id", high).limit(3);
  if (error) throw new Error(error.message);
  if ((data ?? []).length === 1) return String(data[0].company_workspace_id);
  if ((data ?? []).length > 1) throw new WorkspaceError(`${id} starts more than one company id; use the full id.`);
  throw new WorkspaceError(`No company has an id starting ${id}.`);
}

async function companyCard(scope: WorkspaceScope, id: string) {
  try {
    const cards = await workspaceDeps(scope).renderCompanyCards(scope.admin, [id], { userId: scope.userId, locale: scope.locale });
    return cards.get(id) ?? null;
  } catch {
    return undefined;
  }
}

async function companyFiles(scope: WorkspaceScope, id: string) {
  const [bundle] = await readBundles(scope, [id], []);
  const name = bundle?.name || "Company";
  const byLabel = new Map<string, Datum[]>();
  if (bundle?.summary) byLabel.set("summary", [bundle.summary]);
  for (const item of bundle?.items ?? []) {
    if (item.label === "summary") continue;
    byLabel.set(item.label, [...(byLabel.get(item.label) ?? []), item]);
  }
  return { name, bundle, byLabel };
}

export const sharedCompaniesAdapter: WorkspaceAdapter = {
  prefix: "shared/companies/",
  description: "Public company material every user shares, with sources, and each company's card. Read-only; upsert_company saves new material.",
  async list(scope, folder, cursor) {
    const parts = asFolder(folder).split("/").filter(Boolean);
    if (parts.length === 2) {
      const ids = await relatedCompanyIds(scope);
      const bundles = await readBundles(scope, ids, null);
      const entries = bundles.filter(bundle => bundle.labels.length).map((bundle): WorkspaceListing => ({
        path: sharedCompanyFolder(bundle.requestedId, bundle.name),
        kind: "folder",
        tokens: 0,
        updatedAt: newestFirst(bundle.labels.map(label => ({ updatedAt: label.checkedAt })))[0]?.updatedAt ?? null,
        description: `${bundle.name} · ${bundle.labels.map(label => label.label).join(", ")}`,
        count: bundle.labels.length + 1,
      }));
      return pageEntries(newestFirst(entries), cursor);
    }
    if (parts.length === 3) {
      const id = await resolveCompany(scope, parts[2]);
      const { byLabel } = await companyFiles(scope, id);
      const base = asFolder(folder);
      const card = await companyCard(scope, id);
      const entries: WorkspaceListing[] = [
        { path: `${base}card.md`, kind: "file", tokens: card ? fileTokens(card) : -1, updatedAt: null, description: "the company card attached to its candidates and roles" },
        ...[...byLabel.entries()].map(([label, items]): WorkspaceListing => ({
          path: `${base}${labelFile(label)}`,
          kind: "file",
          tokens: fileTokens(datumText("", label, items, scope.timeZone)),
          updatedAt: newestFirst(items.map(item => ({ updatedAt: item.checkedAt })))[0]?.updatedAt ?? null,
          description: label === "summary" ? "overview with sources" : label,
        })),
      ];
      return pageEntries(entries, cursor);
    }
    throw notFound(folder);
  },
  async read(scope, path) {
    const parts = path.split("/");
    if (parts.length !== 4) throw notFound(path);
    const id = await resolveCompany(scope, parts[2]);
    if (parts[3] === "card.md") {
      const card = await companyCard(scope, id);
      const text = card === undefined ? "The company card could not be read.\n"
        : card === null ? "This company has no card yet: nothing is saved about it.\n" : `${card}\n`;
      return { path, text, revision: null, updatedAt: null, writable: "none" };
    }
    const { name, byLabel } = await companyFiles(scope, id);
    const entry = [...byLabel.entries()].find(([label]) => labelFile(label) === parts[3]);
    if (!entry) throw notFound(path);
    const [label, items] = entry;
    return {
      path, text: datumText(name, label, items, scope.timeZone), revision: null,
      updatedAt: newestFirst(items.map(item => ({ updatedAt: item.checkedAt })))[0]?.updatedAt ?? null, writable: "none", dated: true,
    };
  },
  async write(_scope, path) { throw readOnly(path, "upsert_company saves shared company material"); },
  async edit(_scope, path) { throw readOnly(path, "upsert_company saves shared company material"); },
  async search(scope, query) {
    const ids = query.companyWorkspaceId ? [query.companyWorkspaceId] : (await relatedCompanyIds(scope)).slice(0, 50);
    const bundles = await readBundles(scope, ids, []);
    const hits: WorkspaceHit[] = [];
    for (const bundle of bundles) {
      const byLabel = new Map<string, Datum[]>();
      if (bundle.summary) byLabel.set("summary", [bundle.summary]);
      for (const item of bundle.items) if (item.label !== "summary") byLabel.set(item.label, [...(byLabel.get(item.label) ?? []), item]);
      for (const [label, items] of byLabel) {
        const file: WorkspaceFile = { path: `${sharedCompanyFolder(bundle.requestedId, bundle.name)}${labelFile(label)}`, text: datumText(bundle.name, label, items, scope.timeZone), revision: null, updatedAt: items[0]?.checkedAt ?? null, writable: "none" };
        for (const range of locateMatches(file.text, query.query)) hits.push({ path: file.path, ...range, date: file.updatedAt, dated: true });
      }
    }
    return hits;
  },
};
