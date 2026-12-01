/**
 * 12/1: does treg give the address that Exa found? People Exa found an address for (most of them published it
 * themselves) and the agent mailed are asked to treg's personal email find the way GTM #5 asks it: the same tool, the
 * mailbox check, the same ceiling (VENDOR_MAX_USD) and the same rules for using an address (vendorAddressProblem).
 * treg's addresses got fewer clicks and signups than Exa's (11/18-12/1). If treg mostly gives Exa's address, that came
 * from who it was asked about; if it often gives another one, its addresses are worse, and the lookup order
 * (AGENTS.md 2026-12-01) should be looked at again. The lines per vendor show whether one vendor is the cause.
 *
 *   npx tsx scripts/gtm-agent/treg-agreement-check.ts             (the 40 mailed last)
 *   npx tsx scripts/gtm-agent/treg-agreement-check.ts --limit 20
 *
 * Needs DATABASE_URL and TREG_API_KEY (or TREG_TOKEN) in .env.local. Reads the database in a read-only transaction and
 * writes nothing anywhere. A miss costs nothing; an address costs $0.04-0.12 (40 people: about $2-5). Running it again
 * within 24 hours replays treg's stored answers at no cost (the same Idempotency-Key, not the agent's own).
 * Prints no addresses: only same / different (with both domains) / not used / none per person, and the totals.
 */
import { config } from "dotenv";
import Module from "node:module";
import path from "node:path";
import postgres from "postgres";
import type { AgentMethod } from "../../src/lib/gtmPlays/agent/types";

config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true });

// Next's server-only marker has no behaviour in a plain Node run (as in ashley-replay.ts).
const originalLoad = (Module as unknown as { _load: (...args: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...args: unknown[]) => unknown })._load = function load(this: unknown, request: unknown, ...rest: unknown[]) {
  return request === "server-only" ? {} : originalLoad.call(this, request, ...rest);
};

type Row = {
  id: string; name: string | null; email: string; method: AgentMethod;
  profile_url: string | null; contact_url: string | null; current_company: string | null;
};
type Outcome = "same" | "different" | "not_used" | "none" | "pending" | "failed";

const CONCURRENCY = 4;
const TIMEOUT_MS = 90_000;
const domain = (email: string | null) => email?.split("@")[1] ?? "?";

