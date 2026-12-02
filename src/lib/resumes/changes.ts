export type ResumeChange = {
  op: "set" | "add" | "remove" | "move";
  path: string;
  value?: unknown;
  /** move: the item it goes just before, in the same list (or that list's `-` for the end). */
  to?: string;
  /** What the change does for the resume's reader; kept with the change for the person to read. */
  why?: string;
};

/**
 * One change as it was applied, for the person to read beside the resume: where it landed, the text before and after
 * (values as stored, entry ids left out), and the reason given with it. Written by the code that applied the change,
 * so the list is exactly what changed.
 */
export type ResumeChangeRecord = {
  op: ResumeChange["op"];
  path: string;
  /** The top-level content field it touched (experience, skills, basics, additional_sections…). */
  section: string;
  /** Headings of the entries on the way, outermost first (an additional section's title, then its entry). */
  entries: string[];
  /** The field inside the last of those entries (bullets, description, period…); absent for a whole entry. */
  field?: string;
  before?: unknown;
  after?: unknown;
  /** move: what it now sits just above (an entry by its heading); absent when it went to the end. after is what moved. */
  above?: unknown;
  why?: string;
};

const owns = (value: object, key: string) =>
  Object.prototype.hasOwnProperty.call(value, key);
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function hasId(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasId);
  return (
    isObject(value) && (owns(value, "id") || Object.values(value).some(hasId))
  );
}

const withoutIds = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(withoutIds)
    : isObject(value) ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "id").map(([key, item]) => [key, withoutIds(item)]))
      : value;

/** An entry's heading as the resume shows it: organization and title, or a group's or section's title. */
const heading = (item: Record<string, unknown>) =>
  [item.organization, item.title].filter((part): part is string => typeof part === "string" && Boolean(part.trim())).join(" · ");

