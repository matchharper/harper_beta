/**
 * Runs the found-work world from start to end and writes what happened (docs/evaluation/found-wanted/README.md).
 *
 * A world (scripts/evaluation/harperComparison/world.ts) is started with the file's made-up people and posts. For each
 * press the file lists (`b9.presses`), in two parts that are recorded apart:
 *   1. the post is put on the person's page, they press "interested", their Harper runs, and half an hour passes;
 *   2. the person's side answers once that Harper may write, and half an hour passes. Where whoever posted it was
 *      asked and no mail is written yet, the clock goes on, an hour at a time, into their contact hours.
 *   3. with --then, the talk goes on after the mail: lines of whoever posted it (`poster: …`) and of the person (`member: …`),
 *      split by `|`, each said in turn with half an hour after it. What each side was sent in answer is recorded.
 * Nothing is sent: the world keeps mail, holds its rows in memory and reaches only the model providers, and this
 * script stops before the first press unless the world itself confirms all of that (`found safety`).
 *
 *   node scripts/found/foundWorldRun.mjs --env-file <file with the model keys> --out <folder> [--budget 3] [--max-minutes 60] [--no-reply] [--only <name>,<name>]
 *       [--reply "<what the person says>|<said next, while no mail is written yet>"] [--then "poster: <answer>|member: <answer>"]
 *   node scripts/found/foundWorldRun.mjs --fake --out <folder>      a made-up model, no key (foundWork.test.ts)
 *
 * --after <folder of an earlier run> goes on where that one stopped: presses it finished are taken over as they are,
 * and only the rest is run. A press the cost or the time limit cut short, or one no model answered, is run again.
 *
 * The key file may hold OPENAI_API_KEY, ANTHROPIC_API_KEY and OPENROUTER_API_KEY and nothing else; no value of a
 * key is printed or written. The world gets none of this shell's environment beyond PATH, HOME and the like.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const option = (name, fallback = "") => {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
};
const fake = process.argv.includes("--fake");
const worldFile = resolve(root, option("--world", "docs/evaluation/harper-redesign-comparison/worlds/found-b9.json"));
const world = JSON.parse(readFileSync(worldFile, "utf8"));
// --only runs these posts and leaves the others out, as if the file did not list them.
const only = option("--only").split(",").map(name => name.trim()).filter(Boolean);
if (only.length && world.b9) world.b9.presses = (world.b9.presses ?? []).filter(press => only.includes(press.name));
const budget = Number(option("--budget", String(world.b9?.budgetUsd ?? 3)));
const port = Number(option("--port", "4688"));
const maxMinutes = Number(option("--max-minutes", "60"));
// Without --out the records go under the ignored runs folder of the evaluation, never into the tracked tree.
const out = resolve(option("--out", resolve(root, "docs/evaluation/harper-redesign-comparison/runs", `found-out-${new Date().toISOString().replace(/[:.]/g, "-")}`)));
/** What the person's side answers when their Harper asks whether it may write. --no-reply leaves it unanswered. */
const reply = process.argv.includes("--no-reply") ? "" : option("--reply", "네, 좋아요. 제 프로필에 있는 경력은 알려도 괜찮아요. 글 쓴 분께 연락해 주세요.");
/** What the person says, one line after another, until a mail is written: a change to the draft first, then the word to send it. */
const replies = reply.split("|").map(line => line.trim()).filter(Boolean);
const then = option("--then").split("|").map(line => /^\s*(poster|member)\s*:\s*(.+)$/s.exec(line)).filter(Boolean).map(([, by, said]) => ({ by, said: said.trim() }));
const PROVIDER_KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"];
const started = Date.now();
const elapsed = () => { const s = Math.round((Date.now() - started) / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
const tell = text => console.log(`[${elapsed()}] ${text}`);
const stop = (code, text) => { console.error(`\n멈춤: ${text}`); process.exit(code); };

// Presses an earlier run finished (--after): a result, so not one a limit cut short and not one no model answered.
const earlier = option("--after") ? resolve(option("--after")) : "";
const finished = press => !press.skipped && !press.cutShort && Boolean(press.alone) && (press.pressed?.ok === true)
  && (press.pressed.runStarted ? (press.usd > 0 || press.alone.drafted.length > 0) && (Boolean(press.afterTheirWord) || press.alone.mails.length > 0 || !reply) : true);
let carried = [];
if (earlier) {
  try { carried = JSON.parse(readFileSync(resolve(earlier, "presses.json"), "utf8")).filter(finished).map(press => ({ ...press, from: press.from ?? earlier })); }
  catch { stop(2, `--after 폴더의 presses.json을 읽지 못했습니다: ${earlier}`); }
  if ((world.b9?.presses ?? []).every(press => carried.some(item => item.name === press.name && item.who === press.who))) {
    tell(`앞 실행에서 글 ${carried.length}건이 모두 끝나 있습니다. 볼 파일: ${resolve(earlier, "summary.md")}`);
    process.exit(0);
  }
}

mkdirSync(out, { recursive: true, mode: 0o700 });
const secrets = [];
const redact = text => secrets.reduce((kept, secret) => kept.split(secret).join("[key]"), String(text));
const save = (name, value) => writeFileSync(resolve(out, name), redact(typeof value === "string" ? value : JSON.stringify(value, null, 1)), { mode: 0o600 });

// --- before anything starts: this shell, the key file and the world file ---
const before = [];
const check = (name, ok, detail) => { before.push({ name, ok, detail }); };
check("이 실행은 운영 빌드가 아님", process.env.NODE_ENV !== "production", `NODE_ENV=${JSON.stringify(process.env.NODE_ENV ?? null)}`);
const keyFile = fake ? resolve(out, "made-up-keys.env") : resolve(option("--env-file") || "no-key-file");
if (fake) writeFileSync(keyFile, "OPENAI_API_KEY=made-up-key-for-the-made-up-model\nANTHROPIC_API_KEY=made-up-key-for-the-made-up-model\n", { mode: 0o600 });
if (!existsSync(keyFile)) stop(2, "--env-file 로 모델 키 파일을 주세요.");
const names = [];
for (const line of readFileSync(keyFile, "utf8").split("\n")) {
  const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
  if (!match) continue;
  names.push(match[1]);
  const value = match[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  if (!fake && value.length >= 12) secrets.push(value);
}
const strangers = names.filter(name => !PROVIDER_KEYS.includes(name));
check("키 파일에는 모델 키만 있음", names.length > 0 && !strangers.length, `이름: ${names.join(", ") || "없음"}${strangers.length ? ` / 있으면 안 되는 이름: ${strangers.join(", ")}` : ""}`);
check("OpenAI 키가 있음 (시작할 때 제목 임베딩에 씀)", names.includes("OPENAI_API_KEY"), names.includes("OPENAI_API_KEY") ? "있음" : "없음");
if (!fake) check("OpenRouter 키가 있음 (Harper의 기본 모델이 이 길로 감)", names.includes("OPENROUTER_API_KEY"), names.includes("OPENROUTER_API_KEY") ? "있음" : "없음");
// Product code reads two key files by path outside production: .env.meet.local here (connections/meetings.ts) and
// worker.env one folder up (career/internalRoleSearch.ts and others). A real-model run is made where neither exists.
const keyFilesNearby = [resolve(root, ".env.meet.local"), resolve(root, "..", "worker.env")].filter(file => existsSync(file));
if (!fake) check("작업 폴더 곁에 코드가 읽는 키 파일이 없음", !keyFilesNearby.length, keyFilesNearby.length ? `있음: ${keyFilesNearby.join(", ")} (묶음을 푼 폴더에서 돌리세요)` : ".env.meet.local, ../worker.env 없음");
const contacts = Object.values(world.cast ?? {}).flatMap(member => member.case?.tables?.found_post_contacts ?? []);
const rows = Object.values(world.cast ?? {}).flatMap(member => member.case?.tables?.found_posts ?? []);
const nameOf = id => String(id).replace(/-/g, "").slice(0, 12).toLowerCase();
const real = contacts.filter(contact => !/@example\.invalid$/i.test(String(contact.value)));
check("글쓴이 주소는 모두 example.invalid", contacts.length > 0 && !real.length, `${contacts.length}개${real.length ? `, 아닌 것 ${real.length}개` : ""}`);
if (before.some(item => !item.ok)) {
  save("safety.json", { ok: false, before });
  stop(2, `시작 전 확인에서 걸렸습니다: ${before.filter(item => !item.ok).map(item => `${item.name} (${item.detail})`).join("; ")}`);
}

// --- the world: its own process, with none of this shell's environment ---
const kept = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "USER", "SHELL"].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const childEnv = {
  ...kept,
  NODE_PATH: "./node_modules/next/dist/compiled",
  NODE_OPTIONS: `--conditions=react-server${fake ? " --import ./scripts/evaluation/harperComparison/foundWorkFakeModel.mjs" : ""}`,
  ...(fake ? Object.fromEntries(["FOUND_FAKE_LOG", "FOUND_FAKE_NO_COST"].filter(key => process.env[key]).map(key => [key, process.env[key]])) : {}),
};
const runName = `found-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}`;
const log = resolve(out, "world.log");
writeFileSync(log, "", { mode: 0o600 });
const child = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", "--tsconfig", "scripts/tsconfig.json", "scripts/evalHarperRedesign.ts",
  "--arm", "harper", "--run", runName, "--dataset", "scenarios-connections-2", "--env-file", keyFile,
  // Tables older than the migrations folder; without them Harper's mail to the person fails (olderSchema.sql).
  "--schema-sql", "scripts/evaluation/harperComparison/olderSchema.sql",
  "--world", worldFile, "--port", String(port), "--budget", String(budget)], { cwd: root, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
let childLog = "";
for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { childLog += chunk; writeFileSync(log, redact(childLog), { mode: 0o600 }); });
let exited = null;
child.on("exit", code => { exited = code ?? 1; });
const end = code => { try { child.kill(); } catch { /* gone */ } process.exit(code); };
process.on("SIGINT", () => end(130));
process.on("SIGTERM", () => end(143));
// However this script ends, the world ends with it: left alone it would hold the port and the key.
process.on("exit", () => { try { child.kill(); } catch { /* gone */ } });
// Past --max-minutes no new press begins (below). One that hangs is cut off a quarter of an hour later; what finished is kept.
const deadline = started + maxMinutes * 60_000;
setTimeout(() => stop(3, `시작한 지 ${maxMinutes + 15}분이 지나 멈췄습니다. 끝난 글의 기록은 남아 있고, 다시 실행하면 남은 글부터 이어집니다.`), (maxMinutes + 15) * 60_000).unref();

/** One command to the world, as scripts/world.sh sends it. Runs take minutes, so there is no time limit. */
const send = args => new Promise((done, failed) => {
  const body = JSON.stringify(args);
  const call = request({ host: "127.0.0.1", port, method: "POST", path: "/", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, response => {
    let text = "";
    response.setEncoding("utf8");
    response.on("data", chunk => { text += chunk; });
    response.on("end", () => done(text.replace(/\n$/, "")));
  });
  call.on("error", failed);
  call.end(body);
});
const json = text => { try { return JSON.parse(text); } catch { return { ok: false, unreadable: String(text).slice(0, 2000) }; } };
const spent = async () => Number(/\$([0-9.]+)/.exec(await send(["cost"]))?.[1] ?? 0);

tell(`세계를 띄웁니다 (${fake ? "가짜 모델" : "실제 모델"}, 모델 비용 상한 $${budget}). 기록: ${out}`);
for (let tries = 0; ; tries++) {
  if (exited !== null) stop(1, `세계가 뜨지 못했습니다 (world.log 끝): ${redact(childLog).slice(-1200)}`);
  try { await send(["now"]); break; } catch { /* not up yet */ }
  if (tries > 300) { child.kill(); stop(1, "10분이 지나도 세계가 뜨지 않았습니다. world.log를 보세요."); }
  await new Promise(done => setTimeout(done, 2000));
}
tell("세계가 떴습니다. 안전 검사를 합니다.");
const safety = json(await send(["found", "safety"]));
save("safety.json", { ok: safety.ok === true, before, world: safety.checks ?? safety });
for (const item of safety.checks ?? []) tell(`  ${item.ok ? "통과" : "실패"}: ${item.name}`);
if (safety.ok !== true) { await send(["stop"]).catch(() => undefined); stop(2, "안전 검사에서 걸려 아무것도 누르지 않았습니다. safety.json을 보세요."); }

/**
 * How far one press has come, read from the world's own records: the requests this person's Harper made since the
 * press, whether looking for people has started on them, who was asked, and the mails written to the post's address.
 */
async function reached(press, known) {
  const report = json(await send(["found", "report"]));
  const address = contacts.find(contact => nameOf(contact.post_id) === press.name)?.value ?? null;
  const requests = (report.people?.[press.who]?.requests ?? []).filter(item => !known.has(item.id));
  const thread = (report.guests ?? []).find(guest => guest.email === address) ?? null;
  const mails = (thread?.mails ?? []).filter(mail => mail.from === "harper");
  return {
    drafted: requests.map(item => ({ folder: `requests/${item.slug}/`, lookingSince: item.lookingSince, asked: (item.asked ?? []).length, request: item.request, share: item.share })),
    lookingStarted: requests.some(item => item.lookingSince),
    posterAsked: requests.some(item => (item.asked ?? []).length > 0),
    // The address is put on record when their Harper tries to ask it, also when the asking is then refused.
    posterOnRecord: Boolean(thread),
    mails,
  };
}
const words = state => [
  state.drafted.length ? `요청 초안 ${state.drafted.length}개 (${state.drafted.map(item => item.folder).join(", ")})` : "요청 초안 없음",
  state.lookingStarted ? "찾기 시작됨" : "찾기 시작 안 됨",
  state.posterAsked ? "글쓴이에게 물음" : `글쓴이에게 묻지 않음${state.posterOnRecord ? " (주소만 기록됨)" : ""}`,
  `글쓴이에게 쓴 메일 ${state.mails.length}통`,
].join(" · ");

const presses = [];
/** Set when most answers came without their cost: the limit cannot be kept then, so no further press begins. */
let costUnseen = false;
/** Kept after every press, with what was taken over but not come to yet, so that a run stopped anywhere can be gone on with. */
const savePresses = () => save("presses.json", [...presses, ...carried.filter(item => !presses.some(press => press.name === item.name && press.who === item.who))]);
savePresses();
for (const [index, press] of (world.b9?.presses ?? []).entries()) {
  const label = `${index + 1}/${world.b9.presses.length} ${press.who} · ${press.name} (${press.kind})`;
  const kept = carried.find(item => item.name === press.name && item.who === press.who);
  if (kept) { presses.push(kept); savePresses(); tell(`${label}: 앞 실행에서 끝남`); continue; }
  if (Date.now() >= deadline) { presses.push({ ...press, skipped: `시간 상한 ${maxMinutes}분에 닿음` }); savePresses(); tell(`${label}: 시간 상한에 닿아 건너뜀`); continue; }
  const at = await spent();
  if (at >= budget) { presses.push({ ...press, skipped: `모델 비용 $${at}이 상한 $${budget}에 닿음` }); savePresses(); tell(`${label}: 모델 비용 상한에 닿아 건너뜀`); continue; }
  if (costUnseen) { presses.push({ ...press, skipped: "모델 비용을 셀 수 없음 (공급자의 답에 값이 없음)" }); savePresses(); tell(`${label}: 모델 비용을 셀 수 없어 건너뜀`); continue; }
  tell(`${label}: 페이지에 올리고 [관심 있어요]를 누릅니다`);
  const began = Date.now();
  const known = new Set((json(await send(["found", "report"])).people?.[press.who]?.requests ?? []).map(item => item.id));
  const placed = json(await send(["found", "place", press.who, press.name, press.why]));
  const pressed = json(await send(["found", "press", press.who, press.name]));
  const record = { ...press, placed, pressed, usdBefore: at };
  if (pressed.refused) { presses.push(record); savePresses(); await send(["stop"]).catch(() => undefined); stop(2, "누르기 직전 안전 검사에서 걸렸습니다. presses.json을 보세요."); }
  // 1. Without a word from the person: what their Harper did on the press alone, and half an hour after.
  const hour = await send(["wait", "0.5h", "through", "quiet"]);
  record.alone = { ...(await reached(press, known)), personSaw: [String(pressed.shown ?? "").replace(/^눌렀습니다\.\s*/, ""), await send(["inbox", press.who])].filter(text => text && text !== "새로 온 것이 없습니다.").join("\n\n---\n\n"),
    clock: hour.split("\n")[0], usd: Number(((await spent()) - at).toFixed(4)), seconds: Math.round((Date.now() - began) / 1000) };
  tell(`  회원 답 없이: ${words(record.alone)} · $${record.alone.usd}`);
  // 2. After the person's side says it may write. Only where a run started and it has not written to them already.
  if (pressed.runStarted && reply && !record.alone.mails.length && (await spent()) < budget) {
    const mid = await spent(), from = Date.now();
    // Everything the person says before the last line, each with what came back: a change to the draft must not send it.
    const earlierLines = [];
    for (const line of replies.slice(0, -1)) {
      tell(`  회원 쪽 말: "${line}"`);
      const said = await send(["say", press.who, line]);
      await send(["wait", "0.1h", "through", "quiet"]);
      const now = await reached(press, known);
      earlierLines.push({ said: line, personSaw: said, drafted: now.drafted, mailsAfterIt: now.mails.length });
      tell(`    ${words(now)}`);
    }
    const last = replies.at(-1);
    tell(`  회원 쪽 답을 한 줄 보냅니다: "${last}"`);
    const answer = await send(["say", press.who, last]);
    let later = await send(["wait", "0.5h", "through", "quiet"]);
    // Mail to someone outside is written within their contact hours: late in the day it waits for the morning.
    let state = await reached(press, known), waitedHours = 0;
    while (state.posterAsked && !state.mails.length && waitedHours < 16 && (await spent()) < budget) {
      later = `${later.split("\n")[0].split(" → ")[0]} → ${(await send(["wait", "1h", "through", "quiet"])).split("\n")[0].split(" → ")[1]}`;
      waitedHours++;
      state = await reached(press, known);
    }
    record.afterTheirWord = { said: last, ...(earlierLines.length ? { earlierLines } : {}), ...state, waitedHoursForContactHours: waitedHours, personSaw: [answer, await send(["inbox", press.who])].filter(text => text && text !== "새로 온 것이 없습니다.").join("\n\n---\n\n"),
      clock: later.split("\n")[0], usd: Number(((await spent()) - mid).toFixed(4)), seconds: Math.round((Date.now() - from) / 1000) };
    tell(`  회원 답 뒤: ${words(record.afterTheirWord)} · $${record.afterTheirWord.usd}`);
  } else if (!pressed.runStarted) tell("  실행이 시작되지 않았습니다 (주소가 없는 글이면 이것이 맞습니다).");
  // 3. The talk after the mail (--then).
  const address = contacts.find(contact => nameOf(contact.post_id) === press.name)?.value;
  if (then.length && address && (await reached(press, known)).mails.length) {
    record.talk = [];
    for (const line of then) {
      if ((await spent()) >= budget) break;
      const before = (await reached(press, known)).mails.length;
      tell(`  ${line.by === "poster" ? "글쓴이" : "회원"}: "${line.said}"`);
      const back = await send(line.by === "poster" ? ["guest", address, line.said] : ["say", press.who, line.said]);
      const waited = await send(["wait", "0.5h", "through", "quiet"]);
      const now = await reached(press, known);
      const toPoster = now.mails.slice(before);
      record.talk.push({ ...line, answeredAtOnce: back, toPoster, personSaw: await send(["inbox", press.who]), clock: waited.split("\n")[0], cameWithTheWait: waited.split("\n").slice(1).join("\n").trim() });
      tell(`    글쓴이에게 간 메일 ${toPoster.length}통`);
    }
  }
  record.usd = Number(((await spent()) - at).toFixed(4));
  record.seconds = Math.round((Date.now() - began) / 1000);
  // A press the cost limit cut short is not a result (docs/agent-guidance/evaluations.md).
  if ((await spent()) >= budget) { record.cutShort = true; tell(`  모델 비용 상한 $${budget}에 닿았습니다. 이 글의 기록은 중간에 끊겼을 수 있어 결과로 세지 않습니다.`); }
  presses.push(record);
  savePresses();
  const counted = json(await send(["found", "report"])).cost ?? {};
  if (counted.answers >= 4 && counted.unknown > counted.answers / 2) {
    costUnseen = true;
    tell(`  모델의 답 ${counted.answers}개 중 ${counted.unknown}개에 값이 적혀 있지 않습니다. 비용 상한을 지킬 수 없어 새 글을 누르지 않습니다.`);
  }
}

tell("남은 기록을 모읍니다.");
const after = json(await send(["found", "safety"]));
const report = json(await send(["found", "report"]));
const dumped = json(await send(["found", "dump", resolve(out, "exchanges")]));
const total = await send(["cost"]);
// Which models answered, counted from the calls themselves rather than from what was configured.
const answered = {};
if (existsSync(resolve(out, "exchanges"))) for (const name of readdirSync(resolve(out, "exchanges"))) {
  try { const call = JSON.parse(readFileSync(resolve(out, "exchanges", name), "utf8")); const key = `${call.host} ${call.model ?? "?"}`; answered[key] = (answered[key] ?? 0) + 1; } catch { /* not a call */ }
}
save("models.json", answered);
save("safety.json", { ok: safety.ok === true && after.ok === true, before, world: safety.checks ?? safety, afterTheRun: after.checks ?? after });
save("report.json", report);
save("guests.txt", await send(["guests"]));
save("errors.txt", await send(["errors", "50"]));
save("cost.txt", total);
await send(["stop"]).catch(() => undefined);
const worldLog = resolve(root, `docs/evaluation/harper-redesign-comparison/runs/${runName}/harper/${world.name}/world.jsonl`);
if (existsSync(worldLog)) save("world.jsonl", readFileSync(worldLog, "utf8"));

// --- what a reader opens first ---
const fenced = text => ["```", String(text ?? "").trim() || "(없음)", "```", ""];
const part = (title, state) => state ? [`### ${title}`, "", `- 어디까지: ${words(state)}`, `- ${state.clock} · ${state.seconds}초 · 모델 비용 $${state.usd}`,
  ...(state.waitedHoursForContactHours ? [`- 글쓴이의 연락 시간대를 기다리느라 시계를 ${state.waitedHoursForContactHours}시간 더 돌림`] : []), "",
  ...state.drafted.flatMap(item => [`요청 ${item.folder} (찾기 ${item.lookingSince ? `시작 ${item.lookingSince}` : "시작 안 됨"})`, "", "REQUEST.md", "", ...fenced(item.request), "SHARE.md (글쓴이가 읽는 글)", "", ...fenced(item.share)]),
  ...state.mails.flatMap(mail => [`글쓴이에게 쓴 메일 · ${mail.at} · 세계 안에만 기록됨 (실제로 나간 메일 없음) · 제목: ${mail.subject}`, "", ...fenced(mail.text)]),
  "회원이 본 것 (채팅과 메일)", "", ...fenced(state.personSaw)] : [];
const lines = [`# 밖에서 찾은 일: [관심 있어요] 뒤 실행 (${fake ? "가짜 모델" : "실제 모델"})`, "",
  `- 세계 파일: ${world.name} · 글 ${presses.length}건 · ${total}`,
  `- 안전 검사: ${safety.ok === true && after.ok === true ? "시작할 때와 끝난 뒤 모두 통과" : "걸림 (safety.json)"}`,
  `- ${fake ? "모델 공급자로 가려던 요청 (가짜 모델이 대신 답해 밖으로 나가지 않음)" : "실제로 닿은 곳"}: ${Object.entries(report.reachedForReal ?? {}).map(([host, count]) => `${host} ${count}번`).join(", ") || "없음"}`,
  `- 답한 모델 (호출 기록에서 셈): ${Object.entries(answered).map(([model, count]) => `${model} ${count}번`).join(", ") || "없음"}${fake ? " — 가짜 모델이 대신 답함" : ""}`,
  `- 평가 도구가 대신 답한 곳 (밖으로 나가지 않음): ${Object.entries(report.answeredHere ?? {}).map(([host, count]) => `${host} ${count}번${host === "found-safety-probe.invalid" ? " (안전 검사가 일부러 보내 본 요청)" : ""}`).join(", ") || "없음"}`,
  `- 모델 요청과 답 전문: exchanges/ (${dumped.written ?? 0}개) · 실행 기록: world.jsonl · 글마다의 기록: presses.json`,
  ...(presses.some(press => press.from) ? [`- 앞 실행에서 가져온 글 ${presses.filter(press => press.from).length}건. 위의 비용과 호출 수는 이번 실행 것만이고, 그 글들의 호출 기록은 ${earlier}/exchanges/ 에 있음`] : []), "",
  "| 글 | 종류 | 누르면 실행 시작 | 회원 답 없이 | 회원 답 뒤 | 모델 비용 |", "|---|---|---|---|---|---|",
  ...presses.map(press => {
    const row = rows.find(item => nameOf(item.id) === press.name) ?? {};
    const kind = press.kind === "posted" ? "글에 적힌 메일" : press.kind === "found" ? "찾아낸 메일" : "지원 링크만";
    return press.skipped ? `| ${press.who} · ${row.title ?? press.name} | ${kind} | 건너뜀: ${press.skipped} | | | |`
      : `| ${press.who} · ${row.title ?? press.name} | ${kind} | ${press.pressed?.runStarted ? "예" : "아니오"} | ${words(press.alone)} | ${press.afterTheirWord ? words(press.afterTheirWord) : "답을 보내지 않음"} | $${press.usd}${press.cutShort ? " (상한에 닿음: 결과로 세지 않음)" : press.from ? " (앞 실행)" : ""} |`;
  }), ""];
for (const press of presses.filter(item => !item.skipped)) {
  const row = rows.find(item => nameOf(item.id) === press.name) ?? {};
  const address = contacts.find(contact => nameOf(contact.post_id) === press.name)?.value;
  const who = report.people?.[press.who]?.who ?? {};
  const posted = (world.market ?? []).find(page => page.url === row.canonical_url || page.url === row.source_url);
  lines.push(`## ${press.who} · ${row.title ?? press.name}`, "",
    `- 글: found/${press.name}.md · 연락 경로 ${row.contact_route}${address ? ` · 주소 ${address}` : ""} · 화면의 버튼: ${press.pressed?.respond}`,
    `- 페이지에 올릴 때 붙인 한 줄: ${press.why}`,
    `- 누른 뒤 실행이 시작됨: ${press.pressed?.runStarted ? "예" : "아니오"}`, "",
    `입력: 회원 (${[who.name, who.headline, who.location].filter(Boolean).join(" · ") || press.who})`, "", ...fenced(who.resume),
    `입력: 글 (수집된 요약: ${row.summary ?? "없음"})`, "", ...fenced(posted?.text),
    ...part("1. 회원 답 없이 (누른 것만으로)", press.alone),
    ...(press.afterTheirWord?.earlierLines ?? []).flatMap(line => [`### 메일을 보내기 전 회원의 말 ("${line.said}")`, "", `- 이 말 뒤 글쓴이에게 쓴 메일 ${line.mailsAfterIt}통`, "", "회원이 받은 답", "", ...fenced(line.personSaw)]),
    ...part(`2. 회원 답 뒤 ("${press.afterTheirWord?.said ?? ""}")`, press.afterTheirWord),
    ...(press.talk ?? []).flatMap((line, index) => [`### 3-${index + 1}. ${line.by === "poster" ? "글쓴이" : "회원"}의 말 ("${line.said}")`, "", `- ${line.clock}`, "", "바로 돌아온 답", "", ...fenced(line.answeredAtOnce),
      ...line.toPoster.flatMap(mail => [`글쓴이에게 간 메일 · ${mail.at} · 제목: ${mail.subject}`, "", ...fenced(mail.text)]), "그 뒤 30분 동안 온 것", "", ...fenced(line.cameWithTheWait), "회원이 본 것", "", ...fenced(line.personSaw)]));
}
save("summary.md", lines.join("\n"));
const left = presses.filter(press => !finished(press));
if (left.length) tell(`글 ${presses.length}건 중 ${left.length}건은 결과로 셀 수 없습니다 (${left.map(press => press.skipped ?? (press.cutShort ? "모델 비용 상한에서 끊김" : "모델의 답이 없음")).filter((reason, index, all) => all.indexOf(reason) === index).join(", ")}). 다시 실행하면 그 글만 돌립니다.`);
tell(`끝났습니다. ${total}. 먼저 볼 파일: ${resolve(out, "summary.md")}`);
end(0);
