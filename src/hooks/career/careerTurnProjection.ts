import type { CareerMessage } from "@/components/career/types";
import type { CareerWorkActivity } from "@/lib/career/work/activity";
import { CAREER_TURN_ACTIVITY, type CareerTurnEvent } from "@/lib/career/turnDisplay";

export type CareerTurnSnapshot = {
  activities?: CareerWorkActivity[];
  /** Background work and the browsers it opened (backgroundWork/server.ts). */
  background?: Array<{ browserSessionIds?: string[] }>;
  turns?: CareerMessage[];
  activeInvocationIds?: string[];
  latestMessageId: number | null;
  pendingInputMessageIds?: number[];
};

/** Keep inputs waiting behind an existing turn pending until delivery is known.
 * A pending response or HTTP admission alone does not mean the input is blocked. */
export function projectCareerInputDelivery(messages: CareerMessage[], snapshot?: CareerTurnSnapshot) {
  const pendingIds = new Set(snapshot?.pendingInputMessageIds);
  return messages.map(message => {
    if (message.role !== "user") return message;
    const id = Number(message.id);
    const covered = snapshot?.pendingInputMessageIds !== undefined &&
      Number.isFinite(id) && id <= (snapshot.latestMessageId ?? 0);
    const inputPending = !message.turnStopped && !message.turnFailed && (pendingIds.has(id) ||
      (!covered && Boolean(message.inputPending)));
    return inputPending === Boolean(message.inputPending) ? message : { ...message, inputPending };
  });
}

function isLiveActivity(message?: CareerMessage) {
  return message?.messageType === CAREER_TURN_ACTIVITY &&
    message.workPending === true && message.typingMode === "stream" &&
    String(message.id).startsWith("live:");
}

/** A reply's preface was said before its work started, so it sits right above
 * the reply's first row; it is saved later than that row starts. */
function placePrefaces(rows: CareerMessage[]) {
  if (!rows.some(row => row.prefaceReplyId)) return rows;
  const ordered = [...rows];
  for (const preface of rows.filter(row => row.prefaceReplyId)) {
    const replyIndex = ordered.findIndex(row => row.workReplyId === preface.prefaceReplyId);
    const prefaceIndex = ordered.indexOf(preface);
    if (replyIndex < 0 || replyIndex > prefaceIndex) continue;
    ordered.splice(prefaceIndex, 1);
    ordered.splice(replyIndex, 0, preface);
  }
  return ordered;
}

/** Woken only by execution updates, the reply ended without text, progress text,
 * a card or a checklist. Its tool lines alone would draw an empty reply nobody asked for. */
function isSilentReply(message: CareerMessage) {
  return message.workUnprompted === true && message.messageType === "chat" &&
    !message.workPending && !message.typing && !message.content.trim() && !message.workFinalEvent &&
    !message.workArtifacts?.length && !message.workPlan?.length && !message.workApplicationCheck &&
    !message.workBackgroundLogs?.length && !message.careerForm && !message.browserSession &&
    (message.workEvents ?? []).every(event => event.kind === "tool");
}

/** Equal by value to a few levels: rows are rebuilt from the same facts on every token and poll. */
function sameValue(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) return true;
  if (depth === 0 || !a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((item, index) => sameValue(item, other[index], depth - 1));
  }
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every(key => key in right && sameValue(left[key], right[key], depth - 1));
}

/** Reconcile each reply through independent polling and final-row arrival.
 * Public output is then partitioned at user inputs, preserving chronology.
 */
