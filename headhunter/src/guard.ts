// What each desk can read and write. This is the wall between a company's confidential
// details and the candidates, and between what a person said and the company: a desk
// simply cannot open the other side's files.
import fs from "node:fs";
import path from "node:path";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import { config } from "./config.js";
import type { DeskId } from "./store.js";

export type Access = "rw" | "r" | "none";

export const SEARCH_SYSTEM_FILES = new Set(["thread.md", "conversations.md", "log.md"]);
export const PERSON_SYSTEM_FILES = new Set(["thread.md", "log.md"]);

// Files that are put in front of a wake whole, every time. Past the size that is shown,
// their reader would be working from a cut-off copy, so they cannot grow past it.
export function alwaysShown(rel: string) {
  const segs = rel.split(path.sep).filter(Boolean);
  const name = segs.at(-1) ?? "";
  if (segs.length === 3 && segs[0] === "searches") return ["STATUS.md", "BRIEF.md", "PITCH.md"].includes(name);
  if (segs.length === 3 && segs[0] === "people") return ["STATUS.md", "PERSON.md"].includes(name);
  return segs.length === 5 && segs[0] === "searches" && segs[2] === "people" && name === "ask.md";
}

// `linked`: for a person desk, the searches that have asked about this person.
export function fileAccess(linked: ReadonlySet<string>, desk: DeskId, rel: string): Access {
  const segs = rel.split(path.sep).filter(Boolean);
  if (segs.length === 0 || segs[0] === ".." || segs[0].startsWith(".")) return "none";
  if (segs[0] === "desk") return "r";
  if (segs[0] === "playbook") return segs[1] === "proposals" ? "rw" : "r";

  const [kind, id] = desk.split("/");
  if (kind === "searches") {
    // What each person said they would want to hear about, kept free of anything said in
    // confidence (PERSON.md), so that a later search can find people Harper already knows.
    if (segs[0] === "people" && segs.length === 3 && segs[2] === "MATCHING.md") return "r";
    if (segs[0] !== "searches" || segs[1] !== id) return "none";
    if (segs.length === 3 && SEARCH_SYSTEM_FILES.has(segs[2])) return "r";
    if (segs[2] === "people" && segs[4] === "report.md") return "r";
    return "rw";
  }
  if (segs[0] === "people" && segs[1] === id) {
    return segs.length === 3 && PERSON_SYSTEM_FILES.has(segs[2]) ? "r" : "rw";
  }
  if (segs[0] === "searches" && linked.has(segs[1])) {
    if (segs.length === 3 && segs[2] === "PITCH.md") return "r";
    if (segs[2] === "people" && segs[3] === id) return segs[4] === "report.md" ? "rw" : "r";
  }
  return "none";
}

// A directory can be listed or searched only when everything under it is readable.
function dirReadable(linked: ReadonlySet<string>, desk: DeskId, rel: string) {
  const segs = rel.split(path.sep).filter(Boolean);
  if (segs[0] === "desk" || segs[0] === "playbook") return true;
  const [kind, id] = desk.split("/");
  // A search's view holds nothing under people/ but MATCHING.md files (openView).
  if (kind === "searches") return (segs[0] === "searches" && segs[1] === id) || (segs[0] === "people" && segs.length <= 2);
  if (segs[0] === "people" && segs[1] === id) return true;
  return segs[0] === "searches" && segs[2] === "people" && segs[3] === id && linked.has(segs[1]);
}

function sizeAfter(tool: string, args: Record<string, unknown>, file: string) {
  if (tool === "Write") return String(args.content ?? "").length;
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const [from, to] = [String(args.old_string ?? ""), String(args.new_string ?? "")];
  const times = args.replace_all && from ? current.split(from).length - 1 : 1;
  return current.length + times * (to.length - from.length);
}

const deny = (reason: string) => ({
  hookSpecificOutput: { hookEventName: "PreToolUse" as const, permissionDecision: "deny" as const, permissionDecisionReason: reason },
});

export function fileGuard(linked: ReadonlySet<string>, workspace: string, desk: DeskId): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const tool = input.tool_name;
    const args = (input.tool_input ?? {}) as Record<string, unknown>;
    const rel = (p: unknown) => path.relative(workspace, path.resolve(workspace, String(p)));

    if (tool === "Read" || tool === "Write" || tool === "Edit") {
      const access = fileAccess(linked, desk, rel(args.file_path));
      if (access === "none") return deny(`${rel(args.file_path)} is outside what this desk can open.`);
      if (tool !== "Read" && access !== "rw") return deny(`${rel(args.file_path)} is read-only for this desk.`);
      if (tool !== "Read" && alwaysShown(rel(args.file_path))) {
        const size = sizeAfter(tool, args, path.resolve(workspace, String(args.file_path)));
        if (size > config.coreFileChars) {
          return deny(
            `${rel(args.file_path)} would be ${size} characters. It is shown whole at the start of a wake only up to ${config.coreFileChars}, so it cannot be longer than that. Keep in it what is true now; what happened earlier is already in log.md and thread.md, and longer material can live in another file.`,
          );
        }
      }
      return {};
    }
    if (tool === "Glob" || tool === "Grep") {
      const pattern = String(args.pattern ?? "") + String(args.glob ?? "");
      if (pattern.includes("..") || (tool === "Glob" && path.isAbsolute(String(args.pattern)))) {
        return deny("Use a pattern relative to `path`, without `..`.");
      }
      // Without a path the search would start at the workspace root, which holds other
      // desks. It starts in this desk's own folder instead.
      if (args.path === undefined) {
        return { hookSpecificOutput: { hookEventName: "PreToolUse" as const, permissionDecision: "allow" as const, updatedInput: { ...args, path: path.join(workspace, desk) } } };
      }
      const target = rel(args.path);
      const ok = dirReadable(linked, desk, target) || fileAccess(linked, desk, target) !== "none";
      return ok ? {} : deny(`${target || "The workspace root"} is outside what this desk can open. Your folder is ${desk}.`);
    }
    if (tool.startsWith("mcp__harper__")) return {};
    return deny(`${tool} is not available to this desk.`);
  };
}

// The researcher reads one directory (simulations) or nothing on disk (live).
export function readOnlyGuard(root: string | null): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const tool = input.tool_name;
    const args = (input.tool_input ?? {}) as Record<string, unknown>;
    if (tool === "WebSearch" || tool === "WebFetch" || tool.startsWith("mcp__data__")) return {};
    if (root && (tool === "Read" || tool === "Glob" || tool === "Grep")) {
      const target = path.resolve(root, String(args.file_path ?? args.path ?? "."));
      const inside = target === root || target.startsWith(root + path.sep);
      const pattern = String(args.pattern ?? "") + String(args.glob ?? "");
      if (inside && !pattern.includes("..") && !(tool === "Glob" && path.isAbsolute(String(args.pattern)))) return {};
    }
    return deny(`${tool} is not available here, or the path is outside the directory you were given.`);
  };
}
