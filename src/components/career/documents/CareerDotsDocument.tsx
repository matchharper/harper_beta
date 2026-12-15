import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Copy01 } from "@/components/animate-ui/icons/hugeicons/copy-01";
import { Download01 } from "@/components/animate-ui/icons/hugeicons/download-01";
import { Loading03 } from "@/components/animate-ui/icons/hugeicons/loading-03";
import { BareButton } from "@/components/ui/button";
import RichText from "@/components/ui/rich-text";
import { Skeleton } from "@/components/ui/skeleton";
import type { CareerDocumentContent } from "@/hooks/career/useCareerDocumentContent";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages, type Locale } from "@/i18n/useMessage";
import { careerPanelScroller, careerScrollerTop } from "../careerPanelScroller";
import { DotsSegment } from "../dots/CareerDotsControls";
import { CareerPanelActions } from "../dots/CareerDotsPanelChrome";
import { useDocumentEditQueue } from "./documentEditing";
import { EditableMarkdown } from "./EditableMarkdown";
import {
  ResumeOutline,
  type DocumentFlash,
  type ResumeOutlineEditing,
} from "./ResumeOutline";
import { ResumePreview } from "./ResumePreview";
import { diffResume, writtenTextBlocks } from "./resumeDiff";

type View = "outline" | "pdf";

/** How long "방금 수정됨" stays by the title; the blocks themselves fade sooner (career-dots-documents.css). */
const CHANGE_SHOWN_MS = 4_000;

const editedTime = (value: string, locale: Locale) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
    ...(date.getFullYear() === new Date().getFullYear()
      ? {}
      : { year: "numeric" as const }),
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
};

const revised = (before: CareerDocumentContent, after: CareerDocumentContent) =>
  before.documentId === after.documentId &&
  (before.revision !== after.revision ||
    before.updatedAt !== after.updatedAt ||
    (before.content ?? "") !== (after.content ?? ""));

/** Brings a changed block into view when it is outside what the panel shows; one already in view stays put. */
function revealIfHidden(target: HTMLElement) {
  const scroller = careerPanelScroller(target);
  const top = scroller ? careerScrollerTop(scroller) : 0;
  const bottom =
    scroller && scroller !== window.document.scrollingElement
      ? scroller.getBoundingClientRect().bottom
      : window.innerHeight;
  const rect = target.getBoundingClientRect();
  if (rect.top >= top && rect.top <= bottom - Math.min(rect.height, 96)) return;
  target.scrollIntoView({
    block: "center",
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
  });
}

/**
 * A Markdown document on the sheet. When it is rewritten while open, the top-level blocks whose text is new are
 * marked for the same highlight the resume outline uses. The blocks are the renderer's own elements, so they are
 * compared and marked in the DOM, after each render.
 */
function DocumentMarkdown({
  content,
  referenceLinks,
  flashPhase,
}: {
  content: string;
  referenceLinks: boolean;
  flashPhase: DocumentFlash["phase"] | null;
}) {
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef<string[] | null>(null);
  useLayoutEffect(() => {
    const blocks = Array.from<Element>(
      root.current?.firstElementChild?.children ?? []
    );
    const texts = blocks.map((block) => block.textContent ?? "");
    const before = shown.current;
    shown.current = texts;
    for (const block of blocks) block.removeAttribute("data-flash");
    if (!flashPhase || !before) return;
    for (const index of writtenTextBlocks(before, texts))
      blocks[index].setAttribute("data-flash", flashPhase);
  }, [content, flashPhase]);
  return (
    <div ref={root} className="career-dots-doc-markdown">
      <RichText
        variant="career"
        content={content}
        referenceLinks={referenceLinks}
      />
    </div>
  );
}

/**
 * Theme B's document page. A resume or a document Harper wrote opens as an outline in the app's own type; the
 * PDF preview and the download sit in the panel bar. While Harper rewrites the open document, the new content
 * replaces the old in place, what changed lights up briefly, and the title line says it was just changed.
 * The person edits a resume or a document Harper wrote right there: each change saves as they type
 * (documentEditing.ts), and their own saves are not announced as changes.
 */
