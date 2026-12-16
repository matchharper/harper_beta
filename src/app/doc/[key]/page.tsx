import type { Metadata } from "next";
import DocumentEditor from "./DocumentEditor";

export const metadata: Metadata = {
  title: "Document",
  description: "",
  robots: { index: false, follow: false },
};

/** Harper가 보낸 문서(lib/headhunter/shared.ts). 글은 브라우저가 열 때 받아 온다. */
export default async function SharedDocumentPage({ params }: { params: Promise<{ key: string }> }) {
  return <DocumentEditor docKey={(await params).key} />;
}
