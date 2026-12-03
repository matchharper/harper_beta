import type { CareerTurnEvent } from "@/lib/career/turnDisplay";

/**
 * Work Harper is doing away from the conversation (a delegated run), as the background tab and the chat card show it.
 * `/api/talent/work` returns it as `background` (backgroundWork/server.ts); the face comes from the tool the run is
 * using now (one table, server side). docs/career-background-apply-and-resume-tailoring-design-ko.md 3.5–3.7.
 */
export type CareerBackgroundFace = "reading" | "browsing" | "scheduled" | "stuck" | "idle";

export type CareerBackgroundWorkMessage = {
  id: number;
  /** The person's words; empty for a form answer, which the screen names itself. */
  text: string;
  kind: "message" | "form_response";
  createdAt: string;
};

export type CareerBackgroundWork = {
  id: string;
  /** The name Harper gave it (delegate title); empty when it gave none (the screen names it then). */
  title: string;
  /** stopped: the person stopped it (or the whole conversation was stopped). */
  status: "running" | "waiting" | "done" | "stopped";
  /** A browser of this work waits for the person (a sign-in). */
  needsYou: boolean;
  face: CareerBackgroundFace;
  startedAt: string;
  finishedAt?: string;
  /** The reply that handed it over; the chat card sits under that reply. */
  originReplyId?: string;
  /** The person's messages behind it: the request, then each one that changed it (another application). */
  messages: CareerBackgroundWorkMessage[];
  /** The run's public steps, oldest first, across every run of the work. */
  events: CareerTurnEvent[];
  /** An open browser of this work (an application form, a sign-in). */
  browserSessionId?: string;
  /** Every browser this work opened: their cards belong to the work, not to the chat between replies. */
  browserSessionIds: string[];
  /** They asked to be emailed when it finishes. */
  completionEmail: boolean;
  /**
   * Once its report has reached the chat: the reply that brought it and whether the person has seen it. No messageId
   * when nothing came to open (the reply wrote nothing in the chat, or no report was left); absent while it is on its way.
   */
  result?: { messageId?: number; seen: boolean };
};

/** One face for several works: what needs the person first, then the most active work. */
const FACE_ORDER: CareerBackgroundFace[] = ["stuck", "browsing", "reading", "scheduled"];

export const careerBackgroundWorkOpen = (work: CareerBackgroundWork) => work.status === "running" || work.status === "waiting";

export function careerBackgroundFace(works: CareerBackgroundWork[]): CareerBackgroundFace {
  const open = works.filter(careerBackgroundWorkOpen);
  return FACE_ORDER.find((face) => open.some((work) => work.face === face)) ?? "idle";
}

/** Works the tab is there for: running ones, and finished ones whose result the person hasn't seen. */
export function careerVisibleBackgroundWorks(works: CareerBackgroundWork[]) {
  return works.filter((work) => careerBackgroundWorkOpen(work) || (work.status === "done" && !work.result?.seen));
}

/** The latest step, in the words the chat log uses. */
export function careerBackgroundWorkNow(work: CareerBackgroundWork) {
  return [...work.events].reverse().find((event) => event.text.trim())?.text ?? "";
}
