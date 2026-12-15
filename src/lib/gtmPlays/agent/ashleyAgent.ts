/**
 * #5 Ashley's reply agent (design 3장, 4장, 5장): for each inbound mail no one decided on yet, oldest first, decide
 * (reply / no_reply / stop / hand_to_human), write, check, send and hand off. Everything outside is injected
 * (AshleyIO: the conversation store, the model, Resend, Slack, the opt-out path), so the rules are tested with fakes
 * and the replay (scripts/gtm-agent/ashley-replay.ts) runs the same decide-and-write with nothing sent.
 *
 * Rules held by structure, not by the model:
 * - one Ashley mail per inbound mail at most (store.queueReply refuses a second; the decision is written once);
 * - one Ashley mail per address a Korea-time day for the mails she starts (Shaun 11/22: a company's words passed on, a
 *   connection request told, the company's link) and for everything to a company; a candidate who writes again gets up
 *   to CANDIDATE_REPLIES_A_DAY mails that day, each a reply to a mail of theirs she has not answered (Shaun 12/10). A
 *   mail that cannot be answered today waits, unread by the model, for the next send day, and is then written from
 *   everything that came in by then;
 * - the mails one address sent since it was last answered are answered together, in one reply that reads them all
 *   (the newest is the one the reply answers; the others are closed with it);
 * - while the reply agent is off on /ops nothing runs (no model call: the mails wait undecided, and the backlog is
 *   decided when it is switched on); outside the sending hours nothing is decided;
 * - a reply is written only to go at once (Shaun 11/22: check, write, send): one that cannot go now is not kept, and its
 *   mail is written afresh on the next send day. A reply left queued is one whose sending was cut off (a crash): it is
 *   sent again with the same idempotency key, so it goes at most once;
 * - nothing goes to an address on the opt-out list or into a thread a person answered (checked again right before
 *   the provider call);
 * - every mail passes checkBeforeSend (ashleyCheck.ts); a failure is held and handed to a person;
 * - a company's words reach a candidate once per company–candidate pair (gtm_agent_relays), word for word; after that
 *   each side gets one fixed answer and nothing more;
 * - no person stands between a candidate who joins Harper and the company that wanted them (Shaun 11/22 16:08, 16:10):
 *   whichever comes first (the join or the company's answer), the company gets one mail of its own in its thread, "the
 *   candidate you asked about joined Harper" with its /org link, from one sender only (tellJoinedCompanies; a company
 *   that answers after the join gets no reply of its own, companyMail), once per company mail and candidate, claimed
 *   before it goes (gtm_agent_relays.company_link_sent_at after joined_noted_at, company_link_provider_id its end). A
 *   company's words reach a member by Ashley's mail too, as anyone's (Shaun 11/25). A company that signed
 *   up from its company mail gets the member in its Role's "연결을 요청할 후보" (placeMember); one that already asked to
 *   connect on Harper has it go on as Harper's connection request for a member (requestMemberIntro), or, when that
 *   cannot be made, its request closed with its credit back before the joined mail goes;
 * - a company's connection request on Harper (an 외부 후보 card) is told to the candidate by Ashley, handed to Harper's
 *   member connection request when they are a member, tried once more the next send day when the send fails, and
 *   given back to the company (its credit back, a notice in its hiring conversation that says no why) when the
 *   candidate cannot be reached (opted out, bounced, or the second send failed) (tellCompanyIntroAsk, Shaun 11/22);
 * - an ask a company did not answer (askFollowup.ts, Shaun 12/10): once the thread's nudge went the candidate is told,
 *   and once more when it is left there, in fixed words, in their weekday daytime, as the one mail Ashley starts for
 *   that address that day, each once (marked on the thread's first company mail) (tellAskFollowups);
 * - a mail to Ashley is Ashley's to answer, also after the person joined Harper (Shaun 11/25: no hand-over to Harper);
 *   for a Harper account holder (the account's verified email is the address) she knows they have one, her mail says
 *   the conversation is in Harper too, and the conversation is copied into their Harper chat as it goes (copyToHarper).
 */
import { storedOffer } from "./channels";
import { checkBeforeSend, type PreSendResult } from "./ashleyCheck";
import {
  ASHLEY_COPY, askFollowupBody, ashleySignupLink, companyLandingLink, gmailThreadSearchLink, handoffSlackText, harperChatLink, listUnsubscribeHeaders,
  noteSlackText, renderAshleyMail, replySubject, replyThreadHeaders, sentReplySlackText, signupLinkLabel,
  type AshleyLanguage, type AshleyNextStep,
} from "./ashleyMail";
import {
  ASK_NOTICE_MIN_LEFT_MS, ASK_NOTICE_TRIES, ASK_NOTICES_PER_TICK, askFollowupTick, type AskFollowupIo, type AskNotice,
} from "./askFollowup";
import {
  applyCheckText, ASHLEY_COMPANY_PROMPT, DECISION_LABEL, ASHLEY_PROMPT, candidateContext, CODE_REASON, COMPANY_DECIDE_TOOL,
  companyContext, DECIDE_STEP, DECIDE_TOOL, decisionReason, harperCanApply, outreachText, parseCandidateDecision,
  parseCompanyDecision, parseSignupCall, postingLine, postingResultText, similarRolesText, theySentNote, verbatimIn, WRITE_STEP,
  LINK_STEP, WRITER_TOOLS, type CandidateDecision, type CandidateType, type CompanyType, type ContextPerson, type ContextPosting,
  type SummaryFact,
} from "./ashleyPrompt";
import { theySentOf, type TheirMail, type TheySent } from "./ashleyTheySent";
import type { AshleyDecisionKind, ConversationMessage, ConversationStore, HistoryEntry, InterestSignal } from "./conversation";
import { agreedNow, COMPANY_MEMBERS_WAIT_MS, COMPANY_MAIL_WONT_GO, companyWaitLabel, type CompanyAsk } from "./companyMail";
import { agentPersonLink } from "./replies";
import type { ReplyCardLine } from "./replyCard";
import { REQUEST_FOUND_BY, requestContextLine } from "./request";
import type { AgentEvent, AgentPerson, AgentPosting } from "./types";
import type { MailAttachment } from "../inviteResume";
import { kstDayWindow } from "../sendLimit";
import { candidateReplyTiming, REPLY_FRESH_MS } from "./replyTiming";
import { sendZoneOf, type SendZone } from "./sendZones";

// ---------------------------------------------------------------------------------------------------------------
// What the agent is given

export type AshleySettings = {
  /** /ops: the agent is on (its one 켜짐/꺼짐, Shaun 11/22). Off: nothing is decided, and nothing of Ashley's goes out. */
  replyAgentEnabled: boolean;
  /** The Slack user hand-offs @mention (null: no mention). */
  handoffSlackUserId: string | null;
  /** The signature's name when the mail it answers names none. */
  senderName: string;
  senderEmail: string;
  /** The sending hours (Korea time) are open at this moment. */
  windowOpen: (at: Date) => boolean;
  /**
   * When a company mail can go next (Korea's sending hours): `at` inside them, else their next opening. A candidate's
   * mail is answered at any hour while fresh (agent/replyTiming.ts, so windowOpen reads open then), but an agreement to
   * ask a company read outside the hours starts its wait (COMPANY_ASK_ALERT_MS, COMPANY_ASK_WAIT_MS) from here.
   */
  companyHoursFrom?: (at: Date) => Date;
  /** Links in mails and in Slack (gtmMailLinkOrigin). */
  origin: string;
  /** Ashley's Gmail, for the "open the thread" link. */
  mailbox: string | null;
};

/** A gtm_mails row a thread hangs on. */
export type AshleyMail = {
  id: string;
  audience: "candidate" | "company";
  toEmail: string;
  fromName: string | null;
  fromEmail: string | null;
  subject: string;
  language: AshleyLanguage | null;
  postings: AgentPosting[];
  personId: string | null;
  rfcMessageId: string | null;
  createdAt: string;
  /** A company mail: the interested candidates it counted (gtm_mails.company_mail.interestedPersonIds). */
  interestedPersonIds: string[];
};

export type AshleyPerson = Pick<
  AgentPerson,
  "id" | "name" | "headline" | "location" | "currentCompany" | "profileText" | "source" | "language" | "email" | "postings"
  | "mailId" | "followupMailId" | "sentAt" | "isTest" | "events"
> & Partial<Pick<AgentPerson, "messageKind" | "offerEvents" | "method" | "request" | "emailSource" | "signalUrl">>;

type Tool = (typeof WRITER_TOOLS)[number];

/** One model call: the system blocks, the one user message, the tools; returns the final text and what it cost. */
export type AshleyLlmCall = {
  label: string;
  system: Array<{ key: string; text: string }>;
  message: string;
  tools: Tool[];
  stopAfter: string[];
  executeTool: (name: string, input: Record<string, unknown>) => Promise<string>;
};
export type AshleyLlm = (call: AshleyLlmCall) => Promise<{ text: string; costUsd: number }>;

export type OutgoingMail = {
  idempotencyKey: string;
  to: string;
  fromName: string;
  fromEmail: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
};

export type RelayRow = {
  companyEmail: string;
  personId: string;
  /** The company mail the company answered. */
  companyMailId: string;
  kind: "answer" | "wants_more";
  /** The company's mail the relay came from; null for a connection request made on Harper (a 외부 후보 card). */
  inboundMessageId?: string | null;
  candidateNotedAt: string | null;
  companyNotedAt: string | null;
  /**
   * When the company last got its /org link for this pair: after the candidate notice, or the joined step (the joined
   * mail, or its end without one: JoinedEnd). A time at or after joinedNotedAt is the pair's joined step.
   */
  companyLinkSentAt: string | null;
  /** The candidate joined Harper (the sign-up hook, the tick's member check, or the company answered after they had joined). */
  joinedNotedAt?: string | null;
  createdAt: string;
};
export type RelayMark = "candidate_noted_at" | "company_noted_at" | "company_link_sent_at" | "joined_noted_at";

/**
 * How a pair's joined step ended (gtm_agent_relays.company_link_provider_id, beside company_link_sent_at after the join;
 * no column of its own): the joined mail's provider id, or one of these. JOINED_PENDING is a claim being sent (a tick
 * that died leaves it; it is taken again after JOINED_CLAIM_STALE_MS, with the same idempotency key).
 */
export const JOINED_PENDING = "joined:pending";
export const JOINED_HANDED_OFF = "joined:handed_off";
export const JOINED_GAVE_UP = "joined:gave_up";
/** The joined mail went and the provider gave no id. */
export const JOINED_SENT = "joined:sent";
/** The company's request on Harper went on as Harper's member request: its word to the company, instead of a mail. */
export const JOINED_MEMBER = "joined:member";
/** No mail can ever go for it (its company mail is not one Ashley has, or the address opted out): not listed again. */
export const JOINED_NOT_SENT = "joined:not_sent";
export const JOINED_CLAIM_STALE_MS = 15 * 60_000;
/** Sends of one pair's joined mail at most: the first, and once more on a later send day. */
export const JOINED_TRIES = 2;

/**
 * A pair whose candidate joined Harper and whose company was not told yet (RelayStore.joinedToTell), with the company's
 * mail it came from (the joined mail goes in that thread) and, for a request made on Harper, that request.
 */
export type JoinedPair = RelayRow & {
  thread: { subject: string; rfcMessageId: string | null; references: string | null } | null;
  /** The company's connection request on Harper this pair came from, while it is still open (told by Ashley). */
  introRequestId: string | null;
};

/** gtm_agent_relays: one row per company address and candidate, the first time the company's words reach them. */
export type RelayStore = {
  forPerson(personId: string): Promise<RelayRow[]>;
  get(companyEmail: string, personId: string): Promise<RelayRow | null>;
  /** Inserts the pair's row; false when it is there already (a relay happened, or another worker is doing it). */
  /** inboundMessageId: the company's mail; null for a connection request made on Harper (a 외부 후보 card). */
  claim(row: { companyEmail: string; personId: string; kind: RelayRow["kind"]; companyMailId: string; inboundMessageId: string | null }): Promise<boolean>;
  /** Sets one time column when it is still empty; true when this call set it. */
  mark(companyEmail: string, personId: string, field: RelayMark, providerId?: string | null): Promise<boolean>;
  /**
   * The pairs whose candidate joined Harper in the last JOINED_TELL_DAYS days and whose joined step has not happened,
   * one per company mail and candidate (a company that answered from two addresses is one company), oldest join first.
   * A pair from a request made on Harper is listed only while that request is the one Ashley told the candidate about,
   * or was closed for the joined mail (not passed, not handed on).
   */
  joinedToTell?(limit: number): Promise<JoinedPair[]>;
  /**
   * Claims the joined step of the pair's company mail and candidate (all its addresses), before anything goes:
   * company_link_sent_at after the join, JOINED_PENDING. False when it is done or being done.
   */
  claimJoined?(pair: Pick<RelayRow, "companyEmail" | "personId">): Promise<boolean>;
  /** The claimed step ended: the joined mail's provider id, JOINED_HANDED_OFF, JOINED_GAVE_UP, JOINED_MEMBER or JOINED_NOT_SENT. */
  endJoined?(pair: Pick<RelayRow, "companyEmail" | "personId">, end: string): Promise<void>;
  /** The claimed mail did not go: the claim is taken back, so the pair is tried again. */
  releaseJoined?(pair: Pick<RelayRow, "companyEmail" | "personId">): Promise<void>;
  /**
   * A join that did not come through the mail's link (they signed up on their own with the mail's address, or a
   * claimed account): pairs whose candidate is a member now get joined_noted_at. How many.
   */
  noteMemberJoins?(): Promise<number>;
};

/** How long after a join the company's joined mail (or a member's connection request) is still tried. */
export const JOINED_TELL_DAYS = 14;
/** How long a company's request for a member waits for the member's card in its Role before it takes another way. */
export const MEMBER_INTRO_WAIT_MS = 2 * 86_400_000;

/**
 * Harper's connection request for a member, made for a company's request on Harper (requestMemberIntro). waiting: the
 * member is being evaluated for, or written into, the company's Role; retry: the company's request was closed for it
 * but Harper's request failed (an error): finishIntroEnds makes it again, MEMBER_INTRO_TRIES at most, then a person
 * takes it; unavailable: it cannot be made (no card, the card cannot take one, the company passed, opted out: why).
 */
export type MemberIntro =
  | { state: "requested" } | { state: "waiting" } | { state: "retry"; reason: string } | { state: "unavailable"; reason: string };

export type AshleyIO = {
  store: ConversationStore;
  settings: AshleySettings;
  readPerson(id: string): Promise<AshleyPerson | null>;
  readMail(id: string): Promise<AshleyMail | null>;
  /** A Harper member signed in with this address. */
  isMember(email: string): Promise<boolean>;
  /**
   * A Harper account holder: the one account whose verified email is this address (the sign-up move's rule). Ashley
   * answers them as anyone, knowing they have an account; their conversation is copied into Harper. Not wired: no one.
   */
  harperAccount?(email: string): Promise<boolean>;
  /** Copies the address's mails with Ashley that its Harper chat does not hold yet, for an account holder (else nothing). */
  copyToHarper?(email: string): Promise<unknown>;
  /** On the shared opt-out list (read right before). */
  isSuppressed(email: string): Promise<boolean>;
  /** A posting now: still open (null: not known) and its text (null: none stored). */
  postingState(posting: AgentPosting): Promise<{ open: boolean | null; text: string | null }>;
  /**
   * The first-mail matcher with the conditions from the mail, and where they said they can work (null: not said); the
   * spend is recorded inside (step match).
   */
  findSimilar(person: AshleyPerson, conditions: string, sent: readonly AgentPosting[], workLocation: string | null): Promise<AgentPosting[]>;
  llm: AshleyLlm;
  /** A run's own spend limit (the replay's). Production has none: Ashley's replies have no cost cap (Shaun 11/22). */
  maySpend?(): Promise<boolean>;
  recordSpend(usd: number, person: Pick<AshleyPerson, "id" | "isTest"> | null): Promise<void>;
  /** Resend. Missing in the replay: nothing can go out. */
  send?: (mail: OutgoingMail) => Promise<{ providerMessageId: string | null; rfcMessageId: string | null }>;
  /**
   * Slack hears of it on this person's reply card (replyCard.ts), or as a line under the daily report when it is about
   * no one person. `line` says what the card needs instead of the text: a mail to the candidate is in the card's
   * conversation already, and a hand-off changes its state.
   */
  slack(text: string, personId: string | null, line?: ReplyCardLine): Promise<void>;
  /** The opt-out path (the mail's own unsubscribe; a person ended). */
  stopContact(args: { personId: string | null; mailId: string | null; email: string; note: string }): Promise<void>;
  /** A line on the person's timeline (postings: the URLs it is about, Ashley's similar roles). */
  notePerson(personId: string, note: string, postings?: readonly string[]): Promise<void>;
  unsubscribeUrl(mailId: string): string | null;
  relays: RelayStore;
  /** Where asking this posting's company stands for the candidate: asked (when), can, checking, or no (default: no). */
  companyAsk?: (input: { postingUrl: string; personId: string }) => Promise<CompanyAsk>;
  /**
   * companyAsk, moving a "checking" posting's address lookup on (started or settled; agent/companyMail.server.ts
   * readyCompanyAsk), for the agreements a reply holds. Without it (the replay): companyAsk, read only.
   */
  prepareCompanyAsk?: (input: { postingUrl: string; personId: string }) => Promise<CompanyAsk>;
  /**
   * Sends now the company mail of these postings, for the agreements held on a candidate's mails (agent/companyMail.server.ts
   * runCompanyMails with focus): each posting's URL → "sent", or why it waits (companyMail.ts COMPANY_MAIL_WONT_GO: for
   * good); none: not looked at. withoutMembers: a posting whose Harper members are not counted goes without them
   * (else it waits for their search: a thread's members are fixed by its first mail). Without it (the replay, a test):
   * the reply waits for the send tick's company mails.
   */
  sendCompanyAsks?: (postingUrls: readonly string[], opts?: { withoutMembers?: boolean }) => Promise<Map<string, string>>;
  /** Replies decided and queued in an earlier tick and not sent yet, oldest first (none: nothing to flush). */
  queuedReplies?: (limit: number) => Promise<QueuedReply[]>;
  /** The candidate's latest mail to us (a relay goes in that thread). */
  latestInbound(personId: string): Promise<Pick<ConversationMessage, "subject" | "rfcMessageId" | "references" | "newText" | "bodyText"> | null>;
  /** Connection requests companies made on Ashley's 외부 후보 cards, taken for this tick, oldest first (none: nothing). */
  companyIntroAsks?: (limit: number) => Promise<CompanyIntroAsk[]>;
  /** Where a taken request ended (CompanyIntroEnd). */
  closeCompanyIntroAsk?: (id: string, end: CompanyIntroEnd) => Promise<void>;
  /** The taken request is still one to tell (not cancelled, the company did not pass on the person meanwhile). */
  companyIntroStillWanted?: (id: string) => Promise<boolean>;
  /** A company mail (gtm_mails campaign agent, audience company, sending/sent) went to this company or address on now's KST day. */
  companyMailedToday?: (company: { companyName: string; toEmail: string }, now: Date) => Promise<boolean>;
  /** Company mails are stopped after a spam complaint (companyMail.server.ts companyMailsStopped). */
  companyMailsStopped?: () => Promise<boolean>;
  /**
   * The company signed up from this company mail (/org?gtm=…): the joined candidate goes into its Role's "연결을 요청할
   * 후보" through the landing's own sync (companyInvite.server.ts, the mail's members' path: evaluated, then published).
   * placed: there now; waiting: being evaluated or written; none: the company is not on Harper from this mail, or the
   * candidate cannot be shown there.
   */
  placeMember?: (input: { companyMailId: string; personId: string }) => Promise<"placed" | "waiting" | "none">;
  /**
   * A company's connection request on Harper for a candidate who is (now) a member: placed as above, then Harper's own
   * connection request for a member (requestOrgCompanyIntro, in the requester's name, their appeal and recipients),
   * the request's credit given back first. The candidate gets it inside Harper.
   */
  requestMemberIntro?: (input: { introRequestId: string; companyMailId: string; personId: string }) => Promise<MemberIntro>;
  /**
   * The joined mail goes instead of Harper's member request for a request made on Harper: that request is closed and
   * its credit given back first (the company asks, and pays, on Harper itself).
   */
  closeIntroForJoinedLink?: (introRequestId: string) => Promise<void>;
  /**
   * Member requests whose external request was closed for them but that were never confirmed made (a tick died in
   * between), JOINED_CLAIM_STALE_MS after: with the tries so far.
   */
  unfinishedMemberIntros?: (limit: number) => Promise<Array<{ id: string; personId: string; tries: number }>>;
  /**
   * Makes (or finds made) Harper's member request for it once more: done (made now, or the card is past ready), or why
   * not (the try is counted). stop: it is not tried again: quiet when the company passed on the candidate meanwhile
   * (nothing to make, no person), person when it can never be made (the candidate opted out, no card): a person takes it.
   */
  finishMemberIntro?: (id: string) => Promise<{ done: true } | { done: false; reason: string; stop?: "quiet" | "person" }>;
  /** Stops trying it (MEMBER_INTRO_TRIES, or a stop): a person takes it, or nobody when the company passed. */
  giveUpMemberIntro?: (id: string, reason: string) => Promise<void>;
  /** Requests closed as unreachable whose notice to the company has not gone (and was not given up), oldest first, with the tries so far. */
  unreachableNotices?: (limit: number) => Promise<Array<{ id: string; personId: string | null; tries: number }>>;
  /** Sends one again (its key keeps it to one); a failure is counted on the request, moves it behind the others, and throws. */
  sendUnreachableNotice?: (id: string) => Promise<void>;
  /** Stops trying it (UNREACHABLE_NOTICE_TRIES): a person tells the company. */
  giveUpUnreachableNotice?: (id: string, reason: string) => Promise<void>;
  /**
   * The follow-up of asks a company did not answer (askFollowup.ts): the notices due and their marks. Without it (the
   * replay, a test that does not look at it): none.
   */
  askFollowups?: AskFollowupIo;
  /**
   * The files attached to one of their mails as Gmail lists them (name, type, size; the file itself is never fetched),
   * read-only, from the mailbox that holds the mail (the thread's own first, then the mailboxes replies are read from).
   * Throws when none could read it. Without it (the replay): what they sent is not known ("What they sent" is left out).
   */
  mailFiles?: (gmailMessageId: string, threadMailbox: string | null) => Promise<MailAttachment[]>;
  /**
   * Their mails in this thread received before `before` (the mails Ashley answered or closed earlier), newest first, at
   * most `limit`: each one's Gmail id and the text she reads of it. Without it: none.
   */
  earlierMails?: (rootMailId: string, before: string, limit: number) => Promise<Array<{ gmailMessageId: string | null; text: string }>>;
};