export function CareerDotsDocument({
  back,
  title,
  content,
  fresh,
  loadFailed,
  previewFailed,
  downloading,
  onRetry,
  onPreviewError,
  onDownloadPdf,
  onCopy,
  onExportMarkdown,
  onReload,
}: {
  back: ReactNode;
  title: string;
  content: CareerDocumentContent | undefined;
  /** `content` was read since the page opened, so a later difference is a change made while it was open. */
  fresh: boolean;
  loadFailed: boolean;
  previewFailed: boolean;
  downloading: boolean;
  onRetry: () => void;
  onPreviewError: () => void;
  onDownloadPdf: () => void;
  onCopy: () => void;
  onExportMarkdown: () => void;
  /** Reads the document again; resolves with what it read. */
  onReload: () => Promise<CareerDocumentContent | undefined>;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const [view, setView] = useState<View>("outline");
  // A PDF-only resume's signed address changes with every read; the frame keeps the one it was opened with.
  const [legacyPdfUrl, setLegacyPdfUrl] = useState<string | null>(null);

  const format = content?.format;
  const edits = useDocumentEditQueue({
    documentId: content?.documentId ?? "",
    kind: format === "resume" ? "resume" : format === "authored" ? "markdown" : null,
    revision: content?.revision,
    markdown: content?.content,
    reload: onReload,
  });
  const ownRevision =
    content?.revision !== undefined && edits.own.has(content.revision);
  const { editResume, failures } = edits;
  const resumeEditing = useMemo<ResumeOutlineEditing>(
    () => ({ change: editResume, resetKey: failures }),
    [editResume, failures]
  );

  // What the page last showed, to tell what a newer revision changed. Nothing is marked on the first load.
  const current = fresh ? content : undefined;
  const [baseline, setBaseline] = useState(current);
  const [change, setChange] = useState<{
    token: number;
    keys: ReadonlySet<string>;
  } | null>(null);
  if (current !== baseline) {
    setBaseline(current);
    // This page's own save is not news; Harper's is.
    if (baseline && current && revised(baseline, current) && !ownRevision) {
      setChange({
        token: (change?.token ?? 0) + 1,
        keys: new Set(
          baseline.resume && current.resume
            ? diffResume(baseline.resume, current.resume)
            : []
        ),
      });
    }
  }
  const flashPhase: DocumentFlash["phase"] | null = change
    ? change.token % 2
      ? "a"
      : "b"
    : null;
  const flash = useMemo<DocumentFlash | null>(
    () =>
      change?.keys.size
        ? { phase: change.token % 2 ? "a" : "b", keys: change.keys }
        : null,
    [change]
  );

  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!change) return;
    const target = sheet.current?.querySelector<HTMLElement>("[data-flash]");
    if (target) revealIfHidden(target);
    const timer = window.setTimeout(() => setChange(null), CHANGE_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [change]);

  const hasPdfView = format === "resume" || format === "authored";
  const kindLabel =
    content?.kind === "resume" || format === "resume" || format === "pdf"
      ? t("career.profile.documents.kind.resume", "이력서")
      : t("career.dots.library.kind.document", "문서");
  const edited = content ? editedTime(content.updatedAt, locale) : null;
  const failureText = t(
    "career.dots.document.load_failed",
    "문서를 불러오지 못했어요. 지워졌거나 볼 수 없는 문서일 수 있어요."
  );
  const retryLabel = t("career.dots.document.retry", "다시 시도");

  const notice = (text: string) => (
    <div role="alert" className="career-dots-doc-notice">
      <p>{text}</p>
      <BareButton
        type="button"
        className="career-dots-button"
        data-size="sm"
        onClick={onRetry}
      >
        {retryLabel}
      </BareButton>
    </div>
  );

  const body = loadFailed ? (
    notice(failureText)
  ) : !content ? (
    <div className="career-dots-doc-sheet" role="status" aria-busy="true">
      <span className="sr-only">
        {t("career.dots.document.loading", "문서를 불러오고 있어요.")}
      </span>
      <Skeleton className="h-6 w-2/5" />
      <Skeleton className="mt-3 h-4 w-3/5" />
      <Skeleton className="mt-10 h-4 w-1/4" />
      <Skeleton className="mt-4 h-4 w-full" />
      <Skeleton className="mt-2 h-4 w-11/12" />
      <Skeleton className="mt-2 h-4 w-4/5" />
    </div>
  ) : hasPdfView && view === "pdf" ? (
    previewFailed ? (
      notice(
        t(
          "career.dots.document.preview_failed",
          "PDF 미리보기를 만들지 못했어요."
        )
      )
    ) : (
      <div className="career-dots-doc-preview">
        <ResumePreview
          key={`${content.documentId}:${content.revision}:${content.renderVersion}`}
          content={content.resume}
          documentHtml={content.documentHtml}
          trackOpen={format === "resume"}
          title={title}
          documentId={content.documentId}
          onError={onPreviewError}
        />
      </div>
    )
  ) : format === "resume" && content.resume ? (
    <div ref={sheet} className="career-dots-doc-sheet">
      <ResumeOutline
        content={content.resume}
        flash={flash}
        editing={resumeEditing}
      />
    </div>
  ) : format === "pdf" ? (
    legacyPdfUrl ? (
      <iframe
        src={`${legacyPdfUrl}#view=FitH&navpanes=0`}
        title={title}
        className="career-dots-doc-frame"
      />
    ) : (
      <div className="career-dots-doc-sheet" data-compact="">
        <p>
          {t(
            "career.dots.document.pdf_only",
            "예전에 만든 이력서라 PDF로만 볼 수 있어요."
          )}
        </p>
        <BareButton
          type="button"
          className="career-dots-button"
          disabled={!fresh || !content.previewUrl}
          onClick={() => setLegacyPdfUrl(content.previewUrl ?? null)}
        >
          {t("career.dots.document.open_pdf", "PDF 보기")}
        </BareButton>
      </div>
    )
  ) : (
    <div ref={sheet} className="career-dots-doc-sheet">
      {format === "authored" ? (
        <EditableMarkdown
          content={content.content ?? ""}
          referenceLinks={content.originType === "company_research"}
          flashPhase={flashPhase}
          ownChange={ownRevision}
          onEdit={edits.editMarkdown}
          onEditEnd={edits.endMarkdown}
        />
      ) : (
        <DocumentMarkdown
          content={content.content ?? ""}
          referenceLinks={content.originType === "company_research"}
          flashPhase={flashPhase}
        />
      )}
    </div>
  );

  const downloadPdfLabel = t(
    "career.profile.documents.download_pdf",
    "PDF 다운로드"
  );
  const actions = !content ? null : format ? (
    <>
      {hasPdfView ? (
        <DotsSegment<View>
          size="sm"
          label={t("career.dots.document.view", "보기")}
          items={[
            {
              value: "outline",
              label: t("career.dots.document.view_outline", "문서"),
            },
            {
              value: "pdf",
              label: t("career.dots.document.view_pdf", "PDF 미리보기"),
            },
          ]}
          value={view}
          onChange={(next) => {
            setView(next);
            // The highlight belongs to the view it was shown in; coming back must not replay it.
            setChange(null);
          }}
        />
      ) : null}
      {downloading ? (
        <BareButton
          type="button"
          className="career-dots-button"
          disabled
          aria-busy="true"
        >
          <Loading03 size={18} animate />
          {downloadPdfLabel}
        </BareButton>
      ) : (
        <BareButton
          type="button"
          className="career-dots-button"
          disabled={loadFailed}
          onClick={onDownloadPdf}
        >
          <Download01 size={18} />
          {downloadPdfLabel}
        </BareButton>
      )}
    </>
  ) : (
    <>
      <BareButton
        type="button"
        className="career-dots-button"
        data-variant="ghost"
        onClick={onCopy}
      >
        <Copy01 size={18} />
        {t("career.profile.documents.copy_content", "복사")}
      </BareButton>
      <BareButton
        type="button"
        className="career-dots-button"
        onClick={onExportMarkdown}
      >
        <Download01 size={18} />
        {t("career.dots.document.download_markdown", "Markdown 다운로드")}
      </BareButton>
    </>
  );

  return (
    <section className="career-dots-doc">
      {back}
      <header className="career-dots-doc-head">
        <h1>{title}</h1>
        {content ? (
          <p className="career-dots-doc-meta">
            <span>{kindLabel}</span>
            {edits.state === "saving" ? (
              <span role="status">
                {t("career.dots.document.saving", "저장 중…")}
              </span>
            ) : edits.state === "failed" ? (
              <span role="alert" className="career-dots-doc-save-failed">
                {t(
                  "career.dots.document.save_failed",
                  "고친 내용을 저장하지 못했어요. 저장된 내용으로 되돌렸어요."
                )}
              </span>
            ) : change ? (
              <span role="status" className="career-dots-doc-changed">
                {t("career.dots.document.just_changed", "방금 수정됨")}
              </span>
            ) : edited ? (
              <span>
                {t("career.dots.document.edited_at", "{time} 수정", {
                  values: { time: edited },
                })}
              </span>
            ) : null}
          </p>
        ) : null}
      </header>
      {actions ? (
        <CareerPanelActions>
          <div className="career-dots-doc-actions">{actions}</div>
        </CareerPanelActions>
      ) : null}
      {body}
    </section>
  );
}
