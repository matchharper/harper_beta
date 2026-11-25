/** Smoke check of the comparison's SQL side: it starts and reports tables it could not build. */
import { SqlSide } from "./sql";

async function main() {
  const side = new SqlSide();
  await side.init();
  console.log(side.errors.length ? side.errors.join("\n") : "SQL side ready.");
  const probe = process.argv[2];
  if (probe) console.log(await (side as any).withRetry(() => (side as any).db.query(probe)).then((r: any) => JSON.stringify(r.rows).slice(0, 500), (e: any) => `ERROR ${e.message}`));
  await side.close();
}

void main();
