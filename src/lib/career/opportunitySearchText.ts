/**
 * Finding opportunities by what a person types: a company in Korean or English, a posting title, or both.
 * The same words are matched in the reviewed list (in the browser) and in every open posting (on the server).
 */

// A query is a few words; more add nothing but SQL.
const MAX_TOKENS = 6;
const MAX_QUERY_LENGTH = 100;

/**
 * The words of a query, lower-cased. Korean and Latin runs are separate words, so 퓨리오사AI finds the company the
 * job sites list as 퓨리오사 and LinkedIn as FuriosaAI, and 토스 백엔드 finds Toss's backend postings.
 */
export function opportunitySearchTokens(query: string): string[] {
  const words = query
    .slice(0, MAX_QUERY_LENGTH)
    .normalize("NFKC")
    .toLocaleLowerCase()
    .split(/[\s,;·/|()[\]{}"']+/)
    .flatMap((word) => word.match(/\p{Script=Hangul}+|[^\p{Script=Hangul}]+/gu) ?? [])
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  return [...new Set(words)].slice(0, MAX_TOKENS);
}

/** Every word appears in one of the values (a title, a location, the names a company is listed under). */
export function matchesOpportunitySearch(tokens: readonly string[], values: readonly (string | null | undefined)[]) {
  if (!tokens.length) return true;
  const text = values.filter(Boolean).join("\n").normalize("NFKC").toLocaleLowerCase();
  return tokens.every((token) => text.includes(token));
}
