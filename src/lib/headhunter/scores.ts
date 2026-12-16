// The yardstick of a search and where each person stands on it. The criteria are Harper's own
// file, searches/<id>/CRITERIA.md: one `## ` heading each, the scale right under it, and below
// that `### ` parts that may change freely (people who mark the scale, what the company wants).
// A placing says how much of something a person has, never how well that suits the company, so it
// stays true when the company's wish changes. It is a memory: nothing here adds placings up,
// orders people by them, or picks anyone. The runner (headhunter/) and the ops screen both read it.

export type Criterion = { name: string; scale: string };
export type Placing = { at: string; ref: string; name: string; criterion: string; scale: string; score: number | null; reason: string; basis: string };

const flat = (t: string) => t.replace(/\s+/g, " ").trim();
const day = (iso: string) => iso.slice(0, 10);

export function criteriaIn(body: string | null | undefined): Criterion[] {
  return (body ?? "")
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const [head, ...rest] = part.split("\n");
      return { name: flat(head), scale: flat(rest.join("\n").split(/^### /m)[0]) };
    })
    .filter((c) => c.name);
}

// Where each person stands now on each criterion, and every earlier placing, oldest first.
export function standing(rows: Placing[]) {
  const people = new Map<string, { name: string; on: Map<string, Placing[]> }>();
  for (const r of rows) {
    const p = people.get(r.ref) ?? { name: r.name, on: new Map<string, Placing[]>() };
    p.name = r.name;
    p.on.set(r.criterion, [...(p.on.get(r.criterion) ?? []), r]);
    people.set(r.ref, p);
  }
  return people;
}

// Criteria in the file's order, then the ones it no longer has: a dropped one may matter again.
export function criteriaOf(criteria: Criterion[], rows: Placing[]) {
  const dropped = [...new Set(rows.map((r) => r.criterion))].filter((n) => !criteria.some((c) => c.name === n));
  return [...criteria.map((c) => ({ ...c, dropped: false })), ...dropped.map((name) => ({ name, scale: "", dropped: true }))];
}

const reworded = (c: { scale: string; dropped: boolean }, r: Placing) => !c.dropped && flat(r.scale) !== c.scale;
export const mark = (score: number | null) => (score === null ? "?" : String(score));

const SAY = "How much of it each person has, as Harper last saw it. This is a memory, not a ranking or a verdict: what this company wants of it is in CRITERIA.md, and nobody is chosen or dropped by a number.";

// scores/: one file for each criterion with everyone on it, and one with everyone by name.
export function scoreFiles(criteria: Criterion[], rows: Placing[], answers: Map<string, string>) {
  const files = new Map<string, string>();
  const people = standing(rows);
  if (!people.size) return files;
  const byName = [...people].sort((a, b) => a[1].name.localeCompare(b[1].name, "ko"));
  const all = criteriaOf(criteria, rows);
  all.forEach((c, i) => {
    const placed = byName.flatMap(([ref, p]) => (p.on.has(c.name) ? [{ ref, p, list: p.on.get(c.name)! }] : []));
    const row = ({ ref, p, list }: (typeof placed)[number]) => {
      const now = list.at(-1)!;
      const before = list.slice(0, -1).map((r) => `${mark(r.score)} on ${day(r.at)} (${flat(r.reason)})`);
      return [
        `- ${p.name} (${ref}): ${flat(now.reason)}`,
        `  Seen ${day(now.at)}: ${flat(now.basis)}.${reworded(c, now) ? " Placed before the scale was reworded." : ""}${answers.has(ref) ? ` ${answers.get(ref)}.` : ""}${before.length ? ` Earlier: ${before.join("; ")}.` : ""}`,
      ].join("\n");
    };
    const at = (s: number | null) => placed.filter((x) => x.list.at(-1)!.score === s);
    const levels = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].filter((s) => at(s).length);
    const missing = byName.filter(([, p]) => !p.on.has(c.name));
    files.set(
      `${c.dropped ? "dropped" : i + 1}-${c.name.replace(/[\s/\\:*?"<>|#]+/g, "-").slice(0, 60)}.md`,
      [
        `# ${c.name}${c.dropped ? " (no longer in CRITERIA.md)" : ""}`,
        SAY,
        ...levels.map((s) => `## ${s}\n\n${at(s).map(row).join("\n")}`),
        ...(at(null).length ? [`## Can't tell yet (this is not low)\n\n${at(null).map(row).join("\n")}`] : []),
        ...(missing.length && !c.dropped ? [`## Not placed on this yet\n\n${missing.map(([ref, p]) => `- ${p.name} (${ref})`).join("\n")}`] : []),
      ].join("\n\n") + "\n",
    );
  });
  files.set(
    "people.md",
    [
      "# Everyone placed, by name",
      SAY,
      ...byName.map(([ref, p]) =>
        [
          `## ${p.name}`,
          "",
          `${ref}${answers.has(ref) ? ` · ${answers.get(ref)}` : ""}`,
          ...all.flatMap((c) => {
            const now = p.on.get(c.name)?.at(-1);
            return now ? [`- ${c.name}${c.dropped ? " (dropped)" : ""} ${mark(now.score)}: ${flat(now.reason)}`] : [];
          }),
        ].join("\n"),
      ),
    ].join("\n\n") + "\n",
  );
  return files;
}

// How many stand where on one criterion.
const BANDS: [string, number, number][] = [["9–10", 9, 10], ["7–8", 7, 8], ["5–6", 5, 6], ["3–4", 3, 4], ["1–2", 1, 2]];
export function spread(criteria: Criterion[], rows: Placing[]) {
  const people = [...standing(rows).values()];
  return criteria.map((c) => {
    const now = people.flatMap((p) => p.on.get(c.name)?.at(-1) ?? []);
    const bands = BANDS.map(([label, lo, hi]) => [label, now.filter((r) => r.score !== null && r.score >= lo && r.score <= hi).length] as const).filter(([, n]) => n);
    const unknown = now.filter((r) => r.score === null).length;
    const old = now.filter((r) => reworded({ ...c, dropped: false }, r)).length;
    return [
      `- ${c.name}: ${bands.map(([label, n]) => `${label}: ${n}`).join(", ") || "nobody placed"}`,
      unknown ? `can't tell: ${unknown}` : "",
      people.length - now.length ? `not placed yet: ${people.length - now.length}` : "",
      old ? `placed before its scale was reworded: ${old}` : "",
    ].filter(Boolean).join("; ");
  });
}

// Where someone stood when the company answered, so that the answer doesn't colour it. Someone
// placed only afterwards is shown as that.
export function stoodThen(criteria: Criterion[], rows: Placing[], ref: string, at: string) {
  const mine = standing(rows).get(ref)?.on;
  if (!mine) return "not placed on any criterion";
  return criteriaOf(criteria, rows)
    .flatMap((c) => {
      const list = mine.get(c.name);
      if (!list) return [];
      const then = list.filter((r) => r.at <= at).at(-1);
      return [`${c.name} ${then ? mark(then.score) : `${mark(list.at(-1)!.score)} (placed after they answered)`}`];
    })
    .join(", ");
}
