// People through what they published, for those no profile shows: OpenAlex's public record of
// papers, with every author, their place in the list and the lab they wrote from. Free and
// without a key up to a small daily budget for this network; OPENALEX_API_KEY raises it.
// Answers are kept on disk, so asking the same thing again costs nothing.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config.js";

const API = "https://api.openalex.org";
const CACHE = path.join(ROOT, ".runtime", "papers");
const CACHE_DAYS = 14;
const WORK = "id,doi,title,publication_year,publication_date,authorships,primary_location,cited_by_count,type";

type Authorship = {
  author_position: "first" | "middle" | "last";
  author: { id: string | null; display_name: string };
  raw_author_name?: string;
  raw_affiliation_strings?: string[];
  institutions?: { display_name: string; country_code?: string }[];
  is_corresponding?: boolean;
};
type Work = {
  id: string; doi?: string | null; title: string | null; publication_year: number; publication_date: string; cited_by_count: number; type?: string;
  authorships: Authorship[]; primary_location?: { landing_page_url?: string; source?: { display_name?: string } | null } | null;
};

async function get(route: string, params: Record<string, string> = {}) {
  const url = new URL(`${API}${route}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const file = path.join(CACHE, `${createHash("sha256").update(url.href).digest("hex").slice(0, 24)}.json`);
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < CACHE_DAYS * 86_400_000) return JSON.parse(fs.readFileSync(file, "utf8"));
  if (process.env.OPENALEX_API_KEY) url.searchParams.set("api_key", process.env.OPENALEX_API_KEY);
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  const body = await response.text();
  if (response.status === 429) {
    const reset = Math.ceil(Number(response.headers.get("x-ratelimit-reset") ?? 0) / 3600);
    throw new Error(`Today's free budget for paper searches is used up${reset ? `; it is back in about ${reset} hours` : ""}. Until then: Google Scholar, arXiv, DBLP and lab pages through the web tools.`);
  }
  if (!response.ok) throw new Error(`OpenAlex answered ${response.status}: ${body.slice(0, 200)}`);
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(file, body);
  return JSON.parse(body);
}

async function works(params: Record<string, string>, most: number): Promise<{ count: number; list: Work[] }> {
  const list: Work[] = [];
  let count = 0;
  for (let page = 1; list.length < most; page++) {
    const r = await get("/works", { ...params, select: WORK, per_page: "100", page: String(page) });
    count = r.meta.count;
    list.push(...r.results);
    if (r.results.length < 100) break;
  }
  return { count, list: list.slice(0, most) };
}

const short = (id?: string | null) => id?.split("/").pop() ?? "";
const place = (w: Work, a: Authorship) => {
  const n = w.authorships.indexOf(a) + 1;
  return `${n} of ${w.authorships.length}${n === w.authorships.length && n > 1 ? " (last)" : ""}`;
};
const where = (w: Work) => w.primary_location?.source?.display_name ?? "venue unknown";
const link = (w: Work) => w.doi ?? w.primary_location?.landing_page_url ?? w.id;
const affiliation = (a: Authorship) => (a.raw_affiliation_strings?.[0] ?? a.institutions?.map((i) => i.display_name).join(", ") ?? "").replace(/\s+/g, " ").slice(0, 160);
const nameOf = (a: Authorship) => a.raw_author_name || a.author.display_name;

