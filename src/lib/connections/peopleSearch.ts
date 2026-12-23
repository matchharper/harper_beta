/**
 * Ranking people by what a request means, not by the words it happens to share with a profile.
 *
 * A person's card (profile and MATCHING.md, without name or contact) is turned into a vector once and kept in the
 * connection store under `index/`, so one search compares everyone and embeds only the words it searches by. A
 * request written in Korean finds a profile written in English this way. Rare words the two share (c++, a company's
 * name) still count a little, and when no vector can be had the ranking is by those words alone.
 */
import { createHash } from "node:crypto";
import { renderPersonCard, type PersonCard } from "./people";
import { StoreConflict, type ConnectionStore, type StoredFile } from "./types";

export type Embedder = (texts: string[]) => Promise<number[][]>;

/** The model the index is made with. It is part of each vector's hash, so another model's vectors are made again. */
const INDEX_MODEL = "text-embedding-3-small";
/** A third of the model's dimensions: about 3 KB a person in the index instead of 8, and one call reads everyone's. */
const INDEX_DIMENSIONS = 512;
/**
 * How many texts one request to OpenAI carries, and how much of each text is read: the model takes 8,192 tokens and a
 * Korean character can be two, so a longer text would fail the whole request and leave the ranking to words.
 */
const TEXTS_PER_REQUEST = 96;
const TEXT_CHARS = 3500;
/** A request that has not answered by then counts as failed: a page and a tool call wait on it. */
const ANSWER_WITHIN_MS = 30_000;

async function openAiEmbedder(texts: string[]): Promise<number[][]> {
  const key = process.env.OPENAI_API_KEY;
  // Tests set a placeholder key. One that is not OpenAI's counts as none, so their texts are not sent out to be refused.
  if (!key?.startsWith("sk-")) throw new Error("OPENAI_API_KEY is not set");
  const vectors: number[][] = [];
  for (let from = 0; from < texts.length; from += TEXTS_PER_REQUEST) {
    const response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: INDEX_MODEL, dimensions: INDEX_DIMENSIONS, input: texts.slice(from, from + TEXTS_PER_REQUEST) }),
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    });
    if (!response.ok) throw new Error(`embedding request failed: ${response.status}`);
    const answer = (await response.json()) as { data: Array<{ embedding: number[]; index: number }> };
    vectors.push(...[...answer.data].sort((a, b) => a.index - b.index).map(row => row.embedding));
  }
  return vectors;
}

const OVERRIDE = Symbol.for("harper.connections.peopleEmbedder");
const held = globalThis as unknown as Record<symbol, Embedder | null | undefined>;
/** Tests and evaluation runs put their own embedder here; null restores OpenAI's. Kept on globalThis like the store override. */
export function setPeopleEmbedder(embed: Embedder | null): void {
  held[OVERRIDE] = embed;
}

/** A vector of length one, so that the cosine of two of them is their dot product. */
function unit(values: ArrayLike<number>): Float32Array {
  const vector = Float32Array.from(values);
  const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return length ? vector.map(value => value / length) : vector;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let index = 0; index < a.length && index < b.length; index += 1) sum += a[index] * b[index];
  return sum;
}

/** Unit vectors for the texts, in their order. An empty text is refused by OpenAI, so it goes as a blank. */
async function embed(texts: readonly string[]): Promise<Float32Array[]> {
  if (!texts.length) return [];
  const vectors = await (held[OVERRIDE] ?? openAiEmbedder)(texts.map(text => text.slice(0, TEXT_CHARS) || " "));
  if (vectors.length !== texts.length) throw new Error("the embedder answered for fewer texts than it was given");
  return vectors.map(unit);
}

/** What a person is compared by: their card as someone else's Harper reads it before a yes, without its title line. */
export function cardSearchText(card: PersonCard): string {
  return renderPersonCard(card, "none").split("\n").slice(1).join("\n");
}

// --- the vectors kept in the store ----------------------------------------------------------------------------------

type Entry = { hash: string; vector: string };
type Shard = Record<string, Entry>;
type Item = { key: string; text: string };

