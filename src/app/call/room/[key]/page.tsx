import type { Metadata } from "next";
import CallRoom from "./CallRoom";

export const metadata: Metadata = { title: "Harper", description: "", robots: { index: false, follow: false } };

/** Meet에서 Harper의 카메라와 마이크가 되는 화면. 사람이 아니라 Recall의 봇이 연다. */
export default async function CallRoomPage({ params }: { params: Promise<{ key: string }> }) {
  return <CallRoom roomKey={(await params).key} />;
}