const pointer = (parts: string[]) =>
  parts.map((part) => `/${part.replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");

function arrayIndex(array: unknown[], selector: string, append = false, parentPath = "") {
  if (append && selector === "-") return array.length;
  // Objects with IDs are selected by their stable ID, not their current position.
  const byId = array.findIndex(
    (item) => isObject(item) && item.id === selector
  );
  if (byId !== -1) return byId;
  if (
    !array.some((item) => isObject(item) && owns(item, "id")) &&
    /^(0|[1-9]\d*)$/.test(selector)
  ) {
    const index = Number(selector);
    if (index < array.length || (append && index === array.length))
      return index;
  }
  const ids = array.flatMap((item) =>
    isObject(item) && typeof item.id === "string" ? [item.id] : []
  );
  throw new Error(
    `Resume change target not found at ${JSON.stringify(parentPath + pointer([selector]))}. ` +
    (ids.length
      ? `This collection uses stable entry IDs, not numeric positions. Available IDs: ${JSON.stringify(ids)}. `
      : `This array has ${array.length} items; use a valid numeric index${append ? " or - to append" : ""}. `) +
    "Read the current JSON to identify the intended entry, then retry the complete changes. No edits from this command were saved."
  );
}

function pathParts(path: string) {
  if (!path.startsWith("/") || /~(?![01])/u.test(path))
    throw new Error(
      "Resume change path must be a JSON pointer relative to content."
    );
  const parts = path
    .slice(1)
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  if (
    parts.some(
      (part) =>
        !part ||
        ["__proto__", "prototype", "constructor", "id"].includes(part)
    )
  )
    throw new Error("Invalid resume change path; item IDs cannot be edited.");
  return parts;
}

// Apply to an isolated copy. The caller validates the complete result before saving.
export function applyResumeChanges<T>(original: T, changes: ResumeChange[]): T {
  return applyResumeChangesWithRecords(original, changes).result;
}

/** applyResumeChanges, with a record of each change as applied (ResumeChangeRecord). */
export function applyResumeChangesWithRecords<T>(original: T, changes: ResumeChange[]): { result: T; records: ResumeChangeRecord[] } {
  const result = structuredClone(original);
  const records: ResumeChangeRecord[] = [];
  for (const change of changes) {
    const parts = pathParts(change.path);
    if (
      change.op !== "remove" && change.op !== "move" &&
      (!owns(change, "value") || hasId(change.value))
    )
      throw new Error("Resume changes require a value without item IDs.");
    if ((change.op === "remove" || change.op === "move") && owns(change, "value"))
      throw new Error(`${change.op} must not include a value.`);
    if ((change.op === "move") !== (typeof change.to === "string"))
      throw new Error("move needs to (the item it goes before, or - for the end); other changes take no to.");
    const record: ResumeChangeRecord = { op: change.op, path: change.path, section: parts[0], entries: [] };
    let parent: unknown = result;
    for (const [index, part] of parts.slice(0, -1).entries()) {
      if (Array.isArray(parent)) {
        parent = parent[arrayIndex(parent, part, false, pointer(parts.slice(0, index)))];
        if (isObject(parent) && owns(parent, "id")) { record.entries.push(heading(parent)); delete record.field; }
      } else if (isObject(parent) && owns(parent, part)) {
        parent = parent[part];
        if (index > 0) record.field = part;
      } else throw new Error("Resume change parent not found.");
    }
    const key = parts.at(-1)!;
    if (typeof change.why === "string" && change.why.trim()) record.why = change.why.trim();
    if (change.op === "move") {
      const target = pathParts(change.to!);
      if (!Array.isArray(parent) || target.length !== parts.length || target.slice(0, -1).some((part, index) => part !== parts[index]))
        throw new Error("move reorders one list: path is an item in it and to is another item of the same list, or that list's - for the end.");
      const from = arrayIndex(parent, key, false, pointer(parts.slice(0, -1)));
      let before = arrayIndex(parent, target.at(-1)!, true, pointer(parts.slice(0, -1)));
      if (before === from || before === from + 1) continue;
      const [item] = parent.splice(from, 1);
      if (before > from) before -= 1;
      parent.splice(before, 0, item);
      // An entry is named by its heading; a bullet or an item by its text.
      const named = (value: unknown) => isObject(value) ? heading(value) : value;
      record.after = named(item);
      if (before + 1 < parent.length) record.above = named(parent[before + 1]);
      records.push(record);
      continue;
    }
    if (Array.isArray(parent)) {
      const index = arrayIndex(parent, key, change.op === "add", pointer(parts.slice(0, -1)));
      if (change.op !== "add") record.before = withoutIds(parent[index]);
      if (change.op === "add")
        parent.splice(index, 0, structuredClone(change.value));
      else if (change.op === "remove") parent.splice(index, 1);
      else {
        if (hasId(parent[index]))
          throw new Error(
            "Edit the entry fields instead of replacing an entry."
          );
        parent[index] = structuredClone(change.value);
      }
    } else if (isObject(parent)) {
      if (parts.length > 1) record.field = key;
      if (owns(parent, key) && change.op !== "add") record.before = withoutIds(parent[key]);
      if (change.op === "add") {
        // An optional collection may not exist yet. Add its first entry directly.
        if (Array.isArray(parent[key]))
          parent[key].push(structuredClone(change.value));
        else if (!owns(parent, key))
          parent[key] = [structuredClone(change.value)];
        else throw new Error("Use add on an array, or set on an object field.");
      } else if (change.op === "remove") {
        if (!owns(parent, key))
          throw new Error("Resume change target not found.");
        delete parent[key];
      } else {
        if (hasId(parent[key]))
          throw new Error(
            "Edit individual entries instead of replacing a collection."
          );
        parent[key] = structuredClone(change.value);
      }
    } else throw new Error("Resume change parent must be an object or array.");
    if (change.op !== "remove") record.after = withoutIds(change.value);
    records.push(record);
  }
  return { result, records };
}
