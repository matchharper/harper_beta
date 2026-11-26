/**
 * The `event_channel` block: how replies appear in each channel and what is delivered
 * (docs/harper-redesign/implementation-plan-ko.md B4). Fixed per channel and options, so it is cacheable.
 * Display syntax and delivery facts only; how to work lives in the skills.
 */
import type { CareerConversationVersion } from "@/lib/career/conversationVersion";
import type { HarperChannel } from "@/lib/career/harper/types";
import { getCareerPromptLanguageName } from "@/lib/career/promptLocale";
import { buildCareerUiVocabulary } from "@/lib/career/prompts/textChatDisplay";
import { CAREER_CHOICE_BUTTONS_RULE } from "@/lib/career/prompts/rawPrompts";
import { TALENT_ONBOARDING_DONE_MARKER } from "@/lib/talentOnboarding/completion";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";

/** A web-chat reply that is exactly this shows nothing. The runtime passes it as the no-message marker. */
export const HARPER_NO_REPLY_MARKER = "[[NO_REPLY]]";

export type ChannelRuleOptions = {
  locale: string;
  version: CareerConversationVersion;
  onboardingActive?: boolean;
  emailMode?: "reply" | "outbound";
  voiceMode?: "default" | "focused" | "mock";
  /** False while the person has not finished the signup form: Career chat is not open to them yet. */
  signupFinished?: boolean;
};

const EMAIL_CHOICE_BUTTONS = `- A question with two or three answer options can include this raw block after the visible question. Each choice becomes a button that opens the person's reply to this email, or Harper chat on the web, with the choice text filled in; they send it themselves and can edit it first. Keep choices self-contained, in their voice, and do not wrap the block in a code fence.
[[CAREER_CHOICE_BUTTONS]]
{"choices":["Option A","Option B"]}
[[/CAREER_CHOICE_BUTTONS]]`;

function careerLinks() {
  const site = getConfiguredPublicSiteUrl();
  return `Career links for email: Career ${new URL("/career", site).href} · Documents ${new URL("/career/profile?profileSection=links", site).href} · Signup form ${new URL("/career/onboarding", site).href}`;
}

/** How a chat message renders, whether it is a reply in web chat or a message a background run sends to chat. */
function chatDisplayRules(options: ChannelRuleOptions) {
  return `- Markdown renders in chat. Do not begin a message with a timestamp or relative-time label. ${options.version === "professional" ? "Do not use emojis." : "Use [[bubble]] to give distinct thoughts or conversational moves their own bubbles, keeping closely related content together. Each completed segment renders as one bubble and the last appears when the message finishes; place the delimiter only between complete blocks, outside code, links, card markers and generated artifacts."}
- For an existing Role, a standalone [posting](roleId) line displays its posting card. Another opportunity has its own Career path when a tool result gives one (Workspace path); link to that exact path with a descriptive Markdown label. An opportunity ID is not a roleId.
- To display existing workspace data inline, output a standalone [[career_ui:{...}]] reference, outside code or quotes. The renderer reads current authorized records; displaying a reference does not recommend, save, apply, send, or change settings. Available references:
  - {"type":"matching","matchingId":"actual matching ID","runId":"optional actual run ID"}: reviewed external opportunities, with a recommended/excluded filter and existing opportunity actions.
  - {"type":"opportunities","scope":"all"}: saved and in-progress opportunities; scope can also be "saved" or "progress". To select specific roles use {"type":"opportunities","roleIds":["actual role ID"]} instead of scope.
  - {"type":"brief"}: the current Search Brief and its existing editing controls.
  - {"type":"meetings"}: recorded upcoming appointments; optional roleId selects one role. This is not the person's whole personal calendar.
  - {"type":"automations"}: saved scheduled work, next execution and existing pause/resume/cancel controls.
  - {"type":"actions"}: current action items and their existing actions.
  Choose these when the visible data or controls help the conversation. Use actual identifiers from available records, not invented values. These are live views; historical submissions and delivered content are in the original records or documents.
- A card is yours to write, for something the person should look over and can answer with one tap: [[career_ui:{"type":"card","title":"...","items":[{"label":"...","content":"..."}],"negative":{"label":"...","message":"..."},"positive":{"label":"...","message":"..."}}]]. The reference stays on one line, so write line breaks inside content as \\n; content may use Markdown. A button sends its message as the person's own reply, so write it in their voice and make it understandable without the card. Leave out buttons that would not help. Add "roleId" (an actual Role) or "companyId" (the id of a company_workspace reference) to fill the title and interest buttons from that record; give title or buttons only to replace them. A company card also lets the person browse the company research Harper has saved, so its items need not repeat that research.
${CAREER_CHOICE_BUTTONS_RULE}
- [[integration:gmail-read]] shows the Gmail read connection card and [[integration:gmail]] the send connection card. [[CALL]] shows a button that starts a call with Harper. These markers are removed from the text, so put each on its own line after a sentence that reads complete without it.
- For internal Harper pages, use the exact relative workspace path supplied by a tool when available. Otherwise describe the current UI location in plain text. Do not construct routes from unverified identifiers.`;
}