/** Tries of a member request that a tick left unconfirmed, before a person takes it. */
export const MEMBER_INTRO_TRIES = 3;
/** Tries of a company's unreachable notice (the first at the close), before a person tells the company. */
export const UNREACHABLE_NOTICE_TRIES = 3;

/**
 * Where a taken connection request ended: told (Ashley's mail went), not told (a person takes it, why), later (back to
 * waiting; retryAt: not before then, failed: the send that failed), unreachable (the candidate cannot be reached: the
 * credit goes back and the company is told in its hiring conversation, without why).
 */
export type CompanyIntroEnd =
  | { told: true; providerId: string | null }
  | { told: false; reason: string }
  | { later: true; retryAt?: string; failed?: string }
  | { unreachable: true };

/**
 * A company's connection request on one of Ashley's 외부 후보 cards (Shaun 11/21 17:01: a candidate not on Harper is in
 * 외부 후보; its 연결 요청 has Ashley tell the candidate in her thread with them, not Harper's invitation email).
 */
export type CompanyIntroAsk = {
  id: string; personId: string; companyMailId: string | null; requestedAt: string;
  /** Ashley's sends for it that failed so far (one more is tried the next send day). */
  failedSends?: number;
};

// ---------------------------------------------------------------------------------------------------------------
// Timeline notes Ashley reads back (fixed prefixes)

export const ASHLEY_NOTE = {
  asked: "Ashley가 물어봄 · ",
  searched: "Ashley가 다시 찾음 · ",
  waiting: "Ashley · 후보가 회사에 묻는 데 동의해서, 회사 메일이 나간 뒤 답장해요",
  /** Followed by why: once per wait (COMPANY_ASK_ALERT_MS), Slack told too. */
  askStuck: "Ashley · 후보가 동의한 회사 메일이 아직 나가지 못했어요 · ",
  /** Followed by the postings: the reply said she could not ask, and the agreement no longer starts a company mail. */
  askWithdrawn: "Ashley · 회사 메일을 보내지 못해 후보에게 물어볼 수 없었다고 답하고, 동의로 회사 메일이 나가지 않게 했어요 · ",
  /** Followed by the hand-off's message id: one reminder per handed-off mail. */
  reminded: "Ashley · 사람에게 넘긴 메일에 하루 넘게 답이 없어 Slack에 다시 알렸어요 · ",
  companyIntro: "Ashley · 회사가 Harper에서 연결을 요청해 후보에게 알림 · ",
  memberIntro: "Ashley · 회사의 연결 요청을 Harper 회원 연결 요청으로 넘김 · ",
  unreachable: "Ashley · 회사가 Harper에서 연결을 요청했지만 연락할 수 없어 회사에 알리고 크레딧을 돌려줌 · ",
  companyJoined: "Ashley · 후보가 Harper에 가입해 회사에 알림 · ",
  /** "<prefix><company> · <company mail id>": the tries of a pair's joined mail are counted from these (JOINED_TRIES). */
  joinedFailed: "Ashley · 회사에 가입 소식 메일을 보내지 못함 · ",
  /** Followed by the companies: the company did not answer, it was asked once more, and the candidate was told (askFollowup.ts). */
  askFollowedUp: "Ashley · 회사 답이 없어 한 번 더 물어봤다고 후보에게 알림 · ",
  /** Followed by the companies: still no answer, the candidate was told it is left there. */
  askEnded: "Ashley · 회사가 답하지 않아 후보에게 마무리 알림 · ",
  /** Followed by why: a notice of the follow-up that does not go (a person has the conversation, they opted out …). */
  askNoticeSkipped: "Ashley · 회사 답 없음 알림을 보내지 않음 · ",
} as const;

/** What earlier replies asked (summary_consent, title, years, location), from the person's timeline. */
export function askedBefore(events: readonly AgentEvent[]): string[] {
  return [...new Set(events.flatMap((event) => (event.kind === "note" && event.note?.startsWith(ASHLEY_NOTE.asked)
    ? event.note.slice(ASHLEY_NOTE.asked.length).split(",").map((item) => item.trim()).filter(Boolean) : [])))];
}

export const searchedBefore = (events: readonly AgentEvent[]) =>
  events.some((event) => event.kind === "note" && Boolean(event.note?.startsWith(ASHLEY_NOTE.searched)));

/**
 * What to ask in this reply (design 5장 "넣는 정보와 동의", D; Shaun 11/21 17:04): a question or interest about an
 * outside posting without the agreement yet that it goes to the company with a short nameless summary, or a fact of
 * the summary's first line not known. Never what was asked before. Only for postings a company mail could go for
 * (askCompanyNow: the address known, or to be looked up once they agree): with none, nothing goes, so nothing is asked
 * (replay 11/21: "I can't ask Company A" followed by "May Harper send the company a nameless summary?").
 */
export function asksFor(args: {
  decision: CandidateDecision; postings: readonly ContextPosting[]; person: Pick<AshleyPerson, "headline" | "location">;
  alreadyAsked: readonly string[];
}): string[] {
  const outside = args.decision.signals.filter((signal) => {
    const item = args.postings.find((posting) => posting.label === signal.posting);
    return item?.posting.kind === "external" && item.posting.url && item.askCompanyNow;
  });
  if (!outside.length || outside.every((signal) => signal.summaryConsent === "no")) return [];
  const wanted: string[] = [];
  if (outside.some((signal) => signal.summaryConsent === "unknown")) wanted.push("summary_consent");
  const facts = new Set<SummaryFact>(args.decision.missingFacts);
  if (!args.person.headline?.trim()) facts.add("title");
  if (!args.person.location?.trim()) facts.add("location");
  wanted.push(...(["title", "years", "location"] as const).filter((fact) => facts.has(fact)));
  return wanted.filter((item) => !args.alreadyAsked.includes(item));
}

/** History before this mail (the store gives the whole address; the mail itself and later ones are left out). */
export function historyBefore(entries: readonly HistoryEntry[], inbound: Pick<ConversationMessage, "occurredAt">): HistoryEntry[] {
  const at = Date.parse(inbound.occurredAt);
  return entries.filter((entry) => {
    const time = Date.parse(entry.at);
    return time < at || (time === at && entry.author !== "counterpart");
  });
}

/**
 * The history for answering several mails at once: everything before the newest, without the mails being answered
 * (they are given apart, as "the mails to answer"). What went between them stays: Ashley's own mail of an earlier
 * day (an intro, a relay) or a person's answer.
 */
export function historyForMails(entries: readonly HistoryEntry[], mails: ReadonlyArray<Pick<ConversationMessage, "occurredAt">>): HistoryEntry[] {
  const newest = mails[mails.length - 1];
  if (!newest) return [...entries];
  const answering = new Set(mails.map((mail) => Date.parse(mail.occurredAt)));
  return historyBefore(entries, newest).filter((entry) => !(entry.author === "counterpart" && answering.has(Date.parse(entry.at))));
}

const languageOf = (...values: Array<string | null | undefined>): AshleyLanguage =>
  values.some((value) => /[가-힣]/.test(value ?? "")) ? "ko" : "en";

const mailText = (message: Pick<ConversationMessage, "newText" | "bodyText">) => (message.newText.trim() || message.bodyText.trim());

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

// ---------------------------------------------------------------------------------------------------------------
// Candidate: decide and write (no sending: the replay uses this as it is)

/**
 * How long a reply waits for the company mail its candidate's agreement starts (Shaun 11/21 16:53: tell them once it
 * was asked). The mail is sent from the reply itself (sendCompanyAsks), on the tick that reads the agreement and again
 * on each tick while it waits, so a wait is only something that clears by itself: one mail per company a day, the
 * day's cap, the writer or the provider down. Past this the reply goes and says she could not ask, and the agreement
 * no longer starts a mail (Shaun 12/7: "보낼 수 있으면 보내고 보냈다고, 아니면 정직하게 못 보낸다고"). Until 12/7 the
 * wait was 2 hours, after which the reply said the question was "being passed on", true only if the mail went later:
 * after 12/2 09:54 no company mail went, and the 8 agreements of 12/2-12/7 were all answered that way.
 * Long enough for the next send day's first tick: a send tick tries before it gives up, so a mail held by the day's
 * cap or by another mail to the company goes on the next send day, weekends included.
 */
export const COMPANY_ASK_WAIT_MS = 24 * 60 * 60_000;

/** A reply still waiting for its company mail this long: the team is told once in Slack, with why (askStuck). */
export const COMPANY_ASK_ALERT_MS = 2 * 60 * 60_000;

/**
 * A company mail waiting this long for its posting's Harper member search (not run this tick, or failed) goes without
 * members, so that a search never holds a candidate's question until the alert (the same wait as the company step's).
 */
export const COMPANY_ASK_MEMBERS_WAIT_MS = COMPANY_MEMBERS_WAIT_MS;

/**
 * How long a reply holding an agreement waits, without reading again, for the hiring-address lookup of its posting
 * (companyAsk "checking"), counted from that lookup's start (it ends or times out within EMAIL_LOOKUP_TIMEOUT_MS, 15 min,
 * and the next tick settles it). The lookup starts only once they agreed (Shaun 12/7: she offers to see whether Harper
 * can reach the company and, if it can, to ask), so it is paid for only a question that will go.
 */
export const CONTACT_CHECK_WAIT_MS = 25 * 60_000;

/**
 * The agreements of this mail no company mail carried yet while one can go: the reply waits for that mail, so that
 * "I asked them without your name" is true when Ashley writes it.
 */
export function openAsks(signals: readonly InterestSignal[], postings: readonly ContextPosting[]): InterestSignal[] {
  return signals.filter((signal) => agreedNow(signal)
    && postings.some((item) => item.posting.kind === "external" && item.posting.url === signal.postingUrl && item.askCompanyNow));
}

/**
 * The agreements a person's waiting mails hold (heldAt), the latest per posting (a later held signal without the
 * agreement wins, as the company mail reads a person's latest signal per posting: companyMail.ts interestByPosting).
 */
export function heldAgreements(mails: ReadonlyArray<Pick<ConversationMessage, "signals">>, personId: string): InterestSignal[] {
  const latest = new Map<string, InterestSignal>();
  for (const signal of mails.flatMap((mail) => mail.signals ?? [])) {
    if (signal.heldAt && signal.personId === personId && signal.postingUrl) latest.set(signal.postingUrl, signal);
  }
  return [...latest.values()].filter(agreedNow);
}

/**
 * This reply's agreements: its decision's signals, and an agreement held on the mails it answers for a posting the
 * decision says nothing about (a model that does not repeat the yes must not lose it). Per posting, the decision wins;
 * an agreement already held keeps when it began waiting (heldAt), so each one's wait is timed on its own.
 */
export function agreementsOf(signals: readonly InterestSignal[], held: readonly InterestSignal[]): InterestSignal[] {
  const heldAt = new Map(held.map((signal) => [signal.postingUrl, signal.heldAt]));
  const decided = new Set(signals.map((signal) => signal.postingUrl));
  return [
    ...signals.filter(agreedNow).map((signal) => (heldAt.get(signal.postingUrl) ? { ...signal, heldAt: heldAt.get(signal.postingUrl) } : signal)),
    ...held.filter((signal) => !decided.has(signal.postingUrl)),
  ];
}

/**
 * The signals a waiting reply holds on its newest mail: the decision's, each agreement keeping when it began waiting
 * (a new one from `at`, the rest from the batch's start), and the held agreements the decision says nothing about
 * (holdSignals replaces that mail's signals: one held there before would be lost).
 */
export function holdingSignals(signals: readonly InterestSignal[], held: readonly InterestSignal[], at: string, since: string | null): InterestSignal[] {
  const heldAt = new Map(held.map((signal) => [signal.postingUrl, signal.heldAt]));
  const decided = new Set(signals.map((signal) => signal.postingUrl));
  return [
    ...signals.map((signal) => ({ ...signal, heldAt: heldAt.get(signal.postingUrl) ?? (agreedNow(signal) ? at : since ?? at) })),
    ...held.filter((signal) => !decided.has(signal.postingUrl)),
  ];
}

/**
 * The reply's signals once it says she could not ask for these postings: their agreement is closed (askClosedAt), so
 * no later company mail carries a candidate told it could not be done; that they agreed stays on record. A posting
 * with only a held agreement gets a signal of its own on this mail (the latest signal is the one the company mail
 * reads).
 */
export function withdrawAgreements(
  signals: readonly InterestSignal[], held: readonly InterestSignal[], urls: ReadonlySet<string>,
  message: Pick<ConversationMessage, "id" | "occurredAt">, closedAt: string,
): InterestSignal[] {
  const out = signals.map((signal) => (urls.has(signal.postingUrl) && agreedNow(signal) ? { ...signal, askClosedAt: closedAt } : signal));
  const present = new Set(out.map((signal) => signal.postingUrl));
  for (const signal of held) {
    if (!urls.has(signal.postingUrl) || present.has(signal.postingUrl)) continue;
    const copy: InterestSignal = { ...signal, askClosedAt: closedAt, at: message.occurredAt, messageId: message.id };
    delete copy.heldAt;
    out.push(copy);
    present.add(signal.postingUrl);
  }
  return out;
}

/** When this mail's reply began waiting for a company mail (its held signals), or null. */
export function heldSince(message: Pick<ConversationMessage, "signals">): string | null {
  const times = (message.signals ?? []).map((signal) => signal.heldAt).filter((at): at is string => Boolean(at && Number.isFinite(Date.parse(at))));
  return times.length ? times.sort()[0] : null;
}

export type CandidateDraft =
  | { kind: "decided"; action: Exclude<AshleyDecisionKind, "reply">; type: CandidateType | null; reason: string }
  /**
   * The reply waits for the company mail these agreements start (asks: the postings' URLs, sent from the reply's tick:
   * candidateMail; a posting's hiring address is looked up first when not known). The mail stays undecided; the signals
   * are held.
   */
  | { kind: "wait"; type: CandidateType; reason: string; signals: InterestSignal[]; asks?: string[] }
  | {
    kind: "reply";
    type: CandidateType;
    reason: string;
    signals: InterestSignal[];
    body: string;
    link: { label: string; url: string; nextStep: AshleyNextStep } | null;
    check: PreSendResult;
    language: AshleyLanguage;
    /** What this reply asks (recorded once it went out). */
    asks: string[];
    searched: boolean;
    /** The similar roles it offers (their URLs): sign-up puts them in 내 기회 (signupMove.ts). */
    found: string[];
    /** Fixed words (after a relay): checked without the salary/visa rule. */
    fixedCopy: boolean;
    /**
     * The postings ("Company — Title") whose company mail they agreed to and that did not go: the reply says she could
     * not ask, and their signals carry no agreement any more (withdrawAgreements).
     */
    withdrawn?: string[];
  };

/**
 * message: the newest mail to answer; earlier: the same address's other mails since it was last answered, oldest first
 * (one reply answers them all).
 */
type CandidateCase = {
  message: ConversationMessage; earlier?: readonly ConversationMessage[]; person: AshleyPerson; root: AshleyMail; now: Date;
  /** They have a Harper account with this address (AshleyIO.harperAccount). */
  harperAccount?: boolean;
  /**
   * Postings (URLs) whose company mail this tick's try found can never go (companyMail.ts COMPANY_MAIL_WONT_GO): read
   * as "ask the company: no", whatever companyAsk says.
   */
  cannotAsk?: ReadonlySet<string>;
};

/** The mails one reply answers, oldest first: the earlier unanswered ones, then the newest. */
const mailsOf = (c: { message: ConversationMessage; earlier?: readonly ConversationMessage[] }) => [...(c.earlier ?? []), c.message];