export function createCareerTurnProjection() {
  const observed = new Map<string, CareerMessage>();
  const finalTimes = new Map<string, string>();
  const seenInHistory = new Set<string>();
  // The rows handed out last time, by id. A row whose facts did not change is handed out again as the same object,
  // so the rows below it (memoized) skip the render instead of parsing and measuring every message per token.
  let lastRows = new Map<string, CareerMessage>();
  const keepUnchanged = (rows: CareerMessage[]) => {
    const next = new Map<string, CareerMessage>();
    const kept = rows.map(row => {
      const key = String(row.id);
      const prior = lastRows.get(key);
      const stable = prior && sameValue(prior, row, 4) ? prior : row;
      next.set(key, stable);
      return stable;
    });
    lastRows = next;
    return kept;
  };
  return (messages: CareerMessage[], snapshot?: CareerTurnSnapshot, deletedReplyIds: readonly string[] = []) => {
    const deletedReplies = new Set(deletedReplyIds);
    // Explicit deletion wins over retained output and late work/history polls.
    for (const replyId of deletedReplies) {
      observed.delete(replyId);
      finalTimes.delete(replyId);
      seenInHistory.delete(replyId);
    }
    messages = messages.filter(message =>
      !(message.workReplyId && deletedReplies.has(message.workReplyId)) &&
      !(message.prefaceReplyId && deletedReplies.has(message.prefaceReplyId)) &&
      !(message.browserSession && message.artifactReplyId && deletedReplies.has(message.artifactReplyId))
    );
    const groups = new Map<string, CareerMessage>();
    for (const message of messages) if (message.workReplyId) seenInHistory.add(message.workReplyId);
    for (const activity of snapshot?.activities ?? []) {
      if (activity.ownerReplyId) continue;
      const replyId = `invocation:${activity.id}`;
      if (deletedReplies.has(replyId)) continue;
      const prior = observed.get(replyId);
      groups.set(replyId, prior ? { ...prior, workStartedAt: prior.workStartedAt ?? activity.startedAt, thinkingLogs: activity.logs, ...(activity.events ? { workEvents: activity.events } : {}), ...(activity.plan ? { workPlan: activity.plan } : {}), ...(activity.applicationCheck ? { workApplicationCheck: true } : {}) } : {
        id: `activity:${replyId}`, role: "assistant", content: "", messageType: CAREER_TURN_ACTIVITY,
        createdAt: activity.startedAt ?? activity.createdAt ?? "",
        workStartedAt: activity.startedAt, workReplyId: replyId, workPending: true,
        thinkingLogs: activity.logs, workEvents: activity.events, workPlan: activity.plan,
        ...(activity.applicationCheck ? { workApplicationCheck: true } : {}),
      });
    }
    for (const message of [...messages, ...(snapshot?.turns ?? [])]) {
      if (!message.workReplyId || deletedReplies.has(message.workReplyId)) continue;
      const prior = groups.get(message.workReplyId) ?? observed.get(message.workReplyId);
      const isActivity = message.messageType === CAREER_TURN_ACTIVITY;
      const live = isLiveActivity(message);
      // An attached stream owns in-progress output. The work poll can still
      // deliver a saved final reply or acknowledge a stop.
      if (isActivity && message.workPending === true && !live && isLiveActivity(prior)) continue;
      if (!isActivity && message.workPending === false) finalTimes.set(message.workReplyId, message.createdAt);
      // A final reply wins even when an older activity snapshot arrives later.
      const final = prior?.messageType === "chat" && prior.workPending === false ? prior : undefined;
      groups.set(message.workReplyId, isActivity && final ? final : {
        ...prior, ...message,
        createdAt: prior?.createdAt ?? message.createdAt,
        ...(prior?.workPending === false && !prior.content && message.workPending && !live && snapshot?.activeInvocationIds && !snapshot.activeInvocationIds.includes(message.workReplyId.slice(11))
          ? { workPending: false, typing: false, workCompletedAt: prior.workCompletedAt } : {}),
      });
    }
    for (const [id, prior] of observed) {
      // Retain an observed running slot across the poll/history handover.
      if (!groups.has(id) && (prior.workPending || !seenInHistory.has(id))) groups.set(id, prior);
    }
    for (const [id, message] of groups) {
      const invocationId = id.startsWith("invocation:") ? id.slice(11) : null;
      if (message.workPending && !isLiveActivity(message) && invocationId && snapshot?.activeInvocationIds &&
          !snapshot.activeInvocationIds.includes(invocationId) &&
          (typeof message.id !== "number" || (snapshot.latestMessageId ?? 0) >= message.id)) {
        groups.set(id, { ...message, workPending: false, typing: false, workCompletedAt: message.workCompletedAt ?? observed.get(id)?.workCompletedAt ?? new Date().toISOString() });
      }
      // Retain the visible text across refreshes without retaining ownership
      // of a stream that is no longer present in the current messages.
      observed.set(id, isLiveActivity(message) ? { ...message, typingMode: undefined } : groups.get(id)!);
    }
    const delegatedEvents = new Map<string, CareerTurnEvent[]>();
    const delegated = new Map<string, string[]>();
    for (const activity of snapshot?.activities ?? []) {
      if (activity.ownerReplyId && activity.events) {
        delegatedEvents.set(activity.ownerReplyId, [...(delegatedEvents.get(activity.ownerReplyId) ?? []), ...activity.events]);
        continue;
      }
      if (activity.ownerReplyId) delegated.set(activity.ownerReplyId, [...(delegated.get(activity.ownerReplyId) ?? []), ...activity.logs]);
    }
    for (const [replyId, message] of groups) {
      groups.set(replyId, { ...message, workBackgroundLogs: delegated.get(replyId) ?? [],
        ...(delegatedEvents.has(replyId) ? { workEvents: [...new Map([...(message.workEvents ?? []), ...delegatedEvents.get(replyId)!].map(event => [event.id, event])).values()] } : {}),
        ...(delegated.has(replyId) || delegatedEvents.has(replyId) ? { workPending: true } : {}) });
    }
    const result = messages.filter(message => !message.workReplyId);
    for (const message of [...groups.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      const index = result.findIndex(item => item.createdAt > message.createdAt);
      if (index < 0) result.push(message); else result.splice(index, 0, message);
    }
    // Artifacts retain their own persisted IDs and controls, but are displayed
    // inside the reply that produced them, between its activity and final text.
    const owners = new Map(result.filter(m => m.workReplyId).map(m => [m.workReplyId!, m]));
    const browserOwners = new Map<string, string>();
    for (const message of messages) {
      if (!message.artifactReplyId || !owners.has(message.artifactReplyId)) continue;
      for (const ref of message.careerForm?.relatedRefs ?? []) {
        // Older browser cards have no reply ID. An explicit form reference can
        // associate them without guessing from timestamps or the nearest reply.
        if (ref.type === "browser_session" && !browserOwners.has(ref.id)) browserOwners.set(ref.id, message.artifactReplyId);
      }
    }
    const artifactsByReply = new Map<string, CareerMessage[]>();
    // A browser opened by background work belongs to that work: it opens from the work's card and tab (and floats when
    // it waits for the person), not as a row of its own between replies.
    const backgroundBrowsers = new Set((snapshot?.background ?? []).flatMap(work => work.browserSessionIds ?? []));
    const rows = result.filter(message => {
      if (message.browserSession && !message.content.trim() && backgroundBrowsers.has(message.browserSession.sessionId)) return false;
      if (!message.browserSession && !message.careerForm) return true;
      const replyId = message.artifactReplyId ?? (message.browserSession ? browserOwners.get(message.browserSession.sessionId) : undefined);
      if (!replyId || !owners.has(replyId)) return true;
      const artifacts = artifactsByReply.get(replyId) ?? [];
      artifacts.push(message);
      artifactsByReply.set(replyId, artifacts);
      return false;
    });
    const bundled = rows.map(message => {
      const artifacts = message.workReplyId ? artifactsByReply.get(message.workReplyId) : undefined;
      return artifacts ? { ...message, workArtifacts: artifacts.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || Number(a.id) - Number(b.id)) } : message;
    });
    const inputs = messages.filter(message => message.role === "user" && !message.inputPending);
    return keepUnchanged(placePrefaces(bundled.flatMap(message => {
      if (!message.workReplyId) return [message];
      if (isSilentReply(message)) return [];
      const start = message.workStartedAt ?? message.createdAt;
      const end = message.workPending ? undefined : message.workCompletedAt ?? finalTimes.get(message.workReplyId) ?? message.createdAt;
      const boundaries = inputs.filter(input => Date.parse(input.createdAt) > Date.parse(start) &&
        (!end || Date.parse(input.createdAt) <= Date.parse(end)))
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      if (!boundaries.length) return [message];
      const bucket = (time: string) => boundaries.filter(input => Date.parse(input.createdAt) <= Date.parse(time)).length;
      const finalBucket = bucket(finalTimes.get(message.workReplyId) ?? end ?? boundaries.at(-1)!.createdAt);
      const events = message.workEvents ?? (message.thinkingLogs ?? []).map((text, index) => ({ id: `tool:${index}`, kind: "tool" as const, text, createdAt: start }));
      const preview = message.workFinalEvent;
      const priorChunks = preview?.chunks?.filter(chunk => bucket(chunk.createdAt) < finalBucket) ?? [];
      const priorText = priorChunks.map(chunk => chunk.text).join("");
      const finalContent = priorText && preview && message.content.startsWith(preview.text)
        ? message.content.slice(priorText.length) : message.content;
      const displayEvents = preview && priorChunks.length
        ? [...events, { ...preview, chunks: priorChunks }] : events;
      const segments = Array.from({ length: boundaries.length + 1 }, (_, index): CareerMessage[] => {
        const last = index === boundaries.length;
        const ownEvents = displayEvents.flatMap(event => {
          if ("chunks" in event && Array.isArray(event.chunks) && event.chunks.length) {
            const chunks = event.chunks.filter(chunk => bucket(chunk.createdAt) === index);
            return chunks.length ? [{ ...event, text: chunks.map(chunk => chunk.text).join(""), chunks }] : [];
          }
          return bucket(event.createdAt ?? start) === index ? [event] : [];
        });
        const artifacts = message.workArtifacts?.filter(artifact => bucket(artifact.createdAt) === index);
        const hasFinal = message.messageType === "chat" && index === finalBucket;
        if (!ownEvents.length && !artifacts?.length && !hasFinal && !(last && message.workPending)) return [];
        return [{ ...message,
          workSegmentId: index ? `${message.workReplyId}:${boundaries[index - 1].clientRequestId ?? boundaries[index - 1].id}` : message.workReplyId,
          id: hasFinal ? message.id : `segment:${message.workReplyId}:${index ? boundaries[index - 1].clientRequestId ?? boundaries[index - 1].id : "start"}`,
          createdAt: index ? boundaries[index - 1].createdAt : start,
          content: hasFinal ? finalContent : "",
          messageType: hasFinal ? "chat" : CAREER_TURN_ACTIVITY,
          workEvents: ownEvents, thinkingLogs: [], workArtifacts: artifacts,
          workPlan: undefined,
          workApplicationCheck: undefined,
          workBackgroundLogs: last ? message.workBackgroundLogs : [],
          workStartedAt: index ? boundaries[index - 1].createdAt : start,
          workCompletedAt: last ? message.workCompletedAt : boundaries[index].createdAt,
          workPending: last && message.workPending, typing: last && message.typing,
        }];
      }).flat();
      // When work ends before a final chat message, its activity owns the footer.
      const lastSegment = segments.at(-1);
      // The checklist describes the reply as a whole; show it once, with its latest part.
      if (lastSegment) {
        lastSegment.workPlan = message.workPlan;
        lastSegment.workApplicationCheck = message.workApplicationCheck;
      }
      if (lastSegment && message.messageType === CAREER_TURN_ACTIVITY && !message.workPending) {
        lastSegment.id = message.id;
      }
      return segments;
    }).sort((a, b) => Number(Boolean(a.inputPending)) - Number(Boolean(b.inputPending)) ||
      Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
      (a.role === "user" ? 0 : 1) - (b.role === "user" ? 0 : 1))));
  };
}
