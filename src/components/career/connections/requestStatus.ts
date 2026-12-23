import type { ScreenPerson, ScreenRequest } from "@/lib/connections/screens";
import type { ConnTone } from "./parts";

/**
 * Where a request stands for the side that made it, in the one word its tag says, and whose move it is. The screens
 * say a state with a tag, a color and a button; this is the one place that decides which.
 */
export type RequestStanding =
  /** People said yes and wait for this side's answer. */
  | "decide"
  /** Harper drafted it and offered it: nobody is looked for until this side says it wants it. */
  | "offer"
  /** Harper has not written the text others will read yet. */
  | "drafting"
  /** Harper is asking the people it chose. */
  | "looking"
  /** Anyone on Harper can see the text and raise a hand. */
  | "open"
  | "closed";

/** The three piles the list is sorted into: this side's turn, going on without them, over. */
export type RequestGroup = "mine" | "going" | "closed";

type Standing = Pick<ScreenRequest, "closed" | "share" | "started" | "reach" | "people">;

export const waitingPeople = (request: Pick<ScreenRequest, "people">) => request.people.filter(person => person.stage === "waiting_for_requester");

/** Whole days the one who has waited longest for this side's answer has waited; 0 on the day they said yes. */
export function waitedDays(request: Pick<ScreenRequest, "people">, now: number = Date.now()): number {
  const since = waitingPeople(request).flatMap(person => (person.waitingSince ? [Date.parse(person.waitingSince)] : []));
  return since.length ? Math.max(0, Math.floor((now - Math.min(...since)) / 86_400_000)) : 0;
}

export function requestStanding(request: Standing): RequestStanding {
  if (request.closed) return "closed";
  if (waitingPeople(request).length) return "decide";
  if (!request.started) return request.share ? "offer" : "drafting";
  return request.reach === "open" ? "open" : "looking";
}

export const requestGroup = (standing: RequestStanding): RequestGroup =>
  standing === "closed" ? "closed" : standing === "decide" || standing === "offer" ? "mine" : "going";

export const STANDING_TONE: Record<RequestStanding, ConnTone> = {
  decide: "attention", offer: "attention", drafting: "plain", looking: "working", open: "working", closed: "plain",
};

/** A person as the asking side sees them, once they said yes. */
export const PERSON_TONE: Record<ScreenPerson["stage"], ConnTone> = {
  waiting_for_requester: "attention", connected: "positive", passed: "plain", closed_after_yes: "plain",
  // The three below never reach the page: nobody is named before a yes.
  waiting_for_them: "working", not_now: "plain", closed: "plain",
};

/** The request's name in an address: the last folder of requests/<name>/ or rooms/<room>/requests/<name>/. */
export const requestName = (path: string) => path.split("/").filter(Boolean).at(-1)?.normalize("NFC") ?? "";

/**
 * How far a request has come, as the step it is on: 0 the text, 1 looking for people, 2 someone said yes, 3 someone
 * is connected. A closed request stays on the step it reached.
 */
export function requestStep(request: Pick<ScreenRequest, "started" | "people" | "connected" | "reached">): 0 | 1 | 2 | 3 {
  if (request.connected) return 3;
  if (request.people.length) return 2;
  return request.started || request.reached ? 1 : 0;
}
