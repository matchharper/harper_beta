import { useCallback, useEffect, useRef, useState } from "react";
import { fetchResponseWithInternalAuth } from "@/lib/internalApiClient";

/**
 * The person's own edits to an open document (the document page), saved as they type.
 *
 * Edits wait a moment so a burst of typing is one save, and go one request at a time through the writer Harper
 * uses (PUT /api/talent/documents/[id]/content), with the revision the page last read. A resume edit is a field
 * change at its path; a document edit replaces the passage the person changed. Both still apply after Harper saves
 * something else, so a 409 (Harper saved in between) only means: take the newer revision and send again.
 *
 * Before a chat message leaves, the composer waits for edits still waiting or on their way
 * (`flushDocumentEdits`), so Harper reads exactly what the page shows. With no document being edited there is
 * nothing to wait for and the message goes at once.
 */

export type ResumeEditChange =
  | { op: "set"; path: string; value: unknown }
  | { op: "add"; path: string; value: unknown }
  | { op: "remove"; path: string };

type MarkdownEdit = {
  /** One editing session of one block; its edits fold into the latest text. */
  key: string;
  old: string;
  new: string;
  /** Where the passage started when the edit began, to pick the right one if the text repeats. */
  near: number;
};

type Pending =
  | { kind: "resume"; change: ResumeEditChange }
  | { kind: "markdown"; edit: MarkdownEdit };

export type DocumentSaveState = "idle" | "saving" | "saved" | "failed";

const SAVE_DELAY_MS = 600;

const flushes = new Set<() => Promise<void>>();

/** Waits for every open document's edits to be saved. Resolves at once when nothing is being edited. */
export async function flushDocumentEdits() {
  if (!flushes.size) return;
  await Promise.all([...flushes].map((flush) => flush().catch(() => undefined)));
}

/** The passage `old` names, widened with its neighbors until it occurs once in `text`; `next` widened alike. */
export function uniquePassage(text: string, old: string, next: string, near: number) {
  if (!old) return { old, new: next };
  const starts: number[] = [];
  for (let at = text.indexOf(old); at >= 0; at = text.indexOf(old, at + 1)) starts.push(at);
  if (starts.length <= 1) return { old, new: next };
  const start = starts.reduce((best, at) => (Math.abs(at - near) < Math.abs(best - near) ? at : best));
  const end = start + old.length;
  for (let reach = 16; reach <= text.length; reach *= 2) {
    const from = Math.max(0, start - reach);
    const to = Math.min(text.length, end + reach);
    const wide = text.slice(from, to);
    if (text.indexOf(wide) === text.lastIndexOf(wide))
      return { old: wide, new: text.slice(from, start) + next + text.slice(end, to) };
  }
  return { old: text, new: text.slice(0, start) + next + text.slice(end) };
}

/** Text edits applied in order, as the document writer applies them; null when a passage is no longer there. */
export function applyPassages(text: string, edits: ReadonlyArray<{ old: string; new: string }>): string | null {
  let next = text;
  for (const edit of edits) {
    const at = next.indexOf(edit.old);
    if (at < 0) return null;
    next = next.slice(0, at) + edit.new + next.slice(at + edit.old.length);
  }
  return next;
}

/** The document was saved by someone else since it was read: read it again and send the edit against that. */
export class SaveConflict extends Error {
  constructor(readonly revision: number | null) {
    super("Document changed");
  }
}

/**
 * Saves a text document kept somewhere other than the person's own documents (a room's 자료): the whole new text
 * against the revision it was read at. Resolves with the new revision; throws SaveConflict when it moved on.
 */
export type SaveDocumentText = (text: string, revision: number | undefined) => Promise<number>;

/**
 * The save queue of one open document. `revision` and `markdown` are what the page last read; `reload` reads the
 * document again and resolves with what it read.
 */
