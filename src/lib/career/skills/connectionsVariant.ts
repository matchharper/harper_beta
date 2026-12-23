/**
 * The three skills a person with connections on reads differently (src/lib/connections). Their Harper also brings paid
 * work and people and finds people for them; everything else is the same text, taken from each SKILL.md as it stands.
 *
 * proactive-contact: the sentences on what the default run is for. The run's event and harper.md say the same
 * (harper/input.ts PERIODIC_WITH_CONNECTIONS, prompts/connections/default-run.md); while the skill still called the
 * job market alone the base, the input held two answers to what the run does and a request from someone else came
 * last (2026-12-22). Not everyone is with Harper for a job: the base is what they are with Harper for, and searching
 * the job market on every run is for someone who would take one (호진 2026-12-22).
 *
 * first-conversation: seven things (the seventh: a Harper-connected posting they came from is introduced by Harper
 * itself, CAME_FROM_POSTING and SIGNED_UP_ON_CARD below).
 *   1. what the signup form took (the form in use since 12/10 asks a name and materials only; pages/career/join.tsx
 *      saves full_time as the kinds of work for everyone, so that setting is not a choice against other kinds),
 *   2. how Harper introduces itself (one sentence),
 *   3. how the first message ends: with the one question on what they want Harper to bring, instead of a proposed
 *      piece of work, unless they came for a posting or picked something at signup,
 *   4. the examples (the introductions, that question, and one for a company mail address; the example of the
 *      first search's results message is left out to keep the skill within 5,000 tokens, and
 *      recommendation-writing, which comes with that message, shows that writing),
 *   5. a section on what Harper offers besides jobs, and how the signup mail address leans the first message,
 *   6. the message with the first search's results: postings for someone a job could be for, and no message for
 *      someone it is not for (the run may end quietly for these people: harper/input.ts withFirstResults).
 * The new text is in prompts/connections/. A changed anchor fails loudly here instead of silently keeping the
 * old text; nobody without connections reads this variant.
 */
import "@/lib/llm/registerMarkdownText";
import EXAMPLES from "../prompts/connections/first-conversation-examples.md";
import MORE_THAN_JOBS from "../prompts/connections/first-conversation-more-than-jobs.md";

const SIGNUP_FORM = {
  from: "They joined through a short signup form: their name, the kinds of work they are open to, optional materials (a resume, links or a few lines about themselves) and when Harper may share their profile.",
  to: "They joined through a short signup form: their name and optional materials (a resume, links or a few lines about themselves). It did not ask what they want from Harper: the kinds of work in their settings say full-time for everyone who never changed them.",
};
const ENDING = {
  from: "Then say in a few lines what else you can take on for them that fits who they are and why they came, from what you can actually do. End by proposing the one piece of work that suits their situation best, put so that a yes starts it: recommending them for the posting they came from, starting what they picked for Harper at signup, watching companies you chose for them. Someone who signed up without a posting or a pick has Harper's 둘러보기 cards in the facts: they are not in this conversation, so offer the one that fits them in your own words. What you'd like to know about their situation and preferences waits until they write; ask now only what the work can't go on without.",
  to: "Then the ending. Someone who came from a posting, or picked something for Harper at signup, gets that work proposed, put so that a yes starts it. Everyone else gets the first message's one question, on what they would like you to bring (More than jobs, below). What else you'd like to know about their situation and preferences waits until they write.",
};
const INTRODUCTION = {
  from: "Introduce yourself in a sentence as the agent who will work on their career.",
  to: "Introduce yourself in a sentence or two as the one who will look after their work with them: you bring the jobs, paid work and people worth their time, and do the applying and contacting for them.",
};
/**
 * The message with the first search's results: postings are not for everyone who signs up (a founder got a PM posting
 * minutes after signing up to hire, 2026-12-22; an operations lead on a company address got two a minute after being
 * asked whether she came to find people, and they stayed on her page after she said she was not looking, 2026-12-23).
 */
const RESULTS = {
  from: "The results message doesn't introduce you again or repeat the question; a question still open stays open. Bring the best one to three, written as recommendation-writing describes, and publish them so they are in their opportunities.",
  to: "The results message doesn't introduce you again or repeat the question; a question still open stays open. Not everyone is with you for a job, so whether there is a results message follows your first message. If it asked whether they came to find people and they have not answered, if they run their own company, or if they just answered that they want something else, a posting to apply to is not what they asked for: the run ends with no message and nothing published, and the finds keep until they ask. Everyone else gets the best one to three, written as recommendation-writing describes and published so they are in their opportunities.",
};
/**
 * A Harper-connected posting someone came from: Harper introduces them to the company itself (prompts/connections/
 * company-asked-roles.md). The base text calls every such introduction Harper's recommendation, while the company's
 * side is told that a person who asked is not one Harper put forward: one Harper says the same to both.
 */
