import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { runWebSearch } from "@/lib/tools/webSearch";
import { readCompanyDetails } from "../resources/companyData";
import { resolveCompanyRefs } from "../matching/searchRoutes";
import { indexCompanies } from "./discovery";
import { checkCompanySignals } from "./signals";
import { COMPANY_CARD_NOTE, formatCompanyCard, indentLines, readCompanyCards } from "./card";

/**
 * Several companies at once: a compact card (overview, team, leaders, hiring,
 * hiring signals, access), saved research by topic, and with check=true a fresh
 * look at their public overview, hiring signals and recent posts and news. Fresh
 * overviews and signals are saved as shared research, so the next reader of the
 * same company starts from them.
 */
type Row = Record<string, any>;
const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;
const MAX_COMPANIES = 10;
const RECENT_DAYS = 90;

const clip = (value: unknown, size: number) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > size ? `${text.slice(0, size - 1)}…` : text;
};

async function recentPosts(admin: TalentAdminClient, name: string, signal?: AbortSignal) {
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  try {
    signal?.throwIfAborted();
    const found = await runWebSearch({ admin, query: `${name} hiring OR 채용 OR raises OR launches`, maxResults: 6,
      options: { startPublishedDate: since } as never });
    return found.results.map(r => `${r.publishedDate ? String(r.publishedDate).slice(0, 10) + " " : ""}"${clip(r.title, 90)}" (${r.url})`);
  } catch (error) {
    return [`recent posts unavailable: ${clip(error instanceof Error ? error.message : error, 120)}`];
  }
}

export async function readCompanies(admin: TalentAdminClient, args: {
  userId: string; companies: unknown[]; topics?: string[]; check?: boolean; matchingId?: string; signal?: AbortSignal;
}) {
  const { ids: resolved, notes } = await resolveCompanyRefs(admin, args.matchingId, args.companies);
  const ids = resolved.slice(0, MAX_COMPANIES);
  if (resolved.length > MAX_COMPANIES) notes.push(`Read the first ${MAX_COMPANIES} of ${resolved.length}; ask again for the rest.`);
  if (!ids.length) return { companies: [], modelOutput: [...notes, "No company to read."].join("\n") };
  const context = { admin, userId: args.userId };
  // Topics and a check read each company's saved research in detail; the card alone is read in one batch below.
  const details = args.check || args.topics?.length ? await Promise.all(ids.map(async id => {
    const signal = args.check ? AbortSignal.timeout(60_000) : args.signal;
    const [detail] = await Promise.all([
      readCompanyDetails(context, [{ kind: "company_workspace", id }], {
        mode: args.check ? "detail" : "list", refresh: Boolean(args.check), labels: args.topics?.length ? args.topics : undefined, signal,
      }).catch(() => undefined),
      // Signals checked within the recheck period are already on the card.
      args.check ? checkCompanySignals(context, id, { signal }).catch(() => undefined) : undefined,
    ]);
    return detail;
  })) : [];
  if (args.check) await indexCompanies(admin, { ids }).catch(() => undefined);
  const [cards, numbers] = await Promise.all([
    readCompanyCards(admin, ids, { userId: args.userId, signal: args.signal }),
    args.matchingId
      ? db(admin, "talent_matching_candidates").select("number,company_workspace_id").eq("matching_id", args.matchingId).in("company_workspace_id", ids)
      : Promise.resolve({ data: [] }),
  ]);
  const numberOf = new Map((numbers.data ?? []).map((r: Row) => [r.company_workspace_id, r.number]));
  const recent = args.check
    ? new Map(await Promise.all(ids.map(async id => [id, await recentPosts(admin, cards.get(id)?.name ?? "", args.signal)] as const)))
    : new Map<string, string[]>();
  const blocks = ids.map((id, index) => {
    const card = cards.get(id);
    const projection = details[index]?.projections ? [...details[index]!.projections.values()][0] : undefined;
    const head = `${numberOf.has(id) ? `[${numberOf.get(id)}] ` : ""}${card?.name || projection?.name || id} · company ${id}`;
    const topics = card?.topics.length ? card.topics : projection?.labels?.map(label => label.label) ?? [];
    const topicText = args.topics?.length ? (projection?.items ?? []).map(item =>
      `— ${item.label}: ${clip(item.content, 1500)}${item.sourceRefs?.length ? ` (sources: ${item.sourceRefs.length})` : ""}`) : [];
    const recentLines = recent.get(id)?.length ? [`Recent public posts (${RECENT_DAYS} days): ${recent.get(id)!.slice(0, 5).join(" · ")}`] : [];
    const refreshNote = projection?.refreshing
      ? "A newer overview is being prepared in the background; this one is from its last check." : projection?.refreshNote;
    return [head, card && indentLines(formatCompanyCard(card)), card?.site && `  Site: ${card.site}`,
      topics.length && `  Research topics: ${topics.join(", ")}`, refreshNote && `  ${refreshNote}`,
      ...topicText.map(t => `  ${t}`), ...recentLines.map(l => `  ${l}`)].filter(Boolean).join("\n");
  });
  return {
    companies: ids.map(id => ({ companyWorkspaceId: id, name: cards.get(id)?.name })),
    companiesShown: [...cards.keys()],
    modelOutput: [...notes, ...blocks, COMPANY_CARD_NOTE].join("\n\n"),
  };
}
