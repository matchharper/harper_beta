import { RESUME_RENDER_VERSION } from "./template";
import Ajv from "ajv";
import { applyResumeChangesWithRecords, type ResumeChange, type ResumeChangeRecord } from "./changes";

export const GENERATED_RESUME_ORIGIN = "harper_generated_resume";
export const RESUME_SCHEMA_VERSION = 1;
export const RESUME_TEMPLATE_VERSION = RESUME_RENDER_VERSION;

export type ResumeEntry = {
  id?: string;
  title: string;
  organization?: string;
  location?: string;
  period?: string;
  description?: string;
  bullets?: string[];
  url?: string;
};
export type ResumeContent = {
  language: "ko" | "en";
  basics: {
    name: string;
    email?: string;
    phone?: string;
    location?: string;
    links?: { label: string; url: string }[];
  };
  experience?: ResumeEntry[];
  education?: ResumeEntry[];
  projects?: ResumeEntry[];
  extracurricular?: ResumeEntry[];
  skills?: { id?: string; title: string; items: string[] }[];
  additional_sections?: {
    id?: string;
    title: string;
    entries: ResumeEntry[];
  }[];
};
export type SourceReference = {
  section: string;
  entry_id?: string;
  kind: "document" | "profile" | "memory" | "message";
  id: string;
};
type ResumeInputMetadata = {
  document_name?: string;
  document_id?: string;
  expected_revision?: number;
  target_role?: { title: string; company?: string };
  source_document_ids?: string[];
  source_refs?: SourceReference[];
};
export type GenerateResumeInput = ResumeInputMetadata &
  (
    | { action: "create"; content: ResumeContent; changes?: never }
    | { action: "update"; changes?: ResumeChange[]; content?: never }
    | { action: "copy"; changes?: ResumeChange[]; content?: never }
  );
export type StructuredResume = {
  schema_version: 1;
  template_version: string;
  content: ResumeContent;
  target_role?: GenerateResumeInput["target_role"];
  source_document_ids: string[];
  source_refs: SourceReference[];
  /**
   * The changes made to this resume since it was copied or written, in order, each as applied with the reason given
   * for it. A copy starts with the changes made in copying it from source_document_ids[0].
   */
  change_log?: ResumeChangeRecord[];
};

const str = () => ({
  type: "string",
  minLength: 1,
  pattern: "\\S",
});
const id = {
  type: "string",
  pattern:
    "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
};
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const arr = (items: unknown) => ({
  type: "array",
  items,
});
const entry = obj(
  {
    id,
    title: str(),
    organization: str(),
    location: str(),
    period: str(),
    description: str(),
    bullets: arr(str()),
    url: str(),
  },
  ["title"]
);

