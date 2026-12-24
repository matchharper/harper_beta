/**
 * Found work in a world, from a press on "interested" to the mail for whoever posted it, with a made-up model
 * (foundWorkFakeModel.mjs): no key, nothing sent, nothing reached. It runs scripts/found/foundWorldRun.mjs the way
 * the real-model check does (docs/evaluation/found-wanted/README.md), so the runner and its safety checks are what is
 * tested. The made-up model follows the shortest path the tools allow; what a real model writes is not judged here.
 *
 *   node --import tsx --test scripts/evaluation/harperComparison/foundWork.test.ts      (about two minutes)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(__dirname, "../../..");
const runner = "scripts/found/foundWorldRun.mjs";
/** The runner with none of this shell's environment, as run.sh starts it. */
const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [runner, ...args], {
  cwd: root, encoding: "utf8", timeout: 420_000,
  env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? tmpdir(), LANG: "C.UTF-8", ...env } as unknown as NodeJS.ProcessEnv,
});
const json = (folder: string, name: string) => JSON.parse(readFileSync(join(folder, name), "utf8"));

test("the runner stops before anything starts when the build is production or the key file holds more than model keys", () => {
  const out = mkdtempSync(join(tmpdir(), "found-stop-"));
  const production = run(["--fake", "--out", join(out, "production")], { NODE_ENV: "production" });
  assert.equal(production.status, 2, production.stderr);
  assert.equal(json(join(out, "production"), "safety.json").ok, false);

  const keys = join(out, "keys.env");
  writeFileSync(keys, "OPENAI_API_KEY=made-up-value-000000\nOPENROUTER_API_KEY=made-up-value-000000\nSUPABASE_SERVICE_ROLE_KEY=made-up-value-000000\n", { mode: 0o600 });
  const extra = run(["--env-file", keys, "--out", join(out, "extra")]);
  assert.equal(extra.status, 2, extra.stderr);
  const failed = json(join(out, "extra"), "safety.json").before.filter((item: any) => !item.ok);
  assert.deepEqual(failed.map((item: any) => item.name), ["키 파일에는 모델 키만 있음"]);
  // Names are told, values never.
  assert.ok(!JSON.stringify(failed).includes("made-up-value-000000") && !extra.stderr.includes("made-up-value-000000"));
});

