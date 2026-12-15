import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import type { ResumeContent } from "@/lib/resumes/schema";
import { RESUME_RENDER_VERSION } from "@/lib/resumes/template";

/** What /api/talent/documents/[documentId]/content returns for a saved document. */
export type CareerDocumentContent = {
  documentId: string;
  fileName: string;
  updatedAt: string;
  /** "resume" or "document", as saved. */
  kind?: string;
  originType?: string | null;
  /**
   * resume: a resume Harper wrote, kept as JSON. authored: a document Harper wrote, kept as Markdown.
   * pdf: an older Harper resume kept only as a PDF. Absent: plain text.
   */
  format?: "pdf" | "resume" | "authored";
  content?: string;
  documentHtml?: string;
  resume?: ResumeContent;
  revision?: number;
  renderVersion?: string;
  previewUrl?: string;
  downloadUrl?: string;
};

/** While Harper works, an open document is read again this often. */
export const CAREER_DOCUMENT_LIVE_INTERVAL_MS = 4_000;
// Otherwise only often enough to keep a PDF's signed links (15 minutes) usable.
const IDLE_INTERVAL_MS = 10 * 60_000;

export const careerDocumentContentKey = (documentId: string) => ["career-document-content", documentId] as const;

const statusOf = (error: unknown) =>
  error && typeof error === "object" && "status" in error && typeof error.status === "number" ? error.status : null;

/** The document is gone or this page can no longer show it: keeping the last content up would mislead. */
const unreadable = (error: unknown) => {
  const status = statusOf(error);
  return status === 401 || status === 404 || status === 422 || (error instanceof Error && error.name === "StaleRenderer");
};

/** Harper rewrites its own resumes and documents; an uploaded text or a PDF-only resume stays as it is. */
const rewritable = (content: CareerDocumentContent | undefined) =>
  !content || content.format === "resume" || content.format === "authored";

/**
 * The content of the document a page shows. Read when the page opens, when the tab regains focus, every four
 * seconds while Harper works (`live`) on a document Harper can rewrite, once more when that work ends, and when
 * the document list reports a newer save (`updatedAt`). Content that did not change keeps its identity, so a
 * preview built from it is not rebuilt.
 */
export function useCareerDocumentContent({
  documentId,
  updatedAt,
  live,
}: {
  documentId: string;
  /** The document's save time as the list knows it. */
  updatedAt?: string;
  live: boolean;
}) {
  const opened = useRef<string | null>(null);
  const query = useQuery({
    queryKey: careerDocumentContentKey(documentId),
    queryFn: async ({ signal }) => {
      // Only the first read of a visit is the person opening the document; the rest are this page keeping up.
      const refresh = opened.current === documentId;
      const payload = await fetchWithInternalAuth<CareerDocumentContent>(
        `/api/talent/documents/${encodeURIComponent(documentId)}/content${refresh ? "?refresh=1" : ""}`,
        { cache: "no-store", signal }
      );
      if (payload.format === "resume" && payload.renderVersion !== RESUME_RENDER_VERSION) {
        const error = new Error("Resume preview version changed. Reload the page.");
        error.name = "StaleRenderer";
        throw error;
      }
      opened.current = documentId;
      return payload;
    },
    staleTime: 0,
    retry: (failureCount, error) => !unreadable(error) && failureCount < 1,
    refetchOnWindowFocus: true,
    refetchInterval: (current) => {
      if (unreadable(current.state.error)) return false;
      return live && rewritable(current.state.data) ? CAREER_DOCUMENT_LIVE_INTERVAL_MS : IDLE_INTERVAL_MS;
    },
  });

  const { refetch } = query;
  const loadedUpdatedAt = query.data?.updatedAt;
  const canChange = rewritable(query.data);
  const seen = useRef({ live, updatedAt });
  useEffect(() => {
    const before = seen.current;
    seen.current = { live, updatedAt };
    // The last poll can land before Harper's last save, so read once more when the work ends.
    const workEnded = before.live && !live && canChange;
    const savedSince = updatedAt !== before.updatedAt && updatedAt !== loadedUpdatedAt;
    if (workEnded || savedSince) void refetch();
  }, [live, updatedAt, loadedUpdatedAt, canChange, refetch]);

  return {
    data: query.data,
    /** Read at least once since this page opened (not only shown from an earlier visit). */
    fresh: query.isFetchedAfterMount && query.data !== undefined,
    /** Nothing to show: the first read failed, or the document can no longer be read. */
    failed: query.isError && (query.data === undefined || unreadable(query.error)),
    refetch,
  };
}
