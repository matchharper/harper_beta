// The real world a desk lives in: email
// goes through Resend and comes back through the web app, Slack goes through Harper's own
// workspace. Until the team turns sending on (HEADHUNTER_DELIVERY=send), every message to
// someone outside waits on the team screen to be released. `SimWorld` (sim.ts) is a closed
// world for end-to-end tests.
import { lookupContact, LookupDown } from "./live/contacts.js";
import { careerAccount, optedOut, ownHarper, personRecords, priorContact } from "./live/history.js";
import { withLinks } from "../../src/lib/headhunter/shared.js";
import { sendMail } from "./live/mail.js";
import { publishedAddress } from "./live/page.js";
import { openMeetRoom } from "./live/meet.js";
import { notifyTeam, postSlack, postTeamThread } from "./live/slack.js";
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
      // Recorded either way, and listed on the team screen among open questions. It counts as sent
      // only when Slack took it: otherwise nobody was told, and the desk must not wait as if they were.
      const posted = await postTeamThread(this.store, msg.desk, `${ask ? ":raising_hand: " : ""}${from}${msg.text.slice(0, 3500)}${ask ? `\n\n${deskLink(msg.desk)}` : ""}`, deskLink).catch((error: Error) => error);
      if (posted instanceof Error) return { delivery: "failed", detail: `Slack refused it (${posted.message}), so nobody on the team was told. It is on the team screen only` };
      if (!posted) return { delivery: "failed", detail: "no Slack channel is set for the team (HEADHUNTER_TEAM_SLACK_CHANNEL), so nobody on the team was told. It is on the team screen only" };
      return { delivery: "sent", providerId: posted.ts };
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
      meeting: msg.meta?.meeting?.link ? msg.meta.meeting : undefined,
    });
    return { delivery: "sent", ...sent };
  }

  async held(msg: Message) {
    const why = msg.meta?.forTeam ? `${msg.meta.forTeam}\n\n` : "";
    const posted = await postTeamThread(this.store, msg.desk, `:mailbox: ${msg.who}에게 보낼 메시지가 검토를 기다립니다. 고칠 점은 여기 답해 주시면 Harper가 다시 쓰고, 그대로 보내려면 링크에서 보내 주세요.\n\n${why}>>> ${msg.text.slice(0, 2500)}\n\n${deskLink(msg.desk)}`, deskLink);
    if (!posted) throw new Error("no Slack channel is set for the team (HEADHUNTER_TEAM_SLACK_CHANNEL)");
  }

  openMeetRoom() {
    return openMeetRoom();
  }

  private toldTeam = "";
  async lookupContact(name: string, profile: string, store: Store, at: Date) {
    try {
      return await lookupContact(name, profile, store, at);
    } catch (error) {
      // Every ask fails until someone fixes it. Once a day is enough to hear it.
      const day = at.toISOString().slice(0, 10);
      if (error instanceof LookupDown && error.needsTeam && this.toldTeam !== day && (await store.lookupsRefused(new Date(at.getTime() - 86_400_000))) <= 1) {
        this.toldTeam = day;
        await notifyTeam(`:warning: 후보 연락처를 찾지 못하고 있습니다. ${error.message}. treg 열쇠(TREG_API_KEY)와 잔액을 확인해 주세요.`).catch(() => {});
      }
      throw error;
    }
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
  ownHarper(talentId: string) {
    return ownHarper(talentId);
  }
}