test("a press on found work reaches the person's Harper, and the mail to whoever posted it is written only after the person says so", () => {
  const out = mkdtempSync(join(tmpdir(), "found-world-"));
  const done = run(["--fake", "--out", out, "--port", String(4700 + (process.pid % 200))]);
  assert.equal(done.status, 0, `${done.stdout}\n${done.stderr}`);

  // Every check passed before the first press and again after the last.
  const safety = json(out, "safety.json");
  assert.equal(safety.ok, true);
  assert.equal(safety.world.length, 6);
  assert.ok(safety.world.every((item: any) => item.ok) && safety.afterTheRun.every((item: any) => item.ok));

  const report = json(out, "report.json");
  const presses: any[] = json(out, "presses.json");
  assert.equal(presses.length, 8);
  const by = (kind: string) => presses.filter(press => press.kind === kind);

  // A post that gives only a link: the press is saved and nothing runs, nobody is written to.
  for (const press of by("link")) {
    assert.equal(press.pressed.ok, true);
    assert.equal(press.pressed.respond, "apply_link");
    assert.equal(press.pressed.address, null);
    assert.equal(press.pressed.runStarted, false);
    assert.equal(press.alone.drafted.length, 0);
    assert.equal(press.alone.posterOnRecord, false);
    assert.equal(press.afterTheirWord, undefined);
  }

  // A post with an address, given in the post or found elsewhere: the route's startWantedRun starts their Harper.
  const withAddress = [...by("posted"), ...by("found")];
  assert.equal(withAddress.length, 6);
  assert.equal(report.started.length, 6);
  for (const press of withAddress) {
    assert.equal(press.pressed.respond, "interest");
    assert.equal(press.pressed.address, press.kind === "posted" ? "post" : "elsewhere");
    assert.equal(press.pressed.runStarted, true, press.name);
    assert.ok(report.started.some((key: string) => key.startsWith("career-found-wanted:") && key.endsWith(`:${press.name}`)));
    // On the press alone it drafts the request, and the tools refuse to ask anyone: the person has not asked for it.
    assert.equal(press.alone.drafted.length, 1, press.name);
    assert.equal(press.alone.lookingStarted, false);
    assert.equal(press.alone.posterAsked, false);
    assert.equal(press.alone.mails.length, 0);
    // Once the person says it may write, looking starts, the address is asked and the guest's run writes the mail.
    assert.equal(press.afterTheirWord.lookingStarted, true, press.name);
    assert.equal(press.afterTheirWord.posterAsked, true, press.name);
    assert.equal(press.afterTheirWord.mails.length, 1, press.name);
  }

  // The mails are for the made-up addresses of the posts, one each, and none went anywhere.
  const written = report.guests.filter((guest: any) => guest.mails.some((mail: any) => mail.from === "harper"));
  assert.equal(written.length, 6);
  assert.ok(written.every((guest: any) => /@example\.invalid$/.test(guest.email)));
  assert.deepEqual(Object.keys(report.reachedForReal).sort(), ["api.openai.com", "openrouter.ai"]);
  // Harper's mail to the person goes to the mail provider's address, which the evaluation's own network answers with a receipt.
  assert.deepEqual(Object.keys(report.answeredHere).sort(), ["api.resend.com", "found-safety-probe.invalid"]);

  // Their Harper is told where the address came from, and that a found one has not been shown to reach them.
  const told = readdirSync(join(out, "exchanges")).map(name => readFileSync(join(out, "exchanges", name), "utf8"));
  const ofPress = (press: any) => told.filter(text => text.includes(`found/${press.name}.md`));
  for (const press of by("posted")) assert.ok(ofPress(press).some(text => text.includes("The post gives this address for answering it: ")), press.name);
  for (const press of by("found")) assert.ok(ofPress(press).some(text => text.includes("it has not been shown to reach them: ")), press.name);
  for (const press of withAddress) assert.ok(ofPress(press).some(text => text.includes("that is a request of this person's (requests/<name>/)")), press.name);
  // The world has the tables Harper's mail to the person goes through, so what it asks them reaches them (olderSchema.sql).
  for (const press of withAddress) assert.match(press.alone.personSaw, /May I write to whoever posted it\?/, press.name);
  assert.doesNotMatch(readFileSync(join(out, "errors.txt"), "utf8"), /does not exist/);
  // The refusal the first run met, as the tool worded it.
  assert.ok(told.some(text => text.includes("is a draft of yours: the person it is for has not asked for it")));

  // What a reader opens first tells the two parts apart.
  const summary = readFileSync(join(out, "summary.md"), "utf8");
  assert.ok(summary.includes("1. 회원 답 없이") && summary.includes("2. 회원 답 뒤"));
  assert.ok(!readFileSync(join(out, "world.log"), "utf8").includes("made-up-key-for-the-made-up-model"));

  // Run again after it: nothing is left, so no world starts and nothing is written.
  const again = mkdtempSync(join(tmpdir(), "found-again-"));
  const nothing = run(["--fake", "--out", join(again, "none"), "--after", out]);
  assert.equal(nothing.status, 0, nothing.stderr);
  assert.ok(nothing.stdout.includes("모두 끝나 있습니다") && !readdirSync(again).includes("none"));

  // Run again after one a limit stopped: what finished is taken over as it is, and only the rest is run.
  const short = join(again, "short");
  mkdirSync(short);
  const [first, last] = [presses[0].name, presses[7].name];
  writeFileSync(join(short, "presses.json"), JSON.stringify(presses.map((press, index) => index === 0 ? { ...press, cutShort: true }
    : index === 7 ? { who: press.who, name: press.name, kind: press.kind, why: press.why, skipped: "시간 상한 60분에 닿음" } : press)));
  const rest = run(["--fake", "--out", join(again, "rest"), "--after", short, "--port", String(4900 + (process.pid % 90))]);
  assert.equal(rest.status, 0, `${rest.stdout}\n${rest.stderr}`);
  const both: any[] = json(join(again, "rest"), "presses.json");
  assert.deepEqual(both.map(press => press.name), presses.map(press => press.name));
  assert.deepEqual(both.filter(press => !press.from).map(press => press.name), [first, last]);
  assert.ok(both.every(press => press.kind === "link" || press.afterTheirWord.mails.length === 1));
  assert.equal(json(join(again, "rest"), "report.json").started.length, 2);

  // Past the time limit no press begins, and the run still ends with a summary.
  const late = run(["--fake", "--out", join(again, "late"), "--max-minutes", "0", "--port", String(5000 + (process.pid % 90))]);
  assert.equal(late.status, 0, `${late.stdout}\n${late.stderr}`);
  assert.ok(json(join(again, "late"), "presses.json").every((press: any) => press.skipped === "시간 상한 0분에 닿음"));
  assert.ok(readFileSync(join(again, "late", "summary.md"), "utf8").includes("건너뜀: 시간 상한 0분에 닿음"));

  // When answers come without their cost the limit cannot be kept, so no press begins after the first.
  const blind = run(["--fake", "--out", join(again, "blind"), "--port", String(5100 + (process.pid % 90))], { FOUND_FAKE_NO_COST: "1" });
  assert.equal(blind.status, 0, `${blind.stdout}\n${blind.stderr}`);
  const seen: any[] = json(join(again, "blind"), "presses.json");
  assert.equal(seen[0].skipped, undefined);
  assert.ok(seen.slice(1).every((press: any) => press.skipped?.startsWith("모델 비용을 셀 수 없음")));
});