async function main() {
  const { VENDOR_MAX_USD, VENDOR_TOOLS, readVendorAnswer, vendorAddressProblem, vendorProfileUrl } =
    await import("../../src/lib/gtmPlays/agent/vendorEmail");
  const at = process.argv.indexOf("--limit");
  const limit = Math.max(1, Math.min(200, Number(at >= 0 ? process.argv[at + 1] : 40) || 40));
  const token = process.env.TREG_API_KEY?.trim() || process.env.TREG_TOKEN?.trim();
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!token || !databaseUrl) {
    console.error(".env.local needs TREG_API_KEY (or TREG_TOKEN) and DATABASE_URL.");
    process.exit(1);
  }

  const sql = postgres(databaseUrl, {
    max: 1, prepare: false, connect_timeout: 10,
    ...(/supabase\.(co|com)|pooler\.supabase/i.test(databaseUrl) ? { ssl: "require" as const } : {}),
  });
  const rows = await sql.begin("read only", async (tx) => {
    await tx`set local statement_timeout = '20s'`;
    return tx<Row[]>`
      select id, name, email, method, profile_url, contact_url, current_company from public.gtm_agent_people
      where email_source = 'lookup' and email is not null and sent_at is not null and not is_test
        and (profile_url ilike '%linkedin.com/in/%' or contact_url ilike '%linkedin.com/in/%')
      order by sent_at desc limit ${limit}
    `;
  }) as Row[];
  await sql.end();
  console.log(`${rows.length} people Exa found an address for (mailed, LinkedIn profile known). Asking treg …\n`);

  const counts: Record<Outcome, number> = { same: 0, different: 0, not_used: 0, none: 0, pending: 0, failed: 0 };
  const byVendor = new Map<string, Partial<Record<Outcome, number>>>();
  let costUsd = 0;
  let stop: string | null = null;
  let next = 0;

  async function check(index: number) {
    const row = rows[index];
    const person = {
      name: row.name, method: row.method, currentCompany: row.current_company,
      profileUrl: row.profile_url, contactUrl: row.contact_url,
    };
    const url = vendorProfileUrl(person);
    if (!url) return;
    let response: Response;
    let text = "";
    try {
      response = await fetch(`https://treg.to/call/${VENDOR_TOOLS.personal}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Treg-Token": token as string,
          "X-Treg-Route-Verify": "true",
          "X-Treg-Route-Max-Cost": String(VENDOR_MAX_USD.personal),
          "Idempotency-Key": `harper-gtm-agreement-${row.id}`,
        },
        body: JSON.stringify({ linkedin_url: url }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      text = await response.text().catch(() => "");
    } catch (error) {
      counts.failed += 1;
      console.log(`${String(index + 1).padStart(3)}. ${row.id.slice(0, 8)}  failed (${error instanceof Error ? error.message : error})`);
      return;
    }
    const status = response.status;
    if (status === 401 || status === 403 || (status === 402 && !text.includes("route_max_cost"))
      || (status === 429 && /trial_allowance_reached|member_spend_cap_reached/.test(text))) {
      stop = `treg refused the key or the balance (${status}): ${text.slice(0, 200)}`;
      return;
    }
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: no address in it.
    }
    // costMicro only: a replay (a second run) charges nothing now.
    const answer = readVendorAnswer(status, body, {
      costMicro: response.headers.get("x-treg-cost-micro"), servedBy: response.headers.get("x-treg-served-by"),
    });
    costUsd += answer.costUsd;
    const exa = row.email.trim().toLowerCase();
    const found = answer.email?.toLowerCase() ?? null;
    let outcome: Outcome;
    let detail = "";
    if (status === 202) outcome = "pending";
    else if (status !== 200 && status !== 404 && status !== 402) {
      outcome = "failed";
      detail = `status ${status}`;
    } else if (!found) {
      outcome = "none";
      if (status === 402) detail = "over the ceiling";
    } else {
      const problem = vendorAddressProblem(answer, person, false);
      if (problem) {
        outcome = "not_used";
        detail = `${problem}, ${found === exa ? "Exa's address" : `another address (exa ${domain(exa)} · treg ${domain(found)})`}`;
      } else if (found === exa) outcome = "same";
      else {
        outcome = "different";
        detail = `exa ${domain(exa)} · treg ${domain(found)}`;
      }
    }
    counts[outcome] += 1;
    const vendor = answer.servedBy ?? "-";
    const tally = byVendor.get(vendor) ?? {};
    tally[outcome] = (tally[outcome] ?? 0) + 1;
    byVendor.set(vendor, tally);
    console.log(
      `${String(index + 1).padStart(3)}. ${row.id.slice(0, 8)}  ${outcome.padEnd(9)} ${vendor.padEnd(12)} $${answer.costUsd.toFixed(3)}`
      + (detail ? `  (${detail})` : ""),
    );
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (!stop && next < rows.length) await check(next++);
  }));
  if (stop) console.error(`\nStopped: ${stop}`);

  const found = counts.same + counts.different;
  console.log(
    `\nasked ${Object.values(counts).reduce((sum, n) => sum + n, 0)} · same ${counts.same} · different ${counts.different}`
    + ` · not used ${counts.not_used} · none ${counts.none} · pending ${counts.pending} · failed ${counts.failed}`
    + ` · cost $${costUsd.toFixed(2)}`,
  );
  if (found) console.log(`Of the addresses #5 would use, ${Math.round((100 * counts.same) / found)}% were Exa's.`);
  for (const [vendor, tally] of byVendor) {
    const parts = Object.entries(tally).map(([outcome, n]) => `${outcome} ${n}`);
    console.log(`  ${vendor}: ${parts.join(" · ")}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
