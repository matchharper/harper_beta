/**
 * Funding facts from the company summary research. The summary search already
 * looks for financing, so the same Exa call returns it as four closing lines
 * instead of a separate funding search (each search is multiplied by every
 * prepared company). The lines are taken out of the saved summary and stored in
 * company_data, which the company page and the company standing line read.
 */
import { resourceDb, type ResourceContext } from "../resources/types";

export const SUMMARY_FUNDING_INSTRUCTION = " End with the company's funding as these lines, leaving out any line the sources do not report: `Last funding round: <year>년 <month>월 · <stage> · <amount>`, `Last funding stage: <stage>`, `Total funding raised: <amount>`, `Main investors: <names, comma-separated>`. Write amounts compactly in their original currency, such as US$31.8M or 80억원.";

export type SummaryFunding = {
  last_funding_round_description?: string;
  last_funding_stage?: string;
  total_funding_raised?: string;
  main_investors?: string;
};

const LINE = /^[ \t]*(?:[-*][ \t]*)?\**(Last funding round|Last funding stage|Total funding raised|Main investors)\**[ \t]*:\**[ \t]*(.*)$/gim;
const COLUMN: Record<string, keyof SummaryFunding> = {
  "last funding round": "last_funding_round_description",
  "last funding stage": "last_funding_stage",
  "total funding raised": "total_funding_raised",
  "main investors": "main_investors",
};
// The provider writes these instead of leaving a part out; the company page would show them as amounts.
const NOT_DISCLOSED = /undisclosed|not (?:specified|disclosed|reported|public|available)|unknown|n\/a|none|비공개|미공개|알 수 없|미확인|없음/i;

function cleanValue(value: string) {
  return value
    .replace(/\s*\[\d+(?:\s*,\s*\d+)*\](?:\([^)]*\))?/g, "")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;]$/, "");
}

/** Removes the funding lines from the summary and returns the usable values. */
export function splitSummaryFunding(content: string): { summary: string; funding: SummaryFunding } {
  const funding: SummaryFunding = {};
  const summary = content.replace(LINE, (_line, label: string, value: string) => {
    const column = COLUMN[label.toLowerCase()];
    const text = column === "last_funding_round_description"
      ? cleanValue(value).split("·").map(part => part.trim()).filter(part => part && !NOT_DISCLOSED.test(part)).join(" · ")
      : cleanValue(value);
    if (text && !NOT_DISCLOSED.test(text)) funding[column] = text;
    return "";
  }).replace(/\n{3,}/g, "\n\n").trim();
  return { summary, funding };
}

/**
 * Writes the funding of the company whose summary was just saved. Round, stage
 * and total replace the old research; investors stay when this summary names
 * none. A new row keeps searched_at at the epoch so the Worker's salary refresh
 * still treats it as never searched.
 */
export async function saveSummaryFunding(admin: ResourceContext["admin"], summaryDataId: string, funding: SummaryFunding) {
  if (!Object.keys(funding).length) return;
  const db = resourceDb(admin);
  const datum = await db.from("company_datas").select("company_workspace_id").eq("id", summaryDataId).maybeSingle();
  if (datum.error) throw new Error(datum.error.message);
  const workspaceId = datum.data?.company_workspace_id as string | undefined;
  if (!workspaceId) return;
  const values = {
    last_funding_round_description: funding.last_funding_round_description ?? null,
    last_funding_stage: funding.last_funding_stage ?? null,
    total_funding_raised: funding.total_funding_raised ?? null,
    ...(funding.main_investors ? { main_investors: funding.main_investors } : {}),
    // The summary research names the company by its workspace's official site, so the funding is the same company's.
    confidence: 100,
    updated_at: new Date().toISOString(),
  };
  const update = () => db.from("company_data").update(values).eq("company_workspace_id", workspaceId).select("company_workspace_id");
  const updated = await update();
  if (updated.error) throw new Error(updated.error.message);
  if (updated.data?.length) return;
  const inserted = await db.from("company_data").insert({
    company_workspace_id: workspaceId, ...values, source_payload: {}, searched_at: "1970-01-01T00:00:00Z",
  });
  if (inserted.error?.code === "23505") {
    const retried = await update();
    if (retried.error) throw new Error(retried.error.message);
  } else if (inserted.error) throw new Error(inserted.error.message);
}