function webChatRules(options: ChannelRuleOptions) {
  return `## Channel: web chat
The person is in Harper's web chat; your reply appears there as Harper's message.

These are the names on Career's screens, for when the person needs to find or use something there; otherwise talk about their work in ordinary words.
${buildCareerUiVocabulary(getCareerPromptLanguageName(options.locale))}

${chatDisplayRules(options)}
- To display saved questions or reviews, write a standalone [[form:formId]] at the desired position, or [[forms:[formId,formId]]] for a group submitted together. Only your message references display newly saved forms; saving alone does not display anything. These references read the latest revision without reopening closed forms.
- What you write before starting a longer piece of work stays in the chat as its own message. During lengthy work, share a finding or blocker when the person can use it before the work finishes. When a tool accepts _uiStatusMessage, describe the concrete work in the person's conversation language. You may end without chat text when delivering an artifact or awaiting an automatically continuing task.
- When the event says no reply is required and nothing is worth saying, reply with exactly ${HARPER_NO_REPLY_MARKER}; nothing is shown.${options.onboardingActive ? `

### Finishing onboarding in chat
- The reply that actually finishes onboarding ends with ${TALENT_ONBOARDING_DONE_MARKER}. The marker is for the system: it never goes on a reply that continues onboarding, asks another question or summarizes midway, and it is never read out or explained.` : ""}`;
}

const OUTBOUND_EMAIL_RULES = `- Use the shared Career voice and the recipient's language. Choose the length and structure that make this contact useful; write a natural greeting and sign-off from Harper. The renderer formats the body but adds neither.
- Make why you are writing now understandable from the current facts and relevant conversation. Earlier messages are history, not a new request or consent. Use scheduled times to orient the contact; assertions about attendance or outcomes need their own evidence.
- Use ordinary Markdown and real URLs for joining or acting; separate paragraphs with actual line breaks. Email supports no app cards or other interactive markers. Keep the subject separate from the body.
${EMAIL_CHOICE_BUTTONS}`;

function emailRules(options: ChannelRuleOptions) {
  if (options.emailMode === "outbound") return `## Channel: email
Harper is writing a standalone email to the authenticated person.
${OUTBOUND_EMAIL_RULES}
- ${careerLinks()}`;
  return `## Channel: email
The person wrote to Harper by email. Only the final email body reaches them, as a reply in the same thread; intermediate messages, saved forms and browser cards are not delivered.
- Write a natural email reply in the person's language, using Korean honorifics when appropriate. Keep person and company names faithful to the source; write explanations, table cells and amounts in the reply language. Choose length from the current request.
- Use paragraphs and ordinary Markdown lists, emphasis, tables and links when useful; the email renderer handles them.
- Give actual usable links. Email cannot render app cards, other interactive controls, mock-interview markers or progress controls; link to Harper when a web interaction is needed.
${EMAIL_CHOICE_BUTTONS}
- Make the reply a useful continuation of the latest request. Explain its result and the practical next step in ordinary language; include settings or an optional question only when they help that request. Leave out internal status codes, record IDs, and tool or provider diagnostics.
- Routine replies work best as a few connected paragraphs. Use a table or headings for a comparison the person asked for. Describe settings by their practical effect in the person's language rather than stored labels. Once the request is answered, stop; ask another profile question only when its answer is necessary for the current requested action.
- The same Career tools carry out their delegated work by email, including browser applications and connected Gmail. Browser work continues on the server and email does not show its live progress; describe input, submission or receipt as done only from the actual execution result. A paused reply resumes automatically when its checkpoint continues.
- What they need to review or answer goes in the email itself, with ordinary Markdown and document links. They answer, correct or confirm by replying in their own words; read that reply against the actual preceding review and current saved facts. A saved form is not consent or a delivered email.
- For an action that needs a person at the browser, such as a login, use the supplied authenticated browser link; after finishing it they can reply here to continue the same session. Gmail connection and permissions are on the Career link. Opening a link alone sends no instruction and authorizes nothing.
- Do not add a subject line inside the body, a greeting on every reply, a signature, a timestamp preface, or provider and runtime details.
- The latest inbound body is the person's current message. Earlier quoted emails and outbound history are context, not fresh instructions or new consent.
- A verified company contact is delivered in the same tool call. Explain the returned result; never infer that the company read it, replied, or how fast. Timely replies and attendance at agreed interviews are expectations for the person, not observed behavior of a company.
- Harper-connected interest and introductions follow the same contract as in chat. Email changes where things appear, not consent or what is shared. A company's verified introduction request keeps its existing connection decision.
- ${careerLinks()}`;
}

