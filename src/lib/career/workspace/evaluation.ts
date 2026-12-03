/**
 * The user context of the evaluation models that stay separate calls (README 6.7): USER.md and the given
 * companies' records, so a score says how much this person would want an option by their own criteria.
 * The active GOAL.md is not part of it (2026-12-01): it holds Harper's working judgments, often about the very
 * options being scored, and Harper edits it most turns, so every edit made each saved evaluation unusable and
 * fed Harper's earlier opinions back into scores it then read as independent. Harper applies its goal when it
 * chooses among scored options. Rows from mail or web pages that wait for confirmation are left out, as in
 * Harper's own input.
 */
import { createHash } from "node:crypto";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { companyPersonalFacts, type CompanyPersonalContext } from "@/lib/career/companies/personalContext";
import { readCompanyRecords, readContextRows, unconfirmedSource, userModel } from "./adapters/userContext";
import { renderRowFile } from "./rows";
import type { WorkspaceScope } from "./types";

export async function renderEvaluationUserContext(args: {
  admin: TalentAdminClient;
  userId: string;
  companyWorkspaceIds?: string[];
  timeZone?: string;
}): Promise<{ text: string; version: string }> {
  const scope: WorkspaceScope = {
    admin: args.admin,
    userId: args.userId,
    locale: "ko",
    timeZone: args.timeZone ?? "Asia/Seoul",
    runKind: "background",
    provenance: { externalRead: false, sourceRefs: [] },
  };
  const ids = [...new Set((args.companyWorkspaceIds ?? []).filter(Boolean))];
  const [rows, companies] = await Promise.all([
    readContextRows(scope),
    ids.length ? readCompanyRecords(scope, ids) : Promise.resolve(new Map()),
  ]);
  const confirmed = rows.filter(row => !unconfirmedSource(row));
  const { model } = userModel(confirmed, scope.timeZone);
  // Only the sections that hold rows; an empty workspace gives an empty context, so callers keep their fallback.
  const filled = { ...model, sections: model.sections.filter(section => section.rows.length) };
  const sections = filled.sections.length ? [`## USER.md\n${renderRowFile(filled).text.trim()}`] : [];
  for (const id of ids) {
    const record = companies.get(id);
    if (!record) continue;
    const context: CompanyPersonalContext = {
      memories: record.rows.filter((row: (typeof confirmed)[number]) => !unconfirmedSource(row))
        .map((row: (typeof confirmed)[number]) => ({ ref: row.ref, content: row.content, updatedAt: row.updatedAt })),
      reactions: record.reactions,
      // An evaluator is not told what was brought without a reaction (companyPersonalFacts).
      recommended: [],
      notes: record.notes,
    };
    const facts = companyPersonalFacts(context, "evaluator");
    if (facts) sections.push(`## This person and ${record.name} (${id})\n${facts}`);
  }
  const text = sections.join("\n\n");
  return { text, version: createHash("sha256").update(text).digest("hex").slice(0, 16) };
}
