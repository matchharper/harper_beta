/**
 * Finds the people to contact (CEO and CTO) and their work addresses for many companies ahead of time, with the same
 * finder Harper uses for one company (src/lib/career/companies/contactFinder.ts; read_companies find_contacts).
 *
 * The result goes to output/company-contacts/<label>.json and .md for a person to check against LinkedIn and the
 * company site. Only with --write does it keep the people found in company_contacts (one row per company and name;
 * finding the same person again updates the row). Without it the database is not written.
 *
 *   NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *     pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/companyContacts/findContacts.ts \
 *     --env-file .env.local --ids <file with one company_workspace_id per line> --label test30 [--budget 5] \
 *     [--sources candid,crunchbase,search] [--concurrency 6] [--write]
 *
 * A run already checked by a person is kept later without asking treg again, with the time it was checked:
 *     ... scripts/companyContacts/findContacts.ts --env-file .env.local --from test30
 *
 * Each treg ask carries an Idempotency-Key made from the ask, so the same ask within 24 hours hands back the stored
 * answer at no cost.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const option = (name: string, fallback = "") => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
};

async function main() {
  const envFile = option("--env-file");
  if (envFile) process.loadEnvFile(envFile);
  const { findCompanyContacts, saveFoundContacts, tregKey } = await import("@/lib/career/companies/contactFinder");
  const dir = path.join(process.cwd(), "output", "company-contacts");
  const from = option("--from");
  if (from) {
    const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
    const saved = JSON.parse(readFileSync(path.join(dir, `${from}.json`), "utf8"));
    const written = await saveFoundContacts(getTalentSupabaseAdmin() as any, saved.results, from, saved.at);
    console.log(`[contacts] wrote ${written} people from ${from} (checked ${saved.at}) to company_contacts`);
    return;
  }
  const key = tregKey();
  if (!key) throw new Error("TREG_API_KEY is needed");
  const label = option("--label", "run");
  const ids = readFileSync(option("--ids"), "utf8").split(/\s+/).filter(Boolean);
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const admin = getTalentSupabaseAdmin() as any;
  const { spentUsd, results } = await findCompanyContacts(admin, ids, {
    key,
    budget: Number(option("--budget", "5")),
    concurrency: Number(option("--concurrency", "6")),
    sources: option("--sources", "candid,crunchbase,search").split(",") as ("candid" | "crunchbase" | "search")[],
    log: (line) => console.log(line),
  });

  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${label}.json`), JSON.stringify({ at: new Date().toISOString(), spentUsd, results }, null, 2));
  const lines = [
    `# 연락할 사람 찾기 시험 (${label})`, "", `treg 사용 $${spentUsd.toFixed(3)}, 회사 ${results.length}곳`, "",
    "| 회사 | 역할 | 이름 | 직함·근거 | 출처 | 이메일 | 확인 | 도메인 일치 |", "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const result of results) {
    if (result.skipped && result.people.length === 0) lines.push(`| ${result.name} | - | - | ${result.skipped} | - | - | - | - |`);
    for (const person of result.people) {
      lines.push(person.found
        ? `| ${result.name} | ${person.role} | ${person.name} | ${String(person.evidence ?? "").replace(/\|/g, "/")} | ${person.source} | ${person.email ?? "-"} | ${person.verdict ?? "-"} | ${person.domainMatch ?? "-"} |`
        : `| ${result.name} | ${person.role} | 못 찾음 | 검색 ${person.searchRows}건 (${person.searchServedBy ?? person.searchStatus}) | - | - | - | - |`);
    }
  }
  writeFileSync(path.join(dir, `${label}.md`), `${lines.join("\n")}\n`);
  if (process.argv.includes("--write")) console.log(`[contacts] wrote ${await saveFoundContacts(admin, results, label)} people to company_contacts`);
  console.log(`[contacts] done spent=$${spentUsd.toFixed(3)} → output/company-contacts/${label}.md`);
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
