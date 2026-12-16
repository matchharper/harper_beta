import type { Metadata } from "next";
import JoinCall from "./JoinCall";

export const metadata: Metadata = {
  title: "Harper",
  description: "",
  robots: { index: false, follow: false },
};

/** Harper가 보낸 통화 링크. 누르면 Harper가 Meet에 들어오고 상대도 그 방으로 간다(lib/headhunter/call.server.ts). */
export default async function CallPage({ params }: { params: Promise<{ key: string }> }) {
  return <JoinCall callKey={(await params).key} />;
}