export function useDocumentEditQueue({
  documentId,
  kind,
  revision,
  markdown,
  reload,
  save,
}: {
  documentId: string;
  kind: "resume" | "markdown" | null;
  revision: number | undefined;
  markdown: string | undefined;
  reload: () => Promise<{ revision?: number; content?: string } | undefined>;
  /** Markdown only. Without it the edits go to the person's own documents. */
  save?: SaveDocumentText;
}) {
  const [state, setState] = useState<DocumentSaveState>("idle");
  /** Counts saves that failed, so fields put the saved text back. */
  const [failures, setFailures] = useState(0);
  /** Revisions this page saved: the page does not announce its own edits as changes. */
  const [own] = useState(() => new Set<number>());
  const live = useRef({ revision, markdown, kind, documentId, reload, save });
  const queue = useRef<Pending[]>([]);
  const timer = useRef<number | null>(null);
  const running = useRef<Promise<void> | null>(null);
  /** The text each open markdown session last asked for, sent or not: its next edit starts from there. */
  const expected = useRef(new Map<string, string>());

  // A newer revision read while nothing is on its way is the one to edit (Harper saved, or this page did).
  useEffect(() => {
    if (!running.current) live.current.revision = revision;
    live.current.markdown = markdown;
    live.current.kind = kind;
    live.current.documentId = documentId;
    live.current.reload = reload;
    live.current.save = save;
  }, [documentId, kind, markdown, reload, revision, save]);

  const send = useCallback(async (batch: Pending[]) => {
    const current = live.current;
    const editId = crypto.randomUUID();
    for (let attempt = 0; ; attempt++) {
      const body =
        current.kind === "resume"
          ? { changes: batch.flatMap((item) => (item.kind === "resume" ? [item.change] : [])) }
          : {
              edits: batch.flatMap((item) =>
                item.kind === "markdown"
                  ? [uniquePassage(current.markdown ?? "", item.edit.old, item.edit.new, item.edit.near)]
                  : []
              ),
            };
      try {
        if (current.save && "edits" in body) {
          const text = applyPassages(current.markdown ?? "", body.edits ?? []);
          if (text === null) throw new Error("The edited passage is no longer there");
          const saved = await current.save(text, current.revision);
          own.add(saved);
          current.revision = saved;
          current.markdown = text;
          await current.reload();
          return;
        }
        const response = await fetchResponseWithInternalAuth(
          `/api/talent/documents/${encodeURIComponent(current.documentId)}/content`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ revision: current.revision, editId, ...body }),
          }
        );
        const payload = (await response.json().catch(() => ({}))) as { revision?: number | null };
        if (response.status === 409) throw new SaveConflict(payload.revision ?? null);
        if (!response.ok) throw new Error("Document edit was not saved");
        if (typeof payload.revision === "number") {
          own.add(payload.revision);
          current.revision = payload.revision;
        }
        const read = await current.reload();
        if (read?.content !== undefined) current.markdown = read.content;
        return;
      } catch (error) {
        if (!(error instanceof SaveConflict) || attempt >= 2) throw error;
        // Harper saved in between: read what it saved and send the same edit against it.
        const read = await current.reload();
        current.revision = read?.revision ?? error.revision ?? current.revision;
        if (read?.content !== undefined) current.markdown = read.content;
      }
    }
  }, [own]);

  const flush = useCallback(async (): Promise<void> => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    // Saves go one at a time; whatever arrives while one is on its way goes next.
    for (;;) {
      while (running.current) await running.current;
      if (!queue.current.length) return;
      const batch = queue.current.splice(0);
      setState("saving");
      running.current = send(batch)
        .then(() => setState(queue.current.length ? "saving" : "saved"))
        .catch(() => {
          // What was not saved is dropped; the page shows what is saved again.
          expected.current.clear();
          setState("failed");
          setFailures((count) => count + 1);
          void live.current.reload();
        })
        .finally(() => {
          running.current = null;
        });
      await running.current;
    }
  }, [send]);

  useEffect(() => {
    flushes.add(flush);
    return () => {
      flushes.delete(flush);
      void flush();
    };
  }, [flush]);

  const schedule = (delay: number) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), delay);
  };

  /** A resume field changed: a later set of the same field replaces one not yet sent. */
  const editResume = useCallback(
    (change: ResumeEditChange, now = false) => {
      const waiting = queue.current;
      const index =
        change.op === "set"
          ? waiting.findIndex((item) => item.kind === "resume" && item.change.op === "set" && item.change.path === change.path)
          : -1;
      if (index >= 0) waiting[index] = { kind: "resume", change };
      else waiting.push({ kind: "resume", change });
      schedule(now ? 0 : SAVE_DELAY_MS);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  /** A markdown block in session `key`, which began as `base` at offset `near`, now reads `text`. */
  const editMarkdown = useCallback(
    (key: string, base: string, text: string, near: number, now = false) => {
      const waiting = queue.current.find((item) => item.kind === "markdown" && item.edit.key === key);
      if (waiting?.kind === "markdown") waiting.edit.new = text;
      else {
        const old = expected.current.get(key) ?? base;
        if (old !== text) queue.current.push({ kind: "markdown", edit: { key, old, new: text, near } });
      }
      expected.current.set(key, text);
      schedule(now ? 0 : SAVE_DELAY_MS);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  /** A block's editing session ended: its last text goes now. */
  const endMarkdown = useCallback(
    (key: string) => {
      void flush().finally(() => expected.current.delete(key));
    },
    [flush]
  );

  return { state, failures, own, editResume, editMarkdown, endMarkdown, flush };
}
