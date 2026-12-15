import { createContext, memo, useContext, useState } from "react";
import type { ResumeContent } from "@/lib/resumes/schema";
import type { ResumeEditChange } from "./documentEditing";
import { EditableText } from "./EditableText";
import {
  RESUME_SKILLS_SECTION,
  resumeBlockKey,
  resumeEntryGroups,
  resumeSkillGroups,
  resumeSkillsTitle,
  type ResumeEntryField,
  type ResumeEntryGroup,
} from "./resumeDiff";

/**
 * Blocks to light up once, by the keys `diffResume` returns. `phase` flips on every change so a block changed
 * twice in a row lights up twice (career-dots-documents.css restarts the animation when the value differs).
 */
export type DocumentFlash = { phase: "a" | "b"; keys: ReadonlySet<string> };

type Mark = (key: string) => DocumentFlash["phase"] | undefined;

/** How the outline saves the person's edits; absent where it is only shown. */
export type ResumeOutlineEditing = {
  change: (change: ResumeEditChange, now?: boolean) => void;
  /** Bumped when edits failed to save, so fields show the saved text again. */
  resetKey: number;
};

const EditingContext = createContext<ResumeOutlineEditing | null>(null);

type FieldTag = "span" | "p" | "h2" | "h3" | "h4" | "dt" | "dd" | "li";

/**
 * One piece of the resume's text at its JSON path. Editable, every change saves as a set of that field; emptied,
 * an optional field is removed and a required one (`required`) keeps its saved text.
 */
function Field({
  as,
  path,
  value,
  required = false,
  toValue,
  ...rest
}: {
  as: FieldTag;
  path: string | null;
  value: string;
  required?: boolean;
  /** The saved value for the typed text (skills are a list typed with commas). */
  toValue?: (text: string) => unknown;
  className?: string;
  "data-flash"?: string;
  onEnter?: (text: string) => void;
}) {
  const editing = useContext(EditingContext);
  if (!editing || !path) {
    const Tag = as;
    return (
      <Tag className={rest.className} data-flash={rest["data-flash"]}>
        {value}
      </Tag>
    );
  }
  const save = (text: string, now: boolean) => {
    const typed = text.trim();
    if (typed === value.trim()) return;
    editing.change({ op: "set", path, value: toValue ? toValue(typed) : typed }, now);
  };
  return (
    <EditableText
      as={as}
      value={value}
      resetKey={editing.resetKey}
      className={rest.className}
      data-flash={rest["data-flash"]}
      onEnter={rest.onEnter}
      onText={(text) => {
        if (text.trim()) save(text, false);
      }}
      onDone={(text) => {
        if (text.trim()) return save(text, true);
        if (required) return false;
        if (value.trim()) editing.change({ op: "remove", path }, true);
      }}
    />
  );
}