export const GENERATE_RESUME_PARAMETERS = obj(
  {
    action: {
      type: "string",
      enum: ["create", "update", "copy"],
      description:
        "create requires document_name and full content. update requires document_id, expected_revision and scoped changes or a name/source/target update. copy requires the source document_id, expected_revision and a new document_name; changes are optional. Read the current structured document before update or copy.",
    },
    document_name: {
      ...str(),
      description:
        "Filename without .pdf; required for create and copy. Include the person's known name and role/company/language. On update omit unless the user requested renaming or repurposing.",
    },
    document_id: {
      ...id,
      description: "The document to update, or the generated resume to copy.",
    },
    expected_revision: { type: "integer", minimum: 1 },
    target_role: obj({ title: str(), company: str() }, ["title"]),
    source_document_ids: arr(id),
    changes: {
      ...arr(
        obj(
          {
            op: { type: "string", enum: ["set", "add", "remove", "move"] },
            path: {
              ...str(),
              description:
                "JSON pointer relative to content. Select ALL existing objects with id by that exact id, including skill groups: /experience/<entry-id>/description, /skills/<skill-group-id>/items. Never use /skills/0 for an ID-bearing group. Only arrays without item IDs use numeric positions: /experience/<entry-id>/bullets/0, /skills/<skill-group-id>/items/0, /basics/links/0. set replaces only that field; remove deletes the exact field or entry. add appends one new item at a collection path (including a missing optional collection), or inserts before an existing item at its path. Never target id or replace existing entry collections; edit their fields. Escape ~ as ~0 and / as ~1.",
            },
            value: {
              description:
                "New JSON value for set/add; omit for remove and move. New entries must omit id.",
            },
            to: {
              ...str(),
              description:
                "move only: the item of the same list it goes just before (/experience/<entry-id>, /experience/<entry-id>/bullets/0), or that list's - for the end (/experience/-). Positions are as before the move.",
            },
            why: {
              ...str(),
              description:
                "What this change does for the resume's reader, in the person's language. It is kept with the change, and the person sees it beside the change.",
            },
          },
          ["op", "path"]
        )
      ),
      minItems: 1,
    },
    content: obj(
      {
        language: { type: "string", enum: ["ko", "en"] },
        basics: obj(
          {
            name: str(),
            email: str(),
            phone: str(),
            location: str(),
            links: arr(
              obj({ label: str(), url: str() }, ["label", "url"])
            ),
          },
          ["name"]
        ),
        experience: arr(entry),
        education: arr(entry),
        projects: arr(entry),
        extracurricular: arr(entry),
        skills: arr(
          obj({ id, title: str(), items: arr(str()) }, [
            "title",
            "items",
          ])
        ),
        additional_sections: arr(
          obj({ id, title: str(), entries: arr(entry) }, [
            "title",
            "entries",
          ])
        ),
      },
      ["language", "basics"]
    ),
    source_refs: arr(
      obj(
        {
          section: str(),
          entry_id: {
            ...str(),
            description:
              "Optional entry identifier for this source annotation. Preserve its original format; source ownership is verified using kind and id below.",
          },
          kind: {
            type: "string",
            enum: ["document", "profile", "memory", "message"],
          },
          id: {
            ...str(),
            description:
              "Use an owned document UUID, Memory ref number as a string, Career chat message ID, or profile experience:<id>, education:<id>, extra:<id>, or profile:<profileId>. Cite Gmail or other external evidence in the document text using its subject or title, date and source. Omit source_refs when no supported identifier is available.",
          },
        },
        ["section", "kind", "id"]
      )
    ),
  },
  ["action"]
);

const validate = new Ajv({ allErrors: false }).compile(
  GENERATE_RESUME_PARAMETERS
);

// Optional model fields may arrive as empty strings/null. Missing facts are omitted,
// while required fields and unknown properties still go through strict validation.
function omitEmptyOptionalFields(value: unknown, schema: unknown): unknown {
  const rule = schema as {
    properties?: Record<string, unknown>;
    required?: string[];
    items?: unknown;
  };
  if (Array.isArray(value) && rule.items)
    return value.map((item) => omitEmptyOptionalFields(item, rule.items));
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !rule.properties
  )
    return value;
  const normalized = { ...value } as Record<string, unknown>;
  for (const [key, childSchema] of Object.entries(rule.properties)) {
    if (!(key in normalized)) continue;
    // Preserve edit commands exactly; normalize optional facts only after merging.
    if (schema === GENERATE_RESUME_PARAMETERS && key === "changes") continue;
    const child = normalized[key];
    if (
      !rule.required?.includes(key) &&
      (child === null || (typeof child === "string" && !child.trim()))
    )
      delete normalized[key];
    else normalized[key] = omitEmptyOptionalFields(child, childSchema);
  }
  return normalized;
}

