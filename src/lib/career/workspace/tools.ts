/**
 * The four file tools: read, write, edit, search (README 6.3 and "읽기와 맥락 계약").
 * They call the reply's WorkspaceSession; the results are the facts the session returns.
 * How to continue a long read is said once, here, never in results.
 */
import type { HarperToolContext, HarperToolDefinition } from "@/lib/career/harper/tools/registry";
import type { WorkspaceResult } from "./session";

const CHANNELS: HarperToolDefinition["channels"] = ["web_chat", "email", "voice", "background"];

const READ_DESCRIPTION = `Read a file or list a folder of the workspace: your files about this person (USER.md, HARPER.md, PREFERENCES.md, TO_BRING_UP.md, goals/, companies/, journal/), Career home (action_items.md, home.md, appointments.md), what the server recorded (records/), profile.md, documents/, shared company material (shared/companies/), the person's Gmail (mail/) and Calendar (calendar/<YYYY-MM-DD>..<YYYY-MM-DD>), skills/, docs/ and tool-results/. "/" lists the top level.
A folder lists its entries newest first, two levels deep, with each file's size in tokens; past 50 entries the result gives a cursor for the next page.
A file comes back with numbered lines, whole when it fits one read (25,000 tokens in chat, 10,000 in background runs). A longer file returns its first lines under a line such as "lines 1–180 of 640 · 9,800 of 31,200 tokens · next offset 181"; reading again with that offset continues it. limit caps the lines; pages reads pages of a paged document ("3-5").
The first line names the file's revision, which a whole-file write needs.`;

const WRITE_DESCRIPTION = `Create a file, or replace a whole file. A new file: path. Replacing one: path@revision, where revision is the one at which you saw the whole file, in your input or by reading it to the end; content is the complete new text and anything left out is gone. goals/<name>/GOAL.md creates a goal; its first "# " line is the goal's title. In files made of rows (USER.md, companies/, home.md, appointments.md, action_items.md), a row is a line and the indented lines under it: a write by path adds its rows, and path@revision makes them the whole file.`;

const EDIT_DESCRIPTION = `Change part of a file. Each {old, new} replaces old, which must appear exactly once in the file, copied without the line numbers; otherwise nothing changes and the result says how many times it appears. old "" appends new at the end; new "" removes old. Edits apply in order, all or none.
In files made of rows (USER.md, companies/<company>.md, home.md, appointments.md, action_items.md) a row starts with a marker such as [m12 · 2026-11-20] and indented lines continue it. Removing a marker or emptying a row's text deletes the row, changed text updates it, and a line without a marker adds a row in the section above it. In USER.md a line starting with [brief] adds a Brief row ("label: content"), and moving a Memory row to another section changes how much it counts for matching.`;

const SEARCH_DESCRIPTION = `Find where something is in the workspace: each place's file, lines, date and a ~500-character excerpt, best first; 10 by default, up to 50, and the match count. Words match anywhere, including companies and titles searches evaluated; Memory rows also match by meaning. path narrows to a folder or file; mail/ searches the person's Gmail with Gmail syntax (from:company.com), and shared/companies/ the shared company material. since keeps places dated on or after that date; company keeps places about one company (name, site or workspace ID). Older dated records rank lower, except facts the person said or confirmed.`;

const text = { type: "string" };

function result(value: WorkspaceResult) {
  return { ok: value.ok, ...(value.path ? { path: value.path } : {}), ...(value.revision ? { revision: value.revision } : {}), modelOutput: value.text };
}

function session(context: HarperToolContext) {
  if (!context?.workspace) throw new Error("The workspace is unavailable in this run.");
  return context.workspace;
}

const integer = (value: unknown) => {
  const number = Number(value);
  return value === undefined || value === null || value === "" || !Number.isFinite(number) ? undefined : Math.floor(number);
};
const optionalText = (value: unknown) => typeof value === "string" && value.trim() ? value : undefined;

export const WORKSPACE_TOOLS: HarperToolDefinition[] = [
  {
    name: "read",
    description: READ_DESCRIPTION,
    parameters: {
      type: "object",
      properties: {
        path: text,
        offset: { type: "integer", description: "First line to return, from 1." },
        limit: { type: "integer", description: "Most lines to return." },
        cursor: text,
        pages: text,
      },
      required: ["path"],
      additionalProperties: false,
    },
    channels: CHANNELS,
    legacy: [
      "read_talent_context", "read_notes", "read_recommended_opportunities", "read_talent_activity_events",
      "read_agent_messages", "read_company_connections", "read_profile", "list_profiles", "read_document",
      "list_documents", "read_talent_schedules", "list_schedules", "read_schedule", "list_matchings",
      "read_matching", "read_career_coaching_list", "read_calendar",
    ],
    async execute(input, context) {
      return result(await session(context).readResult({
        path: String(input.path ?? ""),
        offset: integer(input.offset),
        limit: integer(input.limit),
        cursor: optionalText(input.cursor),
        pages: optionalText(input.pages),
      }, { callId: context.toolCallId ?? undefined, toolContext: context }));
    },
  },
  {
    name: "write",
    description: WRITE_DESCRIPTION,
    parameters: {
      type: "object",
      properties: { path: text, content: text },
      required: ["path", "content"],
      additionalProperties: false,
    },
    channels: CHANNELS,
    legacy: ["upsert_note", "upsert_matching"],
    async execute(input, context) {
      return result(await session(context).writeResult(
        { path: String(input.path ?? ""), content: typeof input.content === "string" ? input.content : "" },
        { callId: context.toolCallId ?? undefined, toolContext: context },
      ));
    },
  },
  {
    name: "edit",
    description: EDIT_DESCRIPTION,
    parameters: {
      type: "object",
      properties: {
        path: text,
        edits: {
          type: "array",
          items: { type: "object", properties: { old: text, new: text }, required: ["old", "new"], additionalProperties: false },
        },
      },
      required: ["path", "edits"],
      additionalProperties: false,
    },
    channels: CHANNELS,
    legacy: ["write_talent_context", "upsert_talent_schedules", "manage_content_suggestions", "manage_action_items"],
    async execute(input, context) {
      const edits = Array.isArray(input.edits)
        ? input.edits.map(edit => ({
          old: typeof (edit as Record<string, unknown>)?.old === "string" ? (edit as Record<string, string>).old : "",
          new: typeof (edit as Record<string, unknown>)?.new === "string" ? (edit as Record<string, string>).new : "",
        }))
        : [];
      return result(await session(context).editResult(
        { path: String(input.path ?? ""), edits },
        { callId: context.toolCallId ?? undefined, toolContext: context },
      ));
    },
  },
  {
    name: "search",
    description: SEARCH_DESCRIPTION,
    parameters: {
      type: "object",
      properties: {
        query: text,
        path: text,
        since: { type: "string", description: "A date such as 2026-11-01." },
        company: text,
        limit: { type: "integer" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    channels: CHANNELS,
    legacy: ["search_connected_gmail"],
    async execute(input, context) {
      return result(await session(context).searchResult({
        query: String(input.query ?? ""),
        path: optionalText(input.path),
        since: optionalText(input.since),
        company: optionalText(input.company),
        limit: integer(input.limit),
      }, { callId: context.toolCallId ?? undefined, toolContext: context }));
    },
  },
];
