"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Undo2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { BareButton, MuteButton } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import type { CareerDocumentContent } from "@/hooks/career/useCareerDocumentContent";
import { useCareerT } from "@/i18n/useCareerT";
import {
  readResumeAnswer,
  toggleResumeChange,
  writeResumeAnswer,
  type ResumeItemChange,
  type ResumeItemRecord,
} from "@/lib/career/forms/resumeItem";
import {
  reviewResume,
  reviewedLine,
  reviewedText,
  type ResumeReviewModel,
  type ReviewedText,
  type ReviewList,
  type ReviewNode,
  type ReviewObject,
  type ReviewText,
} from "@/lib/career/forms/resumeReview";
import { getCareerFormContent, type CareerFormItem, type CareerFormValue, type ResumeAnswer } from "@/lib/career/forms/schema";
import { keptShare, resumeWordDiff } from "@/lib/resumes/textDiff";
import { cn } from "@/lib/utils";
import { EditableText } from "../documents/EditableText";
import { DotsSegment } from "../dots/CareerDotsControls";
import { CareerPanelPage, panelScroller, useCareerPanelPage } from "../CareerPanelPage";
import { ResumeChangesDocument } from "./ResumeChanges";

/**
 * The resume item of a form (theme B): a small view of the resume that goes out, and, opened, the whole resume with
 * every change Harper made marked on its line. It opens as a page of the panel the form is in, with only its buttons
 * floating over it. Each change has its box at the right edge; 원본 shows the resume as it was in the same place, and
 * any line can be typed over. What they keep and type is the form's answer (resumeItem.ts):
 * the resume itself is made when they approve.
 */

type Mode = "edited" | "original";
type Review = {
  mode: Mode;
  answer: ResumeAnswer;
  kept: ReadonlySet<string>;
  records: ReadonlyMap<string, ResumeItemRecord>;
  disabled: boolean;
  /** Shown small on the form: text only. */
  still: boolean;
  toggle: (ids: string, keep: boolean) => void;
  type: (place: string, text: string | null) => void;
};

/** The resume the item starts from, read without counting as the person opening that document. */
function useBaseResume(documentId: string | undefined, revision: number | undefined) {
  const { fetchWithAuth } = useCareerApi();
  return useQuery({
    queryKey: ["career-resume-review", documentId, revision],
    enabled: Boolean(documentId),
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`/api/talent/documents/${encodeURIComponent(documentId!)}/content?refresh=1`, { signal });
      if (!response.ok) throw new Error("Resume unavailable");
      const data = (await response.json()) as CareerDocumentContent;
      // Changed since the form was made: its lines are no longer the ones the changes were written for.
      return data.resume && (revision === undefined || data.revision === revision) ? data.resume : null;
    },
  });
}

const marksOf = (node: ReviewNode | undefined): string[] =>
  node
    ? [node.added, node.removed, ...(node.moved ?? []), ...(node.kind === "text" ? node.sets.map((set) => set.id) : [])].filter(
        (id): id is string => Boolean(id)
      )
    : [];
const unique = (ids: string[]) => [...new Set(ids)];
const isText = (node: ReviewNode | undefined): node is ReviewText => node?.kind === "text";
const isList = (node: ReviewNode | undefined): node is ReviewList => node?.kind === "list";

/** Whether a line stands in the resume being shown, and how. */
function stateOf(node: ReviewNode, review: Review): "same" | "added" | "removed" | "left-out" | "absent" {
  if (review.mode === "original") return node.added ? "absent" : "same";
  if (node.added && !review.kept.has(node.added)) return review.still ? "absent" : "left-out";
  if (node.removed && review.kept.has(node.removed)) return review.still ? "absent" : "removed";
  return node.added ? "added" : "same";
}

type Changed = {
  ids: string[];
  /** Their own wording there, and how to take it back. */
  typed?: string[];
};

const shownIds = (ids: string[], review: Review) =>
  review.mode === "edited" && !review.still ? unique(ids).filter((id) => review.records.has(id)) : [];

