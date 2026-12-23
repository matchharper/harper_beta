import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { buildHarperPrompt } from "./mainPrompts";

const piece = (name: string) => readFileSync(path.join(process.cwd(), "src/lib/career/prompts/connections", name), "utf8").trim();
const versions = ["professional", "friendly"] as const;
const paces = ["fast", "balanced", "thorough"] as const;

test("without connections the Harper prompt is the same text as before", () => {
  for (const conversationVersion of versions) for (const recommendationPace of paces) {
    const args = { outputLanguage: "Korean", conversationVersion, recommendationPace };
    assert.equal(buildHarperPrompt({ ...args, connections: false }), buildHarperPrompt(args));
    assert.doesNotMatch(buildHarperPrompt(args), /## People and requests|MATCHING\.md|requests\/|asks\//);
  }
});

test("with connections on, six places change and the rest of harper.md stays", () => {
  for (const conversationVersion of versions) for (const recommendationPace of paces) {
    const args = { outputLanguage: "Korean", conversationVersion, recommendationPace };
    const base = buildHarperPrompt(args);
    const on = buildHarperPrompt({ ...args, connections: true });
    const label = `${conversationVersion}/${recommendationPace}`;
    // 1. The opening paragraph.
    assert.ok(on.startsWith(`${piece("opening.md")}\n\n`), label);
    // 2. The first paragraph under "Who you work for".
    const heading = "\n## Who you work for\n\n";
    assert.ok(on.includes(`${heading}${piece("who-you-work-for.md")}\n\n`), label);
    // 3. One new section, before "Good opportunities".
    const section = `${piece("people-and-requests.md")}\n\n## Good opportunities`;
    assert.ok(on.includes(section), label);
    assert.equal(on.split("## People and requests").length, 2, label);
    // 4. The line that says what to do when they are only sharing.
    const sharing = /\n- \*\*Sharing, not assigning\*\*:[^\n]*\n/;
    assert.ok(on.includes(`\n${piece("sharing-not-assigning.md")}\n`), label);
    // 5. What the default run is for: not the job market for everyone.
    const defaultRun = /On the default run, do what helps this person most, and its base never changes: [^\n]*?can come along\./;
    assert.ok(on.includes(piece("default-run.md")), label);
    assert.doesNotMatch(on, /its base never changes: keep exploring the job market/, label);
    // 6. What a Harper-connected role is: one its company asked Harper to fill, which Harper introduces them to itself.
    const connected = "A Harper-connected opportunity is one Harper can introduce the person to directly.";
    assert.ok(on.includes(piece("company-asked-roles.md")), label);
    assert.ok(!on.includes(connected), label);
    // Taking the six pieces back out gives the base text again.
    const paragraphAfter = (text: string, at: number) => text.slice(at, text.indexOf("\n\n", at));
    const baseOpening = paragraphAfter(base, 0);
    const baseWorksFor = paragraphAfter(base, base.indexOf(heading) + heading.length);
    const restored = on
      .replace(piece("opening.md"), baseOpening)
      .replace(piece("who-you-work-for.md"), baseWorksFor)
      .replace(`${piece("people-and-requests.md")}\n\n`, "")
      .replace(sharing, () => base.match(sharing)![0])
      .replace(piece("default-run.md"), () => base.match(defaultRun)![0])
      .replace(piece("company-asked-roles.md"), () => paragraphAfter(base, base.indexOf(connected)));
    assert.equal(restored, base, label);
  }
});
