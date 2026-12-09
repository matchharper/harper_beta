import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readCompanyDetails } from "../resources/companyData";
import { resolveCompanyRefs } from "../matching/searchRoutes";
import { indexCompanies } from "./discovery";
import { runDetached } from "@/lib/server/runDetached";
import { checkCompanySignals, type CompanySignals } from "./signals";
import { formatCompanyCard, indentLines, readCompanyCards } from "./card";

/**
 * Several companies at once: a compact card (overview, team, leaders, hiring,
 * hiring signals, access), the people found to contact there, saved research by topic, with check=true the
 * public overview and hiring signals brought up to date where they are due, and with findContacts=true the CEO and CTO
 * looked up for companies with no one on record to write to (contactFinder.ts). Both
 * are saved as shared research with their check dates, so the next reader of the
 * same company, in this conversation or another person's, starts from them.
 * A check used to also search "recent posts" on every call; that search was the
 * same job as the hiring-signal news search, but neither dated nor saved, so a
 * company was searched again on every turn (2026-11-26).
 */
type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;
const MAX_COMPANIES = 10;

const clip = (value: unknown, size: number) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > size ? `${text.slice(0, size - 1)}…` : text;
};

export async function readCompanies(admin: TalentAdminClient, args: {
  userId: string; companies: unknown[]; topics?: string[]; check?: boolean; findContacts?: boolean; matchingId?: string; signal?: AbortSignal;
}) {
  const { ids: resolved, notes } = await resolveCompanyRefs(admin, args.matchingId, args.companies, args.userId);
  const ids = resolved.slice(0, MAX_COMPANIES);
  if (resolved.length > MAX_COMPANIES) notes.push(`Read the first ${MAX_COMPANIES} of ${resolved.length}; ask again for the rest.`);
  if (!ids.length) return { companies: [], modelOutput: [...notes, "No company to read."].join("\n") };
  const context = { admin, userId: args.userId };
  // Topics and a check read each company's saved research in detail; the card alone is read in one batch below.
  // A check answers with what it found; its record is saved after, so the card shows it from here.
  const checkedSignals = new Map<string, CompanySignals>();
  const details = args.check || args.topics?.length ? await Promise.all(ids.map(async id => {
    const signal = args.check ? AbortSignal.timeout(60_000) : args.signal;
    const [detail, checked] = await Promise.all([
      readCompanyDetails(context, [{ kind: "company_workspace", id }], {
        mode: args.check ? "detail" : "list", refresh: Boolean(args.check), labels: args.topics?.length ? args.topics : undefined, signal,
      }).catch(() => undefined),
      // Signals checked within the recheck period are already on the card.
      args.check ? checkCompanySignals(context, id, { signal }).catch(() => undefined) : undefined,
    ]);
    if (checked?.signals) checkedSignals.set(id, checked.signals);
    return detail;
  })) : [];
  // The CEO and CTO of companies with no one on record to write to, looked up before the cards read who is on record.
  const looked = args.findContacts
    ? await import("./contactFinder").then(({ lookUpCompanyContacts }) => lookUpCompanyContacts(admin, ids, args.signal)).catch((error: unknown) => {
      args.signal?.throwIfAborted();
      console.warn("[career/read-companies] contact lookup failed", error instanceof Error ? error.message : String(error));
      return { notes: new Map(ids.map(id => [id, "Contacts: the lookup failed this time; none were found."])), unsaved: new Map() };
    })
    : undefined;
  // The cards below do not read the search index; a checked company enters it for the next search.
  if (args.check) runDetached("company search index", () => indexCompanies(admin, { ids }));
  const [cards, numbers] = await Promise.all([
    readCompanyCards(admin, ids, { userId: args.userId, signal: args.signal, signals: checkedSignals, contacts: true }),
    args.matchingId
      ? db(admin, "talent_matching_candidates").select("number,company_workspace_id").eq("matching_id", args.matchingId).in("company_workspace_id", ids)
      : Promise.resolve({ data: [] }),
  ]);
  const numberOf = new Map((numbers.data ?? []).map((r: Row) => [r.company_workspace_id, r.number]));
  const { formatCompanyContacts } = looked?.unsaved.size ? await import("./contacts") : { formatCompanyContacts: undefined };
  const blocks = ids.map((id, index) => {
    const found = cards.get(id);
    // People found just now that could not be kept are shown in place of the record.
    const card = found && !found.contacts && looked?.unsaved.get(id) && formatCompanyContacts
      ? { ...found, contacts: formatCompanyContacts(looked.unsaved.get(id)) } : found;
    const projection = details[index]?.projections ? [...details[index]!.projections.values()][0] : undefined;
    const head = `${numberOf.has(id) ? `[${numberOf.get(id)}] ` : ""}${card?.name || projection?.name || id} · company ${id}`;
    const topics = card?.topics.length ? card.topics : projection?.labels?.map(label => label.label) ?? [];
    const topicText = args.topics?.length ? (projection?.items ?? []).map(item =>
      `— ${item.label}: ${clip(item.content, 1500)}${item.sourceRefs?.length ? ` (sources: ${item.sourceRefs.length})` : ""}`) : [];
    const refreshNote = projection?.refreshing
      ? "A newer overview is being prepared in the background; this one is from its last check." : projection?.refreshNote;
    return [head, card && indentLines(formatCompanyCard(card)), card?.site && `  Site: ${card.site}`,
      topics.length && `  Research topics: ${topics.join(", ")}`, refreshNote && `  ${refreshNote}`,
      looked?.notes.get(id) && `  ${looked.notes.get(id)}`,
      ...topicText.map(t => `  ${t}`)].filter(Boolean).join("\n");
  });
  return {
    companies: ids.map(id => ({ companyWorkspaceId: id, name: cards.get(id)?.name })),
    companiesShown: [...cards.keys()],
    modelOutput: [...notes, ...blocks].join("\n\n"),
  };
}
