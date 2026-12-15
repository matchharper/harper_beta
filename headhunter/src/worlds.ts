// The real world a desk lives in: researchers use the web and Harper's people data, email
// goes through Resend and comes back through the web app, Slack goes through Harper's own
// workspace. Until the team turns sending on (HEADHUNTER_DELIVERY=send), every message to
// someone outside waits on the team screen to be released. `SimWorld` (sim.ts) is a closed
// world for end-to-end tests.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAgent } from "./agent.js";
import { config, DESK_SRC } from "./config.js";
import { dataTools } from "./data.js";
import { readOnlyGuard } from "./guard.js";
import { lookupContact } from "./live/contacts.js";
import { careerAccount, optedOut, personRecords, priorContact } from "./live/history.js";
import { sendMail } from "./live/mail.js";
import { notifyTeam, postSlack } from "./live/slack.js";
import type { DispatchResult } from "./outbox.js";
import type { DeskId, Message, PersonRec, Store } from "./store.js";
import type { World } from "./tools.js";

const deskLink = (desk: string) => `${process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://matchharper.com"}/ops/headhunter?desk=${encodeURIComponent(desk)}`;

const researcherPrompt = () => fs.readFileSync(path.join(DESK_SRC, "RESEARCHER.md"), "utf8").trim();

export class LiveWorld implements World {
  researchCostUsd = 0;
  readonly holdsOutbound: boolean;

  constructor(private store: Store, delivery = process.env.HEADHUNTER_DELIVERY) {
    this.holdsOutbound = delivery !== "send";
  }

  async dispatch(msg: Message): Promise<DispatchResult> {
    if (msg.party === "team") {
      const posted = await notifyTeam(`헤드헌터 ${msg.desk}에서 팀에 묻습니다.\n\n${msg.text.slice(0, 2500)}\n\n${deskLink(msg.desk)}`).catch(() => null);
      return { delivery: "sent", providerId: posted?.ts };
    }
    if (msg.channel === "slack") {
      const posted = await postSlack(msg.to![0], msg.text);
      return { delivery: "sent", providerId: posted.ts };
    }
    const [kind, id] = msg.desk.split("/");
    const search = kind === "searches" ? await this.store.search(id) : undefined;
    const person = kind === "people" ? await this.store.person(id) : undefined;
    const token = search?.replyToken ?? person!.replyToken;
    const mailKind = msg.introFor ? "service-headhunter-intro" : person ? "gtm-headhunter" : search!.origin === "team" ? "gtm-headhunter-company" : "reply-headhunter";
    // Mail the recipient did not ask for carries the unsubscribe button: every mail to a
    // candidate, and mail to a company the team pointed Harper at.
    const unsubscribe = !msg.introFor && (Boolean(person) || search!.origin === "team");
    const sent = await sendMail({
      id: msg.id, to: msg.to ?? [], subject: msg.subject ?? "", text: msg.text, replyToken: token, kind: mailKind,
      inReplyTo: msg.meta?.inReplyTo, references: msg.meta?.references, unsubscribe,
      replyAlso: msg.introFor ? msg.to : undefined,
    });
    return { delivery: "sent", ...sent };
  }

  async held(msg: Message) {
    await notifyTeam(`헤드헌터 ${msg.desk}에서 ${msg.who}에게 쓴 메시지가 검토를 기다립니다.\n\n${msg.text.slice(0, 600)}\n\n${deskLink(msg.desk)}`);
  }

  lookupContact(name: string, profile: string, store: Store, at: Date) {
    return lookupContact(name, profile, store, at);
  }
  optedOut(emails: string[]) {
    return optedOut(emails);
  }
  personRecords(person: PersonRec) {
    return personRecords(person);
  }
  priorContact(person: PersonRec) {
    return priorContact(person);
  }
  careerAccount(emails: string[]) {
    return careerAccount(emails);
  }

  async research(brief: string, _desk: DeskId) {
    const sources = [
      "# What you can use",
      "- The open web, through search and page fetch.",
      "- Harper's people data, through `query_people_db`.",
      fs.readFileSync(path.join(DESK_SRC, "references", "people-db.md"), "utf8").trim(),
    ].join("\n\n");
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "harper-research-"));
    try {
      const run = await runAgent({
        system: `${researcherPrompt()}\n\n${sources}`,
        prompt: brief,
        model: config.models.researcher,
        cwd,
        tools: ["WebSearch", "WebFetch"],
        mcpServers: { data: dataTools() },
        guard: readOnlyGuard(null),
        ...config.research,
      });
      this.researchCostUsd += run.costUsd;
      return { text: run.final || `The researcher ended without a report (${run.ended}).`, costUsd: run.costUsd };
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
}

export async function researchInDirectory(brief: string, root: string, sources: string) {
  const run = await runAgent({
    system: `${researcherPrompt()}\n\n${sources}`,
    prompt: brief,
    model: config.models.researcher,
    cwd: root,
    tools: ["Read", "Glob", "Grep"],
    guard: readOnlyGuard(root),
    ...config.research,
  });
  return { text: run.final || `The researcher ended without a report (${run.ended}).`, costUsd: run.costUsd };
}
