import type { CareerMessage } from "@/components/career/types";

type MessageNode = { message: CareerMessage; next: MessageNode | null };
type MergedMessage = {
  persisted: CareerMessage;
  local: CareerMessage;
  result: CareerMessage;
};

/** The reaction as last changed on this screen, when the local copy carries one. */
function localReaction(persisted: CareerMessage, local: CareerMessage) {
  return local.reaction !== undefined && local.reaction !== (persisted.reaction ?? null)
    ? { reaction: local.reaction }
    : {};
}

/** Merge immutable history and local messages, preserving local insertion order. */
export function createCareerMessageMerger() {
  // Keep only the current source pair for each overlapping message.
  let previous = new Map<string, MergedMessage>();
  return (
    persistedMessages: CareerMessage[],
    localMessages: CareerMessage[],
  ) => {
    if (localMessages.length === 0) {
      previous.clear();
      return persistedMessages;
    }

    const byId = new Map<string, MessageNode>();
    const byReplyId = new Map<string, MessageNode>();
    const byRequestId = new Map<string, MessageNode>();
    let head: MessageNode | null = null;
    let tail: MessageNode | null = null;
    for (const message of persistedMessages) {
      const node: MessageNode = { message, next: null };
      if (tail) tail.next = node;
      else head = node;
      tail = node;
      byId.set(String(message.id), node);
      if (message.workReplyId) byReplyId.set(`${message.workReplyId}:${message.messageType}`, node);
      if (message.role === "user" && message.clientRequestId) byRequestId.set(message.clientRequestId, node);
    }

    let cursor = tail;
    const completedReplies = new Set([...persistedMessages, ...localMessages]
      .filter(message => message.workPending === false && !String(message.id).startsWith("live:"))
      .map(message => message.workReplyId).filter(Boolean));
    const current = new Map<string, MergedMessage>();
    for (const local of localMessages) {
      const id = String(local.id);
      // Reconnection may hydrate the final reply without its older activity row.
      if (id.startsWith("live:") && completedReplies.has(local.workReplyId)) continue;
      const existing = byId.get(id) ?? (local.workReplyId ? byReplyId.get(`${local.workReplyId}:${local.messageType}`) : undefined) ?? (local.role === "user" && local.clientRequestId ? byRequestId.get(local.clientRequestId) : undefined);
      if (existing) {
        const persisted = existing.message;
        // The attached stream owns in-progress output. A saved snapshot of the
        // same running reply (sent when Harper speaks mid-turn) is older than it.
        if (String(persisted.id).startsWith("live:") && persisted.workPending &&
            !id.startsWith("live:") && local.workPending !== false && local.messageType === persisted.messageType) {
          cursor = existing;
          continue;
        }
        // A history refresh may contain only an application reference. Preserve
        // the local streamed card until a newer hydrated result arrives.
        const newerSimulation =
          local.simulation &&
          (!persisted.simulation ||
            Date.parse(local.simulation.updatedAt) >
              Date.parse(persisted.simulation.updatedAt));
        if (
          newerSimulation ||
          ((local.typing || (id.startsWith("live:") && local.workPending)) && persisted.workPending !== false) ||
          ((local.thinkingLogs?.length ?? 0) > 0 && !(persisted.workReplyId && persisted.workPending === false))
        ) {
          const cached = previous.get(id);
          const entry =
            cached?.persisted === persisted && cached.local === local
              ? cached
              : { persisted, local, result: { ...persisted, ...local } };
          existing.message = entry.result;
          current.set(id, entry);
        } else if (local.role === "user" && local.inputPending !== undefined) {
          // Preserve the send-time queue state across the history/HTTP handover.
          // The delivery projection clears it once a covering snapshot arrives.
          const cached = previous.get(id);
          const entry = cached?.persisted === persisted && cached.local === local
            ? cached
            : { persisted, local, result: { ...persisted, inputPending: local.inputPending, ...localReaction(persisted, local) } };
          existing.message = entry.result;
          current.set(id, entry);
        } else if (local.reaction !== undefined && local.reaction !== (persisted.reaction ?? null)) {
          // A reaction set on this screen is newer than a history page read before it was saved.
          const cached = previous.get(id);
          const entry = cached?.persisted === persisted && cached.local === local
            ? cached
            : { persisted, local, result: { ...persisted, reaction: local.reaction } };
          existing.message = entry.result;
          current.set(id, entry);
        }
        cursor = existing;
      } else {
        const node: MessageNode = {
          message: local,
          next: cursor?.next ?? null,
        };
        if (cursor) cursor.next = node;
        else head = node;
        byId.set(id, node);
        cursor = node;
      }
    }

    const messages: CareerMessage[] = [];
    for (let node = head; node; node = node.next) messages.push(node.message);
    previous = current;
    return messages;
  };
}