const PEOPLE = "index/people/";
const TEXTS = "index/texts/";
/** A person's vector is in the file named by the start of their id; a text's, by the start of its key's hash. */
const personShard = (personId: string) => `${PEOPLE}${/^[\da-f]{2}/.exec(personId.replace(/-/g, "").toLowerCase())?.[0] ?? "00"}.json`;
const textShard = (key: string) => `${TEXTS}${createHash("sha256").update(key).digest("hex").slice(0, 2)}.json`;

/** Changes when the text or the model does. */
export const textHash = (text: string) => createHash("sha256").update(`${INDEX_MODEL}:${INDEX_DIMENSIONS}\n${text}`).digest("hex").slice(0, 16);

const packed = (vector: Float32Array) => Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength).toString("base64");
const unpacked = (text: string) => new Float32Array(new Uint8Array(Buffer.from(text, "base64")).buffer);

function entriesOf(file: StoredFile | null | undefined): Shard {
  try {
    return file ? (JSON.parse(file.body) as Shard) : {};
  } catch {
    return {}; // A shard that does not parse is written anew.
  }
}

/** Past this many shards the folder is listed in one request, where reading each would be a request apiece. */
const LISTED_FROM = 8;
/** Shards written at once: one request per file would open hundreds of connections at the same moment. */
const WRITTEN_AT_ONCE = 25;

/**
 * Adds entries to a shard at the revision it was read. When someone else wrote meanwhile it is read again and merged,
 * once; after a second conflict the entries are not kept, and whoever needs them next makes them again.
 */
async function keep(store: ConnectionStore, path: string, read: StoredFile | null, entries: Shard) {
  for (const again of [false, true]) {
    const file = again ? await store.readFile(path) : read;
    try {
      await store.writeFile(path, JSON.stringify({ ...entriesOf(file), ...entries }), file?.revision ?? null, null);
      return;
    } catch (error) {
      if (!(error instanceof StoreConflict)) throw error;
    }
  }
}

/**
 * A vector for each item, by its key: the one kept in the store when it was made from the same text, otherwise made
 * now (every missing one in a single call) and kept for the next reader.
 */
async function vectorsFor(store: ConnectionStore, folder: string, shardOf: (key: string) => string, items: readonly Item[]): Promise<Map<string, Float32Array>> {
  const paths = [...new Set(items.map(item => shardOf(item.key)))];
  const read = paths.length >= LISTED_FROM ? await store.listFiles(folder) : await Promise.all(paths.map(path => store.readFile(path)));
  const files = new Map(read.flatMap(file => (file ? [[file.path, file] as const] : [])));
  const shards = new Map(paths.map(path => [path, entriesOf(files.get(path))]));
  const vectors = new Map<string, Float32Array>();
  const missing: Item[] = [];
  for (const item of items) {
    const entry = shards.get(shardOf(item.key))?.[item.key];
    if (entry?.hash === textHash(item.text) && typeof entry.vector === "string") vectors.set(item.key, unpacked(entry.vector));
    else missing.push(item);
  }
  if (!missing.length) return vectors;
  const made = await embed(missing.map(item => item.text));
  const fresh = new Map<string, Shard>();
  missing.forEach((item, index) => {
    vectors.set(item.key, made[index]);
    const path = shardOf(item.key);
    fresh.set(path, { ...fresh.get(path), [item.key]: { hash: textHash(item.text), vector: packed(made[index]) } });
  });
  const writes = [...fresh];
  for (let from = 0; from < writes.length; from += WRITTEN_AT_ONCE)
    await Promise.all(writes.slice(from, from + WRITTEN_AT_ONCE).map(([path, entries]) => keep(store, path, files.get(path) ?? null, entries)));
  return vectors;
}

/** Each card's vector, by person id. */
export async function cardVectors(store: ConnectionStore, cards: readonly PersonCard[]): Promise<Map<string, Float32Array>> {
  return vectorsFor(store, PEOPLE, personShard, cards.map(card => ({ key: card.personId, text: cardSearchText(card) })));
}