/** When the reply to these mails began waiting for a company mail (the earliest held signal), or null. */
const heldSinceAll = (mails: readonly Pick<ConversationMessage, "signals">[]) => heldSince({ signals: mails.flatMap((mail) => mail.signals ?? []) });

const waitedOut = (since: string | null, now: Date) => Boolean(since) && now.getTime() - Date.parse(since!) >= COMPANY_ASK_WAIT_MS;

const checkWaitedOut = (since: string | null, now: Date) => Boolean(since) && now.getTime() - Date.parse(since!) >= CONTACT_CHECK_WAIT_MS;

/**
 * A posting's address check is still worth waiting for: timed per posting from its lookup's start (12/1 review: a
 * reply already waiting on another posting must not cut a new posting's check short); without one, from when the
 * reply began waiting.
 */
const stillChecking = (ask: CompanyAsk, heldSince: string | null, now: Date) =>
  ask.state === "checking" && !checkWaitedOut(ask.since ?? heldSince, now);

/** A wait's timeline line, unless it is already the person's latest line (a wait is looked at every tick). */
async function noteWait(io: AshleyIO, person: AshleyPerson, note: string): Promise<void> {
  const last = [...person.events].reverse().find((event) => event.kind === "note")?.note;
  // The stuck line (askStuck) belongs to the same wait.
  if (last !== note && !(note === ASHLEY_NOTE.waiting && last?.startsWith(ASHLEY_NOTE.askStuck))) await io.notePerson(person.id, note);
}

/**
 * Sends the company mail of these postings now (AshleyIO.sendCompanyAsks): the postings whose mail can never go as
 * things are (COMPANY_MAIL_WONT_GO), and why the others that did not go wait. Null without a sender (the replay, a
 * test). A failure is logged and reads as a wait: the next tick tries again.
 */
async function sendHeldAsks(
  io: AshleyIO, urls: readonly string[], opts: { withoutMembers: boolean },
): Promise<{ cannot: Set<string>; waits: Map<string, string> } | null> {
  if (!io.sendCompanyAsks || !urls.length) return null;
  let outcomes: Map<string, string>;
  try {
    outcomes = await io.sendCompanyAsks(urls, opts);
  } catch (error) {
    console.error("[gtm-agent] Ashley's company mail", urls, errorText(error));
    outcomes = new Map(urls.map((url) => [url, "error"]));
  }
  const cannot = new Set(urls.filter((url) => COMPANY_MAIL_WONT_GO.has(outcomes.get(url) ?? "")));
  const waits = new Map(urls.flatMap((url): Array<[string, string]> => {
    const outcome = outcomes.get(url) ?? "";
    return outcome === "sent" || cannot.has(url) ? [] : [[url, outcome]];
  }));
  return { cannot, waits };
}

/** Outcomes of sendCompanyAsks where nothing was tried for the posting (no time left, outside the hours …). */
const NOT_TRIED: ReadonlySet<string> = new Set(["", "no_time", "not_reached", "no_sender_user"]);

/** A reply still waiting for its company mail COMPANY_ASK_ALERT_MS after it began: the timeline and Slack say why, once. */
async function tellAskStuck(io: AshleyIO, person: AshleyPerson, who: string, since: string, waits: ReadonlyMap<string, string>): Promise<void> {
  if (person.events.some((event) => event.kind === "note" && event.note?.startsWith(ASHLEY_NOTE.askStuck) && event.at >= since)) return;
  const why = [...new Set([...waits.values()].map((reason) => companyWaitLabel(reason || null)))].join(", ");
  await io.notePerson(person.id, `${ASHLEY_NOTE.askStuck}${why}`);
  await io.slack(noteSlackText(who, `후보가 회사에 묻는 데 동의했는데 회사 메일이 ${Math.floor(COMPANY_ASK_ALERT_MS / 3_600_000)}시간 넘게 나가지 못했어요 · ${why}. 답장은 그동안 기다리고, ${Math.floor(COMPANY_ASK_WAIT_MS / 3_600_000)}시간이 지나도 못 나가면 Ashley가 물어볼 수 없었다고 답해요`), person.id)
    .catch(() => undefined);
}

/**
 * Where asking each posting's company stands, its address check moved on (prepareCompanyAsk): each posting once, one
 * after another, so that one posting never starts two lookups.
 */
async function readyAsks(io: AshleyIO, urls: readonly string[], personId: string): Promise<Map<string, CompanyAsk>> {
  const ask = io.prepareCompanyAsk ?? io.companyAsk;
  const states = new Map<string, CompanyAsk>();
  for (const url of new Set(urls)) {
    // A read that failed is left out: the agreement keeps waiting for the next tick, never told "could not" for it.
    const state = ask ? await ask({ postingUrl: url, personId }).catch(() => null) : { state: "no" as const };
    if (state) states.set(url, state);
  }
  return states;
}

/** The postings this person was sent (the person's snapshot and the thread's mails), labelled P1 …, with their state. */
async function sentPostings(io: AshleyIO, person: AshleyPerson, root: AshleyMail): Promise<ContextPosting[]> {
  const seen = new Set<string>();
  const postings = [...person.postings, ...root.postings].filter((posting) => {
    const key = (posting.url || posting.roleId || `${posting.companyName}/${posting.title}`).trim().toLowerCase();
    return seen.has(key) ? false : (seen.add(key), true);
  }).slice(0, 6);
  return Promise.all(postings.map(async (posting, index) => {
    const state = await io.postingState(posting).catch(() => ({ open: null, text: null }));
    const ask: CompanyAsk = posting.kind === "external" && posting.url && io.companyAsk
      ? await io.companyAsk({ postingUrl: posting.url, personId: person.id }).catch((): CompanyAsk => ({ state: "no" })) : { state: "no" };
    return {
      label: `P${index + 1}`, posting, open: state.open, harperCanApply: harperCanApply(posting, state.open),
      // "checking" too: she offers to see whether Harper can reach the company, and asks it if so (Shaun 12/7).
      askCompanyNow: ask.state === "can" || ask.state === "checking", askedAt: ask.state === "asked" ? ask.at : null,
      askFollowedUpAt: ask.state === "asked" ? ask.followedUpAt ?? null : null, askEndedAt: ask.state === "asked" ? ask.endedAt ?? null : null,
      text: state.text,
    };
  }));
}

/**
 * Where Harper found someone, in words she may say, when both they and their address are on a public page of theirs
 * (12/1, Shaun: "어떻게 찾았나요?" answered by Ashley, not left to a person). Only an address they wrote themselves
 * (emailSource post) counts: one from a paid lookup, the applicant list or the database is a person's to explain.
 */
export function publicFinding(person: Pick<AshleyPerson, "source"> & Partial<Pick<AgentPerson, "method" | "emailSource" | "signalUrl">>): string | null {
  if (person.emailSource !== "post") return null;
  if (person.method !== "signal_post" && person.method !== "open_to_work_profile") return null;
  const source = (person.source ?? "").toLowerCase();
  if (source === "hn") return "their post in the Hacker News 'Who wants to be hired' thread, where they wrote their email";
  if (source === "linkedin") return `their LinkedIn ${person.method === "open_to_work_profile" ? "profile" : "post"}, where they wrote their email`;
  if (source === "github") return "their GitHub profile, where they listed their email";
  const host = (() => {
    try { return person.signalUrl ? new URL(person.signalUrl).hostname.replace(/^www\./, "") : null; } catch { return null; }
  })();
  return host ? `their public page on ${host}, where they wrote their email` : null;
}

/**
 * Whether a question about how Harper got their address is a person's to answer (Shaun 12/1, kept 12/9): Ashley answers
 * only when the person's own public page has their address ("Found publicly": the writer says where); an address a
 * lookup found, an applicant file's or the purchased database's is explained by a person, as before. Who she is never
 * gets an answer of hers either (Shaun 12/9: a person answers it, and she never says she is an AI).
 */
export function addressQuestionForPerson(
  type: string, person: Pick<AshleyPerson, "source"> & Partial<Pick<AgentPerson, "method" | "emailSource" | "signalUrl">>,
): boolean {
  return type === "address_source" && !publicFinding(person);
}

const contextPerson = (person: AshleyPerson): ContextPerson => ({
  name: person.name, headline: person.headline, location: person.location, currentCompany: person.currentCompany,
  profileText: person.profileText, source: person.source, language: person.language,
  foundPublicly: publicFinding(person),
  // A job-page request (agent/request.ts): they asked for the mail; nothing is added for anyone else.
  ...(person.method === "request" ? { requested: requestContextLine(person.request) } : {}),
});

function signalsOf(decision: CandidateDecision, postings: readonly ContextPosting[], message: ConversationMessage, personId: string): InterestSignal[] {
  return decision.signals.flatMap((signal) => {
    const item = postings.find((posting) => posting.label === signal.posting);
    if (!item?.posting.url) return [];
    return [{
      personId, postingUrl: item.posting.url, companyName: item.posting.companyName, postingTitle: item.posting.title,
      question: signal.question, summaryConsent: signal.summaryConsent === "yes", at: message.occurredAt, messageId: message.id,
    }];
  });
}

/**
 * The mail as Ashley reads it: who it came from and, for a reply from another address, where our mail went (she
 * judges whether it is the same person; code keeps any answer on the address our mail went to, see outgoing).
 */
const inboundOf = (message: ConversationMessage) => ({
  fromEmail: message.fromEmail || message.counterpartEmail, toEmail: message.counterpartEmail,
  at: message.occurredAt, subject: message.subject, text: mailText(message),
});

/** Their earlier mails in the thread that "What they sent" reads too (the newest ones). */
export const THEY_SENT_EARLIER_MAILS = 5;

/**
 * What their mails carried, for her context (ashleyTheySent.ts; Shaun 12/10: the reply says only what is true when it
 * goes). Every mail she answers must be read from Gmail: one without a Gmail id, or one Gmail could not read, leaves
 * nothing known (null: no "What they sent", so she says nothing about it). Their earlier mails in the thread are read
 * too, a failed one left out. Never throws.
 */
export async function readTheySent(io: AshleyIO, c: CandidateCase): Promise<TheySent | null> {
  const mailFiles = io.mailFiles;
  if (!mailFiles) return null;
  const mails = mailsOf(c);
  const filesOf = async (gmailMessageId: string | null) => {
    if (!gmailMessageId) throw new Error("no Gmail id");
    return mailFiles(gmailMessageId, c.root.fromEmail);
  };
  // Best effort: a failed read of the list or of one mail leaves those out.
  const readEarlier = async (): Promise<TheirMail[]> => {
    type Row = { gmailMessageId: string | null; text: string };
    const rows: Row[] = io.earlierMails
      ? await io.earlierMails(c.root.id, mails[0].occurredAt, THEY_SENT_EARLIER_MAILS).catch((): Row[] => []) : [];
    return Promise.all(rows.map(async (row) => ({ files: await filesOf(row.gmailMessageId).catch(() => null), text: row.text, earlier: true })));
  };
  try {
    const [now, earlier] = await Promise.all([
      Promise.all(mails.map(async (mail): Promise<TheirMail> => ({ files: await filesOf(mail.gmailMessageId), text: mailText(mail), earlier: false }))),
      readEarlier(),
    ]);
    return theySentOf([...now, ...earlier]);
  } catch (error) {
    console.warn("[gtm-agent] what they sent not read", c.message.id, errorText(error));
    return null;
  }
}

/** Ashley's decision on a candidate's mails (the first call: only `decide` is offered). */
export async function decideCandidate(
  io: AshleyIO, c: CandidateCase, postings: readonly ContextPosting[], history: readonly HistoryEntry[], sent: TheySent | null = null,
): Promise<{ decision: CandidateDecision | null; costUsd: number }> {
  let called: unknown = null;
  const context = candidateContext({
    now: c.now, person: contextPerson(c.person), postings, history, alreadyAsked: askedBefore(c.person.events),
    inbound: mailsOf(c).map(inboundOf), harperAccount: c.harperAccount, sent,
  });
  const result = await io.llm({
    label: "gtm-agent:ashley-decide",
    system: [{ key: "career_main", text: ASHLEY_PROMPT }, { key: "ashley_context", text: context }, { key: "ashley_step", text: DECIDE_STEP }],
    message: "Decide on the mail(s) to answer above: call decide.",
    tools: [DECIDE_TOOL],
    stopAfter: ["decide"],
    executeTool: async (name, input) => {
      if (name === "decide" && called === null) called = input;
      return "Recorded.";
    },
  });
  const decision = called === null ? null : parseCandidateDecision(called, postings.map((item) => item.label));
  return { decision: decision && consentOnlyAfterAsk(decision, askedBefore(c.person.events)), costUsd: result.costUsd };
}

/**
 * A "yes" to the summary counts only once Ashley has told them what goes with it (Shaun 11/21 17:04: before a question
 * goes, the candidate is told a short summary may go to the company, and agrees). Until her reply asked it, an
 * "introduce me" is not that agreement: the consent stays unknown, so this reply asks (replay 8: two such mails).
 */
export function consentOnlyAfterAsk(decision: CandidateDecision, alreadyAsked: readonly string[]): CandidateDecision {
  if (alreadyAsked.includes("summary_consent")) return decision;
  return { ...decision, signals: decision.signals.map((signal) => signal.summaryConsent === "yes" ? { ...signal, summaryConsent: "unknown" as const } : signal) };
}

/**
 * The one posting their mail picked: the decision's signals name exactly one of the thread's postings. The signup link
 * names it when Ashley's call named none (Shaun 12/10). Several picked, or none: null (the mail page opens the list).
 */
export function pickedPosting(signals: readonly { posting: string }[], labels: ReadonlyMap<string, unknown>): string | null {
  const picked = [...new Set(signals.map((signal) => signal.posting.trim().toUpperCase()).filter((label) => labels.has(label)))];
  return picked.length === 1 ? picked[0] : null;
}

/**
 * Decide, and for a reply write and check it. Throws when a model call fails (the mail stays undecided and is tried
 * again). The only effects are through io (the spend; a re-search's matcher spend).
 */