export function parseResumeInput(value: unknown): GenerateResumeInput {
  const normalized = omitEmptyOptionalFields(value, GENERATE_RESUME_PARAMETERS);
  // Older saved JSON can contain summary. Accept edits to those documents without
  // carrying that obsolete section into the new JSON, plain text, or PDF.
  if (normalized && typeof normalized === "object" && "content" in normalized) {
    const content = normalized.content;
    if (content && typeof content === "object" && !Array.isArray(content))
      delete (content as Record<string, unknown>).summary;
  }
  if (!validate(normalized))
    throw new Error(
      `Invalid resume input at ${validate.errors?.[0]?.instancePath || "/"}: ${validate.errors?.[0]?.message}`
    );
  const input = structuredClone(normalized) as unknown as GenerateResumeInput;
  if (
    input.action === "create" &&
    (!input.content || input.changes !== undefined)
  )
    throw new Error("create requires content and must not include changes.");
  if (
    input.action === "update" &&
    (input.content !== undefined || (!input.changes && input.document_name === undefined && input.target_role === undefined && input.source_document_ids === undefined && input.source_refs === undefined))
  )
    throw new Error(
      "update requires scoped changes or a name/source/target update and must not include full content."
    );
  if (input.action === "copy" && input.content !== undefined)
    throw new Error("copy must not include full content.");
  if (
    input.action === "create" &&
    (!input.document_name ||
      input.document_id ||
      input.expected_revision !== undefined)
  )
    throw new Error(
      "create requires document_name and must not include document_id or expected_revision."
    );
  if (
    input.action === "update" &&
    (!input.document_id || input.expected_revision === undefined)
  )
    throw new Error("update requires document_id and expected_revision.");
  if (
    input.action === "copy" &&
    (!input.document_name ||
      !input.document_id ||
      input.expected_revision === undefined)
  )
    throw new Error(
      "copy requires document_name, document_id and expected_revision."
    );
  if (
    input.action === "copy" &&
    (input.source_document_ids !== undefined || input.source_refs !== undefined)
  )
    throw new Error("copy records its source document automatically.");
  if (input.action !== "create") return input;
  const checkUrl = (url: string) => {
    const parsed = new URL(url);
    if (!["https:", "http:"].includes(parsed.protocol))
      throw new Error("Resume links must use https or http.");
  };
  input.content.basics.links?.forEach((x) => checkUrl(x.url));
  const all = resumeEntries(input.content);
  all.forEach((x) => {
    if ("url" in x && typeof x.url === "string") checkUrl(x.url);
  });
  const ids = all.flatMap((x) => (x.id ? [x.id] : []));
  if (new Set(ids).size !== ids.length)
    throw new Error("Resume item IDs must be unique.");
  return input;
}

export function resumeEntries(content: ResumeContent): Array<{ id?: string }> {
  return [
    ...(content.experience ?? []),
    ...(content.education ?? []),
    ...(content.projects ?? []),
    ...(content.extracurricular ?? []),
    ...(content.skills ?? []),
    ...(content.additional_sections ?? []).flatMap((s) => [s, ...s.entries]),
  ];
}

export function structureResume(
  input: GenerateResumeInput,
  previous?: StructuredResume,
  /** The person typed this edit on the page: their own words are not Harper's changes and stay out of the log. */
  byPerson = false
): StructuredResume {
  if (input.action !== "create" && !previous)
    throw new Error("Resume edits and copies require the current saved JSON.");
  const applied = input.action === "create" ? null : applyResumeChangesWithRecords(previous!.content, input.changes ?? []);
  const content =
    input.action === "create"
      ? structuredClone(input.content)
      : readResumeContent({
          schema_version: RESUME_SCHEMA_VERSION,
          content: applied!.result,
        });
  // A copy starts its own log; an edit adds to the one it has.
  const changeLog = [
    ...(input.action === "update" ? previous?.change_log ?? [] : []),
    ...(byPerson ? [] : applied?.records ?? []),
  ];
  const previousIds = new Set(
    previous ? resumeEntries(previous.content).map((x) => x.id) : []
  );
  for (const item of resumeEntries(content)) {
    if (input.action === "copy") delete item.id;
    else if (item.id && !previousIds.has(item.id))
      throw new Error(
        "New resume entries must omit id; preserve IDs only from the current document."
      );
    item.id ??= crypto.randomUUID();
  }
  return {
    schema_version: 1,
    template_version: RESUME_TEMPLATE_VERSION,
    content,
    target_role: input.target_role ?? previous?.target_role,
    source_document_ids:
      input.action === "copy"
        ? [input.document_id!]
        : input.source_document_ids ?? previous?.source_document_ids ?? [],
    source_refs:
      input.action === "copy"
        ? []
        : input.source_refs ?? previous?.source_refs ?? [],
    ...(changeLog.length ? { change_log: changeLog } : {}),
  };
}

export function resumeFileName(name: string) {
  const base = name
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .trim()
    .replace(/(?:\.pdf)+$/i, "")
    .trim()
    .slice(0, 180);
  if (!base || /^\.+$/.test(base))
    throw new Error("A document name is required.");
  return `${base}.pdf`;
}

// Validate stored documents at the display/export boundary; never trust arbitrary saved JSON.
export function readResumeContent(value: unknown): ResumeContent {
  const structured = value as Partial<StructuredResume> | null;
  if (structured?.schema_version !== RESUME_SCHEMA_VERSION)
    throw new Error("Unsupported resume schema version.");
  const input = parseResumeInput({
    action: "create",
    document_name: "resume",
    content: structured.content,
  });
  if (input.action !== "create") throw new Error("Invalid resume content.");
  return input.content;
}
