import type { OffloadEntry } from "@/lib/career/harper/types";

/** README "읽기와 맥락 계약" 6: non-read results over this size are saved and previewed. */
export const OFFLOAD_THRESHOLD_CHARS = 30_000;
export const OFFLOAD_PREVIEW_CHARS = 2_000;

/**
 * Results that always arrive in full. `read` is the reading itself. A search's page of options (30 at most,
 * the rest in the search's candidates.md) is what the choice is made from: offloaded, it showed two options and
 * the rest took a step of reading each time (three steps in one recommendation reply, 2026-11-25). Role reads
 * are asked for in full: offloaded, the preview was read back whole in 7 of 11 recommendation replies (2026-11-26).
 * Company reads too (10 companies at most): five names read with their summaries came to 33,893 characters, the
 * preview showed one company, and the reply took another step to read one again and search the web (2026-12-02).
 */
const NEVER_OFFLOADED = new Set(["read", "search_opportunities", "get_role_context", "read_companies"]);

/**
 * Large tool results of one run. They stay readable with `read` at
 * `tool-results/<callId>.txt` and travel with the reply checkpoint.
 */
export class OffloadStore {
  private readonly entries = new Map<string, OffloadEntry>();

  constructor(readonly replyId: string, saved: OffloadEntry[] = []) {
    for (const entry of saved) this.entries.set(entry.path, entry);
  }

  /** Returns what the model sees: the text itself, or a factual header and a preview. */
  maybeOffload(args: { tool: string; callId: string; text: string }): string {
    if (NEVER_OFFLOADED.has(args.tool) || args.text.length <= OFFLOAD_THRESHOLD_CHARS) return args.text;
    const safeId = args.callId.replace(/[^A-Za-z0-9_.-]/g, "_") || String(this.entries.size + 1);
    const path = `tool-results/${safeId}.txt`;
    this.entries.set(path, { path, tool: args.tool, callId: args.callId, createdAt: new Date().toISOString(), text: args.text });
    const preview = args.text.slice(0, OFFLOAD_PREVIEW_CHARS);
    return `Saved as ${path} · ${args.text.length.toLocaleString("en-US")} chars · first ${preview.length.toLocaleString("en-US")} below\n${preview}`;
  }

  read(path: string): OffloadEntry | undefined {
    return this.entries.get(path.replace(/^\/+/, ""));
  }

  list(): OffloadEntry[] {
    return [...this.entries.values()];
  }

  snapshot(): OffloadEntry[] {
    return this.list();
  }
}
