import { ResumePreview } from "./ResumePreview";
import { CareerDotsDocument } from "./CareerDotsDocument";
import { ChevronRight, Copy, Download, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BareButton, MuteButton } from "@/components/ui/button";
import RichText from "@/components/ui/rich-text";
import { showToast } from "@/components/toast/toast";
import { useCareerT } from "@/i18n/useCareerT";
import { fetchResponseWithInternalAuth } from "@/lib/internalApiClient";
import type { CareerDocumentLink } from "@/lib/career/documentLinks";
import { useCareerDocumentContent } from "@/hooks/career/useCareerDocumentContent";
import { useCareerHarperWorking } from "@/hooks/career/useCareerHarperWorking";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { CareerPageBack } from "../dots/CareerDotsPanelChrome";
import { useCareerDotsSkin } from "../dots/CareerDotsSkin";

const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");

/**
 * A saved document's page (/career/documents?documentId=...). It reads the content, keeps it current while
 * Harper works on it (useCareerDocumentContent), and owns copy, Markdown export and PDF download. Theme B draws
 * it with CareerDotsDocument: an outline first, the PDF one switch away. Theme A keeps the PDF preview.
 */
export function CareerDocumentDetail({
  document,
  onBack,
  updatedAt,
}: {
  document: CareerDocumentLink;
  updatedAt?: string;
  onBack: () => void;
}) {
  const t = useCareerT();
  const dots = useCareerDotsSkin();
  const logCareerEvent = useCareerLogEvent();
  const openedDocumentId = useRef<string | null>(null);
  useEffect(() => {
    // A visit is distinct from background refreshes, retries and revisions.
    if (openedDocumentId.current === document.id) return;
    openedDocumentId.current = document.id;
    logCareerEvent("document_open", {
      documentId: document.id,
      source: "document_detail",
    });
  }, [document.id, logCareerEvent]);

  const working = useCareerHarperWorking();
  const {
    data: result,
    failed: loadFailed,
    fresh,
    refetch,
  } = useCareerDocumentContent({ documentId: document.id, updatedAt, live: working });
  const reload = useCallback(async () => (await refetch()).data, [refetch]);
  const [previewFailed, setPreviewFailed] = useState(false);
  const failed = loadFailed || previewFailed;
  const retry = () => {
    setPreviewFailed(false);
    void refetch();
  };

  const [downloading, setDownloading] = useState(false);
  const downloadController = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      downloadController.current?.abort();
    },
    [document.id]
  );

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.content ?? "");
      showToast({
        message: t(
          "career.profile.documents.copy_success",
          "문서 내용을 복사했습니다."
        ),
        variant: "white",
      });
    } catch {
      showToast({
        message: t(
          "career.profile.documents.copy_failed",
          "문서 내용을 복사하지 못했습니다. 다시 시도해 주세요."
        ),
        variant: "error",
      });
    }
  };
  const exportMarkdown = () => {
    if (!result) return;
    logCareerEvent("document_download_click", {
      documentId: result.documentId,
      format: "markdown",
      source: "document_detail",
    });
    const url = URL.createObjectURL(
      new Blob([result.content ?? ""], { type: "text/markdown;charset=utf-8" })
    );
    const anchor = window.document.createElement("a");
    const name = safeFileName(result.fileName);
    anchor.href = url;
    anchor.download = /\.md$/i.test(name) ? name : `${name}.md`;
    window.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };

  const downloadPdf = async () => {
    if (!result || downloadController.current) return;
    const metadata = {
      documentId: result.documentId,
      revision: result.revision ?? null,
      format: "pdf",
      source: "document_detail",
    };
    logCareerEvent("document_download_click", metadata);
    if (result.format === "pdf") {
      window.open(result.downloadUrl, "_blank", "noopener,noreferrer");
      return;
    }
    const controller = new AbortController();
    downloadController.current = controller;
    setDownloading(true);
    try {
      // The PDF is made from the revision on screen; a newer one on the server answers 409.
      const response = await fetchResponseWithInternalAuth(
        `/api/talent/documents/${encodeURIComponent(result.documentId)}/pdf`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            expected_revision: result.revision,
            render_version: result.renderVersion,
          }),
        }
      );
      if (!response.ok) {
        if (response.status === 409) {
          void refetch();
          throw new Error("conflict");
        }
        throw new Error("download");
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      // The response arrived; the browser cannot confirm a save to disk.
      logCareerEvent("document_download_received", metadata);
      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = safeFileName(result.fileName);
      window.document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      logCareerEvent(
        controller.signal.aborted
          ? "document_download_cancelled"
          : "document_download_failed",
        metadata
      );
      if (!controller.signal.aborted)
        showToast({
          message:
            error instanceof Error && error.message === "conflict"
              ? t(
                  "career.profile.documents.pdf_changed",
                  "문서가 변경되었습니다. 최신 내용을 확인한 뒤 다시 다운로드해 주세요."
                )
              : t(
                  "career.profile.documents.pdf_failed",
                  "PDF를 만들지 못했습니다. 다시 시도해 주세요."
                ),
          variant: "error",
        });
    } finally {
      downloadController.current = null;
      setDownloading(false);
    }
  };

  const title = result?.fileName ?? document.title;
  // Theme B's desktop panel shows the way back in its bar; everywhere else the page keeps this trail.
  const back = (
    <CareerPageBack label={t("career.sky.documents", "자료")} onBack={onBack}>
      <nav className="mb-4 flex min-h-8 min-w-0 items-center gap-1 text-[13px] leading-5 md:mt-4">
        <BareButton
          onClick={onBack}
          className="shrink-0 font-medium text-neutral-muted hover:text-neutral-primary"
        >
          {t("career.profile.documents.title", "문서")}
        </BareButton>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-neutral-soft" />
        <span
          className="truncate font-medium text-neutral-primary"
          title={title}
        >
          {title}
        </span>
      </nav>
    </CareerPageBack>
  );

  if (dots) {
    return (
      <CareerDotsDocument
        back={back}
        title={title}
        content={result}
        fresh={fresh}
        loadFailed={loadFailed}
        previewFailed={previewFailed}
        downloading={downloading}
        onRetry={retry}
        onPreviewError={() => setPreviewFailed(true)}
        onDownloadPdf={() => void downloadPdf()}
        onCopy={() => void copy()}
        onExportMarkdown={exportMarkdown}
        onReload={reload}
      />
    );
  }

  return (
    <section className="pb-24 pt-4 md:pt-0">
      {back}
      <article className="min-h-[480px] career-glass career-work-surface px-5 py-6 sm:px-6 md:min-h-[calc(100svh-180px)]">
        <div className="mx-auto w-full max-w-[800px]">
          <header className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-neutral-1000-a05 pb-5">
            <h1 className="min-w-0 break-words text-base font-medium text-neutral-primary sm:text-lg">
              {title}
            </h1>
            <div className="flex flex-wrap gap-2">
              {result?.format === "pdf" ||
              result?.format === "resume" ||
              result?.format === "authored" ? (
                <MuteButton
                  disabled={downloading || failed}
                  onClick={() => void downloadPdf()}
                >
                  {downloading && <Loader2 className="h-4 w-4 animate-spin" />}
                  <Download className="h-4 w-4" />
                  {t("career.profile.documents.download_pdf", "PDF 다운로드")}
                </MuteButton>
              ) : (
                <>
                  <MuteButton disabled={!result} onClick={() => void copy()}>
                    <Copy className="h-4 w-4" />
                    {t("career.profile.documents.copy_content", "복사")}
                  </MuteButton>
                  <MuteButton disabled={!result} onClick={exportMarkdown}>
                    <Download className="h-4 w-4" />
                    {t("career.profile.documents.export_markdown", "Export")}
                  </MuteButton>
                </>
              )}
            </div>
          </header>
          {failed ? (
            <div
              role="alert"
              className="space-y-3 py-6 text-sm text-neutral-primary"
            >
              <p>
                {t(
                  "career.profile.documents.preview_failed",
                  "문서를 불러오지 못했습니다. 삭제되었거나 접근할 수 없는 문서일 수 있습니다."
                )}
              </p>
              <MuteButton onClick={retry}>
                {t("career.profile.documents.gmail_history_retry", "다시 시도")}
              </MuteButton>
            </div>
          ) : result ? (
            (result.format === "resume" && result.resume) ||
            (result.format === "authored" && result.documentHtml) ? (
              <ResumePreview
                key={`${result.documentId}:${result.revision}:${result.renderVersion}`}
                content={result.resume}
                documentHtml={result.documentHtml}
                trackOpen={result.format === "resume"}
                title={title}
                documentId={result.documentId}
                onError={() => setPreviewFailed(true)}
              />
            ) : result.format === "pdf" ? (
              <iframe
                key={result.previewUrl}
                src={`${result.previewUrl}#view=FitH&navpanes=0`}
                title={title}
                className="h-[75svh] min-h-[480px] w-full border-0"
              />
            ) : (
              <RichText
                variant="career"
                content={result.content ?? ""}
                referenceLinks={result.originType === "company_research"}
              />
            )
          ) : (
            <div
              role="status"
              className="flex items-center gap-2 py-8 text-sm text-neutral-primary"
            >
              <Loader2 className="h-4 w-4 animate-spin" />
              {t(
                "career.profile.documents.preview_loading",
                "문서를 불러오는 중입니다."
              )}
            </div>
          )}
        </div>
      </article>
    </section>
  );
}