/** The changes of one line or entry, at the right edge: each with its reason and its box. */
function Aside({ ids, typed, review }: Changed & { review: Review }) {
  const t = useCareerT();
  const shown = shownIds(ids, review);
  const own = review.mode === "edited" && !review.still && typed?.length ? typed : null;
  if (!shown.length && !own) return null;
  const names: Record<ResumeItemRecord["op"], string> = {
    add: t("career.resume.review.added", "추가"),
    remove: t("career.resume.review.removed", "삭제"),
    set: t("career.resume.review.rewritten", "수정"),
    move: t("career.resume.review.moved", "순서 변경"),
  };
  return (
    <div className="career-resume-review-aside">
      {shown.map((id) => {
        const record = review.records.get(id)!;
        const keep = review.kept.has(id);
        return (
          <label key={id} className="career-resume-review-change" data-op={record.op} data-dropped={keep ? undefined : ""}>
            <span className="career-resume-review-op">{names[record.op]}</span>
            <Checkbox
              size="medium"
              disabled={review.disabled}
              checked={keep}
              onChange={(event) => review.toggle(id, event.target.checked)}
              aria-label={`${names[record.op]}: ${t("career.forms.resume.keep", "이 변경 넣기")}`}
              className={cn(review.disabled && "disabled:opacity-100")}
            />
            {record.why ? <span className="career-resume-review-why">{record.why}</span> : null}
          </label>
        );
      })}
      {own ? (
        <div className="career-resume-review-change" data-op="own">
          <span className="career-resume-review-op">{t("career.resume.review.own", "직접 고침")}</span>
          {review.disabled ? null : (
            <BareButton
              type="button"
              aria-label={t("career.resume.review.undo_own", "고치기 전으로 되돌리기")}
              className="career-resume-review-undo"
              onClick={() => own.forEach((place) => review.type(place, null))}
            >
              <Undo2 aria-hidden />
            </BareButton>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** One line of the resume with the changes on it. */
function Row({ ids, typed, review, children, className }: Changed & { review: Review; children: ReactNode; className?: string }) {
  const shown = shownIds(ids, review);
  const moved = shown.some((id) => review.records.get(id)!.op === "move" && review.kept.has(id));
  return (
    <div
      className={cn("career-resume-review-row", className)}
      data-change={shown.length ? "" : undefined}
      data-moved={moved ? "" : undefined}
    >
      <div className="career-resume-review-body">{children}</div>
      <Aside ids={ids} typed={typed} review={review} />
    </div>
  );
}

/** The old words struck and the new ones marked; two lines when less than half of the old one stayed. */
function Marked({ before, after, own }: { before: string; after: string; own: boolean }) {
  const added = own ? "own" : "added";
  if (keptShare(before, after) < 0.5)
    return (
      <>
        <del>{before}</del>
        <br />
        <ins data-mark={added}>{after}</ins>
      </>
    );
  return (
    <>
      {resumeWordDiff(before, after).map((token, index, all) =>
        token.kind === "same" || !token.text.trim() ? (
          <span key={index}>{token.text}</span>
        ) : token.kind === "removed" ? (
          <span key={index}>
            <del>{token.text}</del>
            {all[index + 1]?.kind === "added" ? " " : null}
          </span>
        ) : (
          <ins key={index} data-mark={added}>{token.text}</ins>
        )
      )}
    </>
  );
}

/**
 * Leaving a line for another one by a press: the marks come back and lines shift, so it waits for that press to end,
 * or the press would land on whatever moved under it.
 */
function useSettleAfterPress() {
  const pressed = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const watch = () => {
    stop.current?.();
    pressed.current = false;
    const down = () => {
      pressed.current = true;
    };
    window.addEventListener("pointerdown", down, true);
    stop.current = () => window.removeEventListener("pointerdown", down, true);
  };
  const settle = (done: () => void) => {
    stop.current?.();
    stop.current = null;
    if (!pressed.current) return done();
    const end = () => {
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      // After the click that follows it.
      window.setTimeout(done);
    };
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
  };
  return { watch, settle };
}

type FieldTag = "span" | "p" | "h2" | "h3" | "h4" | "dt" | "dd";

/** A text of the resume as it goes out: its changes marked, and typed over where it stands. */
function ReviewField({ as: Tag, text, review, editable, className }: {
  as: FieldTag;
  text: ReviewedText;
  review: Review;
  editable: boolean;
  className?: string;
}) {
  const t = useCareerT();
  const [editing, setEditing] = useState<"typed" | "opened" | null>(null);
  const press = useSettleAfterPress();
  if (review.mode === "original") return <Tag className={className}>{text.original ?? ""}</Tag>;
  if (review.still) return <Tag className={className}>{text.text}</Tag>;
  const marked = text.original !== null ? text.original !== text.text : text.typed;
  const canEdit = editable && text.place !== null && !review.disabled;
  if (canEdit && (editing || !marked))
    return (
      <EditableText
        as={Tag}
        className={className}
        value={text.text}
        autoFocus={editing === "opened"}
        onFocus={() => {
          // A press that opened this line has not ended yet: watch from the next one.
          window.setTimeout(press.watch);
          setEditing((now) => now ?? "typed");
        }}
        onText={(typed) => {
          if (typed.trim()) review.type(text.place!, typed);
        }}
        onDone={(typed) => {
          press.settle(() => setEditing(null));
          // Emptied: the line keeps the words it had. Leaving one out is what Harper's boxes are for.
          if (!typed.trim()) review.type(text.place!, null);
          return Boolean(typed.trim());
        }}
      />
    );
  const shown = marked ? (
    text.original !== null ? (
      <Marked before={text.original} after={text.text} own={text.typed} />
    ) : (
      <ins data-mark="own">{text.text}</ins>
    )
  ) : (
    text.text
  );
  return canEdit ? (
    <Tag
      className={className}
      data-editable=""
      tabIndex={0}
      title={t("career.resume.review.edit", "눌러서 고치기")}
      onClick={() => setEditing("opened")}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        setEditing("opened");
      }}
    >
      {shown}
    </Tag>
  ) : (
    <Tag className={className}>{shown}</Tag>
  );
}

/** What an answer shows of some texts on one row, with the changes and own wording on them. */
function useRow(review: Review) {
  return (nodes: Array<ReviewNode | undefined>) => {
    const texts = nodes.filter(isText).map((node) => reviewedText(node, review.answer, review.kept));
    return { ids: nodes.flatMap(marksOf), typed: texts.filter((text) => text.typed && text.place).map((text) => text.place!) };
  };
}

function TextNode({ node, as, review, editable, className }: {
  node: ReviewText;
  as: FieldTag;
  review: Review;
  /** False inside an entry that does not go out. */
  editable: boolean;
  className?: string;
}) {
  const state = stateOf(node, review);
  if (state === "absent") return null;
  return (
    <span className="career-resume-review-text" data-state={state === "same" ? undefined : state}>
      <ReviewField
        key={reviewedText(node, review.answer, review.kept).place ?? node.key}
        as={as}
        className={className}
        text={reviewedText(node, review.answer, review.kept)}
        review={review}
        editable={editable && (state === "same" || state === "added")}
      />
    </span>
  );
}

function Entry({ node, organizationFirst, review }: { node: ReviewObject; organizationFirst: boolean; review: Review }) {
  const row = useRow(review);
  const state = stateOf(node, review);
  if (state === "absent") return null;
  const { title, organization, period, location, description, url } = node.fields as Record<string, ReviewText | undefined>;
  const bullets = isList(node.fields.bullets) ? node.fields.bullets : null;
  const editable = state === "same" || state === "added";
  const heading = organizationFirst && isText(organization) ? organization : title;
  const subtitle = heading === title ? organization : title;
  const head = row([heading, period]);
  const second = row([subtitle, location]);
  const field = (text: ReviewText | undefined, as: FieldTag, className?: string) =>
    isText(text) ? <TextNode node={text} as={as} review={review} editable={editable} className={className} /> : null;
  const present = (text: ReviewText | undefined) => isText(text) && stateOf(text, review) !== "absent";
  // A change to the entry as a whole stands beside its first line, or with the changes that line has of its own.
  const own = marksOf(node);
  const together = head.ids.length > 0 || head.typed.length > 0;
  const whole = together ? [] : shownIds(own, review);
  return (
    <article
      className="career-dots-resume-entry career-resume-review-entry"
      data-review-entry={node.key}
      data-state={state === "same" ? undefined : state}
      data-change={whole.length ? "" : undefined}
      data-moved={whole.some((id) => review.records.get(id)!.op === "move" && review.kept.has(id)) ? "" : undefined}
    >
      <Row ids={together ? [...own, ...head.ids] : []} typed={head.typed} review={review}>
        <div className="career-dots-resume-row">
          {field(heading, "h4") ?? <span />}
          {field(period, "p", "career-resume-review-when")}
        </div>
      </Row>
      {present(subtitle) || present(location) ? (
        <Row ids={second.ids} typed={second.typed} review={review}>
          <div className="career-dots-resume-row" data-secondary="">
            {field(subtitle, "p") ?? <span />}
            {field(location, "p", "career-resume-review-when")}
          </div>
        </Row>
      ) : null}
      {present(description) ? (
        <Row {...row([description])} review={review}>
          {field(description, "p", "career-dots-resume-text")}
        </Row>
      ) : null}
      {bullets && stateOf(bullets, review) !== "absent" ? (
        <div className="career-resume-review-bullets" role="list">
          {bullets.items.map((bullet) =>
            isText(bullet) && present(bullet) ? (
              <div key={bullet.key} role="listitem">
                <Row {...row([bullet])} review={review} className="career-resume-review-bullet">
                  {field(bullet, "p")}
                </Row>
              </div>
            ) : null
          )}
          {marksOf(bullets).length ? <Row ids={marksOf(bullets)} review={review}>{null}</Row> : null}
        </div>
      ) : null}
      {present(url) ? (
        <Row {...row([url])} review={review}>
          {field(url, "p", "career-dots-resume-url")}
        </Row>
      ) : null}
      <Aside ids={whole} review={review} />
    </article>
  );
}

function Section({ title, ids = [], review, children }: { title: ReactNode; ids?: string[]; review: Review; children: ReactNode }) {
  return (
    <section className="career-dots-resume-section">
      <Row ids={ids} review={review}>
        {typeof title === "string" ? <h3>{title}</h3> : title}
      </Row>
      {children}
    </section>
  );
}

const entriesOf = (list: ReviewNode | undefined) => (isList(list) ? list.items.filter((item): item is ReviewObject => item.kind === "object") : []);

function ReviewDocument({ model, review }: { model: ResumeReviewModel; review: Review }) {
  const row = useRow(review);
  const { fields } = model.root;
  const basics = fields.basics?.kind === "object" ? fields.basics.fields : {};
  const ko = model.language === "ko";
  const name = isText(basics.name) ? basics.name : null;
  const contact = [basics.email, basics.phone, basics.location].filter(isText);
  const links = entriesOf(basics.links);
  const present = (node: ReviewNode) => stateOf(node, review) !== "absent";
  const list = (key: string, title: string, organizationFirst = false) => {
    const section = fields[key];
    const entries = entriesOf(section).filter(present);
    if (!section || !present(section) || !entries.length) return null;
    return (
      <Section title={title} ids={marksOf(section)} review={review}>
        {entries.map((entry) => <Entry key={entry.key} node={entry} organizationFirst={organizationFirst} review={review} />)}
      </Section>
    );
  };
  const skills = entriesOf(fields.skills).filter(present);
  return (
    <div
      className="career-dots-resume career-resume-review-document"
      lang={model.language}
      data-career-i18n-skip="true"
      data-mode={review.mode}
    >
      <header className="career-dots-resume-head">
        {name ? (
          <Row {...row([name])} review={review}>
            <TextNode node={name} as="h2" review={review} editable />
          </Row>
        ) : null}
        {contact.length || links.length ? (
          <Row
            ids={[...marksOf(basics.links), ...row(contact).ids, ...links.flatMap((link) => [...marksOf(link), ...Object.values(link.fields).flatMap(marksOf)])]}
            typed={row(contact).typed}
            review={review}
          >
            <div className="career-dots-resume-contact">
              {contact.filter(present).map((text) => <TextNode key={text.key} node={text} as="span" review={review} editable />)}
              {links.filter(present).map((link) =>
                isText(link.fields.url) ? (
                  <span key={link.key} className="career-resume-review-text" data-state={stateOf(link, review) === "same" ? undefined : stateOf(link, review)}>
                    <TextNode node={link.fields.url} as="span" review={review} editable={false} />
                  </span>
                ) : null
              )}
            </div>
          </Row>
        ) : null}
      </header>
      {list("education", ko ? "학력" : "Education", true)}
      {list("experience", ko ? "경력" : "Experience", true)}
      {list("projects", ko ? "프로젝트" : "Projects")}
      {list("extracurricular", ko ? "대외활동" : "Activities")}
      {skills.length ? (
        <Section title={ko ? "기술" : "Skills"} ids={marksOf(fields.skills)} review={review}>
          <div className="career-resume-review-skills">
            {skills.map((group) => {
              const state = stateOf(group, review);
              const items = isList(group.fields.items) ? group.fields.items : null;
              const line = items ? reviewedLine(items, review.answer, review.kept) : null;
              const title = row([group.fields.title]);
              return (
                <Row
                  key={group.key}
                  ids={[...marksOf(group), ...title.ids, ...marksOf(items ?? undefined), ...(line?.ids ?? [])]}
                  typed={[...title.typed, ...(line?.typed && line.place ? [line.place] : [])]}
                  review={review}
                >
                  <div className="career-resume-review-skill" data-state={state === "same" ? undefined : state}>
                    {isText(group.fields.title) ? (
                      <TextNode node={group.fields.title} as="p" review={review} editable={state !== "removed" && state !== "left-out"} />
                    ) : null}
                    {line ? (
                      <ReviewField as="p" text={line} review={review} editable={state !== "removed" && state !== "left-out"} />
                    ) : null}
                  </div>
                </Row>
              );
            })}
          </div>
        </Section>
      ) : null}
      {entriesOf(fields.additional_sections).filter(present).map((section) => (
        <Section
          key={section.key}
          title={isText(section.fields.title) ? <TextNode node={section.fields.title} as="h3" review={review} editable /> : ""}
          ids={[...marksOf(section), ...marksOf(section.fields.title), ...marksOf(section.fields.entries)]}
          review={review}
        >
          {entriesOf(section.fields.entries).map((entry) => <Entry key={entry.key} node={entry} organizationFirst={false} review={review} />)}
        </Section>
      ))}
    </div>
  );
}

/** The small view on the form: the resume as it goes out, from the first thing Harper changed. */
function Thumbnail({ model, review }: { model: ResumeReviewModel; review: Review }) {
  return (
    <span className="career-resume-review-thumb" aria-hidden inert>
      <ReviewDocument model={model} review={{ ...review, mode: "edited", still: true }} />
    </span>
  );
}

export function ResumeReviewField({ id, item, value, disabled, onChange }: {
  id: string;
  item: CareerFormItem;
  value: CareerFormValue | undefined;
  /** Being sent, or already answered: it can be looked at, not changed. */
  disabled: boolean;
  onChange: (value: CareerFormValue) => void;
}) {
  const t = useCareerT();
  const host = useCareerPanelPage();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("edited");
  const content = getCareerFormContent(item);
  const records = useMemo(() => (Array.isArray(content.records) ? content.records : []) as ResumeItemRecord[], [content.records]);
  const changes = useMemo(() => (Array.isArray(content.changes) ? content.changes : []) as ResumeItemChange[], [content.changes]);
  const base = useBaseResume(
    typeof content.documentId === "string" ? content.documentId : undefined,
    typeof content.revision === "number" ? content.revision : undefined
  );
  const model = useMemo(() => {
    if (!base.data) return null;
    try {
      return reviewResume(base.data, changes);
    } catch {
      return null;
    }
  }, [base.data, changes]);
  const answer = readResumeAnswer(item, value);
  const hidden = model?.hidden ?? [];
  const shown = records.filter((record) => !hidden.includes(record.id));
  const keptCount = shown.filter((record) => answer.kept.includes(record.id)).length;
  const ownCount = Object.keys(answer.edits).length;
  // Typing sends a change per letter; each builds on the last one sent, not on the one last drawn.
  const latest = useRef(answer);
  useLayoutEffect(() => {
    latest.current = answer;
  });
  const send = (next: ResumeAnswer) => {
    latest.current = next;
    onChange(writeResumeAnswer(next));
  };
  const toggle = (changeId: string, keep: boolean) => {
    let kept = toggleResumeChange(records, latest.current.kept, changeId, keep);
    // A move with nothing to look at has no box of its own: it comes back with the changes it rests on.
    if (keep)
      for (const record of records)
        if (hidden.includes(record.id) && (record.requires ?? []).every((other) => kept.includes(other)))
          kept = toggleResumeChange(records, kept, record.id, true);
    send({ ...latest.current, kept });
  };
  const type = (place: string, text: string | null) => {
    const { [place]: _before, ...rest } = latest.current.edits;
    send({ ...latest.current, edits: text === null ? rest : { ...rest, [place]: text } });
  };
  const review: Review = {
    mode,
    answer,
    kept: new Set(answer.kept),
    records: new Map(shown.map((record) => [record.id, record])),
    disabled,
    still: false,
    toggle,
    type,
  };
  const name = typeof content.fileName === "string" ? content.fileName : item.label;
  const summary = [
    t("career.resume.review.count", "바뀐 곳 {kept}/{count} 넣음", { values: { kept: String(keptCount), count: String(shown.length) } }),
    ownCount ? t("career.resume.review.own_count", "직접 고친 곳 {count}", { values: { count: String(ownCount) } }) : "",
  ].filter(Boolean).join(" · ");

  // The changes one after another, and 원본 at the same place of the resume.
  const scroller = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ key: string; top: number } | null>(null);
  const parentOf = () => panelScroller(scroller.current);
  const switchMode = (next: Mode) => {
    const top = parentOf()?.getBoundingClientRect().top ?? 0;
    const entry = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-review-entry]") ?? [])]
      .find((node) => node.dataset.reviewEntry?.startsWith("/") && node.getBoundingClientRect().bottom > top + 80);
    anchor.current = entry ? { key: entry.dataset.reviewEntry!, top: entry.getBoundingClientRect().top } : null;
    setMode(next);
  };
  useLayoutEffect(() => {
    const kept = anchor.current;
    anchor.current = null;
    const parent = parentOf();
    if (!kept || !parent) return;
    const entry = [...parent.querySelectorAll<HTMLElement>("[data-review-entry]")].find((node) => node.dataset.reviewEntry === kept.key);
    if (entry) parent.scrollTop += entry.getBoundingClientRect().top - kept.top;
  }, [mode]);
  const [at, setAt] = useState(-1);
  useEffect(() => {
    if (!open) setAt(-1);
  }, [open]);
  const jump = (step: 1 | -1) => {
    const rows = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-change]") ?? [])];
    if (!rows.length) return;
    const next = at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length;
    setAt(next);
    const row = rows[next];
    row.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    row.removeAttribute("data-here");
    void row.offsetWidth;
    row.setAttribute("data-here", "");
  };

  const close = () => setOpen(false);
  const page = (
    <div className="career-resume-review-page">
      <div className="career-resume-review-float" data-edge="top">
        <BareButton type="button" className="career-resume-review-back" onClick={close} aria-label={t("career.resume.review.back", "지원 확인으로 돌아가기")}>
          <ChevronLeft aria-hidden />
        </BareButton>
        {model ? (
          <DotsSegment
            size="sm"
            label={t("career.resume.review.versions", "이력서 버전")}
            value={mode}
            onChange={switchMode}
            items={[
              { value: "edited", label: t("career.resume.review.edited", "수정본") },
              { value: "original", label: t("career.resume.review.original", "원본") },
            ]}
          />
        ) : null}
        {model && mode === "edited" && shown.length ? (
          <div className="career-resume-review-jump">
            <span>
              {t("career.resume.review.kept", "{kept}/{count} 넣음", { values: { kept: String(keptCount), count: String(shown.length) } })}
            </span>
            <BareButton type="button" onClick={() => jump(-1)} aria-label={t("career.resume.review.previous", "이전 바뀐 곳")}><ChevronUp aria-hidden /></BareButton>
            <BareButton type="button" onClick={() => jump(1)} aria-label={t("career.resume.review.next", "다음 바뀐 곳")}><ChevronDown aria-hidden /></BareButton>
          </div>
        ) : null}
      </div>
      <div className="career-resume-review-sheet" ref={scroller}>
        {model ? (
          <>
            {item.description && mode === "edited" ? <ReviewNoteText text={item.description} /> : null}
            <ReviewDocument model={model} review={review} />
          </>
        ) : base.isPending ? (
          <p role="status">{t("career.resume.review.loading", "이력서를 불러오는 중이에요.")}</p>
        ) : (
          // The resume can't be read as it was: the changes alone, as they were recorded.
          <ResumeChangesDocument
            changes={records}
            keyOf={(record) => record.id}
            dropped={(record) => !answer.kept.includes(record.id)}
            control={(record) => (
              <Checkbox
                size="medium"
                disabled={disabled}
                checked={answer.kept.includes(record.id)}
                onChange={(event) => toggle(record.id, event.target.checked)}
                aria-label={t("career.forms.resume.keep", "이 변경 넣기")}
              />
            )}
          />
        )}
      </div>
      <div className="career-resume-review-float" data-edge="bottom">
        <MuteButton variant="dark" onClick={close}>
          {disabled ? t("career.resume.review.close", "닫기") : t("career.resume.review.done", "완료")}
        </MuteButton>
      </div>
    </div>
  );

  return (
    <div id={id} className="grid gap-2">
      <p className="text-[13px] leading-5 text-neutral-muted">
        {t("career.resume.review.hint", "원본은 그대로 두고, 이 지원에만 쓰는 새 버전이에요.")}
      </p>
      <BareButton type="button" className="career-resume-review-card" onClick={() => setOpen(true)}>
        {model ? <Thumbnail model={model} review={review} /> : base.isPending ? <span className="career-resume-review-thumb" data-loading="" /> : null}
        <span className="career-resume-review-card-foot">
          <span className="career-resume-review-card-name">
            <span className="truncate">{name}</span>
            <span>{summary}</span>
          </span>
          <span className="career-resume-review-card-open">
            {disabled ? t("career.resume.review.look", "보기") : t("career.resume.review.open", "바뀐 곳 보기")}
            <ChevronRight aria-hidden />
          </span>
        </span>
      </BareButton>
      {!open ? null : host ? (
        <CareerPanelPage host={host} label={name} onBack={close}>{page}</CareerPanelPage>
      ) : (
        // A form shown in no panel (a preview): the same page in a dialog of its own.
        <TalentCareerModal
          open
          onClose={close}
          onEscapeKeyDown={(event) => {
            // Escape while typing leaves the line, not the resume.
            if (document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable) event.preventDefault();
          }}
          mobileBottomSheet
          ariaLabel={name}
          showCloseButton={false}
          panelClassName="sm:max-w-[920px] h-[calc(100dvh-env(safe-area-inset-top)-24px)] sm:h-[88vh]"
          bodyClassName="flex-1 px-4 sm:px-5"
        >
          {page}
        </TalentCareerModal>
      )}
    </div>
  );
}

/** What Harper wrote about this version, on one line until it is opened. */
function ReviewNoteText({ text }: { text: string }) {
  const t = useCareerT();
  const [all, setAll] = useState(false);
  const long = text.length > 45 || text.includes("\n");
  return (
    <div className="career-resume-review-about">
      <p className={cn("whitespace-pre-wrap", !all && long && "line-clamp-1")}>{text}</p>
      {long ? (
        <BareButton type="button" aria-expanded={all} onClick={() => setAll((value) => !value)}>
          {all ? t("career.resume.review.less", "접기") : t("career.resume.review.more", "더 보기")}
        </BareButton>
      ) : null}
    </div>
  );
}
