// The real world a desk lives in: email
// goes through Resend and comes back through the web app, Slack goes through Harper's own
// workspace. Until the team turns sending on (HEADHUNTER_DELIVERY=send), every message to
// someone outside waits on the team screen to be released. `SimWorld` (sim.ts) is a closed
// world for end-to-end tests.
import { lookupContact } from "./live/contacts.js";
import { careerAccount, optedOut, personRecords, priorContact } from "./live/history.js";
import { withLinks } from "../../src/lib/headhunter/shared.js";
import { sendMail } from "./live/mail.js";
import { publishedAddress } from "./live/page.js";
import { openMeetRoom } from "./live/meet.js";
import { postSlack, postTeamThread } from "./live/slack.js";
import type { DispatchResult } from "./outbox.js";
import type { Message, PersonRec, Store } from "./store.js";
import type { World } from "./tools.js";

const site = () => process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://matchharper.com";
const deskLink = (desk: string) => `${site()}/ops/headhunter${desk.startsWith("harper/") ? "" : `?desk=${encodeURIComponent(desk)}`}`;

export class LiveWorld implements World {
  readonly holdsOutbound: boolean;

  constructor(private store: Store, delivery = process.env.HEADHUNTER_DELIVERY) {
    this.holdsOutbound = delivery !== "send";
  }

  async dispatch(msg: Message): Promise<DispatchResult> {
    if (msg.party === "team") {
      const ask = msg.meta?.kind !== "report";
      const from = msg.desk.startsWith("people/") ? `${(await this.store.person(msg.desk.split("/")[1]))?.name ?? msg.desk} 님 건: ` : "";
      const posted = await postTeamThread(this.store, msg.desk, `${ask ? ":raising_hand: " : ""}${from}${msg.text.slice(0, 3500)}${ask ? `\n\n${deskLink(msg.desk)}` : ""}`, deskLink).catch((error) => {
        console.error(`[team slack] ${msg.desk}: ${(error as Error).message}`);
        return null;
      });
      return { delivery: "sent", providerId: posted?.ts };
    }
    const text = msg.introFor ? msg.text : await withLinks(this.store.query, msg.desk, msg.text, site());
    if (msg.channel === "slack") {
      const posted = await postSlack(msg.to![0], text);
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
      id: msg.id, to: msg.to ?? [], subject: msg.subject ?? "", text, replyToken: token, kind: mailKind,
      inReplyTo: msg.meta?.inReplyTo, references: msg.meta?.references, unsubscribe,
      replyAlso: msg.introFor ? msg.to : undefined,
    });
    return { delivery: "sent", ...sent };
  }

  async held(msg: Message) {
    const why = msg.meta?.forTeam ? `${msg.meta.forTeam}\n\n` : "";
    await postTeamThread(this.store, msg.desk, `:mailbox: ${msg.who}에게 보낼 메시지가 검토를 기다립니다. 고칠 점은 여기 답해 주시면 Harper가 다시 쓰고, 그대로 보내려면 링크에서 보내 주세요.\n\n${why}>>> ${msg.text.slice(0, 2500)}\n\n${deskLink(msg.desk)}`, deskLink);
  }

  openMeetRoom() {
    return openMeetRoom();
  }

  lookupContact(name: string, profile: string, store: Store, at: Date) {
    return lookupContact(name, profile, store, at);
  }
  checkAddress(email: string, page: string) {
    return publishedAddress(email, page);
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
}