const CAME_FROM_POSTING = {
  from: "For a Harper-connected posting, show its posting card and ask whether to recommend them to the company: Harper can recommend them, and the company decides whether to talk. Don't offer to put them straight into a conversation with the team. If it fits them poorly, say so plainly before offering.",
  to: "For a Harper-connected posting, show its posting card and offer to introduce them to the company: you introduce them, and the company decides whether to talk. If it fits them poorly, say so plainly before offering.",
};
const SIGNED_UP_ON_CARD = {
  from: "say what goes to the company once they approve (their profile and the resume that goes with it; for a Harper-connected role this is Harper's recommendation, and the company decides whether to talk), and ask whether to apply; their yes is the approval.",
  to: "say what goes to the company once they approve (their profile and the resume that goes with it; for a Harper-connected role you introduce them to the company yourself, and the company decides whether to talk), and ask whether to go ahead; their yes is the approval.",
};
const EXAMPLES_START = "The examples below show the quality wanted in chat.";
const NEXT_SECTION = "\n## Getting to know a new user\n";

const DEFAULT_RUN = {
  from: "and its base never changes: keep exploring the job market for them so they don't miss a good opportunity, and bring them the best you found. Every default run searches and sends them its best finds, usually about three, in one email. Whether they have answered yet, why they came and how actively they are looking change which opportunities you bring, never whether you search or send.",
  to: "and its base never changes: bring them what they would be gladdest to hear of now, given what they are with you for (the run's event says where that comes from). For someone who would take a job, that always includes the job market: the run searches it and sends its best finds, usually up to about three, in one email that leads with the one that helps them most, and whether they have answered yet or how actively they are looking changes which ones you bring, never whether you search or send. For someone who is with you for something else, to hire or for paid work beside their job or to meet people, the run works on that instead, and it writes when there is something worth their time.",
};

const missingIn = (skill: string) => (what: string) =>
  new Error(`skills/${skill}/SKILL.md: ${what} was not found, so the connections variant cannot be built (skills/connectionsVariant.ts).`);

/**
 * memory-review: one more thing the day showed. What a person does with other people's requests is the only dated
 * evidence of which ones they are glad of, and MATCHING.md, which other people's Harpers read before asking them, goes
 * stale without it (reviewDayRecord gives the day's asks and answers).
 */
const REVIEW_NEXT_SECTION = "\n## What to bring up next\n";
const REVIEW_REQUESTS = "- What they did with other people's requests that day is in the record too: which reached them, what they answered, and the reason they gave. `MATCHING.md` is what you read before bringing them someone else's request, so bring into it what the day showed about the requests they are glad of and the ones they are not, in their terms and with the date. What they never said or did stays out of it.\n";

/** `markdown` as a person with connections on reads this skill; the same text for every skill but these three. */
export function connectionsVariant(skill: string, markdown: string): string {
  if (skill === "first-conversation") return firstConversation(markdown);
  if (skill === "memory-review") {
    if (!markdown.includes(REVIEW_NEXT_SECTION)) throw missingIn(skill)("the section on what to bring up next");
    return markdown.replace(REVIEW_NEXT_SECTION, `${REVIEW_REQUESTS}${REVIEW_NEXT_SECTION}`);
  }
  if (skill !== "proactive-contact") return markdown;
  if (!markdown.includes(DEFAULT_RUN.from)) throw missingIn(skill)("the sentence on what the default run is for");
  return markdown.replace(DEFAULT_RUN.from, DEFAULT_RUN.to);
}

function firstConversation(markdown: string): string {
  const missing = missingIn("first-conversation");
  if (!markdown.includes(SIGNUP_FORM.from)) throw missing("the sentence on what the signup form took");
  if (!markdown.includes(INTRODUCTION.from)) throw missing("the sentence on how Harper introduces itself");
  if (!markdown.includes(ENDING.from)) throw missing("the sentences on how the first message ends");
  if (!markdown.includes(RESULTS.from)) throw missing("the sentences on the message with the first search's results");
  if (!markdown.includes(CAME_FROM_POSTING.from)) throw missing("the sentences on a Harper-connected posting they came from");
  if (!markdown.includes(SIGNED_UP_ON_CARD.from)) throw missing("the sentence on what goes to the company after signing up on a posting's card");
  const introduced = markdown.replace(SIGNUP_FORM.from, SIGNUP_FORM.to).replace(INTRODUCTION.from, INTRODUCTION.to).replace(ENDING.from, ENDING.to).replace(RESULTS.from, RESULTS.to)
    .replace(CAME_FROM_POSTING.from, CAME_FROM_POSTING.to).replace(SIGNED_UP_ON_CARD.from, SIGNED_UP_ON_CARD.to);
  const start = introduced.indexOf(EXAMPLES_START);
  const end = introduced.indexOf(NEXT_SECTION);
  if (start < 0 || end < start) throw missing("the examples before `## Getting to know a new user`");
  return [
    introduced.slice(0, start).trimEnd(),
    EXAMPLES.trim(),
    MORE_THAN_JOBS.trim(),
    introduced.slice(end).trimStart(),
  ].join("\n\n");
}
