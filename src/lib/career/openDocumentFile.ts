import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import { isHarperApp } from "@/lib/harperApp";

/** Resolve a fresh file URL on click, never reuse the session's expiring URL. */
export async function openDocumentFile(documentId: string) {
  // Reserve the tab during the click so awaiting the request cannot block it.
  // The Harper app opens a window only with its address, in its own browser.
  const tab = isHarperApp() ? null : window.open("about:blank", "_blank");
  if (tab) tab.opener = null;
  try {
    const result = await fetchWithInternalAuth<{
      documents: { id: string; downloadUrl: string | null }[];
    }>(`/api/talent/documents?documentId=${encodeURIComponent(documentId)}`, {
      cache: "no-store",
    });
    const url = result.documents.find((document) => document.id === documentId)?.downloadUrl;
    if (!url) throw new Error("Document file unavailable");
    if (tab) {
      if (!tab.closed) tab.location.replace(url);
    } else if (isHarperApp()) {
      window.open(url, "_blank", "noopener,noreferrer");
    } else {
      window.location.assign(url);
    }
  } catch (error) {
    tab?.close();
    throw error;
  }
}
