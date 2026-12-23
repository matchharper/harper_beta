import { showToast } from "@/components/toast/toast";
import { useCareerT } from "@/i18n/useCareerT";
import { downloadBlob } from "@/lib/downloadBlob";

export const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");

/** What a text document's page does with its words: copy them, and save them as a Markdown file. */
export function useDocumentText() {
  const t = useCareerT();
  const copy = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      showToast({
        message: t("career.profile.documents.copy_success", "문서 내용을 복사했습니다."),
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
  const exportMarkdown = (fileName: string, content: string) => {
    const name = safeFileName(fileName);
    void downloadBlob(
      new Blob([content], { type: "text/markdown;charset=utf-8" }),
      /\.md$/i.test(name) ? name : `${name}.md`
    );
  };
  return { copy, exportMarkdown };
}
