// What Harper scored people at against a search's criteria, and why. The scores are a memory of
// how Harper saw each person, kept so the next judgement starts from it; nothing here adds them
// up or picks anyone by them. The criteria live in searches/<id>/CRITERIA.md, one `## ` heading
// each; the scores in headhunter_scores, read back as the system record scores.md.

export type ScoreRow = {
  at: string;
  ref: string;
  name: string;
  criterion: string;
  criterionText: string | null;
  score: number | null;
  reason: string;
  evidence: string | null;
  depth: string | null;
};

// The criteria as written now: heading → what is under it.
export function criteriaIn(body: string | null | undefined) {
  const out = new Map<string, string>();
  const parts = (body ?? "").split(/^## /m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf("\n");
    const head = (nl < 0 ? part : part.slice(0, nl)).trim();
    if (head) out.set(head, (nl < 0 ? "" : part.slice(nl + 1)).trim());
  }
  return out;
}

const day = (iso: string) => iso.slice(0, 10);
const line = (t: string) => t.replace(/\s*\n\s*/g, " ").trim();

export function scoresRecord(rows: ScoreRow[], criteria: Map<string, string>) {
  if (!rows.length) {
    return criteria.size
      ? "Nobody has been scored against CRITERIA.md yet. Use `score_people`."
      : "There is no CRITERIA.md for this search yet, so nobody has been scored.";
  }
  const people = new Map<string, string>();
  for (const r of rows) people.set(r.ref, r.name);
  const out = [
    `How Harper scored ${people.size} people against this search's criteria, latest score for each person and criterion. Scores are a memory of how you saw them and why, not a ranking: nobody is to be picked by a score or by adding scores up. "?" means unknown, not low.`,
  ];
  const stale = (r: ScoreRow) => criteria.has(r.criterion) && r.criterionText !== null && r.criterionText.trim() !== criteria.get(r.criterion);
  const section = (name: string, list: ScoreRow[]) => {
    const known = list.filter((r) => r.score !== null).sort((a, b) => b.score! - a.score! || a.name.localeCompare(b.name));
    const unknown = list.filter((r) => r.score === null);
    out.push(
      `## ${name}`,
      [
        ...known.map((r) => `- ${r.score} · ${r.name} (${r.ref}) · ${day(r.at)}${r.depth ? ` · ${line(r.depth)}` : ""}${stale(r) ? " · scored before the criterion was last changed" : ""}\n  ${line(r.reason)}${r.evidence ? `\n  Evidence: ${line(r.evidence)}` : ""}`),
        ...unknown.map((r) => `- ? · ${r.name} (${r.ref}) · ${day(r.at)}${stale(r) ? " · before the criterion changed" : ""}\n  ${line(r.reason)}`),
      ].join("\n") || "(nobody scored)",
    );
  };
  const by = (c: string) => rows.filter((r) => r.criterion === c);
  for (const c of criteria.keys()) section(c, by(c));
  const gone = [...new Set(rows.map((r) => r.criterion))].filter((c) => !criteria.has(c));
  for (const c of gone) section(`${c} (no longer in CRITERIA.md)`, by(c));
  out.push(
    "## Each person",
    [...people]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([ref, name]) => {
        const mine = rows.filter((r) => r.ref === ref);
        const cells = [...criteria.keys(), ...gone].map((c) => {
          const r = mine.find((x) => x.criterion === c);
          return r ? `${c} ${r.score ?? "?"}` : null;
        });
        return `- ${name} (${ref}): ${cells.filter(Boolean).join(" · ")}`;
      })
      .join("\n"),
  );
  return out.join("\n\n");
}
