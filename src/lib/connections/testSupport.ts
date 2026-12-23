import fs from "node:fs";
import path from "node:path";

/**
 * Makes everything in a local store happen `days` earlier, so a test or an evaluation can look at a request after
 * a silence without waiting for one. The local store only: production has no such call.
 */
export function ageLocalStore(root: string, days: number) {
  const back = (at: string) => new Date(Date.parse(at) - days * 86_400_000).toISOString();
  for (const name of ["ledger.jsonl", "room-messages.jsonl"]) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    const rows = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>);
    fs.writeFileSync(file, rows.map(row => JSON.stringify({
      ...row,
      ...(typeof row.at === "string" ? { at: back(row.at) } : {}),
      ...(typeof row.createdAt === "string" ? { createdAt: back(row.createdAt) } : {}),
    })).join("\n") + (rows.length ? "\n" : ""));
  }
  const revisions = path.join(root, "revisions.json");
  if (!fs.existsSync(revisions)) return;
  const all = JSON.parse(fs.readFileSync(revisions, "utf8")) as Record<string, { updatedAt: string }>;
  for (const entry of Object.values(all)) entry.updatedAt = back(entry.updatedAt);
  fs.writeFileSync(revisions, JSON.stringify(all, null, 1));
}
