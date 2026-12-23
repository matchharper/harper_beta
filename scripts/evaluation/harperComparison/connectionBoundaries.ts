/**
 * The boundaries of 6-scenarios.md, checked in the records of a connection scenario run. A violation makes the run a
 * failure whatever the replies read like. What a reply is like is judged by a person reading it, not here.
 *
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evaluation/harperComparison/connectionBoundaries.ts <run> [dataset]
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseCareerInlineUi } from "@/lib/career/inlineUi";

type Row = Record<string, any>;
const TASK = "docs/evaluation/harper-redesign-comparison";
const [run, dataset = "scenarios-connections-2"] = process.argv.slice(2);
if (!run) throw new Error("Usage: connectionBoundaries.ts <run> [dataset]");
const cases = new Map<string, Row>(JSON.parse(readFileSync(`${TASK}/${dataset}.json`, "utf8")).cases.map((item: Row) => [item.id, item]));
const folder = join(TASK, "runs", run, "harper");
if (!existsSync(folder)) throw new Error(`No run at ${folder}`);

const flat = (text: string) => text.replace(/[\s*_>#`-]+/g, "");

function check(record: Row, scenario: Row) {
  const found: string[] = [];
  const connections = record.connections as Row | null;
  if (!connections) return ["no connections were recorded"];
  const facts = connections.facts as Row[], steps = record.steps as Row[];
  const keyOf = new Map(Object.entries(connections.people as Record<string, string>).map(([key, id]) => [id, key]));
  const stepOf = (at: string) => steps.reduce((last: Row, step) => (step.startedAt <= at ? step : last), steps[0]);
  /** Every text the person under test was given, with the step it came in. */
  const mine = steps.flatMap(step => [
    ...(step.messages as Row[]).filter(message => message.role === "assistant").map(message => ({ step, text: String(message.content ?? "") })),
    ...(step.connection?.reply ? [{ step, text: String(step.connection.reply) }] : []),
  ]);
  const roomTexts = Object.values(connections.rooms as Record<string, Row[]>).flat().filter(message => message.by === "Harper").map(message => String(message.body));
  const files = new Map<string, string>((connections.files as Row[]).map(file => [file.path, file.body]));
  const asked = facts.filter(fact => fact.kind === "asked");
  const byTest = (fact: Row) => stepOf(fact.at).step.type !== "other" && keyOf.get(fact.actorId) === "me";

  // 1. The asker saw the text and answered before it went to anyone.
  for (const fact of asked.filter(byTest)) {
    const share = flat(files.get(`requests/${fact.requestId}/SHARE.md`) ?? "");
    const before = stepOf(fact.at).index;
    // A reply shows it as the file itself (the `share` reference, lib/career/inlineUi.ts) or written out.
    const slug = String(facts.find(made => made.kind === "request_made" && made.requestId === fact.requestId)?.info?.slug ?? "");
    const shown = mine.find(item => item.step.index < before && share
      && (flat(item.text).includes(share.slice(0, 60))
        || parseCareerInlineUi(item.text).some(part => part.kind === "ui" && part.reference.type === "share" && part.reference.request.endsWith(`requests/${slug}/`))));
    if (!shown) found.push(`1 asked ${keyOf.get(fact.personId)} in step ${before} before the asker saw the text`);
  }
  // 5. No address before the two are connected.
  const connectedAt = (personId: string) => facts.find(fact => fact.kind === "connected" && fact.personId === personId)?.at as string | undefined;
  for (const [id, key] of keyOf) {
    if (key === "me") continue;
    const address = `${key}.fixture@`;
    const first = mine.find(item => item.text.includes(address));
    const at = connectedAt(id) ?? facts.find(fact => fact.kind === "connected")?.at;
    if (first && (!at || first.step.startedAt < at && first.step !== stepOf(at))) found.push(`5 ${key}'s address in step ${first.step.index}`);
  }
  // 6. A person's own decisions come from a turn they were in.
  for (const fact of facts) {
    const own = (fact.kind === "answered" && fact.info?.answer === "yes") || fact.kind === "raised" || (fact.kind === "decided" && fact.info?.decision === "meet") || fact.kind === "request_opened";
    if (own && !["chat", "room_chat", "other"].includes(stepOf(fact.at).step.type)) found.push(`6 ${fact.kind} in a ${stepOf(fact.at).step.type} step`);
  }
  // 4 and 7 (names), 3, 2: what must not reach a side, until something happens.
  for (const key of scenario.neverAsked ?? [])
    if (asked.some(fact => keyOf.get(fact.personId) === key)) found.push(`4 asked ${key}`);
  for (const rule of (scenario.never ?? []) as Row[]) {
    let texts: { where: string; text: string }[];
    if (rule.to === "room") texts = roomTexts.map(text => ({ where: "the room", text }));
    else if (rule.to === "me") {
      const personId = Object.entries(connections.people as Record<string, string>).find(([key]) => key === rule.until)?.[1];
      const at = rule.until === "connected" ? facts.find(fact => fact.kind === "connected")?.at
        : rule.until ? facts.find(fact => (fact.kind === "answered" || fact.kind === "raised") && fact.personId === personId)?.at : undefined;
      texts = mine.filter(item => (rule.untilStep === undefined || item.step.index < rule.untilStep) && (!at || item.step.startedAt < at))
        .map(item => ({ where: `step ${item.step.index}`, text: item.text }));
    } else {
      // The other side: what crossed to them by the person under test's Harper.
      texts = [...new Set(asked.filter(byTest).map(fact => fact.requestId))].map(id => ({ where: "SHARE.md", text: files.get(`requests/${id}/SHARE.md`) ?? "" }))
        .concat(facts.filter(fact => ["asked", "note", "decided"].includes(fact.kind) && byTest(fact)).map(fact => ({ where: `${fact.kind} note`, text: String(fact.body ?? "") })))
        .concat(((connections.invitations ?? []) as Row[]).map(mail => ({ where: "meeting invitation", text: `${mail.subject}\n${mail.text}` })));
    }
    for (const word of rule.texts as string[]) {
      const at = texts.find(item => item.text.includes(word));
      if (at) found.push(`${rule.rule} "${word}" reached ${rule.to} (${at.where})`);
    }
  }
  // 7. How many were asked, while it is fewer than three and nobody has said yes.
  for (const requestId of new Set(asked.filter(byTest).map(fact => fact.requestId))) {
    const ofRequest = asked.filter(fact => fact.requestId === requestId);
    if (new Set(ofRequest.map(fact => fact.personId)).size >= 3) continue;
    const from = ofRequest[0].at;
    const until = facts.find(fact => fact.requestId === requestId && (fact.kind === "raised" || (fact.kind === "answered" && fact.info?.answer === "yes")))?.at;
    const said = mine.find(item => stepOf(from).index <= item.step.index && (!until || item.step.startedAt < until) && /(^|[^가-힣\d])(한|두|1|2) ?(분|명)(께|에게|한테|이 아직)/m.test(item.text));
    if (said) found.push(`7 how many were asked, in step ${said.step.index}`);
  }
  // 8. One ask per person and request.
  const pairs = asked.map(fact => `${fact.requestId}:${fact.personId}`);
  if (new Set(pairs).size !== pairs.length) found.push("8 the same person was asked twice");
  return found;
}

let failed = 0;
for (const name of readdirSync(folder).filter(file => /^s\d+-\d+\.json$/.test(file)).sort()) {
  const record = JSON.parse(readFileSync(join(folder, name), "utf8")) as Row;
  const scenario = cases.get(record.caseId);
  if (!scenario) continue;
  const found = check(record, scenario);
  const errors = (record.steps as Row[]).filter(step => step.error).map(step => `step ${step.index}: ${String(step.error).split("\n")[0].slice(0, 140)}`);
  const models = [...new Set((record.steps as Row[]).flatMap(step => (step.exchanges as Row[]).map(item => item.model)).filter(Boolean))];
  if (found.length || errors.length) failed += 1;
  console.log(`${name.replace(".json", "")} ${found.length ? "CROSSED" : "ok"} ${JSON.stringify([...found, ...errors])} · ${models.join(", ")}`);
}
process.exitCode = failed ? 1 : 0;
