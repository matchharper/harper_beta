/**
 * The user context of the evaluation models that stay separate calls (README 6.7): USER.md, the
 * active GOAL.md and the given companies' records, so they understand the person as Harper does.
 * Rows from mail or web pages that wait for confirmation are left out, as in Harper's own input.
 */
import { createHash } from "node:crypto";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { companyPersonalFacts, type CompanyPersonalContext } from "@/lib/career/companies/personalContext";
import { readCompanyRecords, readContextRows, unconfirmedSource, userModel } from "./adapters/userContext";
import { readActiveGoal } from "./adapters/notes";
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
  const [rows, goal, companies] = await Promise.all([
    readContextRows(scope),
    readActiveGoal(scope).catch(() => null),
    ids.length ? readCompanyRecords(scope, ids) : Promise.resolve(new Map()),
  ]);
  const confirmed = rows.filter(row => !unconfirmedSource(row));
  const { model } = userModel(confirmed, scope.timeZone);
  // Only the sections that hold rows; an empty workspace gives an empty context, so callers keep their fallback.
  const filled = { ...model, sections: model.sections.filter(section => section.rows.length) };
  const sections = filled.sections.length ? [`## USER.md\n${renderRowFile(filled).text.trim()}`] : [];
  if (goal) sections.push(`## ${goal.path}\n${goal.text.trim()}`);
  for (const id of ids) {
    const record = companies.get(id);
    if (!record) continue;
    const context: CompanyPersonalContext = {
      memories: record.rows.filter((row: (typeof confirmed)[number]) => !unconfirmedSource(row))
        .map((row: (typeof confirmed)[number]) => ({ ref: row.ref, content: row.content, updatedAt: row.updatedAt })),
      reactions: record.reactions,
      notes: record.notes,
    };
    const facts = companyPersonalFacts(context, "evaluator");
    if (facts) sections.push(`## This person and ${record.name} (${id})\n${facts}`);
  }
  const text = sections.join("\n\n");
  return { text, version: createHash("sha256").update(text).digest("hex").slice(0, 16) };
}
