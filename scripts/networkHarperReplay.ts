// One real run of the /network Harper's two calls, with no writes and no mail: prints the input and what the model wrote.
//   NODE_ENV=development NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
//     tsx --env-file=.env.local --tsconfig scripts/tsconfig.json scripts/networkHarperReplay.ts
import { writeOutreach, writeReply } from "@/lib/network/outreach/agent.server";
import { outreachContext, replyContext } from "@/lib/network/outreach/prompt";
import type { NetworkEvent } from "@/lib/network/outreach/types";

async function main() {
const now = new Date();
const post = {
  authorName: "이재우", authorHeadline: "Co-founder at SISTER ANN", authorUrl: "https://www.linkedin.com/in/jaewoojaylee",
  postedAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(), url: "https://www.linkedin.com/posts/jaewoojaylee_live-host",
  content: `[씨스터앤 미국 틱톡샵 라이브 호스트 구인]

씨스터앤이 미국 틱톡샵 라이브를 시작합니다. 영어로 라이브 방송을 진행해 주실 호스트를 찾고 있어요.

- 주 2~3회, 회당 2시간 (미국 저녁 시간대라 한국 오전)
- 서울 성수 스튜디오에서 진행
- K-뷰티 제품에 관심 있는 분, 영어 원어민 수준
- 라이브 커머스 경험 있으면 우대

관심 있는 분은 DM이나 jay@sisterann.example 로 연락 주세요!`,
};

const link = "https://matchharper.com/network?d=n0a1b2c3d4e5";
const outreachInput = { post, toEmail: "jay@sisterann.example", link, now };
console.log("=== OUTREACH INPUT ===\n" + outreachContext(outreachInput));
const first = await writeOutreach(outreachInput);
console.log("\n=== OUTREACH OUTPUT ===\n" + JSON.stringify(first, null, 2));

const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
const event = (id: string, type: NetworkEvent["type"], minutes: number, extra: Partial<NetworkEvent>): NetworkEvent =>
  ({ id, threadId: "t", type, subject: null, body: null, meta: {}, createdAt: at(minutes), ...extra });

// 1) They open the link and send the prepared request with little added.
const formEvents = [
  event("1", "mail_out", -180, { subject: first.subject, body: first.body, meta: { state: "sent" } }),
  event("2", "form", -5, { subject: first.requestSubject, body: first.requestBody, meta: { kind: first.requestKind } }),
];
const formInput = { thread: { email: "jay@sisterann.example", name: first.recipientName, company: first.company, origin: "outreach" as const, note: first.note, teamNext: null, teamNextAt: null }, post, events: formEvents, now };
console.log("\n=== REPLY INPUT (after the form) ===\n" + replyContext(formInput));
const second = await writeReply(formInput);
console.log("\n=== REPLY OUTPUT (after the form) ===\n" + JSON.stringify(second, null, 2));

// 2) Someone who came on their own, with a thin request: Harper's first mail to them.
const coldInput = {
  thread: { email: "minji@brightlabs.example", name: null, company: null, origin: "request" as const, note: null, teamNext: null, teamNextAt: null }, post: null,
  events: [event("1", "form", -1, { subject: "랜딩페이지 디자인 외주", body: "저희 B2B SaaS 랜딩페이지를 새로 만들려고 합니다. 디자인 잘하는 분 소개받고 싶어요.", meta: { kind: "project" } })], now,
};
const third = await writeReply(coldInput);
console.log("\n=== REPLY OUTPUT (own request, first mail) ===\n" + JSON.stringify(third, null, 2));

// 3) They ask not to be contacted.
const stopInput = { ...formInput, events: [formEvents[0], event("3", "mail_in", -2, { subject: `Re: ${first.subject}`, body: "이런 메일 보내지 말아 주세요." })] };
const fourth = await writeReply(stopInput);
console.log("\n=== REPLY OUTPUT (stop) ===\n" + JSON.stringify(fourth, null, 2));

// 4) They answer Harper's questions and ask something only the team can answer: the next step is the team's.
const subject = `Re: ${first.subject}`;
const answered = [
  ...formEvents,
  event("3", "mail_out", -60, { subject, body: second.body, meta: { state: "sent", covers: ["2"] } }),
  event("4", "mail_in", -10, { subject, body: "네 1월 첫 주부터 석 달, 주 3회 회당 2시간이고 시급은 5만 원입니다. 라이브 커머스 경험 있는 분이면 좋겠어요. 혹시 호스트가 중간에 그만두면 다른 분으로 바꿔 주실 수 있나요?" }),
];
const fifth = await writeReply({ ...formInput, events: answered });
console.log("\n=== REPLY OUTPUT (request made clear) ===\n" + JSON.stringify(fifth, null, 2));

// 5) They only say thanks while the team still owes what Harper handed over.
const thanksInput = {
  ...formInput, thread: { ...formInput.thread, note: fifth.note, teamNext: fifth.teamNext || null, teamNextAt: at(-8) },
  events: [...answered, event("5", "mail_out", -8, { subject, body: fifth.body, meta: { state: "sent", covers: ["4"] } }), event("6", "mail_in", -1, { subject, body: "감사합니다! 기다릴게요." })],
};
console.log("\n=== REPLY INPUT (thanks, team still owes) — tail ===\n" + replyContext(thanksInput).split("## Your note")[1]?.slice(0, 600));
const sixth = await writeReply(thanksInput);
console.log("\n=== REPLY OUTPUT (thanks) ===\n" + JSON.stringify(sixth, null, 2));
}

void main();