type Person = { id: string; name: string; first: number; last: number; all: { w: Work; a: Authorship }[] };
function people(list: Work[]) {
  const byId = new Map<string, Person>();
  for (const w of list) {
    for (const a of w.authorships) {
      const id = short(a.author.id) || nameOf(a);
      const p = byId.get(id) ?? { id, name: nameOf(a), first: 0, last: 0, all: [] };
      // The fullest spelling seen: "Y. H. Kim" and "Yunho Kim" are one record.
      if (nameOf(a).replace(/[^\p{L}]/gu, "").length > p.name.replace(/[^\p{L}]/gu, "").length) p.name = nameOf(a);
      if (a.author_position === "first") p.first++;
      if (a.author_position === "last" && w.authorships.length > 1) p.last++;
      p.all.push({ w, a });
      byId.set(id, p);
    }
  }
  return [...byId.values()];
}
const newest = (p: Person) => [...p.all].sort((x, y) => y.w.publication_date.localeCompare(x.w.publication_date));
function personLine(p: Person) {
  const seen = newest(p);
  const years = [seen.at(-1)!.w.publication_year, seen[0].w.publication_year];
  const firsts = seen.filter((x) => x.a.author_position === "first").slice(0, 2).map((x) => `"${x.w.title}" (${x.w.publication_year})`);
  return `- ${p.name} [${p.id}] · ${p.all.length} papers here, first on ${p.first}, last on ${p.last} · ${years[0] === years[1] ? years[0] : `${years[0]} to ${years[1]}`} · latest affiliation: ${affiliation(seen[0].a) || "not given"}${firsts.length ? ` · first author of ${firsts.join("; ")}` : ""}`;
}

// Who works on something: the papers, then everyone who wrote them.
export async function papers(words: string, o: { since?: string; country?: string; most?: number } = {}) {
  const filter = [
    `title_and_abstract.search:${words.replace(/[,:|]/g, " ")}`,
    `from_publication_date:${o.since ?? new Date().getFullYear() - 5}-01-01`,
    ...(o.country === "any" ? [] : [`authorships.countries:${(o.country ?? "KR").toUpperCase()}`]),
  ].join(",");
  const { count, list } = await works({ filter }, o.most ?? 100);
  const all = people(list);
  const heads = all.filter((p) => p.last >= 2).sort((a, b) => b.last - a.last).slice(0, 25);
  const doers = all.filter((p) => p.first >= 1 && !heads.includes(p)).sort((a, b) => b.first - a.first || b.all.length - a.all.length).slice(0, 60);
  return [
    `${count} papers; the ${list.length} closest are read here.`,
    `## Who tends to be last author (often the head of the lab; \`hh group <id>\` lists everyone they published with)\n\n${heads.map(personLine).join("\n") || "(nobody twice)"}`,
    `## First authors (they did the work)\n\n${doers.map(personLine).join("\n") || "(none)"}`,
    `## Papers\n\n${list.slice(0, 40).map((w) => `- ${w.publication_year} "${w.title}", ${where(w)}, cited ${w.cited_by_count}. ${w.authorships.slice(0, 8).map(nameOf).join(", ")}${w.authorships.length > 8 ? " and others" : ""}. ${link(w)}`).join("\n")}`,
  ].join("\n\n");
}

async function authorIds(ref: string) {
  if (/^A\d+$/i.test(ref)) return [ref.toUpperCase()];
  if (/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/i.test(ref)) return [short((await get(`/authors/orcid:${ref}`)).id)];
  return [];
}

// Everyone who published with the head of a lab: its members now, and those who have left.
export async function group(ref: string, o: { since?: string } = {}) {
  const [id] = await authorIds(ref);
  if (!id) return `Give the id of the head of the lab (\`hh papers\` and \`hh author <name>\` show it).`;
  const head = await get(`/authors/${id}`, { select: "id,display_name,works_count,last_known_institutions" });
  const { count, list } = await works({ filter: `authorships.author.id:${id},from_publication_date:${o.since ?? new Date().getFullYear() - 8}-01-01`, sort: "publication_date:desc" }, 400);
  const others = people(list).filter((p) => p.id !== id);
  const rows = others.filter((p) => p.first || p.all.length >= 2).sort((a, b) => newest(b)[0].w.publication_date.localeCompare(newest(a)[0].w.publication_date) || b.first - a.first);
  return [
    `${head.display_name} [${id}], ${head.last_known_institutions?.map((i: any) => i.display_name).join(", ") || "institution unknown"}. ${count} papers since ${o.since ?? new Date().getFullYear() - 8}; ${others.length} co-authors.`,
    "Listed: whoever led a paper or is on two or more, latest first. Someone whose papers stopped a few years ago has probably graduated: look for where they went. Co-authors from elsewhere are in the list too; the affiliation tells.",
    rows.slice(0, 150).map(personLine).join("\n"),
  ].join("\n\n");
}