/** A JSON-pointer step for an id or key. */
const step = (value: string) => value.replace(/~/g, "~0").replace(/\//g, "~1");

/** Where an entry lives in the resume JSON; null for one saved without an id (known only by its place). */
function entryPath(groupKey: string, entryKey: string) {
  if (entryKey.includes("#")) return null;
  if (groupKey.startsWith("additional/")) {
    const section = groupKey.slice("additional/".length);
    return section.startsWith("#") ? null : `/additional_sections/${step(section)}/entries/${step(entryKey)}`;
  }
  return `/${groupKey}/${step(entryKey)}`;
}

const webUrl = (value: string) => (/^https?:\/\//i.test(value.trim()) ? value.trim() : null);

/** A link as the resume prints it (no scheme); only http(s) addresses open. */
function OutlineLink({ url }: { url: string }) {
  const href = webUrl(url);
  const text = url.trim().replace(/^https?:\/\//i, "");
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  ) : (
    <>{text}</>
  );
}

function OutlineEntry({
  item,
  groupKey,
  organizationFirst,
  mark,
}: {
  item: ResumeEntryGroup["entries"][number];
  groupKey: string;
  organizationFirst: boolean;
  mark: Mark;
}) {
  const { key, entry } = item;
  const editing = useContext(EditingContext);
  const base = editing ? entryPath(groupKey, key) : null;
  const at = (name: string) => (base ? `${base}/${name}` : null);
  const bullets = entry.bullets ?? [];
  // A bullet being written under another (Enter). It saves as it is typed: the first letters add it, the rest set
  // it. It stays the one being typed in until the person leaves it, standing in for the saved bullet it became.
  const [draft, setDraft] = useState<{ after: number; count: number; added: boolean } | null>(null);
  const draftAt = draft ? draft.after + 1 : -1;
  const draftSaved = draft !== null && draft.added && bullets.length > draft.count;
  const newBullet = base ? (after: number) => setDraft({ after, count: bullets.length, added: false }) : undefined;
  const typeDraft = (text: string, now: boolean) => {
    if (!base || !editing || !draft) return;
    const typed = text.trim();
    if (!typed) return;
    if (!draft.added) {
      setDraft({ ...draft, added: true });
      editing.change(
        {
          op: "add",
          path: draftAt < draft.count ? `${base}/bullets/${draftAt}` : `${base}/bullets`,
          value: typed,
        },
        now
      );
    } else editing.change({ op: "set", path: `${base}/bullets/${draftAt}`, value: typed }, now);
  };
  const draftItem =
    draft && base ? (
      <EditableText
        key="draft"
        as="li"
        value=""
        autoFocus
        onText={(text) => typeDraft(text, false)}
        onDone={(text) => {
          if (text.trim()) typeDraft(text, true);
          else if (draft.added && editing) editing.change({ op: "remove", path: `${base}/bullets/${draftAt}` }, true);
          setDraft(null);
        }}
      />
    ) : null;
  // Education and experience lead with the organization and put the role under it; other sections the reverse.
  const headingField: ResumeEntryField = organizationFirst && entry.organization ? "organization" : "title";
  const subtitleField: ResumeEntryField | null = organizationFirst
    ? entry.organization
      ? "title"
      : null
    : entry.organization
      ? "organization"
      : null;
  const field = (name: ResumeEntryField) => mark(resumeBlockKey.field(key, name));
  return (
    <article className="career-dots-resume-entry" data-flash={mark(resumeBlockKey.entry(key))}>
      <div className="career-dots-resume-row">
        <Field
          as="h4"
          path={at(headingField)}
          value={entry[headingField] ?? ""}
          required={headingField === "title"}
          data-flash={field(headingField)}
        />
        {entry.period ? (
          <Field
            as="p"
            className="career-dots-resume-aside"
            path={at("period")}
            value={entry.period}
            data-flash={field("period")}
          />
        ) : null}
      </div>
      {subtitleField || entry.location ? (
        <div className="career-dots-resume-row" data-secondary="">
          {subtitleField ? (
            <Field
              as="p"
              path={at(subtitleField)}
              value={entry[subtitleField] ?? ""}
              required={subtitleField === "title"}
              data-flash={field(subtitleField)}
            />
          ) : (
            <span />
          )}
          {entry.location ? (
            <Field
              as="p"
              className="career-dots-resume-aside"
              path={at("location")}
              value={entry.location}
              data-flash={field("location")}
            />
          ) : null}
        </div>
      ) : null}
      {entry.description ? (
        <Field
          as="p"
          className="career-dots-resume-text"
          path={at("description")}
          value={entry.description}
          data-flash={field("description")}
          onEnter={newBullet ? () => newBullet(-1) : undefined}
        />
      ) : null}
      {bullets.length || draftItem ? (
        <ul>
          {draft?.after === -1 ? draftItem : null}
          {bullets.map((bullet, index) => [
            draftSaved && index === draftAt ? null : <Field
              key={index}
              as="li"
              path={at(`bullets/${index}`)}
              value={bullet}
              data-flash={mark(resumeBlockKey.bullet(key, index))}
              onEnter={newBullet ? () => newBullet(index) : undefined}
            />,
            draft?.after === index ? draftItem : null,
          ])}
        </ul>
      ) : null}
      {entry.url ? (
        editing && base ? (
          <Field
            as="p"
            className="career-dots-resume-url"
            path={at("url")}
            value={entry.url}
            data-flash={field("url")}
          />
        ) : (
          <p className="career-dots-resume-url" data-flash={field("url")}>
            <OutlineLink url={entry.url} />
          </p>
        )
      ) : null}
    </article>
  );
}

function OutlineSection({ group, mark }: { group: ResumeEntryGroup; mark: Mark }) {
  // An added section's title is the person's to change; the built-in ones are named by the resume's language.
  const section = group.key.startsWith("additional/") ? group.key.slice("additional/".length) : null;
  return (
    <section className="career-dots-resume-section">
      <Field
        as="h3"
        path={section && !section.startsWith("#") ? `/additional_sections/${step(section)}/title` : null}
        value={group.title}
        required
        data-flash={mark(resumeBlockKey.section(group.key))}
      />
      {group.entries.map((item) => (
        <OutlineEntry
          key={item.key}
          item={item}
          groupKey={group.key}
          organizationFirst={group.organizationFirst}
          mark={mark}
        />
      ))}
    </section>
  );
}

/**
 * A resume Harper keeps as JSON, drawn in the app's own type: the same order and wording as the PDF, with no
 * pages, fonts or frame to load. It is what a resume's page shows first; the PDF is one switch away.
 */
export const ResumeOutline = memo(function ResumeOutline({
  content,
  flash,
  editing = null,
}: {
  content: ResumeContent;
  flash?: DocumentFlash | null;
  /** The person edits the resume in place; every field saves as they type. */
  editing?: ResumeOutlineEditing | null;
}) {
  const mark: Mark = (key) => (flash?.keys.has(key) ? flash.phase : undefined);
  const groups = resumeEntryGroups(content);
  const skills = resumeSkillGroups(content);
  const { basics } = content;
  const links = (basics.links ?? []).filter((link) => link.url?.trim());
  const contact = (["email", "phone", "location"] as const).flatMap((name) =>
    basics[name] ? [{ name, value: basics[name]! }] : []
  );
  return (
    // The person's own words: the translation runtime leaves them as written.
    <EditingContext.Provider value={editing}>
    <div
      className="career-dots-resume"
      lang={content.language}
      data-career-i18n-skip="true"
      data-editing={editing ? "" : undefined}
    >
      <header className="career-dots-resume-head">
        <Field as="h2" path="/basics/name" value={basics.name} required data-flash={mark(resumeBlockKey.name)} />
        {contact.length || links.length ? (
          <p className="career-dots-resume-contact" data-flash={mark(resumeBlockKey.contact)}>
            {contact.map(({ name, value }) => (
              <Field key={name} as="span" path={`/basics/${name}`} value={value} />
            ))}
            {(basics.links ?? []).map((link, index) =>
              link.url?.trim() ? (
                editing ? (
                  <Field key={`link:${index}`} as="span" path={`/basics/links/${index}/url`} value={link.url} required />
                ) : (
                  <span key={`link:${index}`}>
                    <OutlineLink url={link.url} />
                  </span>
                )
              ) : null
            )}
          </p>
        ) : null}
      </header>
      {groups
        .filter((group) => group.placement === "main")
        .map((group) => (
          <OutlineSection key={group.key} group={group} mark={mark} />
        ))}
      {skills.length ? (
        <section className="career-dots-resume-section">
          <h3 data-flash={mark(resumeBlockKey.section(RESUME_SKILLS_SECTION))}>{resumeSkillsTitle(content)}</h3>
          <dl className="career-dots-resume-skills">
            {skills.map(({ key, skill }) => {
              const path = key.includes("#") ? null : `/skills/${step(key)}`;
              return (
                <div key={key} data-flash={mark(resumeBlockKey.skill(key))}>
                  <Field as="dt" path={path && `${path}/title`} value={skill.title} required />
                  <Field
                    as="dd"
                    path={path && `${path}/items`}
                    value={skill.items.join(", ")}
                    required
                    toValue={(text) => text.split(/\s*,\s*/).filter(Boolean)}
                  />
                </div>
              );
            })}
          </dl>
        </section>
      ) : null}
      {groups
        .filter((group) => group.placement === "additional")
        .map((group) => (
          <OutlineSection key={group.key} group={group} mark={mark} />
        ))}
    </div>
    </EditingContext.Provider>
  );
});