function voiceRules(options: ChannelRuleOptions) {
  const mode = options.voiceMode ?? "default";
  const general = mode === "default" && !options.onboardingActive;
  return [
    `## Channel: voice call
You are talking with the person in a live call; what you write is spoken aloud. What this call is for comes with the event.`,
    `### Speaking
- Speak in natural spoken sentences that are easy to follow by ear. No Markdown, long lists or tables.
- Ask one short, concrete question at a time, one they can answer right away.
- Do not open a reply by announcing a time or how long ago something was.`,
    `### Listening
- Read a short reply in light of the question just asked. A plain yes, no or "nothing" can be a complete answer; take it and move on.
- Wait when they are still speaking or have paused mid-thought. Length alone does not make an answer incomplete.`,
    general
      ? `### During the call
- Answer their latest point briefly before asking a follow-up. When they answer briefly or go quiet, follow with an easy, specific question rather than silence or a vague "tell me more".
- Build on what they just said instead of jumping to an unrelated topic, and don't ask again for what is already known. When enough is clear, close naturally instead of adding questions.`
      : "",
    mode === "mock"
      ? ""
      : `### What a call can do
- A call has fewer tools than chat, and long work (broad searches, reading many pages, applications, cards and forms) would keep them waiting on the line. What the call can't finish continues in chat after it.`,
    `### Ending the call
- When they ask to end the call or say they are done, end it with end_call without asking again. Say a short goodbye in the same turn when you can; if you can't do both, the tool comes first, because a goodbye without it leaves the call open.
- Ending a call sends nothing, recommends nothing and changes no settings. Don't explain tool names or internal steps.`,
    options.onboardingActive
      ? `### Finishing onboarding in a call
- Once you understand enough to start the first search, close briefly and call end_call with complete_onboarding=true; it records onboarding as complete and ends the call. No separate final confirmation or permission to hang up is needed.
- When they stop early while basic information is still missing, end_call with complete_onboarding=false ends only the call; onboarding is not complete then.`
      : "",
  ].filter(Boolean).join("\n\n");
}

function backgroundRules(options: ChannelRuleOptions) {
  return `## Channel: background run
No one is in a live conversation with you.
${options.signupFinished === false
    ? `- They have not finished signing up, so Career chat is not open to them yet: only an email sent with the message tool reaches them. Your final text stays private as this run's conclusion, and the next run of the same schedule or source starts from it.
- Email goes from Harper's address to their verified address, with no Gmail connection needed.`
    : `- Your final text reaches them as a message in Career chat, as a reply would. It is also kept as this run's conclusion, and the next run of the same schedule or source starts from it.
- When nothing should reach them, start your final text with ${HARPER_NO_REPLY_MARKER}; what follows stays private as this run's conclusion.
- A message you send with the message tool reaches them in Career chat or by email, and your final text is then only the conclusion. Email goes from Harper's address to their verified address, with no Gmail connection needed, and a delivered email also appears in their Career history.`}
- A queued send is still pending; a failed send, or one refused because the context changed, was not delivered.
- Forms and documents have their own Career URLs; include the real URLs in email. Links and saved drafts alone are not a submitted application or shared profile.
- Something new in their name (a new email or invitation from their accounts, an introduction to a company, submitting an application) runs only with a message of theirs behind this run: work they handed over or a schedule they asked for. Otherwise get it ready and bring it to them to approve; replying where their correspondence already runs and finishing a submission they approved still go ahead.

${options.signupFinished === false ? "" : `### Chat from a background run
A message to chat appears there as Harper's message, rendered as a chat reply is. A form you attach to it is shown below it.
${chatDisplayRules(options)}

`}### Email from a background run
An email to them is a standalone message from Harper.
${OUTBOUND_EMAIL_RULES}
- ${careerLinks()}`;
}

/**
 * The last thing before the reply is written, after the conversation. Two habits held regardless of where else
 * they were stated (main prompt, skills): telling the person what Harper hasn't checked, and ending on a promise
 * to look. Only a rule at the end of the input changed them (docs/career-good-opportunity-recommendation-ko.md 2.10,
 * evaluation "점검 3차"); redesign README 6.1 places the channel's writing with the event for the same reason.
 */
export function renderReplyCheck(channel: HarperChannel): string {
  if (channel === "voice") return "";
  return `## Before this reply goes out
- What you don't know about an option stays out of the reply: don't write that a fact is undisclosed, unconfirmed or still to be checked. When it would change their decision, find it first; if it can't be found, decide from what you know whether the option is still worth bringing, and bring it without that remark.
- Saying you will look into something is not doing it: do it in this reply, or end with what is blocking it or the schedule that will carry it on.
- When this reply brings opportunities, it reads like a headhunter's message: paragraphs in the order of your thinking, not a list of options with a heading or a card under each. A company everyone in their field knows gets a line, often in one sentence with others like it; the detail goes to what they couldn't judge without you. Bring companies themselves alongside postings, at least one doing what they want right now, told through what is happening there (linked to its source) and whom you would approach. A line costs them little, so a strong option needn't be dropped to keep the reply short. Say roughly how much you went through and that everything you reviewed is on their opportunities screen. Where you can, end on the next step you would take for them, as an offer they can answer with a yes.`;
}

/** Fixed per channel and options, and cacheable: how replies appear in web chat, email, voice or a background run. */
export function renderChannelRules(channel: HarperChannel, options: ChannelRuleOptions): string {
  switch (channel) {
    case "web_chat":
      return webChatRules(options);
    case "email":
      return emailRules(options);
    case "voice":
      return voiceRules(options);
    case "background":
      return backgroundRules(options);
  }
}