/** The same cache for texts that are not people (an open request's text), by a key the caller chooses. */
export async function textVectors(store: ConnectionStore, items: readonly Item[]): Promise<Map<string, Float32Array>> {
  return vectorsFor(store, TEXTS, textShard, items);
}

export async function textVector(store: ConnectionStore, key: string, text: string): Promise<Float32Array> {
  return (await textVectors(store, [{ key, text }])).get(key)!;
}

// --- ranking --------------------------------------------------------------------------------------------------------

/** The words a text is compared by: lowercased, split where there is no letter or digit (c++, c# and node.js stay whole), two characters or more. */
const tokens = (text: string) => [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}+#.]+/u).filter(token => token.length >= 2))];

/**
 * How much of what is looked for each text has, going by words alone: the share of the query's words found in the
 * text. A rare word counts for more (idf over these texts), and one that more than half of them have counts for
 * nothing, so "경험" and "시스템" do not bring anyone forward.
 */
export function wordScores(query: string, texts: readonly string[]): number[] {
  const lowered = texts.map(text => text.toLowerCase());
  const scores = lowered.map(() => 0);
  let total = 0;
  for (const word of tokens(query)) {
    const has = lowered.map(text => text.includes(word));
    const found = has.filter(Boolean).length;
    if (found > texts.length / 2) continue;
    const weight = Math.log(1 + texts.length / (1 + found));
    total += weight;
    has.forEach((yes, index) => { if (yes) scores[index] += weight; });
  }
  return scores.map(score => (total ? score / total : 0));
}

export type Ranked = { card: PersonCard; closeness: number };

/** How much the meaning counts in closeness; shared rare words are the rest. */
const MEANING_SHARE = 0.85;
/** What Harper asked for in its own words counts for more than the request's files. */
const QUERY_SHARE = 0.6;

const rounded = (value: number) => Math.round(value * 100) / 100;

/**
 * Every card, closest first, with how close it is to what is looked for (about 0 to 1) and the median of all of them,
 * so one call tells whether anyone stands out. `query` is what Harper asked for in its own words, `requestText` the
 * request's files. `vectors`: the cards' vectors when the caller already read them (the same people ranked for several
 * requests). "words": no vector could be had, and closeness is the share of rare words alone.
 */
export async function rankByMeaning(store: ConnectionStore, cards: readonly PersonCard[], args: {
  query: string;
  requestText: string;
  vectors?: ReadonlyMap<string, Float32Array>;
}): Promise<{ ranked: Ranked[]; method: "meaning" | "words"; median: number }> {
  const texts = cards.map(cardSearchText);
  const asked = [args.query, args.requestText].map(text => text.trim());
  const words = wordScores(asked[0] || asked[1], texts);
  let meaning: number[] | null = null;
  try {
    if (asked.some(Boolean)) {
      const [vectors, made] = await Promise.all([
        args.vectors ?? vectorsFor(store, PEOPLE, personShard, cards.map((card, index) => ({ key: card.personId, text: texts[index] }))),
        embed(asked.filter(Boolean)),
      ]);
      const [query, request] = [asked[0] ? made[0] : null, asked[1] ? made[asked[0] ? 1 : 0] : null];
      const target = query && request ? unit(query.map((value, index) => QUERY_SHARE * value + (1 - QUERY_SHARE) * request[index])) : (query ?? request)!;
      meaning = cards.map(card => {
        const vector = vectors.get(card.personId);
        return vector ? cosine(target, vector) : 0;
      });
    }
  } catch (error) {
    console.warn("[connections] people are ranked by words only", error instanceof Error ? error.message : String(error));
  }
  const ranked = cards
    .map((card, index) => ({ card, closeness: meaning ? MEANING_SHARE * meaning[index] + (1 - MEANING_SHARE) * words[index] : words[index] }))
    .sort((a, b) => b.closeness - a.closeness)
    .map(({ card, closeness }) => ({ card, closeness: rounded(closeness) }));
  const middle = ranked.length >> 1;
  const median = !ranked.length ? 0 : ranked.length % 2 ? ranked[middle].closeness : rounded((ranked[middle - 1].closeness + ranked[middle].closeness) / 2);
  return { ranked, method: meaning ? "meaning" : "words", median };
}
