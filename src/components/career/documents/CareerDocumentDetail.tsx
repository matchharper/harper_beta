import { CareerDotsDocument } from "./CareerDotsDocument";
import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "@/components/toast/toast";
import { useCareerT } from "@/i18n/useCareerT";
import { fetchResponseWithInternalAuth } from "@/lib/internalApiClient";
import { downloadBlob } from "@/lib/downloadBlob";
import type { CareerDocumentLink } from "@/lib/career/documentLinks";
import { useCareerDocumentContent } from "@/hooks/career/useCareerDocumentContent";
import { useCareerHarperWorking } from "@/hooks/career/useCareerHarperWorking";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { DocumentBack } from "./DocumentBack";
import { safeFileName, useDocumentText } from "./documentText";

/**
 * A saved document's page (/career/documents?documentId=...). It reads the content, keeps it current while
 * Harper works on it (useCareerDocumentContent), and owns copy, Markdown export and PDF download.
 * CareerDotsDocument draws it: an outline first, the PDF one switch away.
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

  const text = useDocumentText();
  const copy = () => {
    if (result) void text.copy(result.content ?? "");
  };
  const exportMarkdown = () => {
    if (!result) return;
    logCareerEvent("document_download_click", {
      documentId: result.documentId,
      format: "markdown",
      source: "document_detail",
    });
    text.exportMarkdown(result.fileName, result.content ?? "");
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
      await downloadBlob(blob, safeFileName(result.fileName));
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
  return (
    <CareerDotsDocument
      back={<DocumentBack title={title} onBack={onBack} />}
      title={title}
      content={result}
      fresh={fresh}
      loadFailed={loadFailed}
      previewFailed={previewFailed}
      downloading={downloading}
      onRetry={retry}
      onPreviewError={() => setPreviewFailed(true)}
      onDownloadPdf={() => void downloadPdf()}
      onCopy={copy}
      onExportMarkdown={exportMarkdown}
      onReload={reload}
    />
  );
}
