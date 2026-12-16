/**
 * company_weights.md: the companies Harper lowered in this person's opportunity lists (talent_company_weights,
 * docs/career-good-opportunity-recommendation-ko.md 2.22). A list shows each company once, at its best option, ordered
 * by that option's score times the company's weight; a row here multiplies the company's weight.
 *
 * Lowering is a judgment made with time to look (a periodic or nightly run), so a row is added or changed only in a
 * run without the person; removing a row puts the company back at full weight in any run.
 */
import { resolveLinkedCompany } from "@/lib/career/companies/linked";
import { readCompanyWeights, type CompanyWeightSetting } from "@/lib/career/matching/companyStanding";
import { WorkspaceError, notFound } from "../errors";
import { contentRevision, formatDay, id8 } from "../paths";
import { locateMatches } from "../readContract";
import { applyTextEdits, diffRows, parseRowText, renderRowFile, rowFields, rowWriteEdits, type RowFileModel, type RowItem } from "../rows";
import type { WorkspaceAdapter, WorkspaceFile, WorkspaceScope } from "../types";

type Row = Record<string, any>;
const PATH = "company_weights.md";
const ID_PATTERN = /^w[0-9a-f]{8}$/;
const FIELDS = ["weight", "reason"] as const;
const PREAMBLE = [
  `# ${PATH}`,
  "Companies you lowered in their opportunity lists. Each list shows a company once, at its best option not yet recommended, ordered by that option's score times the company's weight, so a lowered company comes up later and less often. It is not left out: an option good enough still comes up.",
];
const SECTION = { key: "lowered", heading: "## Lowered" };
const NOTE = "A new row is the company (name, official site, LinkedIn company page or companyWorkspaceId), then indented weight (above 0, below 1) and reason lines. Rows are added or changed only in a run without them; removing a row puts the company back at full weight in any run.";

type WeightRow = RowItem & { setting: CompanyWeightSetting };

const db = (scope: WorkspaceScope) => scope.admin.from("talent_company_weights" as never) as any;

function weightRow(setting: CompanyWeightSetting, timeZone: string): WeightRow {
  const text = [
    `${setting.companyName || "company"} (company ${setting.companyWorkspaceId})`,
    `weight: ${setting.weight}`,
    setting.reason ? `reason: ${setting.reason}` : "",
  ].filter(Boolean).join("\n");
  return { id: `w${id8(setting.id)}`, text, section: SECTION.key, meta: formatDay(setting.updatedAt, timeZone), setting };
}

async function weightModel(scope: WorkspaceScope) {
  const items = (await readCompanyWeights(scope.admin, scope.userId)).map(setting => weightRow(setting, scope.timeZone));
  const model: RowFileModel = { preamble: PREAMBLE, sections: [{ ...SECTION, note: NOTE, rows: items }] };
  return { model, items };
}

async function readWeightsFile(scope: WorkspaceScope): Promise<WorkspaceFile> {
  const { model, items } = await weightModel(scope);
  const rendered = renderRowFile(model);
  return {
    path: PATH, text: rendered.text, revision: contentRevision(rendered.text),
    updatedAt: items[0]?.setting.updatedAt ?? null, writable: "rows", rows: rendered.rows, dated: true,
  };
}

function parseWeight(text: string) {
  const { title, fields } = rowFields(text, FIELDS);
  const company = title.replace(/^\[[^\]]*\]\s*/, "").trim();
  const reference = /\(company ([0-9a-f-]{36})\)\s*$/i.exec(company)?.[1] ?? company;
  const weight = Number((fields.weight ?? "").trim());
  if (!company) throw new WorkspaceError("Nothing was saved: every row needs the company on its first line.");
  if (!(weight > 0 && weight < 1)) throw new WorkspaceError(`Nothing was saved: "${company}" needs a weight above 0 and below 1 (got "${fields.weight ?? ""}"). Remove the row to put the company back at full weight.`);
  return { reference, weight, reason: (fields.reason ?? "").trim() };
}

export const companyWeightsAdapter: WorkspaceAdapter = {
  prefix: PATH,
  description: "Companies you lowered in their opportunity lists, with the weight and why. Rows are added or changed only in a run without them; removing a row puts the company back at full weight.",
  async read(scope, path) {
    if (path !== PATH) throw notFound(path);
    return readWeightsFile(scope);
  },
  async write(scope, path, content, revision, options) {
    if (path !== PATH) throw notFound(path);
    const { model, items } = await weightModel(scope);
    return companyWeightsAdapter.edit!(scope, path, rowWriteEdits(model, items, content, revision, path, { idPattern: ID_PATTERN, fields: FIELDS }), options);
  },
  async edit(scope, path, edits) {
    if (path !== PATH) throw notFound(path);
    const { model, items } = await weightModel(scope);
    const text = applyTextEdits(renderRowFile(model).text, edits, path);
    const parsed = parseRowText(text, { preamble: model.preamble, sections: model.sections, idPattern: ID_PATTERN, fields: FIELDS });
    if (parsed.problems.length) throw new WorkspaceError(`Nothing was saved: in ${path}, ${parsed.problems.join("; ")}.`);
    const diff = diffRows(items, parsed.rows, path);
    if ((diff.added.length || diff.updated.length) && scope.runKind !== "background")
      throw new WorkspaceError(`Nothing was saved: a company is lowered or its weight changed only in a run without them (a periodic or nightly run). In a conversation ${path} is read, and removing a row puts a company back at full weight.`);
    const lines: string[] = [];
    // Every change is checked before any is saved, so a bad row saves nothing.
    const writes = await Promise.all([
      ...diff.added.map(async row => {
        const value = parseWeight(row.text);
        const company = await resolveLinkedCompany(scope.admin, value.reference, { talentId: scope.userId, register: false })
          .catch((error: Error) => { throw new WorkspaceError(`Nothing was saved: ${error.message}`); });
        return { kind: "upsert" as const, companyWorkspaceId: company.id, name: company.name, ...value };
      }),
      ...diff.updated.map(async change => {
        const value = parseWeight(change.text);
        return { kind: "upsert" as const, companyWorkspaceId: change.old.setting.companyWorkspaceId, name: change.old.setting.companyName, ...value };
      }),
    ]);
    const now = new Date().toISOString();
    for (const row of diff.deleted) {
      const { error } = await db(scope).delete().eq("id", row.setting.id).eq("talent_id", scope.userId);
      if (error) throw new WorkspaceError(`${row.setting.companyName || row.setting.companyWorkspaceId} was not put back: ${error.message}`);
      lines.push(`- put back at full weight: ${row.setting.companyName || row.setting.companyWorkspaceId}`);
    }
    for (const write of writes) {
      const { error } = await db(scope).upsert({
        talent_id: scope.userId, company_workspace_id: write.companyWorkspaceId, weight: write.weight, reason: write.reason, updated_at: now,
      } as Row, { onConflict: "talent_id,company_workspace_id" });
      if (error) throw new WorkspaceError(`${write.name} was not lowered: ${error.message}`);
      lines.push(`- ${write.name}: weight ${write.weight}`);
    }
    if (!lines.length) return { path, revision: contentRevision(text), summary: `${path}: the edited text has the same rows; nothing changed.` };
    const after = await readWeightsFile(scope);
    return { path, revision: after.revision, summary: [`${path}: (lists read from now on use these)`, ...lines].join("\n") };
  },
  async search(scope, query) {
    const file = await readWeightsFile(scope);
    return locateMatches(file.text, query.query).map(range => ({ path: file.path, ...range, date: file.updatedAt, dated: true }));
  },
};
