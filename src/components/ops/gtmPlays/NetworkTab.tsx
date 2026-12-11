import { useState } from "react";
import { PostsPane } from "./network/PostsPane";
import { SentPane } from "./network/SentPane";
import { Toggle } from "./network/shared";

/**
 * /ops GTM 플레이 · Part-time 테스트: 정규직이 아닌 인력 요청 페이지(/network)의 시험. 사람을 찾는 LinkedIn 글의
 * 글쓴이에게 /network의 Harper가 메일을 쓰고(보낼 곳), 그 뒤 어디까지 갔는지와 오간 대화를 본다(보낸 연락).
 * 서버: src/lib/network/outreach.
 */
const PANES = [["sent", "보낸 연락"], ["posts", "보낼 곳"]] as const;
type Pane = (typeof PANES)[number][0];

export default function NetworkTab({ writes }: { writes: boolean }) {
  const [pane, setPane] = useState<Pane>("sent");
  const [thread, setThread] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <Toggle label="Part-time 테스트" options={PANES} value={pane} onChange={setPane} />
      {pane === "sent"
        ? <SentPane writes={writes} selected={thread} onSelect={setThread} />
        : <PostsPane writes={writes} onOpenThread={(id) => { setThread(id); setPane("sent"); }} />}
    </div>
  );
}