export async function draftCandidateReply(io: AshleyIO, c: CandidateCase): Promise<CandidateDraft> {
  const { message, person, root, now } = c;
  const mails = mailsOf(c);
  // Read from Gmail meanwhile (it never throws): the same facts in both calls.
  const reading = readTheySent(io, c);
  let postings = (await sentPostings(io, person, root)).map((item) => (item.posting.url && c.cannotAsk?.has(item.posting.url)
    ? { ...item, askCompanyNow: false } : item));
  // The history before the newest mail, without the mails to answer (they are all new to her: none is "earlier").
  const history = historyForMails(await io.store.history(message.counterpartEmail, { threadKey: root.id }), mails);
  const sent = await reading;
  const decided = await decideCandidate(io, c, postings, history, sent);
  let costUsd = decided.costUsd;
  try {
    const decision = decided.decision;
    if (!decision) return { kind: "decided", action: "hand_to_human", type: null, reason: `${CODE_REASON.noDecision} · decide를 부르지 않았어요` };
    const reason = decisionReason(decision.type, decision.reason);
    // A reply's record also says what she saw of their files (Shaun 12/11: a later check can tell whether "I got your
    // résumé" was true), after the label (decisionReasonLabel reads the label only). Only on replies: the other
    // decisions' reason is also the hand-off's Slack line and the stop note.
    const replyReason = `${reason} · ${theySentNote(sent)}`;
    if (decision.action !== "reply") return { kind: "decided", action: decision.action, type: decision.type, reason };
    const signals = signalsOf(decision, postings, message, person.id);
    const theirText = mails.map(mailText).join("\n");
    const language: AshleyLanguage = languageOf(theirText) === "ko" || (!/[a-z]{3,}/i.test(theirText) && person.language === "ko") ? "ko" : "en";

    // How Harper got their address: a person explains it unless the address was on their own public page (12/1 rule);
    // a posting question in the same mail goes to that person too.
    if (addressQuestionForPerson(decision.type, person)) {
      return { kind: "decided", action: "hand_to_human", type: decision.type, reason };
    }

    // After a relay: one fixed answer, then nothing (design 5장 "메일 중계는 한 쌍에 한 번").
    const relays = (await io.relays.forPerson(person.id)).filter((relay) => Date.parse(relay.createdAt) <= Date.parse(message.occurredAt));
    if (relays.length) {
      if (relays.every((relay) => relay.candidateNotedAt)) return { kind: "decided", action: "no_reply", type: decision.type, reason: CODE_REASON.relayDone };
      const relayMail = await io.readMail(relays[relays.length - 1].companyMailId);
      const posting = relayMail?.postings[0] ?? null;
      const company = posting?.companyName?.trim() ?? "";
      const link = { label: ASHLEY_COPY[language].relayLabel(company || "Harper"), url: ashleySignupLink({ origin: io.settings.origin, rootMailId: root.id, next: "connect_request", posting }), nextStep: "connect_request" as const };
      const after = c.harperAccount ? ASHLEY_COPY[language].relayAfterMember : ASHLEY_COPY[language].relayAfter;
      const body = [ASHLEY_COPY[language].greeting(person.name), ...after].join("\n\n");
      const check = checkBeforeSend({
        draft: body, postingTexts: [], fixedCopy: true, suppressed: await io.isSuppressed(message.counterpartEmail),
        windowOpen: io.settings.windowOpen(now), personAnswered: await io.store.personAnswered(root.id, message.occurredAt),
      });
      return { kind: "reply", type: decision.type, reason: replyReason, signals, body, link, check, language, asks: [], searched: false, found: [], fixedCopy: true };
    }

    const since = heldSinceAll(mails);
    const held = heldAgreements(mails, person.id);
    // A posting whose hiring address is not known yet is offered too, in those words: she will see whether Harper can
    // reach the company and, if it can, ask (Shaun 12/7). Its paid lookup starts once they agree (the company mail of the
    // agreement below), and a reply that could not reach it says so: never a promise taken back (12/1,
    // harper_incidents#152, waited for the address before offering instead).
    // An agreement no company mail carried yet: the reply waits for that mail (sent from this tick: candidateMail),
    // each agreement at most COMPANY_ASK_WAIT_MS from when it began waiting (a new one is never given up unsent).
    const agreements = agreementsOf(signals, held);
    const open = openAsks(agreements, postings);
    if (open.some((signal) => !waitedOut(signal.heldAt ?? null, now))) {
      return {
        kind: "wait", type: decision.type, reason,
        signals: holdingSignals(signals, held, (io.settings.companyHoursFrom?.(now) ?? now).toISOString(), since),
        asks: [...new Set(open.map((signal) => signal.postingUrl))],
      };
    }
    // The reply never leaves an agreement waiting (Shaun 12/7): one no company mail carried by now is told it could not
    // be done ("ask the company: no …"), and starts no mail later.
    const outside = new Map(postings.flatMap((item) => (item.posting.kind === "external" && item.posting.url ? [[item.posting.url, item] as const] : [])));
    const unasked = new Set(agreements.map((signal) => signal.postingUrl).filter((url) => outside.has(url) && !outside.get(url)!.askedAt));
    // The ones she had offered, was waiting for, or tried this tick: the team hears she told them it could not be done.
    const heldUrls = new Set(held.map((signal) => signal.postingUrl));
    const withdrawn = [...unasked].flatMap((url) => {
      const item = outside.get(url)!;
      return item.askCompanyNow || heldUrls.has(url) || c.cannotAsk?.has(url) ? [`${item.posting.companyName} — ${item.posting.title}`] : [];
    });
    const replySignals = unasked.size ? withdrawAgreements(signals, held, unasked, message, now.toISOString()) : signals;
    postings = postings.map((item) => (item.posting.url && unasked.has(item.posting.url) ? { ...item, askCompanyNow: false, askClosed: true } : item));

    const alreadyAsked = askedBefore(person.events);
    const asks = asksFor({ decision, postings, person, alreadyAsked });
    const signalLabels = new Set(decision.signals.map((signal) => signal.posting));
    const shown = postings.map((item) => ({ ...item, text: signalLabels.has(item.label) ? item.text : null }));
    const context = candidateContext({
      now, person: contextPerson(person), postings: shown, history, alreadyAsked, askNow: asks,
      inbound: mails.map(inboundOf), harperAccount: c.harperAccount, sent,
    });
    const given: string[] = [...shown.map(postingLine), ...shown.flatMap((item) => (item.text ? [item.text] : []))];
    const labels = new Map(postings.map((item) => [item.label, item]));
    const state: { link: { label: string; url: string; nextStep: AshleyNextStep } | null; handOff: string | null; searched: boolean; found: string[] } = {
      link: null, handOff: null, searched: false, found: [],
    };
    const mayReSearch = !searchedBefore(person.events);
    const executeWriterTool = async (name: string, input: Record<string, unknown>): Promise<string> => {
      const item = labels.get(String(input.posting ?? "").trim().toUpperCase());
      switch (name) {
        case "read_outreach":
          return outreachText({
            person: contextPerson(person), postings, foundBy: person.method === "request" ? REQUEST_FOUND_BY : person.source, firstMailAt: person.sentAt,
            followupSent: Boolean(person.followupMailId), now, offer: storedOffer(person.messageKind), events: person.offerEvents ?? [],
          });
        case "read_posting": {
          if (!item) return `No posting with that label. Labels: ${[...labels.keys()].join(", ")}.`;
          const result = postingResultText(item);
          given.push(result);
          return result;
        }
        case "check_apply_on_behalf":
          return item ? applyCheckText(item) : `No posting with that label. Labels: ${[...labels.keys()].join(", ")}.`;
        case "find_similar_roles": {
          if (!mayReSearch || state.searched) return "Already searched once in this thread: use what you have.";
          state.searched = true;
          const workLocation = typeof input.work_location === "string" ? input.work_location.trim().slice(0, 300) || null : null;
          const found = await io.findSimilar(person, String(input.conditions ?? "").slice(0, 500), postings.map((posting) => posting.posting), workLocation);
          const items = found.slice(0, 2).map((posting, index): ContextPosting => ({
            label: `R${index + 1}`, posting, open: true, harperCanApply: harperCanApply(posting, true), askCompanyNow: false,
          }));
          for (const role of items) labels.set(role.label, role);
          state.found = items.flatMap((role) => (role.posting.url ? [role.posting.url] : []));
          const result = similarRolesText(items);
          given.push(result);
          return result;
        }
        case "signup_link": {
          const parsed = parseSignupCall(input, [...labels.keys()]);
          if (!parsed) return `next_step must be one of connect_request, apply_on_behalf, opportunities_first, onboarding.`;
          // The posting they picked goes into the link even when the call named none (Shaun 12/10: a link without it
          // opened the whole list again; 11/18–12/10 single picks in multi-posting mails, 34 links without it, 11 with).
          const call = { ...parsed, posting: parsed.posting ?? pickedPosting(decision.signals, labels) };
          const posting = call.posting ? labels.get(call.posting)?.posting ?? null : null;
          state.link = {
            nextStep: call.nextStep,
            label: signupLinkLabel(language, call.nextStep, posting?.companyName),
            url: ashleySignupLink({
              origin: io.settings.origin, rootMailId: root.id, next: call.nextStep, posting,
              question: decision.signals.find((signal) => signal.posting === call.posting)?.question ?? null,
            }),
          };
          return `Link ready ("${state.link.label}"). Code puts it on its own line under your text: do not write it.`;
        }
        case "hand_to_human":
          state.handOff = String(input.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || "작성 중 사람에게 넘김";
          return "Handed to a person.";
        default:
          return "Unknown tool.";
      }
    };
    const system = (step: string) => [
      { key: "career_main", text: ASHLEY_PROMPT },
      { key: "ashley_context", text: context },
      { key: "ashley_step", text: step },
    ];
    const written = await io.llm({
      label: "gtm-agent:ashley-write",
      system: system(`${WRITE_STEP}\nYour decision: ${decision.type} — ${decision.reason}`),
      message: "Write your one reply to the mail(s) above.",
      tools: WRITER_TOOLS,
      stopAfter: ["hand_to_human"],
      executeTool: executeWriterTool,
    });
    costUsd += written.costUsd;
    if (state.handOff) return { kind: "decided", action: "hand_to_human", type: decision.type, reason: decisionReason(decision.type, state.handOff) };
    let body = written.text.trim();
    if (!body) return { kind: "decided", action: "hand_to_human", type: decision.type, reason: `${CODE_REASON.noText} · 답장 글이 비어 있어요` };
    // No link: Ashley reads her reply once more for its next step (LINK_STEP): the signup link, and her one closing
    // sentence when the reply lacks the step. A polite decline's reply never carries one.
    if (!state.link && decision.type !== "mild_decline") {
      const linked = await io.llm({
        label: "gtm-agent:ashley-link",
        system: system(LINK_STEP),
        message: `Your reply:\n\n${body}`,
        tools: WRITER_TOOLS.filter((item) => item.function.name === "signup_link"),
        stopAfter: ["signup_link"],
        executeTool: (name, input) => (name === "signup_link" ? executeWriterTool(name, input) : Promise.resolve("Only signup_link here.")),
      });
      costUsd += linked.costUsd;
      const closing = linked.text.trim();
      if (state.link && closing && !/^none\W*$/i.test(closing) && closing.length <= CLOSING_MAX && !closing.includes("\n")) body = `${body}\n\n${closing}`;
    }
    const check = checkBeforeSend({
      draft: body, postingTexts: given, suppressed: await io.isSuppressed(message.counterpartEmail), windowOpen: io.settings.windowOpen(now),
      personAnswered: await io.store.personAnswered(root.id, message.occurredAt),
    });
    return {
      kind: "reply", type: decision.type, reason: replyReason, signals: replySignals, body, link: state.link, check, language, asks, searched: state.searched,
      found: state.found, fixedCopy: false, ...(withdrawn.length ? { withdrawn } : {}),
    };
  } finally {
    await io.recordSpend(costUsd, person);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sending (one queued reply per inbound mail)

type Sendable = {
  message: ConversationMessage;
  to: { email: string; kind: "candidate" | "company"; personId: string | null; rootMailId: string | null };
  thread: { subject: string; rfcMessageId: string | null; references: string | null };
  root: AshleyMail;
  language: AshleyLanguage;
  body: string;
  link: { label: string; url: string } | null;
  quote: boolean;
  check: PreSendResult;
  decision: { reason: string; signals: InterestSignal[] };
  who: string;
  slackPersonId: string | null;
  /** To a Harper account holder (AshleyIO.harperAccount): the mail says the conversation is in Harper too. */
  harperAccount?: boolean;
};

/**
 * A mail to a Harper account holder ends with one fixed line: the conversation is in their Harper chat too, and they
 * can go on there (Shaun 11/25). Without a link of its own the mail gets Harper's (the reply's own link opens Harper
 * for them, where they left off). Added as the mail goes (deliver), never stored: the stored reply is what Ashley and
 * the Harper chat read back. Once only, whatever the body says.
 */
export function withHarperLine(item: Pick<Sendable, "body" | "link" | "language">, origin: string): Pick<Sendable, "body" | "link"> {
  const copy = ASHLEY_COPY[item.language];
  const body = item.body.trim();
  return {
    body: body.includes(copy.harperCopied) ? body : `${body}\n\n${copy.harperCopied}`,
    link: item.link ?? { label: copy.harperCopiedLabel, url: harperChatLink(origin) },
  };
}

/**
 * queued: stored and not sent (its sending was cut off, or Ashley wrote to that address since); deferred: not written
 * down at all, the mail waits undecided for the next send day (the hours closed, or Ashley already wrote to that
 * address as much as she may today).
 */
export type SendOutcome = "sent" | "queued" | "held" | "failed" | "already" | "deferred";

/**
 * Ashley mails a candidate may get in one Korea-time day when they write again (Shaun 12/10: "3통으로하자"). Each is a
 * reply to a mail of theirs she has not answered: the mails she starts and every mail to a company keep one a day
 * (Shaun 11/22).
 */
export const CANDIDATE_REPLIES_A_DAY = 3;

/**
 * How many Ashley mails went to this address today (Korea time). A store that cannot count reads an address Ashley
 * wrote to today as full (one a day, as before 12/10).
 */
async function mailsToday(io: AshleyIO, email: string, now: Date): Promise<number> {
  const address = email.trim().toLowerCase();
  if (!address) return 0;
  if (io.store.ashleyMailsToday) return io.store.ashleyMailsToday(address, now);
  return (await io.store.ashleyMailedToday?.(address, now)) ? CANDIDATE_REPLIES_A_DAY : 0;
}

/** Ashley already wrote to this address today (Korea time): the mails she starts wait (one a day, Shaun 11/22). */
const mailedToday = async (io: AshleyIO, email: string, now: Date) => (await mailsToday(io, email, now)) > 0;

/**
 * A mail to this address may go today: below `mailsADay` Ashley mails to it today (one for the mails she starts and
 * for companies; CANDIDATE_REPLIES_A_DAY for a reply to a candidate's own mail, Shaun 12/10).
 */
const mayMailToday = async (io: AshleyIO, email: string, now: Date, mailsADay: number) =>
  (await mailsToday(io, email, now)) < Math.max(1, mailsADay);

/** What one Ashley mail is made of (a queued reply is rebuilt from its row the same way). */
type MailParts = {
  root: AshleyMail;
  language: AshleyLanguage;
  body: string;
  link: { label: string; url: string } | null;
  subject: string;
  /** The mail it answers (In-Reply-To) and that mail's References. */
  rfcMessageId: string | null;
  references: string | null;
  quote: { fromEmail: string; at: string; text: string } | null;
};

/**
 * The mail to the provider. It only ever goes to the address the thread's own mail went to (parts.root.toEmail):
 * whatever a reply says, or whichever address it came from, Ashley never writes to anyone we did not write to.
 */
function outgoing(io: AshleyIO, parts: MailParts, idempotencyKey: string): OutgoingMail {
  const fromEmail = (parts.root.fromEmail || io.settings.senderEmail).trim().toLowerCase();
  const fromName = parts.root.fromName?.trim() || io.settings.senderName;
  const unsubscribeUrl = io.unsubscribeUrl(parts.root.id);
  const rendered = renderAshleyMail({ language: parts.language, body: parts.body, link: parts.link, senderName: fromName, unsubscribeUrl, quote: parts.quote });
  return {
    idempotencyKey, to: parts.root.toEmail.trim().toLowerCase(), fromName, fromEmail, subject: parts.subject, html: rendered.html, text: rendered.text,
    headers: { ...replyThreadHeaders({ rfcMessageId: parts.rfcMessageId, references: parts.references }), ...listUnsubscribeHeaders(unsubscribeUrl, fromEmail) },
  };
}

const partsOf = (item: Omit<Sendable, "check" | "decision">): MailParts => ({
  root: item.root, language: item.language, body: item.body, link: item.link,
  subject: replySubject(item.thread.subject, item.root.subject), rfcMessageId: item.thread.rfcMessageId, references: item.thread.references,
  quote: item.quote ? { fromEmail: item.message.fromEmail || item.message.counterpartEmail, at: item.message.occurredAt, text: item.message.bodyText } : null,
});

/** The stored text of a reply: Ashley's words, then the link line ("<words>: <url>"), as the conversation row keeps it. */
export const storedReplyText = (body: string, link: { label: string; url: string } | null) =>
  [body.trim(), link ? `${link.label}: ${link.url}` : ""].filter(Boolean).join("\n\n");

/** A stored reply's words and link line back (the link only when it is one of ours). */
export function parseStoredReply(text: string, origin: string): { body: string; link: { label: string; url: string } | null } {
  const match = text.trim().match(/^([\s\S]*?)\n\n([^\n]+): (https?:\/\/\S+)$/);
  if (!match || !match[3].startsWith(`${origin.replace(/\/+$/, "")}/`)) return { body: text.trim(), link: null };
  return { body: match[1].trim(), link: { label: match[2].trim(), url: match[3] } };
}

async function sendOnce(io: AshleyIO, mail: OutgoingMail) {
  if (!io.send) throw new Error("no sender");
  try {
    return await io.send(mail);
  } catch {
    // One more try with the same idempotency key (the provider sends it once).
    return io.send(mail);
  }
}

/**
 * An Ashley mail that answers no mail of theirs, recorded once it went: it is in the history and counts as that
 * address's mail of the day. Best effort (the mail went either way).
 */
async function recordSent(
  io: AshleyIO, parts: MailParts, to: Sendable["to"], sent: { providerMessageId: string | null; rfcMessageId: string | null },
): Promise<void> {
  if (!io.store.recordSent) return;
  try {
    await io.store.recordSent({
      personId: to.personId, counterpartKind: to.kind, counterpartEmail: to.email, rootMailId: to.rootMailId, subject: parts.subject,
      bodyText: storedReplyText(parts.body, parts.link), inReplyTo: parts.rfcMessageId, references: parts.references,
      providerMessageId: sent.providerMessageId, rfcMessageId: sent.rfcMessageId,
    });
  } catch (error) {
    console.error("[gtm-agent] Ashley mail sent but not recorded", to.email, errorText(error));
  }
}

/**
 * A queued reply to the provider: the thread read again right before (a person may have answered the mail while Ashley
 * wrote, design 5장), sent (tried twice with one key), recorded, and posted in the Slack thread.
 */
async function deliver(io: AshleyIO, args: {
  queuedId: string; parts: MailParts; message: Pick<ConversationMessage, "personId" | "counterpartEmail" | "rfcMessageId" | "occurredAt">;
  rootMailId: string | null; who: string; slackPersonId: string | null;
  /** To a Harper account holder: the mail goes with the Harper line (withHarperLine), the stored reply without it. */
  harperAccount?: boolean;
}): Promise<SendOutcome> {
  const { store } = io;
  const parts: MailParts = args.harperAccount ? { ...args.parts, ...withHarperLine(args.parts, io.settings.origin) } : args.parts;
  if (args.rootMailId && await store.personAnswered(args.rootMailId, args.message.occurredAt)) {
    await store.markFailed(args.queuedId, "사람이 그사이 답했어요", true);
    await io.slack(noteSlackText(args.who, "사람이 그사이 답해서 Ashley 답장은 보내지 않았어요"), args.slackPersonId);
    return "held";
  }
  try {
    const sent = await sendOnce(io, outgoing(io, parts, `gtm-agent-reply:${args.queuedId}`));
    await store.markSent(args.queuedId, sent);
  } catch (error) {
    await store.markFailed(args.queuedId, errorText(error));
    await handOff(io, args.message, `${CODE_REASON.sendFailed} · ${errorText(error)}`, {
      draft: parts.body, link: parts.link, root: parts.root, who: args.who, personId: args.slackPersonId,
    });
    return "failed";
  }
  await io.slack(sentReplySlackText({ who: args.who, text: parts.body, link: parts.link }), args.slackPersonId, { kind: "sent" }).catch(() => undefined);
  return "sent";
}

/**
 * Records the reply decision, queues the one reply (store.queueReply: one per inbound mail) and sends it now. A check
 * failure (or no sender) is held and handed to a person. A reply that cannot go now (outside the sending hours, or
 * Ashley already wrote to that address as much as she may today: `mailsADay`, one unless it answers a candidate's own
 * mail) is not kept: nothing is recorded, and the mail is written afresh on the next send day with whatever came in by
 * then (Shaun 11/22, 12/10).
 */
async function sendReply(io: AshleyIO, item: Sendable, now: Date, mailsADay = 1): Promise<SendOutcome> {
  const { store } = io;
  const held = item.check.status === "fail" ? `${CODE_REASON.preSend} · ${item.check.reasons.join(" · ")}`
    : !io.settings.replyAgentEnabled || !io.send ? CODE_REASON.replyOff : null;
  if (!held && (item.check.status === "wait" || !io.settings.windowOpen(now) || !(await mayMailToday(io, item.to.email, now, mailsADay)))) return "deferred";
  await store.recordDecision(item.message.id, "reply", held && item.check.status === "fail" ? held : item.decision.reason, item.decision.signals);
  const parts = partsOf(item);
  const queued = await store.queueReply(item.message.id, {
    subject: parts.subject, bodyText: storedReplyText(item.body, item.link), inReplyTo: item.thread.rfcMessageId,
    references: item.thread.references, counterpartEmail: item.to.email, counterpartKind: item.to.kind, personId: item.to.personId,
    rootMailId: item.to.rootMailId,
  });
  if (!queued) return "already";
  if (held) {
    await store.markFailed(queued.id, held, true);
    await handOff(io, item.message, held, { draft: item.body, link: item.link, root: item.root, who: item.who, personId: item.slackPersonId });
    return "held";
  }
  return deliver(io, {
    queuedId: queued.id, parts, message: item.message, rootMailId: item.to.rootMailId, who: item.who, slackPersonId: item.slackPersonId,
    harperAccount: Boolean(item.harperAccount) && item.to.kind === "candidate",
  });
}

/**
 * A second mail in one decision (the company's link after a candidate notice): not a reply row, recorded on the relay.
 * The thread is read again right before (a person may have answered meanwhile), as for a reply.
 */
async function sendExtra(
  io: AshleyIO, item: Omit<Sendable, "check" | "decision">, key: string, now: Date,
): Promise<{ providerId: string } | { notSent: string }> {
  if (!io.send || !io.settings.replyAgentEnabled || !io.settings.windowOpen(now)) return { notSent: "보내는 시간이 지나 보내지 못했어요" };
  if (item.to.rootMailId && await io.store.personAnswered(item.to.rootMailId, item.message.occurredAt)) return { notSent: "사람이 그사이 이 회사 스레드에 답해서 보내지 않았어요" };
  if (await mailedToday(io, item.to.email, now)) return { notSent: "오늘 이 주소로 Ashley 메일이 이미 나가서 보내지 않았어요 (하루 한 통)" };
  const parts = partsOf(item);
  const sent = await sendOnce(io, outgoing(io, parts, key));
  await recordSent(io, parts, item.to, sent);
  await io.slack(sentReplySlackText({ who: item.who, text: item.body, link: item.link }), item.slackPersonId, { kind: "sent" }).catch(() => undefined);
  return { providerId: sent.providerMessageId ?? "" };
}

/** An Ashley reply decided and queued in an earlier tick, not sent yet (the mail it answers comes with it). */
export type QueuedReply = Pick<
  ConversationMessage, "id" | "counterpartEmail" | "counterpartKind" | "personId" | "rootMailId" | "subject" | "bodyText" | "inReplyTo" | "references"
> & { inbound: Pick<ConversationMessage, "id" | "counterpartEmail" | "counterpartKind" | "fromEmail" | "bodyText" | "occurredAt" | "decisionReason" | "rfcMessageId" | "personId"> };

/**
 * The replies whose sending was cut off (a crash between storing and sending): sent again as they were written, with
 * the same idempotency key (one that did go out is not sent twice), after the same last looks (opt-out list, a person's
 * answer, Ashley's mails to the address that day: a reply to a candidate's own mail up to CANDIDATE_REPLIES_A_DAY, a
 * company's words passed on or a mail to a company one). A reply to a polite decline stops contact once it went (as
 * when it is sent right away).
 */
/** A queued reply that answers a candidate's own mail (not a company's words passed on to them, nor a mail to a company). */
const answersOwnMail = (row: QueuedReply) => row.counterpartKind === "candidate" && row.inbound.counterpartKind === "candidate";

export async function flushQueuedReplies(io: AshleyIO, limit: number, now = new Date()): Promise<Partial<Record<SendOutcome, number>>> {
  const counts: Partial<Record<SendOutcome, number>> = {};
  for (const row of (await io.queuedReplies?.(limit)) ?? []) {
    const root = row.rootMailId ? await io.readMail(row.rootMailId) : null;
    const person = row.personId ? await io.readPerson(row.personId) : null;
    const who = whoOf(person, row.counterpartEmail);
    let outcome: SendOutcome;
    if (!root) {
      await io.store.markFailed(row.id, "이 답장의 스레드를 찾지 못했어요", true);
      await handOff(io, row.inbound, "기다리던 답장의 스레드를 찾지 못했어요", { who, personId: row.personId });
      outcome = "held";
    } else if (await io.isSuppressed(row.counterpartEmail)) {
      await io.store.markFailed(row.id, "연락 받지 않기 목록에 있어요", true);
      await io.slack(noteSlackText(who, "연락 받지 않기 목록에 올라 기다리던 Ashley 답장은 보내지 않았어요"), row.personId);
      outcome = "held";
    } else if (!(await mayMailToday(io, row.counterpartEmail, now, answersOwnMail(row) ? CANDIDATE_REPLIES_A_DAY : 1))) {
      outcome = "queued";
    } else {
      const { body, link } = parseStoredReply(row.bodyText, io.settings.origin);
      const quoted = row.inbound.counterpartEmail === row.counterpartEmail;
      const harperAccount = row.counterpartKind === "candidate" && Boolean(await io.harperAccount?.(row.counterpartEmail));
      outcome = await deliver(io, {
        queuedId: row.id, rootMailId: row.rootMailId, who, slackPersonId: row.personId, message: row.inbound, harperAccount,
        parts: {
          root, language: languageOf(body), body, link, subject: row.subject,
          rfcMessageId: row.inReplyTo, references: row.references,
          quote: quoted ? { fromEmail: row.inbound.fromEmail || row.inbound.counterpartEmail, at: row.inbound.occurredAt, text: row.inbound.bodyText } : null,
        },
      });
      if (outcome === "sent" && row.personId && row.counterpartKind === "candidate" && row.inbound.decisionReason?.startsWith(`${DECISION_LABEL.mild_decline} · `)) {
        await io.stopContact({ personId: row.personId, mailId: root.id, email: row.counterpartEmail, note: "Ashley · 보통 거절에 한 번 답하고 연락 멈춤" });
      }
      if (outcome === "sent" && row.counterpartKind === "candidate") await copyToHarper(io, row.counterpartEmail);
    }
    counts[outcome] = (counts[outcome] ?? 0) + 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------------------------------------------

/** Hand-off on the person's reply card in Slack: @mention, the reason, /ops, the Gmail thread, the signup link. */
export async function handOff(
  io: AshleyIO, message: Pick<ConversationMessage, "personId" | "counterpartEmail" | "rfcMessageId">, reason: string,
  extra: { draft?: string; link?: { label: string; url: string } | null; root?: AshleyMail | null; who?: string; personId?: string | null } = {},
): Promise<void> {
  const root = extra.root ?? null;
  const signupUrl = root?.audience === "candidate" ? ashleySignupLink({ origin: io.settings.origin, rootMailId: root.id, next: "onboarding" }) : null;
  const personId = extra.personId !== undefined ? extra.personId : message.personId;
  const opsUrl = personId ? agentPersonLink(io.settings.origin, { id: personId, email: message.counterpartEmail })
    : new URL("/ops/gtm-plays?tab=5", io.settings.origin).toString();
  const gmailUrl = gmailThreadSearchLink(root?.fromEmail || io.settings.mailbox, message.rfcMessageId);
  const text = handoffSlackText({
    mentionUserId: io.settings.handoffSlackUserId, reason, who: extra.who ?? message.counterpartEmail, opsUrl, gmailUrl, signupUrl,
  });
  const draft = extra.draft?.trim()
    ? `\nAshley가 쓴 답장 (보내지 않음):\n${extra.draft.trim().split("\n").map((line) => `> ${line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}`).join("\n")}${extra.link ? `\n링크: ${extra.link.url}` : ""}`
    : "";
  await io.slack(`${text}${draft}`, personId, { kind: "handoff", reason, gmailUrl, signupUrl, draft: extra.draft?.trim() || null });
}

// ---------------------------------------------------------------------------------------------------------------
// One inbound mail

/** The closing sentence the next-step check may add (one sentence; anything longer is not added). */
const CLOSING_MAX = 300;

/** Why an inbound mail got no reply of its own: the same address wrote again, and one reply answered both. */
export const SUPERSEDED_REASON = "같은 분이 그 뒤에 다시 메일을 보내 두 메일에 한 번에 답했어요";

export type MessageOutcome =
  | "human_answered" | "no_reply" | "stop" | "hand_to_human" | "budget" | "skipped" | "waiting_company" | SendOutcome;

/** Outcomes that leave the mail undecided (tried again later): the other mails answered with it stay open too. */
const LEFT_OPEN: ReadonlySet<MessageOutcome | "error"> = new Set(["budget", "skipped", "waiting_company", "deferred", "error"]);

const whoOf = (person: Pick<AshleyPerson, "name"> | null, email: string) =>
  person?.name?.trim() && person.name.trim().toLowerCase() !== email ? `${person.name.trim()} <${email}>` : `<${email}>`;

async function decideAndAct(io: AshleyIO, message: ConversationMessage, decision: AshleyDecisionKind, reason: string, extra: { root?: AshleyMail | null; who: string; personId: string | null; stop?: { mailId: string | null; personId: string | null } }): Promise<MessageOutcome> {
  // A held agreement stays on the mail (the company-mail worker reads it); a stopped person is left out there anyway.
  await io.store.recordDecision(message.id, decision, reason, message.signals ?? []);
  if (decision === "stop") {
    await io.stopContact({ personId: extra.stop?.personId ?? null, mailId: extra.stop?.mailId ?? null, email: message.counterpartEmail, note: `Ashley · ${reason}` });
    return "stop";
  }
  if (decision === "hand_to_human") {
    await handOff(io, message, reason, { root: extra.root, who: extra.who, personId: extra.personId });
    return "hand_to_human";
  }
  return "no_reply";
}

/** The address's mails with Ashley into its Harper chat, for an account holder (best effort: the next exchange copies what is missing). */
async function copyToHarper(io: AshleyIO, email: string | null | undefined): Promise<void> {
  const address = email?.trim().toLowerCase();
  if (!address || !io.copyToHarper) return;
  await io.copyToHarper(address).catch((error) => console.error("[gtm-agent] mails not copied into the Harper chat", address, errorText(error)));
}

/** A candidate's mail (earlier: their other mails since they were last answered, oldest first). */
async function candidateMail(io: AshleyIO, message: ConversationMessage, now: Date, earlier: readonly ConversationMessage[]): Promise<MessageOutcome> {
  const root = message.rootMailId ? await io.readMail(message.rootMailId) : null;
  const person = message.personId ? await io.readPerson(message.personId) : null;
  const who = whoOf(person, message.counterpartEmail);
  const base = { root, who, personId: message.personId };
  // A person already answered this mail from the mailbox: it is done. A later mail is Ashley's again (Shaun 11/21 16:13:
  // one mail, one handling; a person's answer covers the mail it answered).
  if (root && await io.store.personAnswered(root.id, message.occurredAt)) {
    await io.store.recordDecision(message.id, "no_reply", CODE_REASON.humanAnswered, message.signals ?? []);
    return "human_answered";
  }
  if (!person || !root) return decideAndAct(io, message, "hand_to_human", CODE_REASON.noPerson, base);
  // Ashley already wrote to them as much as she may today (Shaun 11/22, 12/10: up to CANDIDATE_REPLIES_A_DAY mails, each
  // answering mails of theirs): their mails wait, unread by the model, for the next send day, and are then read and
  // answered together.
  if (!(await mayMailToday(io, root.toEmail, now, CANDIDATE_REPLIES_A_DAY))) return "deferred";
  // Waiting for the company mail its agreement started, or for a posting's hiring-address check: nothing to read
  // again until that mail went or can no longer go, the address check ended, or the wait is over (no model call
  // meanwhile; the check moves on here, and the company mail is sent again from here).
  const mails = [...earlier, message];
  const since = heldSinceAll(mails);
  let cannotAsk: Set<string> | undefined;
  if (since && (io.prepareCompanyAsk ?? io.companyAsk)) {
    // Only the agreements: a question held with them starts no paid lookup and holds nothing (it is answered, with a
    // conditional offer, once the agreements are settled).
    const held = heldAgreements(mails, person.id);
    let states = await readyAsks(io, held.map((signal) => signal.postingUrl), person.id);
    if ([...states.values()].some((state) => stillChecking(state, since, now))) return "waiting_company";
    // "checking" too: an agreement whose company's address is still being looked up waits here, without a model call;
    // and one whose state could not be read this tick.
    const askable = (url: string) => !states.has(url) || ["can", "checking"].includes(states.get(url)!.state);
    const pending = () => heldAgreements(mails, person.id)
      .filter((signal) => askable(signal.postingUrl) && !cannotAsk?.has(signal.postingUrl));
    const urlsOf = (signals: readonly InterestSignal[]) => [...new Set(signals.map((signal) => signal.postingUrl))];
    // Waiting this long, the mail goes even without its Harper members (they were not counted or the search failed).
    const oldest = pending().map((signal) => signal.heldAt!).sort()[0] ?? since;
    const tried = await sendHeldAsks(io, urlsOf(pending()), { withoutMembers: now.getTime() - Date.parse(oldest) >= COMPANY_ASK_MEMBERS_WAIT_MS });
    if (tried) {
      cannotAsk = tried.cannot;
      states = await readyAsks(io, held.map((signal) => signal.postingUrl), person.id);
    }
    // A held agreement whose company can no longer be reached (no address found, none can be looked up today, the
    // posting closed): the reply says so now, rather than offering it again.
    const unreachable = held.filter((signal) => states.get(signal.postingUrl)?.state === "no").map((signal) => signal.postingUrl);
    if (unreachable.length) cannotAsk = new Set([...(cannotAsk ?? []), ...unreachable]);
    // Each agreement's wait is timed from when it began (a new one held on a later mail gets its own day), and one
    // whose mail was not even tried this tick (no time left, outside the hours) waits for a tick that tries it: the
    // reply never says it could not be done without this tick's try.
    const still = pending();
    const untried = new Set([...(tried?.waits ?? [])].flatMap(([url, reason]) => (NOT_TRIED.has(reason) ? [url] : [])));
    if (still.some((signal) => !waitedOut(signal.heldAt ?? null, now) || untried.has(signal.postingUrl))) {
      // An address check that found the address turns into waiting for the company mail: the timeline says so.
      await noteWait(io, person, ASHLEY_NOTE.waiting);
      const first = still.map((signal) => signal.heldAt!).sort()[0];
      if (tried?.waits.size && now.getTime() - Date.parse(first) >= COMPANY_ASK_ALERT_MS) await tellAskStuck(io, person, who, first, tried.waits);
      return "waiting_company";
    }
  }
  if (io.maySpend && !(await io.maySpend())) return "budget";
  // A Harper account holder is still Ashley's to answer by mail (Shaun 11/25); she knows they have an account.
  const harperAccount = Boolean(await io.harperAccount?.(root.toEmail));
  const draft = await draftCandidateReply(io, { message, earlier, person, root, now, harperAccount, cannotAsk });
  if (draft.kind === "decided") {
    return decideAndAct(io, message, draft.action, draft.reason, { ...base, stop: { mailId: root.id, personId: person.id } });
  }
  if (draft.kind === "wait") {
    await noteWait(io, person, ASHLEY_NOTE.waiting);
    await io.store.holdSignals(message.id, draft.signals);
    // The company mail goes now, for the agreement just read (Shaun 12/7): the next tick's reply says it went, or that
    // it could not.
    await sendHeldAsks(io, draft.asks ?? [], { withoutMembers: false });
    return "waiting_company";
  }
  const outcome = await sendReply(io, {
    message, root, language: draft.language, body: draft.body, link: draft.link, quote: true, check: draft.check, harperAccount,
    to: { email: root.toEmail, kind: "candidate", personId: person.id, rootMailId: root.id },
    thread: { subject: message.subject, rfcMessageId: message.rfcMessageId, references: message.references },
    decision: { reason: draft.reason, signals: draft.signals }, who, slackPersonId: person.id,
  }, now, CANDIDATE_REPLIES_A_DAY);
  // Queued (the hours closed while writing) counts as going: the next open tick sends it as written.
  if (outcome !== "sent" && outcome !== "queued") return outcome;
  if (draft.fixedCopy) {
    for (const relay of await io.relays.forPerson(person.id)) await io.relays.mark(relay.companyEmail, person.id, "candidate_noted_at");
  }
  if (draft.asks.length) await io.notePerson(person.id, `${ASHLEY_NOTE.asked}${draft.asks.join(", ")}`);
  if (draft.searched) await io.notePerson(person.id, `${ASHLEY_NOTE.searched}${draft.link?.nextStep ?? "답장"}`, draft.found);
  if (draft.withdrawn?.length) {
    await io.notePerson(person.id, `${ASHLEY_NOTE.askWithdrawn}${draft.withdrawn.join(", ")}`);
    await io.slack(noteSlackText(who, `회사 메일이 나가지 못해 Ashley가 후보에게 물어볼 수 없었다고 답했어요 · ${draft.withdrawn.join(", ")}`), person.id)
      .catch(() => undefined);
  }
  // A polite decline was answered with "I won't write again": the address goes on the opt-out list (design 4장).
  // Queued: flushQueuedReplies stops contact once the reply went (the opt-out list would hold it back otherwise).
  if (draft.type === "mild_decline" && outcome === "sent") {
    await io.stopContact({ personId: person.id, mailId: root.id, email: message.counterpartEmail, note: "Ashley · 보통 거절에 한 번 답하고 연락 멈춤" });
  }
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------------
// A company's reply to a company mail (design 5장 "회사가 답장하면")

async function companyMail(io: AshleyIO, message: ConversationMessage, now: Date, earlier: readonly ConversationMessage[]): Promise<MessageOutcome> {
  const root = message.rootMailId ? await io.readMail(message.rootMailId) : null;
  const company = root?.postings[0]?.companyName?.trim() || message.counterpartEmail.split("@")[1] || "";
  const who = `${company} <${message.counterpartEmail}>`;
  const base = { root, who, personId: null };
  if (!root) return decideAndAct(io, message, "hand_to_human", "회사 그 밖 · 이 답장의 회사 메일을 찾지 못했어요", base);
  if (await io.store.personAnswered(root.id, message.occurredAt)) {
    await io.store.recordDecision(message.id, "no_reply", CODE_REASON.humanAnswered, message.signals ?? []);
    return "human_answered";
  }
  const posting = root.postings[0] ?? null;
  const people = (await Promise.all(root.interestedPersonIds.slice(0, 10).map((id) => io.readPerson(id)))).filter((person): person is AshleyPerson => Boolean(person));
  // Any mail this answer may lead to (to the company, or a company's words to one of its candidates) is that address's
  // one Ashley mail of the day: when Ashley already wrote to any of them today, the company's mails wait, unread by the
  // model, for the next send day (Shaun 11/22). Checked before reading, so a waiting mail is never decided twice.
  for (const email of [root.toEmail, ...people.map((person) => person.email ?? "")]) {
    if (await mailedToday(io, email, now)) return "deferred";
  }
  if (io.maySpend && !(await io.maySpend())) return "budget";
  const mails = [...earlier, message];
  const signals = posting?.url ? await io.store.interestSignals({ postingUrl: posting.url }).catch(() => []) : [];
  const candidates = people.map((person, index) => ({
    label: `C${index + 1}`, person,
    question: signals.find((signal) => signal.personId === person.id && signal.question)?.question ?? null,
  }));
  const history = historyForMails(await io.store.history(message.counterpartEmail, { threadKey: root.id }), mails);
  let called: unknown = null;
  const result = await io.llm({
    label: "gtm-agent:ashley-company",
    system: [
      { key: "career_main", text: ASHLEY_COMPANY_PROMPT },
      { key: "ashley_context", text: companyContext({
        now, companyName: company, posting, history,
        candidates: candidates.map((item) => ({ label: item.label, question: item.question, line: null })),
        inbound: mails.map(inboundOf),
      }) },
    ],
    message: "Read the company's mail(s) to answer above: call decide.",
    tools: [COMPANY_DECIDE_TOOL as Tool],
    stopAfter: ["decide"],
    executeTool: async (name, input) => {
      if (name === "decide" && called === null) called = input;
      return "Recorded.";
    },
  });
  await io.recordSpend(result.costUsd, null);
  const decision = called === null ? null : parseCompanyDecision(called, candidates.map((item) => item.label));
  if (!decision) return decideAndAct(io, message, "hand_to_human", `${CODE_REASON.noDecision} · 회사 답장`, base);
  const reason = decisionReason(decision.type, decision.reason);
  if (decision.type === "not_interested") return decideAndAct(io, message, "stop", reason, { ...base, stop: { mailId: root.id, personId: null } });
  if (decision.type === "other") return decideAndAct(io, message, "hand_to_human", reason, base);

  const target = candidates.find((item) => item.label === decision.candidate) ?? (candidates.length === 1 ? candidates[0] : null);
  const companyLanguage = languageOf(...mails.map(mailText), root.subject);
  const replyToCompany = (body: string[], link: { label: string; url: string } | null, why: string, check: PreSendResult) => sendReply(io, {
    message, root, language: companyLanguage, body: body.join("\n\n"), link, quote: true, check,
    to: { email: root.toEmail, kind: "company", personId: null, rootMailId: root.id },
    thread: { subject: message.subject, rfcMessageId: message.rfcMessageId, references: message.references },
    decision: { reason: why, signals: [] }, who, slackPersonId: null,
  }, now);
  const suppressedCompany = await io.isSuppressed(message.counterpartEmail);
  const companyCheck = (body: string[]) => checkBeforeSend({
    draft: body.join("\n\n"), postingTexts: [], fixedCopy: true, suppressed: suppressedCompany,
    windowOpen: io.settings.windowOpen(now), personAnswered: false,
  });
  const copy = ASHLEY_COPY[companyLanguage];
  const companyAfterRelay = async () => {
    const pair = target ? await io.relays.get(message.counterpartEmail, target.person.id) : null;
    // This mail's own relay (a tick died after claiming it): it is finished below, not answered as a later mail.
    if (!pair || !target || pair.inboundMessageId === message.id) return null;
    // After the candidate joined, "I'll connect you once they join" is no longer true: the company's word is its joined
    // mail (tellJoinedCompanies), and nothing more.
    if (pair.companyNotedAt || pair.joinedNotedAt) return decideAndAct(io, message, "no_reply", CODE_REASON.relayDone, base);
    const body = [copy.companyGreeting(company || null), ...copy.companyAfterRelay];
    const outcome = await replyToCompany(body, null, `${reason} · 중계 뒤 한 번 답함`, companyCheck(body));
    if (outcome === "sent" || outcome === "queued") await io.relays.mark(message.counterpartEmail, target.person.id, "company_noted_at");
    return outcome;
  };
  const after = await companyAfterRelay();
  if (after) return after;

  // Why a candidate cannot hear from Ashley by mail (being a Harper member is not one of them).
  const candidateBlocked = async (person: AshleyPerson) => {
    if (!person.email || !person.mailId) return "후보의 메일 주소나 첫 메일이 없어요";
    if (await io.isSuppressed(person.email)) return "후보가 연락 받지 않기 목록에 있어요";
    if (await io.store.personAnswered(person.mailId, message.occurredAt)) return "이 회사 메일이 온 뒤 사람이 후보에게 직접 답했어요";
    return null;
  };

  // The candidate is already on Harper and the company wants to talk more (the reverse order: they joined before the
  // company answered, Shaun 11/22 16:10). Nothing goes to them by mail, and nothing to the company from here: the pair
  // is claimed and marked joined, and the company's mail is closed without a reply of its own. Its one mail is the
  // joined mail, sent by tellJoinedCompanies (the one sender: it waits for a company mail of the day, and stops after a
  // spam complaint), so neither the sign-up path nor a later company mail sends it again. No hand-off. A company's
  // answer for a member goes to them by mail like anyone's (relayToCandidate, Shaun 11/25), and the joined mail follows
  // from the tick (RelayStore.noteMemberJoins).
  const member = Boolean(target?.person.email) && await io.isMember(target!.person.email!);
  const joinedReply = async (person: AshleyPerson): Promise<MessageOutcome> => {
    const claimed = await io.relays.claim({ companyEmail: message.counterpartEmail, personId: person.id, kind: "wants_more", companyMailId: root.id, inboundMessageId: message.id });
    // Claimed by this very mail before a tick died: its marks are finished now.
    if (!claimed && (await io.relays.get(message.counterpartEmail, person.id))?.inboundMessageId !== message.id) {
      return decideAndAct(io, message, "no_reply", CODE_REASON.relayDone, base);
    }
    await io.relays.mark(message.counterpartEmail, person.id, "joined_noted_at");
    return decideAndAct(io, message, "no_reply", `${reason} · ${CODE_REASON.memberJoined}`, base);
  };

  if (decision.type === "answer") {
    if (!target || !decision.relayText || !mails.some((mail) => verbatimIn(decision.relayText!, mailText(mail)))) {
      return decideAndAct(io, message, "hand_to_human", `${reason} · 어느 후보의 질문에 대한 답인지, 회사 글 그대로인지 확인하지 못했어요`, base);
    }
    const blocked = await candidateBlocked(target.person);
    if (blocked) return decideAndAct(io, message, "hand_to_human", `${reason} · ${blocked}`, base);
    const relayText = decision.relayText.trim();
    // A member hears the answer by mail too (Shaun 11/25); only the last line differs (they ask on Harper, no sign-up).
    const relayed = await relayToCandidate(io, {
      message, root, person: target.person, company, now, reason, kind: "answer",
      body: (language, harperAccount) => [
        ASHLEY_COPY[language].greeting(target.person.name), ...ASHLEY_COPY[language].relay(company), `"${relayText}"`,
        ...(harperAccount ? ASHLEY_COPY[language].relayAfterMember : ASHLEY_COPY[language].relayAfter),
      ],
    });
    return relayed === "taken" ? decideAndAct(io, message, "no_reply", CODE_REASON.relayDone, base) : relayed;
  }

  // wants_more: the company gets its link; a candidate not on Harper is told the company wants to talk, a member's
  // company gets the joined mail.
  if (target && member) return joinedReply(target.person);
  const companyLink = { label: copy.companyLinkLabel, url: companyLandingLink(io.settings.origin, root.id) };
  const companyBody = [copy.companyGreeting(company || null), ...copy.companyLink];
  const blocked = target ? await candidateBlocked(target.person) : "어느 후보인지 알 수 없어요";
  const outcome = target && !blocked ? await relayToCandidate(io, {
    message, root, person: target.person, company, now, reason, kind: "wants_more",
    body: (language) => [ASHLEY_COPY[language].greeting(target.person.name), ...ASHLEY_COPY[language].wantsToTalk(company)],
  }) : "taken";
  if (outcome === "taken") {
    // No candidate to tell (none named, opted out, a person answered them): the company's link is the one reply.
    const sent = await replyToCompany(companyBody, companyLink, reason, companyCheck(companyBody));
    if (sent === "sent" && candidates.length > 0 && blocked) {
      await handOff(io, message, `${reason} · 회사가 더 보고 싶어 해요. 관심 후보에게 알릴지 정해 주세요 (${blocked})`, base);
    }
    return sent;
  }
  if ((outcome !== "sent" && outcome !== "queued") || !target) return outcome;
  const check = companyCheck(companyBody);
  if (check.status === "fail") return outcome;
  try {
    const extra = await sendExtra(io, {
      message, root, language: companyLanguage, body: companyBody.join("\n\n"), link: companyLink, quote: true,
      to: { email: root.toEmail, kind: "company", personId: null, rootMailId: root.id },
      thread: { subject: message.subject, rfcMessageId: message.rfcMessageId, references: message.references }, who, slackPersonId: null,
    }, `gtm-agent-company-link:${message.id}`, now);
    if ("providerId" in extra) await io.relays.mark(message.counterpartEmail, target.person.id, "company_link_sent_at", extra.providerId || null);
    else await handOff(io, message, `${reason} · 회사에 보낼 링크 메일은 ${extra.notSent}`, { ...base, draft: companyBody.join("\n\n"), link: companyLink });
  } catch (error) {
    await handOff(io, message, `${CODE_REASON.sendFailed} · 회사에 링크 메일을 보내지 못했어요 · ${errorText(error)}`, { ...base, draft: companyBody.join("\n\n"), link: companyLink });
  }
  return outcome;
}

/** The company's words (or its wish to talk) to the candidate, in the candidate's thread: the one reply to its mail. */
async function relayToCandidate(io: AshleyIO, args: {
  message: ConversationMessage; root: AshleyMail; person: AshleyPerson; company: string; now: Date; reason: string;
  kind: RelayRow["kind"]; body: (language: AshleyLanguage, harperAccount: boolean) => string[];
}): Promise<MessageOutcome | "taken"> {
  const { person } = args;
  // The candidate's own first mail: its address is the only one this relay may go to (outgoing).
  const candidateRoot = person.mailId ? await io.readMail(person.mailId) : null;
  if (!candidateRoot) {
    return decideAndAct(io, args.message, "hand_to_human", `${args.reason} · 후보의 첫 메일을 찾지 못했어요`, {
      root: args.root, who: whoOf(null, args.message.counterpartEmail), personId: null,
    });
  }
  const latest = await io.latestInbound(person.id);
  const language: AshleyLanguage = person.language ?? languageOf(latest ? mailText(latest) : "");
  const posting = args.root.postings[0] ?? null;
  const harperAccount = Boolean(await io.harperAccount?.(candidateRoot.toEmail));
  const body = args.body(language, harperAccount);
  const link = {
    label: ASHLEY_COPY[language].relayLabel(args.company || "Harper"),
    url: ashleySignupLink({ origin: io.settings.origin, rootMailId: candidateRoot.id, next: "connect_request", posting }),
  };
  const who = whoOf(person, person.email ?? "");
  const check = checkBeforeSend({
    draft: body.join("\n\n"), postingTexts: [], fixedCopy: true,
    suppressed: await io.isSuppressed(person.email ?? ""), windowOpen: io.settings.windowOpen(args.now),
    personAnswered: await io.store.personAnswered(candidateRoot.id, args.message.occurredAt),
  });
  // It cannot go now (the hours closed, or Ashley wrote to the candidate today): the company's mail waits undecided,
  // with the pair not claimed, for the next send day.
  if (check.status === "wait" || await mailedToday(io, candidateRoot.toEmail, args.now)) return "deferred";
  // The pair's one relay (claimed before anything is recorded; a second worker or a later mail finds it taken).
  const claimed = await io.relays.claim({
    companyEmail: args.message.counterpartEmail, personId: person.id, kind: args.kind, companyMailId: args.root.id, inboundMessageId: args.message.id,
  });
  // Claimed by this very mail in a tick that died before its reply was queued: the relay is sent now (store.queueReply
  // keeps it to one reply for the mail: "already" when it was queued after all).
  if (!claimed && (await io.relays.get(args.message.counterpartEmail, person.id))?.inboundMessageId !== args.message.id) return "taken";
  const outcome = await sendReply(io, {
    message: args.message, root: candidateRoot, language, body: body.join("\n\n"), link, quote: false, check,
    to: { email: candidateRoot.toEmail, kind: "candidate", personId: person.id, rootMailId: candidateRoot.id },
    thread: { subject: latest?.subject ?? candidateRoot.subject, rfcMessageId: latest?.rfcMessageId ?? candidateRoot.rfcMessageId, references: latest?.references ?? null },
    decision: { reason: args.reason, signals: [] }, who, slackPersonId: person.id, harperAccount,
  }, args.now);
  if (outcome === "sent" && harperAccount) await copyToHarper(io, candidateRoot.toEmail);
  return outcome;
}

/** Why Ashley did not tell a candidate about a company's connection request herself (a person takes it). */
function introBlocked(args: { person: AshleyPerson | null; companyMail: AshleyMail | null; candidateRoot: AshleyMail | null }) {
  if (!args.person?.email || !args.candidateRoot) return "후보의 메일 주소나 첫 메일이 없어요";
  if (!args.companyMail) return "회사 메일을 찾지 못했어요";
  return null;
}

/** The candidate cannot be reached by mail: opted out, or a mail to them bounced (the shared list, or their timeline). */
async function unreachableBy(io: AshleyIO, person: AshleyPerson): Promise<boolean> {
  return person.events.some((event) => event.kind === "unsubscribed" || event.kind === "bounced") || await io.isSuppressed(person.email ?? "");
}

/**
 * A company asked to be connected with one of Ashley's 외부 후보 candidates (Shaun 11/22 16:10, "표처럼 바꾸기"):
 * - not on Harper: Ashley tells the candidate in her thread with them, in fixed words ("{회사}에서 이야기를 나눠 보고
 *   싶어 해요. Harper에 가입하시면 제가 회사와 이어드릴게요." and the sign-up link that continues to the connection),
 *   once per company and candidate (gtm_agent_relays, as a company's wish to talk by mail). After it, the candidate's
 *   mails get the relay's one fixed answer, and when they join the request goes on as Harper's connection request for
 *   a member (tellJoinedCompanies). A person's answer in their thread since the request does not stop it (11/21: a
 *   person's answer covers only the mail it answered);
 * - already a member: Harper's own connection request for a member (requestMemberIntro): the candidate gets it inside
 *   Harper. It waits (at most MEMBER_INTRO_WAIT_MS) while the member is evaluated for the company's Role. A request
 *   that failed with an error is made again by finishIntroEnds (then a person); one that cannot be made goes to a person;
 * - opted out or bounced, or the send failed twice (once more the next send day): the request's credit goes back and the
 *   company is told in its hiring conversation that the candidate cannot be contacted now, with two real next steps and
 *   never why (closeCompanyIntroAsk unreachable: externalInvite.server.ts notifyOutcome);
 * - anything else that stops it (no person or thread found, a fixed-copy check, an earlier relay by mail) goes to a
 *   person. With the agent off on /ops it waits, as every Ashley mail does.
 */
type IntroOutcome = "sent" | "held" | "failed" | "later" | "cancelled" | "member" | "member_retry" | "unreachable";

async function tellCompanyIntroAsk(io: AshleyIO, ask: CompanyIntroAsk, now: Date): Promise<IntroOutcome> {
  const person = await io.readPerson(ask.personId);
  const companyMail = ask.companyMailId ? await io.readMail(ask.companyMailId) : null;
  const candidateRoot = person?.mailId ? await io.readMail(person.mailId) : null;
  const posting = companyMail?.postings[0] ?? null;
  const company = posting?.companyName?.trim() || "";
  const who = whoOf(person, person?.email ?? "");
  const why = "회사가 Harper에서 이 후보에게 연결을 요청했어요";
  const hold = async (reason: string, extra: { draft?: string; link?: { label: string; url: string } | null } = {}) => {
    await io.closeCompanyIntroAsk?.(ask.id, { told: false, reason });
    await handOff(io, { personId: person?.id ?? null, counterpartEmail: person?.email ?? "", rfcMessageId: null }, `${why} · ${reason}`, {
      ...extra, root: candidateRoot, who, personId: person?.id ?? null,
    });
    return "held" as const;
  };
  const later = async (end: { retryAt?: string; failed?: string } = {}) => {
    await io.closeCompanyIntroAsk?.(ask.id, { later: true, ...end });
    return "later" as const;
  };
  const blocked = introBlocked({ person, companyMail, candidateRoot });
  if (blocked || !person || !candidateRoot || !companyMail) return hold(blocked ?? "후보를 찾지 못했어요");
  const email = person.email ?? "";
  const unreachable = async (note: string) => {
    await io.closeCompanyIntroAsk?.(ask.id, { unreachable: true });
    await io.notePerson(person.id, `${ASHLEY_NOTE.unreachable}${company || "회사"}`);
    await io.slack(noteSlackText(who, `${why}. ${note}: 크레딧을 돌려주고 회사 대화에 "지금 연락할 수 없어요"라고 알렸어요`), person.id).catch(() => undefined);
    return "unreachable" as const;
  };

  if (await io.isMember(email)) {
    if (!io.requestMemberIntro) return hold("후보가 이미 Harper 회원이에요. 회원 연결로 이어 주세요");
    const handed = await io.requestMemberIntro({ introRequestId: ask.id, companyMailId: companyMail.id, personId: person.id });
    if (handed.state === "requested") {
      await io.notePerson(person.id, `${ASHLEY_NOTE.memberIntro}${company || "회사"}`);
      await io.slack(noteSlackText(who, `${why}. 이미 Harper 회원이라 Harper 회원 연결 요청으로 넘겼어요 (후보는 Harper 안에서 받아요)`), person.id).catch(() => undefined);
      return "member";
    }
    // Closed for the member request, Harper's request failed (an error): finishIntroEnds makes it again, then a person.
    if (handed.state === "retry") {
      await io.slack(noteSlackText(who, `${why}. 이미 Harper 회원이라 Harper 회원 연결 요청으로 넘기는데, 요청이 한 번 실패해 다시 해요 · ${handed.reason}`), person.id).catch(() => undefined);
      return "member_retry";
    }
    // Being evaluated for, or written into, the company's Role: the next ticks look again.
    if (handed.state === "waiting" && now.getTime() - Date.parse(ask.requestedAt) < MEMBER_INTRO_WAIT_MS) return later();
    return hold(`후보가 이미 Harper 회원인데 회원 연결 요청으로 넘기지 못했어요 · ${handed.state === "waiting" ? "회사 역할에 올라오지 않았어요" : handed.reason}`);
  }
  if (await unreachableBy(io, person)) return unreachable("후보가 연락 받지 않기 목록에 있거나 메일이 반송됐어요");

  const latest = await io.latestInbound(person.id);
  const language: AshleyLanguage = person.language ?? languageOf(latest ? mailText(latest) : "");
  const copy = ASHLEY_COPY[language];
  const body = [copy.greeting(person.name), ...copy.wantsToTalk(company || "Harper")].join("\n\n");
  const link = {
    label: copy.relayLabel(company || "Harper"),
    url: ashleySignupLink({ origin: io.settings.origin, rootMailId: candidateRoot.id, next: "connect_request", posting }),
  };
  // Off on /ops: it waits, like every Ashley mail (taken again once the agent is on). No sender (the replay): a person.
  if (!io.settings.replyAgentEnabled) return later();
  if (!io.send) return hold(CODE_REASON.replyOff, { draft: body, link });
  // A person's answer in the candidate's thread does not stop it: it covered only the mail it answered (11/21).
  const check = checkBeforeSend({
    draft: body, postingTexts: [], fixedCopy: true, suppressed: false, windowOpen: io.settings.windowOpen(now), personAnswered: false,
  });
  if (check.status === "fail") return hold(check.reasons.join(" · "), { draft: body, link });
  // Outside the sending hours, or Ashley already wrote to them today (one Ashley mail per address a day): a later open
  // tick takes it again.
  if (check.status === "wait" || await mailedToday(io, candidateRoot.toEmail, now)) return later();
  // The pair's one relay: a company that already reached this candidate by mail has been told about already. (The
  // request itself is taken by one tick only, so the pair is recorded once the mail went.)
  if (await io.relays.get(companyMail.toEmail, person.id)) {
    return hold("이 회사의 말은 이미 메일로 후보에게 한 번 전했어요. 이어서는 사람이 알려 주세요", { draft: body, link });
  }
  const parts: MailParts = {
    root: candidateRoot, language, body, link, subject: replySubject(latest?.subject ?? candidateRoot.subject, candidateRoot.subject),
    rfcMessageId: latest?.rfcMessageId ?? candidateRoot.rfcMessageId, references: latest?.references ?? null, quote: null,
  };
  // The company may have passed on the person since the request was taken: then nothing goes.
  if (io.companyIntroStillWanted && !(await io.companyIntroStillWanted(ask.id))) return "cancelled";
  let sent: Awaited<ReturnType<typeof sendOnce>>;
  try {
    sent = await sendOnce(io, outgoing(io, parts, `gtm-agent-company-intro:${ask.id}`));
  } catch (error) {
    // Once more the next send day (same key: a send that did go is not sent twice); a second failure is the last row.
    if ((ask.failedSends ?? 0) < 1) {
      await later({ retryAt: kstDayWindow(now).end, failed: `${CODE_REASON.sendFailed} · ${errorText(error)}` });
      return "failed";
    }
    return unreachable(`보내기가 두 번 실패했어요 (${errorText(error)})`);
  }
  await recordSent(io, parts, { email: candidateRoot.toEmail, kind: "candidate", personId: person.id, rootMailId: candidateRoot.id }, sent);
  await io.relays.claim({ companyEmail: companyMail.toEmail, personId: person.id, kind: "wants_more", companyMailId: companyMail.id, inboundMessageId: null });
  await io.closeCompanyIntroAsk?.(ask.id, { told: true, providerId: sent.providerMessageId });
  await io.notePerson(person.id, `${ASHLEY_NOTE.companyIntro}${company || "회사"}`);
  await io.slack(sentReplySlackText({ who, text: body, link }), person.id, { kind: "sent" }).catch(() => undefined);
  return "sent";
}

/** The connection requests companies made on Ashley's 외부 후보 cards since the last tick (one mail each). */
export async function tellCompanyIntroAsks(io: AshleyIO, now: Date, limit: number, deadline?: number): Promise<Partial<Record<IntroOutcome, number>>> {
  const counts: Partial<Record<IntroOutcome, number>> = {};
  // More are taken than the tick's places: an ask put back for the next day ("later", Ashley already wrote to that
  // candidate today) takes no place, so it does not hold newer asks back all day (review 11/22). The ones not reached
  // (the places are full, or the tick's time is up) are put back at once.
  const asks = (await io.companyIntroAsks?.(limit * WAITING_FETCH_FACTOR)) ?? [];
  let handled = 0;
  for (const [index, ask] of asks.entries()) {
    if (handled >= limit || (deadline && Date.now() > deadline)) {
      for (const rest of asks.slice(index)) await io.closeCompanyIntroAsk?.(rest.id, { later: true }).catch(() => undefined);
      break;
    }
    let outcome: IntroOutcome;
    try {
      outcome = await tellCompanyIntroAsk(io, ask, now);
    } catch (error) {
      // Closed as handed off: a person is told, as for every other hand-off (never a silent end).
      const reason = `회사가 Harper에서 이 후보에게 연결을 요청했어요 · 처리 중 오류 · ${errorText(error)}`;
      await io.closeCompanyIntroAsk?.(ask.id, { told: false, reason }).catch(() => undefined);
      await handOff(io, { personId: ask.personId, counterpartEmail: "", rfcMessageId: null }, reason, { personId: ask.personId }).catch(() => undefined);
      outcome = "failed";
    }
    counts[outcome] = (counts[outcome] ?? 0) + 1;
    if (outcome !== "later") handled += 1;
  }
  return counts;
}

/**
 * The ends of companies' requests that a tick left unfinished, within the tick's time:
 * - a member request whose external request was closed for it but never confirmed made (an error, or a tick that died):
 *   made again, MEMBER_INTRO_TRIES at most, then a person takes it. One the company passed on meanwhile stops quietly;
 *   one that can never be made (the candidate opted out, no card) goes to a person at once;
 * - an unreachable notice that failed after its request was closed: sent again, UNREACHABLE_NOTICE_TRIES at most (the
 *   first at the close), then a person tells the company (once).
 */
export async function finishIntroEnds(io: AshleyIO, limit: number, deadline?: number) {
  const counts = { done: 0, retry: 0, stopped: 0, handed_off: 0, notices: 0, notice_retry: 0, notice_handed_off: 0 };
  const late = () => Boolean(deadline && Date.now() > deadline);
  for (const item of (await io.unfinishedMemberIntros?.(limit)) ?? []) {
    if (late()) break;
    type Finished = Awaited<ReturnType<NonNullable<AshleyIO["finishMemberIntro"]>>>;
    const finished: Finished = item.tries < MEMBER_INTRO_TRIES && io.finishMemberIntro
      ? await io.finishMemberIntro(item.id).catch((error): Finished => ({ done: false, reason: errorText(error) }))
      : { done: false, reason: "회원 연결 요청을 확인하지 못했어요" };
    if (finished.done) {
      counts.done += 1;
      continue;
    }
    if (finished.stop === "quiet") {
      await io.giveUpMemberIntro?.(item.id, finished.reason);
      counts.stopped += 1;
      continue;
    }
    if (!finished.stop && item.tries + 1 < MEMBER_INTRO_TRIES && io.finishMemberIntro) {
      counts.retry += 1;
      continue;
    }
    await io.giveUpMemberIntro?.(item.id, finished.reason);
    await handOff(io, { personId: item.personId, counterpartEmail: "", rfcMessageId: null },
      `회사의 Harper 연결 요청을 회원 연결 요청으로 넘기다 멈췄어요. 회사의 연결 요청을 직접 이어 주세요 · ${finished.reason}`, { personId: item.personId });
    counts.handed_off += 1;
  }
  for (const notice of late() ? [] : (await io.unreachableNotices?.(limit)) ?? []) {
    if (late()) break;
    let reason = "회사에 알림을 보내지 못했어요";
    if (notice.tries < UNREACHABLE_NOTICE_TRIES && io.sendUnreachableNotice) {
      try {
        await io.sendUnreachableNotice(notice.id);
        counts.notices += 1;
        continue;
      } catch (error) {
        reason = errorText(error);
      }
      if (notice.tries + 1 < UNREACHABLE_NOTICE_TRIES) {
        counts.notice_retry += 1;
        continue;
      }
    }
    await io.giveUpUnreachableNotice?.(notice.id, reason);
    await handOff(io, { personId: notice.personId, counterpartEmail: "", rfcMessageId: null },
      `회사가 Harper에서 연결을 요청한 후보에게 연락할 수 없어 크레딧은 돌려줬지만, 회사 대화에 알리지 못했어요 (${UNREACHABLE_NOTICE_TRIES}번). 회사에 알려 주세요 · ${reason}`,
      { personId: notice.personId });
    counts.notice_handed_off += 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------------------------------------------
// The candidate joined Harper after a company's words or wish to talk reached them (Shaun 11/22 16:08)

/**
 * The joined mail: the company's greeting, the two fixed lines and its /org link (companyLandingLink). The company's name
 * is left out of the greeting when it would fail the fixed-copy check (a name that reads as a domain).
 */
function joinedMail(io: AshleyIO, args: { language: AshleyLanguage; companyName: string | null; companyMailId: string; now: Date; suppressed: boolean }) {
  const copy = ASHLEY_COPY[args.language];
  const link = { label: copy.companyLinkLabel, url: companyLandingLink(io.settings.origin, args.companyMailId) };
  const check = (body: string[]) => checkBeforeSend({
    draft: body.join("\n\n"), postingTexts: [], fixedCopy: true, suppressed: args.suppressed, windowOpen: io.settings.windowOpen(args.now), personAnswered: false,
  });
  const named = [copy.companyGreeting(args.companyName), ...copy.companyJoined];
  const namedCheck = check(named);
  if (namedCheck.status !== "fail" || !args.companyName || args.suppressed) return { body: named, link, check: namedCheck };
  const plain = [copy.companyGreeting(null), ...copy.companyJoined];
  return { body: plain, link, check: check(plain) };
}

export type JoinedOutcome = "sent" | "member" | "member_retry" | "later" | "not_sent" | "failed" | "handed_off";

/** The failed sends of a pair's joined mail since the join (ASHLEY_NOTE.joinedFailed lines naming its company mail). */
export function joinedFailures(events: readonly AgentEvent[], companyMailId: string, joinedAt: string | null | undefined): AgentEvent[] {
  const since = joinedAt ? Date.parse(joinedAt) : Number.NEGATIVE_INFINITY;
  return events.filter((event) => event.kind === "note" && Boolean(event.note?.startsWith(ASHLEY_NOTE.joinedFailed))
    && Boolean(event.note?.endsWith(` · ${companyMailId}`)) && Date.parse(event.at) >= since);
}

/**
 * The pairs whose candidate joined Harper: the sign-up hook records it (ashleyHandoff.server.ts noteJoinedRelays), and
 * the tick finds the rest (a member now, signed up on their own: RelayStore.noteMemberJoins). No person is needed
 * (Shaun 11/22 16:08). For each, one per company mail and candidate, inside the sending hours:
 * - a pair from a company's connection request on Harper: the company already asked to connect, so it goes on as
 *   Harper's connection request for a member (requestMemberIntro), which ends the pair's joined step (JOINED_MEMBER:
 *   no joined mail from any address; one that failed with an error is made again by finishIntroEnds). If it cannot
 *   (the member never comes into the company's Role), that request is closed and its credit given back, and the
 *   company gets the joined mail instead (it asks, and pays, on Harper itself);
 * - otherwise the company gets ONE mail in its thread (the company's mail the relay came from): "the candidate you
 *   asked about joined Harper; you can ask to be connected here" with its /org link, its own mail (16:15: not merged
 *   into another). This is its one sender: a company that answered after the join gets this mail too (companyMail).
 *   A company on Harper from that mail also gets the member in its Role's "연결을 요청할 후보" (placeMember).
 *   It waits for the next send day when Ashley already wrote to that address today or a company mail went to that
 *   company or address today, and while company mails are stopped (a spam complaint). A pair that can never get it (an
 *   opted-out address, no company mail of Ashley's) is ended (JOINED_NOT_SENT). A thread a person answered is theirs: they are told the candidate joined, once (a hand-off). The pair
 *   is claimed before the mail goes (RelayStore.claimJoined), the mail is recorded as sent (the address's mail of the
 *   day) with one idempotency key, so it goes at most once. A failed send is tried once more on a later send day, then
 *   a person is told (JOINED_TRIES); failures and waits take no place from newer pairs.
 */
export async function tellJoinedCompanies(io: AshleyIO, now: Date, limit: number, deadline?: number): Promise<Partial<Record<JoinedOutcome, number>>> {
  const counts: Partial<Record<JoinedOutcome, number>> = {};
  await io.relays.noteMemberJoins?.().catch((error) => console.error("[gtm-agent] member joins not noted", errorText(error)));
  const pairs = (await io.relays.joinedToTell?.(limit * WAITING_FETCH_FACTOR)) ?? [];
  let handled = 0;
  for (const pair of pairs) {
    if (handled >= limit || (deadline && Date.now() > deadline)) break;
    let outcome: JoinedOutcome;
    try {
      outcome = await tellJoinedCompany(io, pair, now);
    } catch (error) {
      console.error("[gtm-agent] joined mail failed", pair.companyEmail, pair.personId, errorText(error));
      outcome = "failed";
    }
    counts[outcome] = (counts[outcome] ?? 0) + 1;
    if (outcome === "sent" || outcome === "member" || outcome === "member_retry" || outcome === "handed_off") handled += 1;
  }
  return counts;
}

async function tellJoinedCompany(io: AshleyIO, pair: JoinedPair, now: Date): Promise<JoinedOutcome> {
  // The pair's joined step ends without a mail (all its addresses), so it is not listed again in front of newer pairs.
  const end = async (how: typeof JOINED_MEMBER | typeof JOINED_NOT_SENT) => {
    if (await io.relays.claimJoined?.(pair)) await io.relays.endJoined?.(pair, how);
  };
  const root = await io.readMail(pair.companyMailId);
  if (!root || root.audience !== "company") {
    console.warn("[gtm-agent] joined pair without its company mail: ended", pair.companyMailId, pair.personId);
    await end(JOINED_NOT_SENT);
    return "not_sent";
  }
  const companyName = root.postings[0]?.companyName?.trim() || null;
  const joinedAt = Date.parse(pair.joinedNotedAt ?? pair.createdAt);
  if (pair.introRequestId && io.requestMemberIntro) {
    const handed = await io.requestMemberIntro({ introRequestId: pair.introRequestId, companyMailId: root.id, personId: pair.personId });
    // Harper's member request is the company's word (made, or made again by finishIntroEnds): no joined mail, from any
    // address the company wrote from.
    if (handed.state === "requested" || handed.state === "retry") {
      await end(JOINED_MEMBER);
      if (handed.state === "retry") return "member_retry";
      await io.notePerson(pair.personId, `${ASHLEY_NOTE.memberIntro}${companyName || "회사"}`);
      return "member";
    }
    if (handed.state === "waiting" && now.getTime() - joinedAt < MEMBER_INTRO_WAIT_MS) return "later";
    // No member request can be made (not placed in the Role in time, or not at all): the joined mail instead.
  }
  if (!io.send || !io.settings.replyAgentEnabled || !io.settings.windowOpen(now)) return "later";
  const address = root.toEmail.trim().toLowerCase();
  const who = `${companyName ?? ""} <${address}>`.trim();
  if (await io.isSuppressed(address)) {
    await end(JOINED_NOT_SENT);
    return "not_sent";
  }
  // Company mails stopped after a spam complaint: it waits (they may go again).
  if (await io.companyMailsStopped?.()) return "later";
  const person = await io.readPerson(pair.personId);
  const failures = joinedFailures(person?.events ?? [], root.id, pair.joinedNotedAt);
  // One more try on a later send day after a failed one.
  if (failures.length && kstDayWindow(new Date(failures[failures.length - 1].at)).start === kstDayWindow(now).start) return "later";
  const thread = { rfcMessageId: pair.thread?.rfcMessageId ?? root.rfcMessageId };
  const handOver = async (reason: string) => {
    if (!(await io.relays.claimJoined?.(pair))) return "not_sent" as const;
    await io.relays.endJoined?.(pair, JOINED_HANDED_OFF);
    await handOff(io, { personId: pair.personId, counterpartEmail: address, rfcMessageId: thread.rfcMessageId },
      `후보가 Harper에 가입했어요 · ${reason}`, { root, who, personId: pair.personId });
    return "handed_off" as const;
  };
  // A person answered the company's thread: it is theirs now; they are told the candidate joined (once).
  if (await io.store.personAnswered(root.id, pair.createdAt)) {
    return handOver("사람이 이 회사 스레드에 답해서 Ashley는 가입 소식 메일을 보내지 않았어요. 회사에 알려 주세요");
  }
  if (await mailedToday(io, address, now) || await io.companyMailedToday?.({ companyName: companyName ?? "", toEmail: address }, now)) return "later";
  const language: AshleyLanguage = root.language ?? languageOf(pair.thread?.subject, root.subject);
  const joined = joinedMail(io, { language, companyName, companyMailId: root.id, now, suppressed: false });
  if (joined.check.status === "wait") return "later";
  if (joined.check.status === "fail") return handOver(`가입 소식 메일이 점검을 통과하지 못했어요 · ${joined.check.reasons.join(" · ")}`);
  // The pair's one joined step, claimed before anything goes (a company that wrote from two addresses is one pair).
  if (!(await io.relays.claimJoined?.(pair) ?? true)) return "not_sent";
  const parts: MailParts = {
    root, language, body: joined.body.join("\n\n"), link: joined.link,
    subject: replySubject(pair.thread?.subject ?? root.subject, root.subject),
    rfcMessageId: thread.rfcMessageId, references: pair.thread?.references ?? null, quote: null,
  };
  try {
    // The joined mail instead of a member request: the company's request on Harper is closed first, its credit back.
    if (pair.introRequestId) await io.closeIntroForJoinedLink?.(pair.introRequestId);
  } catch (error) {
    await io.relays.releaseJoined?.(pair);
    throw error;
  }
  await io.placeMember?.({ companyMailId: root.id, personId: pair.personId }).catch(() => "none");
  let sent: Awaited<ReturnType<typeof sendOnce>>;
  try {
    sent = await sendOnce(io, outgoing(io, parts, `gtm-agent-company-joined:${root.id}:${pair.personId}`));
  } catch (error) {
    await io.notePerson(pair.personId, `${ASHLEY_NOTE.joinedFailed}${companyName || "회사"} · ${root.id}`);
    if (failures.length + 1 >= JOINED_TRIES) {
      await io.relays.endJoined?.(pair, JOINED_GAVE_UP);
      await handOff(io, { personId: pair.personId, counterpartEmail: address, rfcMessageId: thread.rfcMessageId },
        `후보가 Harper에 가입했는데 회사에 보낼 가입 소식 메일이 ${JOINED_TRIES}번 실패했어요. 회사에 알려 주세요 · ${errorText(error)}`,
        { root, who, personId: pair.personId, draft: parts.body, link: parts.link });
    } else {
      await io.relays.releaseJoined?.(pair);
    }
    return "failed";
  }
  await io.relays.endJoined?.(pair, sent.providerMessageId ?? JOINED_SENT);
  await recordSent(io, parts, { email: address, kind: "company", personId: null, rootMailId: root.id }, sent);
  await io.notePerson(pair.personId, `${ASHLEY_NOTE.companyJoined}${companyName || "회사"}`);
  await io.slack(sentReplySlackText({ who, text: parts.body, link: parts.link }), pair.personId).catch(() => undefined);
  return "sent";
}

/**
 * One inbound mail, whoever it is from (earlier: the same address's other undecided mails, oldest first, answered with
 * it; the caller closes them once this one is decided).
 */
export async function processAshleyMessage(
  io: AshleyIO, message: ConversationMessage, now: Date, earlier: readonly ConversationMessage[] = [],
): Promise<MessageOutcome> {
  if (message.direction !== "inbound" || message.author !== "counterpart" || message.decision) return "skipped";
  return message.counterpartKind === "company" ? companyMail(io, message, now, earlier) : candidateMail(io, message, now, earlier);
}

const addressOf = (message: Pick<ConversationMessage, "counterpartEmail">) => message.counterpartEmail.trim().toLowerCase();

/** Whether this mail has a decision in the store now (read again after a failure). */
async function decidedNow(io: AshleyIO, message: ConversationMessage): Promise<boolean> {
  const open = await io.store.listUndecidedInbound(UNDECIDED_PER_ADDRESS, { counterpartEmail: addressOf(message) });
  return !open.some((item) => item.id === message.id);
}

/**
 * Every undecided mail of this message's address, oldest first (never another address's: histories are never mixed).
 * The newest is the one answered; the reply reads them all.
 */
async function undecidedMailsOf(io: AshleyIO, message: ConversationMessage, batch: readonly ConversationMessage[]): Promise<ConversationMessage[]> {
  const address = addressOf(message);
  const found = await io.store.listUndecidedInbound(UNDECIDED_PER_ADDRESS, { counterpartEmail: address });
  const byId = new Map([...batch, ...found].map((item) => [item.id, item]));
  byId.set(message.id, message);
  return [...byId.values()]
    .filter((item) => addressOf(item) === address && item.direction === "inbound" && item.author === "counterpart" && !item.decision
      && item.counterpartKind === message.counterpartKind)
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || a.createdAt.localeCompare(b.createdAt));
}

// ---------------------------------------------------------------------------------------------------------------
// A tick

export type AshleyTick = {
  ran: boolean;
  reason?: string;
  /** The send lease Ashley took was never given back by the last sending call (killed): the send tick notes it. */
  sendLeaseKilled?: boolean;
  /** Replies queued in an earlier tick, sent (or held) now. */
  flushed?: Partial<Record<SendOutcome, number>>;
  /** Companies' connection requests on Ashley's 외부 후보 cards: told, handed to Harper's member request, given back, or to a person. */
  companyIntros?: Partial<Record<IntroOutcome, number>>;
  /** Candidates who joined Harper after a company's words reached them: the company told (or its request handed on). */
  joined?: Partial<Record<JoinedOutcome, number>>;
  /** Companies' requests a tick left unfinished (finishIntroEnds), when there were any. */
  introEnds?: Awaited<ReturnType<typeof finishIntroEnds>>;
  /** Hand-offs still unanswered after a day: Slack reminded once each (remindHandoffs). */
  handoffsReminded?: number;
  /** The notices of asks a company did not answer (tellAskFollowups). */
  askFollowups?: Partial<Record<AskNoticeOutcome, number>>;
  /** reply_soon: a candidate's mail inside its few minutes; reply_daytime: a late one waiting for their daytime. */
  outcomes: Partial<Record<MessageOutcome | "error" | "reply_soon" | "reply_daytime", number>>;
  errors: string[];
};

/** Where a candidate is, for when to answer them (agent/replyTiming.ts): their person's place and mail language. */
async function replyZone(io: AshleyIO, message: ConversationMessage): Promise<SendZone> {
  const person = message.personId ? await io.readPerson(message.personId).catch(() => null) : null;
  return sendZoneOf({ location: person?.location ?? null, language: person?.language ?? null });
}

/**
 * Off on /ops: nothing. A candidate's mail is answered when agent/replyTiming.ts says (a few minutes after it, at any
 * hour while fresh, else in their daytime; Shaun 12/9); everything else only inside Korea's sending hours (outside them
 * it waits for the next open tick, design 4장): first the replies queued in an earlier tick, then the undecided inbound
 * mails, oldest first, one at a time. A model or provider failure on one mail leaves it
 * undecided (tried again next tick) and the tick goes on; the day's cost cap ends the tick.
 */
/** How long a handed-off mail may wait for a person before Slack is reminded once, and how far back that looks. */
export const HANDOFF_REMIND_AFTER_MS = 24 * 60 * 60_000;
export const HANDOFF_REMIND_WITHIN_MS = 7 * 24 * 60 * 60_000;

/**
 * Hand-offs still unanswered after HANDOFF_REMIND_AFTER_MS: Slack is reminded once each (12/1: 4 of the 6 candidate
 * mails handed to a person since 11/18 never got an answer, "어떻게 저를 찾았나요?", "건너편에 사람이 있나요?" among
 * them). A team member's answer from the mailbox, or any later mail of ours to the address, ends it.
 */
export async function remindHandoffs(io: AshleyIO, now: Date, limit: number): Promise<number> {
  if (!io.store.unansweredHandoffs) return 0;
  const due = await io.store.unansweredHandoffs({
    from: new Date(now.getTime() - HANDOFF_REMIND_WITHIN_MS), to: new Date(now.getTime() - HANDOFF_REMIND_AFTER_MS),
  }, limit);
  let reminded = 0;
  for (const message of due) {
    if (!message.personId) continue;
    const person = await io.readPerson(message.personId);
    const marker = `${ASHLEY_NOTE.reminded}${message.id}`;
    if (!person || person.events.some((event) => event.kind === "note" && event.note === marker)) continue;
    const root = message.rootMailId ? await io.readMail(message.rootMailId) : null;
    if (root && await io.store.personAnswered(root.id, message.decidedAt)) continue;
    await handOff(io, message, `하루 넘게 답이 없어요 · ${message.decisionReason ?? "사람에게 넘김"}`, { root, who: whoOf(person, message.counterpartEmail), personId: person.id });
    await io.notePerson(person.id, marker);
    reminded += 1;
  }
  return reminded;
}

export async function processAshleyReplies(io: AshleyIO, opts: { limit: number; now: Date; deadline?: number }): Promise<AshleyTick> {
  const tick: AshleyTick = { ran: true, outcomes: {}, errors: [] };
  // Off on /ops: no mail is decided (they stay undecided; switched on, the backlog is decided and answered), and the
  // companies' connection requests and joined mails wait too (Shaun 11/22: they wait, no hand-off).
  if (!io.settings.replyAgentEnabled) return { ...tick, ran: false, reason: "reply_agent_off" };
  // Korea's sending hours hold everything but a candidate's own mail (Shaun 12/9: answered while it is fresh, at any
  // hour, agent/replyTiming.ts): the queued replies, the companies' requests and mails, the hand-off reminders.
  const windowOpen = io.settings.windowOpen(opts.now);
  if (windowOpen) {
    try {
      tick.flushed = await flushQueuedReplies(io, opts.limit, opts.now);
    } catch (error) {
      tick.errors.push(`queued: ${errorText(error)}`);
    }
    try {
      const ends = await finishIntroEnds(io, opts.limit, opts.deadline);
      if (Object.values(ends).some(Boolean)) tick.introEnds = ends;
    } catch (error) {
      tick.errors.push(`intro ends: ${errorText(error)}`);
    }
    try {
      const told = await tellCompanyIntroAsks(io, opts.now, opts.limit, opts.deadline);
      if (Object.keys(told).length) tick.companyIntros = told;
    } catch (error) {
      tick.errors.push(`company intros: ${errorText(error)}`);
    }
    try {
      const joined = await tellJoinedCompanies(io, opts.now, opts.limit, opts.deadline);
      if (Object.keys(joined).length) tick.joined = joined;
    } catch (error) {
      tick.errors.push(`joined: ${errorText(error)}`);
    }
    try {
      const reminded = await remindHandoffs(io, opts.now, opts.limit);
      if (reminded) tick.handoffsReminded = reminded;
    } catch (error) {
      tick.errors.push(`hand-off reminders: ${errorText(error)}`);
    }
  }
  // Mails still waiting (for their company mail, or for the next send day) need no model call of Ashley's and do not
  // take the tick's places: up to `limit` other addresses are handled after them (review 11/21: five waits blocked the
  // queue for 2 hours). A mail waiting for its company mail tries that mail again (sendCompanyAsks: mostly reads; the
  // member search and the line writer only for a mail that can go now), within the tick's deadline.
  // One row per address (its other mails are read with it), and not the addresses Ashley already wrote to as much as
  // she may today (a company's after one mail, a candidate's after CANDIDATE_REPLIES_A_DAY): they wait for the next send
  // day and must not fill the fetch (review 11/22: 50 mails of one address hid the rest). A candidate's mail that came
  // in the last hour goes first (freshMailsFirst, incident #175).
  const messages = await io.store.listUndecidedInbound(opts.limit * WAITING_FETCH_FACTOR, {
    firstPerAddress: true, notMailedOn: opts.now, candidateMailsADay: CANDIDATE_REPLIES_A_DAY,
  });
  const seen = new Set<string>();
  let handled = 0;
  for (const message of freshMailsFirst(messages, opts.now)) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    if (handled >= opts.limit) break;
    // One address once a tick: all its undecided mails are answered together, in one reply that reads them all (the
    // newest is the one it answers), so no question and no "stop" in an earlier one is passed over.
    const address = addressOf(message);
    if (seen.has(address)) continue;
    seen.add(address);
    // A company's mail waits for Korea's sending hours, as before.
    if (message.counterpartKind !== "candidate" && !windowOpen) continue;
    let outcome: MessageOutcome | "error";
    let mails: ConversationMessage[] = [];
    try {
      mails = await undecidedMailsOf(io, message, messages);
      const newest = mails[mails.length - 1];
      let messageIo = io;
      if (newest.counterpartKind === "candidate") {
        // Their newest mail sets the time (agent/replyTiming.ts): a few minutes after it, at any hour while it is fresh,
        // else in their daytime. Not yet: nothing is read or decided (no model call), and it takes no place.
        const timing = candidateReplyTiming({ messageId: newest.id, occurredAt: newest.occurredAt, now: opts.now, zone: await replyZone(io, newest) });
        if (!timing.due) {
          const key = timing.reason === "delay" ? "reply_soon" : "reply_daytime";
          tick.outcomes[key] = (tick.outcomes[key] ?? 0) + 1;
          continue;
        }
        // Inside its time the reply is not held for Korea's hours (its checks read the window as open).
        if (!windowOpen) messageIo = { ...io, settings: { ...io.settings, windowOpen: () => true } };
      }
      outcome = await processAshleyMessage(messageIo, newest, opts.now, mails.slice(0, -1));
    } catch (error) {
      outcome = "error";
      tick.errors.push(`${message.id}: ${errorText(error)}`);
    }
    // The newest was decided: the others are closed with it (their signals stay: an agreement in one still counts
    // for the company mail). Also when a write after the decision failed (the reply may have gone): left open, they
    // would be answered again on their own, without the newest mail.
    try {
      if (mails.length > 1 && (!LEFT_OPEN.has(outcome) || (outcome === "error" && await decidedNow(io, mails[mails.length - 1])))) {
        for (const earlier of mails.slice(0, -1)) await io.store.recordDecision(earlier.id, "no_reply", SUPERSEDED_REASON, earlier.signals ?? []);
      }
    } catch (error) {
      tick.errors.push(`${message.id} (closing the earlier mails): ${errorText(error)}`);
    }
    // An account holder's mails (and Ashley's answer) into their Harper chat, once the mail is decided (Shaun 11/25).
    // (A mail left open is copied with the next decision of that address.)
    if (message.counterpartKind === "candidate" && !LEFT_OPEN.has(outcome)) await copyToHarper(io, message.counterpartEmail);
    tick.outcomes[outcome] = (tick.outcomes[outcome] ?? 0) + 1;
    if (outcome !== "waiting_company" && outcome !== "deferred") handled += 1;
    if (outcome === "budget") return { ...tick, reason: "cost_cap" };
  }
  // Asks a company did not answer (askFollowup.ts): each half hour, after the replies (a reply that says it goes first),
  // in each candidate's own weekday daytime, within the tick's time.
  if (io.askFollowups?.enabled && askFollowupTick(opts.now) && (!opts.deadline || opts.deadline - Date.now() > ASK_NOTICE_MIN_LEFT_MS)) {
    try {
      const told = await tellAskFollowups(io, opts.now, ASK_NOTICES_PER_TICK, opts.deadline);
      if (Object.keys(told).length) tick.askFollowups = told;
    } catch (error) {
      tick.errors.push(`ask follow-ups: ${errorText(error)}`);
    }
  }
  return tick;
}

// ---------------------------------------------------------------------------------------------------------------
// Asks a company did not answer (askFollowup.ts, Shaun 12/10)

/**
 * What became of a follow-up notice: sent; later (not their weekday daytime, Ashley already wrote to them today, the
 * agent off: a later tick takes it); taken (claimed by another tick); covered (an Ashley mail since the nudge said it);
 * skipped (nobody to tell, or a person has the conversation); held (a check failed: a person takes it); failed (the send
 * failed: once more on a later tick, then a person).
 */
export type AskNoticeOutcome = "sent" | "later" | "taken" | "covered" | "skipped" | "held" | "failed";

/** Why a notice does not go, in words (timeline and Slack). */
const ASK_SKIP_LABEL: Record<string, string> = {
  stopped: "후보가 연락 받지 않기 목록에 있거나 메일이 반송됐어요",
  withdrawn: "후보가 Harper를 떠났어요",
  test: "테스트 후보예요",
  no_person: "후보를 찾지 못했어요",
  no_mail: "후보의 첫 메일을 찾지 못했어요",
  person: "사람이 후보와 이야기하고 있어요",
};

/**
 * The notices due now (askFollowup.ts planAskFollowups): first the steps that end without a mail (an Ashley mail since
 * the nudge already said it, the candidate opted out or left Harper …), then one mail per candidate and step, at most
 * `limit` that go, within the deadline. A notice that waits (their hours, their mail of the day) takes no place.
 */
export async function tellAskFollowups(io: AshleyIO, now: Date, limit: number, deadline?: number): Promise<Partial<Record<AskNoticeOutcome, number>>> {
  const counts: Partial<Record<AskNoticeOutcome, number>> = {};
  const follow = io.askFollowups;
  if (!follow?.enabled) return counts;
  const plan = await follow.plan(now);
  for (const end of plan.ends) {
    await follow.end([end.key], { how: end.how, why: end.why });
    const outcome: AskNoticeOutcome = end.how === "reply" ? "covered" : "skipped";
    counts[outcome] = (counts[outcome] ?? 0) + 1;
    if (end.why === "stopped" || end.why === "withdrawn") {
      await io.notePerson(end.key.personId, `${ASHLEY_NOTE.askNoticeSkipped}${ASK_SKIP_LABEL[end.why]}`).catch(() => undefined);
    }
  }
  let handled = 0;
  for (const notice of plan.notices) {
    if (handled >= limit || (deadline && Date.now() > deadline)) break;
    let outcome: AskNoticeOutcome;
    try {
      outcome = await tellAskFollowup(io, follow, notice, now);
    } catch (error) {
      outcome = "failed";
      console.error("[gtm-agent] ask follow-up notice", notice.personId, errorText(error));
    }
    counts[outcome] = (counts[outcome] ?? 0) + 1;
    if (outcome !== "later") handled += 1;
  }
  return counts;
}

/**
 * One notice (askFollowup.ts): to the candidate's own first-mail address, in their latest thread, in fixed words
 * (ashleyMail.ts askFollowupBody: "told" or "closed", never a promise that the company answers), with the sign-up link
 * (or, for a Harper account holder, the Harper line and their conversation copied in). It goes only in their weekday
 * daytime (sendZones.ts askNoticeWindow) and as the one Ashley mail she starts for that address that day; it is claimed
 * on the thread's first mail before the provider call and sent under the claim's key, so it goes once.
 */
async function tellAskFollowup(io: AshleyIO, follow: AskFollowupIo, notice: AskNotice, now: Date): Promise<AskNoticeOutcome> {
  const person = await io.readPerson(notice.personId);
  const companies = [...new Set(notice.items.map((item) => item.companyName.trim()).filter(Boolean))].join(", ") || "회사";
  const skip = async (why: string) => {
    await follow.end(notice.keys, { how: "skipped", why });
    if (person) await io.notePerson(person.id, `${ASHLEY_NOTE.askNoticeSkipped}${companies} · ${ASK_SKIP_LABEL[why] ?? why}`);
    return "skipped" as const;
  };
  if (!person) return skip("no_person");
  if (person.isTest) return skip("test");
  if (await unreachableBy(io, person)) return skip("stopped");
  const candidateRoot = person.mailId ? await io.readMail(person.mailId) : null;
  if (!candidateRoot) return skip("no_mail");
  const who = whoOf(person, person.email ?? "");
  // A person on the team wrote to them since the ask: the conversation is theirs (Slack hears it, once).
  if (await io.store.personAnswered(candidateRoot.id, notice.since)) {
    await io.slack(noteSlackText(who, `사람이 후보와 이야기하고 있어 '회사 답 없음' 알림을 보내지 않았어요 · ${companies}`), person.id).catch(() => undefined);
    return skip("person");
  }
  // Their weekday daytime (abroad: where they are), and the one mail Ashley starts for an address a day (Shaun 11/22;
  // not CANDIDATE_REPLIES_A_DAY, which is for replies to their own mails).
  if (!io.settings.replyAgentEnabled || !io.send) return "later";
  if (!follow.windowOpen(sendZoneOf({ location: person.location ?? null, language: person.language ?? null }), now)) return "later";
  if (await mailedToday(io, candidateRoot.toEmail, now)) return "later";
  // A claim a tick left behind: an Ashley mail recorded since may be its mail. Then it is done, not sent again.
  if (notice.claimId && notice.claimedAt && await follow.mailedSince(candidateRoot.toEmail, notice.claimedAt)) {
    await follow.end(notice.keys, { how: "mail", why: "claim_recovered", claimId: notice.claimId });
    return "sent";
  }
  const latest = await io.latestInbound(person.id);
  const language: AshleyLanguage = person.language ?? languageOf(latest ? mailText(latest) : "");
  const member = Boolean(await io.harperAccount?.(candidateRoot.toEmail));
  const body = askFollowupBody({ language, step: notice.step, name: person.name, items: notice.items, member });
  const link = member ? null : {
    label: signupLinkLabel(language, "onboarding"),
    url: ashleySignupLink({ origin: io.settings.origin, rootMailId: candidateRoot.id, next: "onboarding" }),
  };
  const thread = { personId: person.id, counterpartEmail: candidateRoot.toEmail, rfcMessageId: latest?.rfcMessageId ?? null };
  // The company names are named in it, so a name like "Acme.ai" is not read as a link.
  const check = checkBeforeSend({
    draft: body, postingTexts: notice.items.map((item) => item.companyName), fixedCopy: true, suppressed: false, windowOpen: true,
    personAnswered: false,
  });
  if (check.status === "fail") {
    await follow.end(notice.keys, { how: "skipped", why: "held" });
    await handOff(io, thread, `회사 답 없음 알림이 보내기 전 확인을 통과하지 못했어요 · ${check.reasons.join(" · ")}`, {
      draft: body, link, root: candidateRoot, who, personId: person.id,
    });
    return "held";
  }
  const claimId = notice.claimId ?? follow.newClaimId();
  if (!(await follow.claim(notice.keys, claimId))) return "taken";
  const parts: MailParts = {
    root: candidateRoot, language, body, link, subject: replySubject(latest?.subject ?? candidateRoot.subject, candidateRoot.subject),
    rfcMessageId: latest?.rfcMessageId ?? candidateRoot.rfcMessageId, references: latest?.references ?? null, quote: null,
  };
  // An account holder's mail goes with the Harper line; what is recorded is the notice itself (as deliver keeps it).
  const mail: MailParts = member ? { ...parts, ...withHarperLine(parts, io.settings.origin) } : parts;
  let sent: Awaited<ReturnType<typeof sendOnce>>;
  try {
    sent = await sendOnce(io, outgoing(io, mail, `gtm-agent-ask-followup:${claimId}`));
  } catch (error) {
    await follow.release(notice.keys, claimId, errorText(error));
    if (notice.tries + 1 >= ASK_NOTICE_TRIES) {
      await handOff(io, thread, `${CODE_REASON.sendFailed} · 회사 답 없음 알림을 ${ASK_NOTICE_TRIES}번 보내지 못했어요 · ${errorText(error)}`, {
        draft: body, link, root: candidateRoot, who, personId: person.id,
      });
    }
    return "failed";
  }
  await recordSent(io, parts, { email: candidateRoot.toEmail, kind: "candidate", personId: person.id, rootMailId: candidateRoot.id }, sent);
  await follow.end(notice.keys, { how: "mail", providerId: sent.providerMessageId, claimId });
  await io.notePerson(person.id, `${notice.step === "told" ? ASHLEY_NOTE.askFollowedUp : ASHLEY_NOTE.askEnded}${companies}`);
  await io.slack(sentReplySlackText({ who, text: mail.body, link: mail.link }), person.id, { kind: "sent" }).catch(() => undefined);
  if (member) await copyToHarper(io, candidateRoot.toEmail);
  return "sent";
}

/**
 * The tick's order (incident #175, Shaun 12/11): the candidates whose mail came in the last REPLY_FRESH_MS (an hour: the
 * mails she answers at any hour) first, then the rest, each oldest first as fetched. Before, the oldest went first, and
 * those are mostly mails waiting for their company mail, which each tick tries again (sendHeldAsks) within the Ashley
 * step's time: on 12/11 between 0:00 and 8:00 KST four of eight candidate mails were answered 35 to 56 minutes after
 * they came while three such mails waited (the likely cause; a tick leaves no record of how far it got).
 * An address's row is its oldest undecided mail (listUndecidedInbound, firstPerAddress), so an address with an older
 * mail still open keeps its place for a new mail.
 */
export function freshMailsFirst<T extends Pick<ConversationMessage, "occurredAt" | "counterpartKind">>(messages: readonly T[], now: Date): T[] {
  const since = now.getTime() - REPLY_FRESH_MS;
  const fresh = (message: T) => message.counterpartKind === "candidate" && Date.parse(message.occurredAt) >= since;
  return [...messages.filter(fresh), ...messages.filter((message) => !fresh(message))];
}

/** How many undecided mails a tick reads per place, so waiting ones do not crowd out the rest. */
const WAITING_FETCH_FACTOR = 10;
/** One address's undecided mails read at most (answered together). */
const UNDECIDED_PER_ADDRESS = 20;