// What a paper says it did, for the many whose own page shows nothing without a subscription.
export async function paper(refs: string[]) {
  const out: string[] = [];
  for (const ref of refs) {
    const arxiv = ref.match(/(?:arxiv\.org\/\w+\/|^(?:arxiv:)?)(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/i)?.[1];
    const doi = ref.match(/10\.\d{4,9}\/[^\s?#]+/)?.[0] ?? (arxiv && `10.48550/arXiv.${arxiv}`);
    const id = doi ? `doi:${doi}` : ref.match(/W\d+$/i)?.[0];
    if (!id) {
      out.push(`${ref}: give a DOI, a DOI link, or an arXiv link or number.`);
      continue;
    }
    try {
      const w: Work & { abstract_inverted_index?: Record<string, number[]> | null; best_oa_location?: { landing_page_url?: string; pdf_url?: string } | null } = await get(`/works/${id}`, { select: `${WORK},abstract_inverted_index,best_oa_location` });
      const abstract = Object.entries(w.abstract_inverted_index ?? {}).flatMap(([word, at]) => at.map((i) => [i, word] as const)).sort((a, b) => a[0] - b[0]).map((x) => x[1]).join(" ");
      const free = w.best_oa_location?.landing_page_url ?? w.best_oa_location?.pdf_url;
      out.push([
        `"${w.title}", ${where(w)}, ${w.publication_date}. ${link(w)}${free && free !== link(w) ? ` · free to read: ${free}` : ""}`,
        w.authorships.map((a, i) => `${i + 1}. ${nameOf(a)} [${short(a.author.id)}], ${affiliation(a) || "affiliation not given"}`).join("\n"),
        `Abstract (the paper itself says more): ${abstract || "not on record; try the paper's page"}`,
      ].join("\n\n"));
    } catch (e) {
      out.push(`${ref}: ${e instanceof Error ? e.message : e}`);
    }
  }
  return out.join("\n\n---\n\n");
}

// One person's papers, where they stand on each, and who they work with.
export async function author(ref: string) {
  const [id] = await authorIds(ref);
  if (!id) {
    const r = await get("/authors", { search: ref, per_page: "15", select: "id,display_name,display_name_alternatives,orcid,works_count,cited_by_count,last_known_institutions,topics" });
    return r.results.length
      ? `People by that name. Korean names are shared by many: check institution and field.\n\n${r.results.map((a: any) => `- ${a.display_name} [${short(a.id)}] · ${a.works_count} papers, cited ${a.cited_by_count} · ${a.last_known_institutions?.map((i: any) => i.display_name).join(", ") || "institution unknown"} · ${a.topics?.slice(0, 3).map((t: any) => t.display_name).join("; ") ?? ""}`).join("\n")}`
      : "Nobody by that name.";
  }
  const { count, list } = await works({ filter: `authorships.author.id:${id}`, sort: "publication_date:desc" }, 200);
  const all = people(list);
  const me = all.find((p) => p.id === id);
  if (!me) return "No papers on record.";
  const with_ = all.filter((p) => p.id !== id).sort((a, b) => b.all.length - a.all.length).slice(0, 15);
  return [
    `${me.name} [${id}]: ${count} papers on record, first on ${me.first}, last on ${me.last}. The record is put together by a program: it can mix two people with one name or split one person in two, so check that the affiliations and subjects below belong together. If it mixes people, it is nobody's page: refer to the person by their lab's page or the paper. https://openalex.org/${id}`,
    me.all.map(({ w, a }) => `- ${w.publication_date} "${w.title}", ${where(w)}. Author ${place(w, a)}${a.is_corresponding ? ", corresponding" : ""}. Cited ${w.cited_by_count}. From: ${affiliation(a) || "not given"}. ${link(w)}`).join("\n"),
    `Most often with:\n${with_.map((p) => `- ${p.name} [${p.id}], ${p.all.length} papers`).join("\n")}`,
  ].join("\n\n");
}
