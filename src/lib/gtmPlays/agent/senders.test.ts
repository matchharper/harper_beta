import assert from "node:assert/strict";
import test from "node:test";
import {
  agentDayCap, brakesAfterSave, capsPerMailbox, coldState, effectiveSenders, firstMailDayRoom, normalizeSenderBrakes, normalizeSenders, pickSender,
  primarySender, senderBraked,
  firstRoomTotal, senderProvider, senderRoomLeft, senderRoomTotal, sendersLine, sendersWithCaps, sendsNew, threadSender, type AgentSender, type SenderPickState,
} from "./senders";

const resend: AgentSender = { email: "ashley@matchharper.com", name: "Ashley Kim", enabled: true, dailyCap: null };
const gmail: AgentSender = { email: "ashley@talentharper.com", name: "Ashley Kim", enabled: true, dailyCap: 10 };
const state = (senders: AgentSender[], used: Record<string, number> = {}, unavailable: Record<string, string> = {}): SenderPickState => ({
  senders, used: new Map(Object.entries(used)), unavailable: new Map(Object.entries(unavailable)),
});

test("a saved list is cleaned: valid addresses once, names on one line, caps whole and in range", () => {
  const { senders, dropped } = normalizeSenders([
    { email: " Ashley@MatchHarper.com ", name: " Ashley \n Kim ", enabled: true, dailyCap: null },
    { email: "ashley@matchharper.com", name: "twice" },
    { email: "not an address", name: "x" },
    { email: "ashley@talentharper.com", name: "Ashley Kim", enabled: false, dailyCap: "12.7" },
    { email: "b@talentharper.com", name: "B", dailyCap: -3 },
    { email: "c@talentharper.com", name: "C", dailyCap: 99_999 },
    null,
  ]);
  assert.equal(dropped, 3);
  assert.deepEqual(senders, [
    { email: "ashley@matchharper.com", name: "Ashley Kim", enabled: true, dailyCap: null },
    { email: "ashley@talentharper.com", name: "Ashley Kim", enabled: false, dailyCap: 12 },
    { email: "b@talentharper.com", name: "B", enabled: true, dailyCap: 0 },
    { email: "c@talentharper.com", name: "C", enabled: true, dailyCap: 2000 },
  ]);
  assert.deepEqual(normalizeSenders("nope"), { senders: [], dropped: 0 });
});

test("without a saved list the older settings' one sender sends, on and with no max of its own", () => {
  assert.deepEqual(effectiveSenders({ senders: [], senderEmail: " Ashley@matchharper.com", senderName: "Ashley Kim" }), [resend]);
  assert.deepEqual(effectiveSenders({ senders: [], senderEmail: "", senderName: "Ashley Kim" }), []);
  assert.deepEqual(effectiveSenders({ senders: [gmail], senderEmail: "ashley@matchharper.com", senderName: "x" }), [gmail]);
});

test("the first mailbox that is on is the primary one", () => {
  assert.equal(primarySender([{ ...resend, enabled: false }, gmail])?.email, gmail.email);
  assert.equal(primarySender([{ ...resend, enabled: false }])?.email, resend.email);
  assert.equal(primarySender([]), null);
});

test("talentharper.com mailboxes go through Gmail, others through Resend", () => {
  const domains = ["talentharper.com"];
  assert.equal(senderProvider("ashley@talentharper.com", domains), "gmail");
  assert.equal(senderProvider(" Ashley@TalentHarper.com ", domains), "gmail");
  assert.equal(senderProvider("ashley@matchharper.com", domains), "resend");
  assert.equal(senderProvider("", domains), "resend");
});

test("a first mail goes from the mailbox that sent the fewest today, within each one's daily max", () => {
  assert.equal(pickSender(state([resend, gmail]))?.email, resend.email, "a tie goes to the list's order");
  assert.equal(pickSender(state([resend, gmail], { [resend.email]: 3, [gmail.email]: 2 }))?.email, gmail.email);
  assert.equal(pickSender(state([resend, gmail], { [resend.email]: 30, [gmail.email]: 10 }))?.email, resend.email, "gmail is at its max");
  assert.equal(pickSender(state([gmail], { [gmail.email]: 10 })), null);
  assert.equal(pickSender(state([gmail], { [gmail.email]: 10 }), { overCap: true })?.email, gmail.email, "a request may go over");
});

test("a mailbox that is off, braked, held, unnamed or not set up is never picked", () => {
  assert.equal(pickSender(state([{ ...resend, enabled: false }, gmail]))?.email, gmail.email);
  assert.equal(pickSender(state([resend, gmail], {}, { [resend.email]: "braked" }))?.email, gmail.email);
  assert.equal(pickSender(state([{ ...resend, name: " " }, gmail]))?.email, gmail.email);
  assert.equal(pickSender(state([resend, gmail], {}, { [resend.email]: "x", [gmail.email]: "y" }), { overCap: true }), null);
});

test("a thread's next mail goes from its first mail's mailbox while that one can send", () => {
  const both = state([resend, gmail], { [gmail.email]: 4 });
  assert.equal(threadSender(both, "ASHLEY@talentharper.com").sender?.email, gmail.email);
  assert.match(threadSender(state([resend, { ...gmail, enabled: false }]), gmail.email).wait ?? "", /꺼져 있어요/);
  assert.match(threadSender(state([resend]), gmail.email).wait ?? "", /목록에 없어요/);
  assert.match(threadSender(state([resend, gmail], { [gmail.email]: 10 }), gmail.email).wait ?? "", /하루 최대/);
  assert.match(threadSender(state([resend, gmail], {}, { [gmail.email]: "자동 정지" }), gmail.email).wait ?? "", /자동 정지/);
  assert.match(threadSender(both, null).wait ?? "", /목록에 없어요/);
});

test("the room left today: a mailbox without its own max has no limit", () => {
  assert.equal(senderRoomLeft(gmail, 3), 7);
  assert.equal(senderRoomLeft(gmail, 30), 0);
  assert.equal(senderRoomLeft(resend, 500), Number.POSITIVE_INFINITY);
  assert.equal(senderRoomTotal(state([resend, gmail])), Number.POSITIVE_INFINITY);
  assert.equal(senderRoomTotal(state([{ ...resend, dailyCap: 150 }, gmail], { [resend.email]: 20, [gmail.email]: 4 })), 136);
  assert.equal(senderRoomTotal(state([{ ...resend, dailyCap: 150 }, gmail], {}, { [gmail.email]: "held" })), 150);
  assert.equal(senderRoomTotal(state([{ ...resend, enabled: false }])), 0);
});

test("a braked mailbox stays braked until Ops turns it on again", () => {
  assert.equal(senderBraked(null), false);
  assert.equal(senderBraked({ reason: "x", at: "2026-12-10T00:00:00.000Z", since: null }), true);
  assert.equal(senderBraked({ reason: "x", at: "2026-12-10T00:00:00.000Z", since: "2026-12-11T00:00:00.000Z" }), false);
  assert.equal(senderBraked({ reason: "x", at: "2026-12-12T00:00:00.000Z", since: "2026-12-11T00:00:00.000Z" }), true);
  const brakes = normalizeSenderBrakes({ "Ashley@talentharper.com": { reason: "반송", at: "2026-12-10T00:00:00.000Z" }, bad: { at: "x" } });
  assert.deepEqual(Object.keys(brakes), ["ashley@talentharper.com"]);
  const off = { ...gmail, enabled: false };
  const after = brakesAfterSave(brakes, [resend, off], [resend, gmail], "2026-12-11T00:00:00.000Z");
  assert.equal(after[gmail.email].since, "2026-12-11T00:00:00.000Z", "turned on again: counted from now");
  assert.equal(senderBraked(after[gmail.email]), false);
  assert.deepEqual(brakesAfterSave(brakes, [resend, off], [resend, off], "2026-12-11T00:00:00.000Z"), brakes, "still off: unchanged");
});

test("the list reads as one line for /ops and the 설정 묶음", () => {
  assert.equal(sendersLine([resend, gmail, { ...gmail, email: "b@talentharper.com", enabled: false, dailyCap: null }]),
    "ashley@matchharper.com · ashley@talentharper.com (하루 10통) · b@talentharper.com (꺼짐)");
});

test("with a saved list each mailbox's daily max is the only limit; the day's whole is the ones that are on, together", () => {
  const listed = [{ ...resend, dailyCap: 150 }, gmail, { ...gmail, email: "b@talentharper.com", enabled: false, dailyCap: 40 }];
  assert.equal(capsPerMailbox({ senders: listed }), true);
  assert.equal(agentDayCap({ senders: listed, dailyMailCap: 600 }), 160);
  // Turned off later in the day: only its own share goes.
  assert.equal(agentDayCap({ senders: [{ ...resend, dailyCap: 150, enabled: false }, gmail], dailyMailCap: 160 }), 10);
  // No list: the older single number, as before.
  assert.equal(capsPerMailbox({ senders: [] }), false);
  assert.equal(agentDayCap({ senders: [], dailyMailCap: 150 }), 150);
});

test("a listed mailbox stored without a daily max reads as the older day's number, never as no limit", () => {
  assert.deepEqual(sendersWithCaps([resend, gmail], 150), [{ ...resend, dailyCap: 150 }, gmail]);
  assert.deepEqual(sendersWithCaps([resend], 9_999), [{ ...resend, dailyCap: 2000 }]);
  assert.ok(sendersWithCaps([resend], 150).every((sender) => Number.isFinite(senderRoomLeft(sender, 0))));
});

test("a retired mailbox (12/14 H) sends nothing new: no first mail, its threads' mails never go, not in the day's whole", () => {
  const retired: AgentSender = { email: "ashleykim@talentharper.com", name: "Ashley Kim", enabled: true, dailyCap: 10, retired: true };
  const { senders } = normalizeSenders([
    { ...retired },
    { email: "ashley@talentharper.com", name: "Ashley Kim", enabled: true, dailyCap: 10, retired: false },
    { email: "ashley.kim@talentharper.com", name: "Ashley Kim", enabled: true, dailyCap: 10, retired: "yes" },
  ]);
  // Stored only when it is true.
  assert.deepEqual(senders.map((sender) => sender.retired), [true, undefined, undefined]);
  assert.equal("retired" in senders[1], false);
  assert.equal(sendsNew(retired), false);
  assert.equal(sendsNew({ ...retired, retired: undefined }), true);
  assert.equal(sendsNew({ ...retired, retired: undefined, enabled: false }), false);
  const list = state([retired, gmail]);
  assert.equal(pickSender(list)?.email, gmail.email);
  assert.equal(pickSender(state([retired])), null);
  assert.equal(pickSender(state([retired]), { overCap: true }), null);
  const thread = threadSender(list, retired.email);
  assert.equal(thread.sender, null);
  assert.equal(thread.sender === null && thread.retired, true);
  assert.match(thread.wait ?? "", /은퇴/);
  // Off is a rest, not a retirement: its thread waits.
  const off = threadSender(state([{ ...retired, retired: undefined, enabled: false }]), retired.email);
  assert.equal(off.sender === null && off.retired, undefined);
  assert.equal(senderRoomTotal(list), 10);
  assert.equal(agentDayCap({ senders: [retired, gmail], dailyMailCap: 0 }), 10);
  // The primary mailbox (a company thread's first mail, the sender line) is never a retired one while another is there.
  assert.equal(primarySender([retired, gmail])?.email, gmail.email);
  assert.equal(primarySender([retired, { ...gmail, enabled: false }])?.email, gmail.email);
  assert.equal(primarySender([retired])?.email, retired.email);
  assert.equal(sendersLine([retired, { ...gmail, enabled: false }]), "ashleykim@talentharper.com (은퇴, 하루 10통) · ashley@talentharper.com (꺼짐, 하루 10통)");
});

test("12/14 자동: a planned mailbox reads as 시드 대기, 보내는 중 or 자동 정지; a stop by hand or for bounces is none of them", () => {
  const plan = { kind: "warmup" as const, start: null };
  const box = { email: "a@talentharper.com", name: "Ashley", enabled: true, dailyCap: 150, coldPlan: plan };
  const health = { reason: "시드", at: "2026-12-14T00:00:00.000Z", since: null, auto: "health" as const };
  assert.equal(coldState(box, null), "waiting");
  assert.equal(coldState({ ...box, coldPlan: { ...plan, start: "2026-12-15" } }, null), "sending");
  assert.equal(coldState({ ...box, enabled: false }, health), "auto_stopped");
  assert.equal(coldState({ ...box, enabled: false }, { ...health, auto: undefined }), null, "bounces: Ops turns it on");
  assert.equal(coldState({ ...box, enabled: false }, { ...health, since: "2026-12-15T00:00:00.000Z" }), null, "turned on since, then off by hand");
  assert.equal(coldState({ ...box, retired: true }, null), null);
  // 첫 메일 끝남 (Shaun 12/18): never waiting again, so no seed check can start it.
  assert.equal(coldState({ ...box, coldPlan: { kind: "taper", start: null, endedOn: "2026-12-18" } }, null), null);
  assert.equal(firstMailDayRoom([{ ...box, coldPlan: { kind: "taper", start: null, endedOn: "2026-12-18" } }], {}, "2026-12-21"), 0);
  assert.equal(coldState({ ...box, coldPlan: undefined }, null), null);
  // The brake keeps its "health" mark, and only that value.
  const read = normalizeSenderBrakes({ "a@talentharper.com": health, "b@talentharper.com": { ...health, auto: "yes" } });
  assert.equal(read["a@talentharper.com"].auto, "health");
  assert.equal("auto" in read["b@talentharper.com"], false);
});

test("12/14 자동: first mails the mailboxes may send today; 0 when all wait, stop or sit at 0", () => {
  const day = "2026-12-16";
  const warm = { email: "a@talentharper.com", name: "Ashley", enabled: true, dailyCap: 150, coldPlan: { kind: "warmup" as const, start: "2026-12-15" } };
  const waiting = { ...warm, email: "b@talentharper.com", coldPlan: { kind: "warmup" as const, start: null } };
  const taperDone = { ...warm, email: "c@matchharper.com", coldPlan: { kind: "taper" as const, start: "2026-11-01" } };
  const plain = { email: "d@matchharper.com", name: "Ashley", enabled: true, dailyCap: 40 };
  assert.equal(firstMailDayRoom([warm, waiting, taperDone], {}, day), 11);
  assert.equal(firstMailDayRoom([waiting, taperDone], {}, day), 0);
  assert.equal(firstMailDayRoom([warm], { "a@talentharper.com": { reason: "x", at: "2026-12-16T00:00:00.000Z", since: null } }, day), 0);
  assert.equal(firstMailDayRoom([plain, waiting], {}, day), 40);
  assert.equal(firstMailDayRoom([{ ...plain, dailyCap: null }], {}, day), Number.POSITIVE_INFINITY);
});

test("first mails today: the cold caps bound them, not the daily maxes, less the follow-ups planned from each mailbox", () => {
  // 12/24: 5 warming mailboxes at 22 a day, daily max 150 each, and matchharper.com's with no first mails (room 0).
  const warm = ["a", "b", "c", "d", "e"].map((name): AgentSender => ({ email: `${name}@talentharper.com`, name, enabled: true, dailyCap: 150 }));
  const ended: AgentSender = { email: "ashley@matchharper.com", name: "Ashley Kim", enabled: true, dailyCap: 150 };
  const sent: Record<string, number> = { "a@talentharper.com": 7, "b@talentharper.com": 8 };
  const list: SenderPickState = {
    ...state([ended, ...warm], sent), coldRoom: (email) => (email === ended.email ? 0 : 22 - (sent[email] ?? 0)),
  };
  assert.equal(senderRoomTotal(list), 885, "what the pace shared before: 8 times what could go");
  assert.equal(firstRoomTotal(list), 95);
  // Follow-ups planned from a warming mailbox keep their room; the ones from the mailbox without first mails do not count.
  assert.equal(firstRoomTotal(list, { reserved: new Map([["a@talentharper.com", 10], [ended.email, 40]]) }), 85);
  assert.equal(firstRoomTotal(list, { reserved: new Map([["a@talentharper.com", 99]]) }), 80, "at most its own room");
  // The domain's 1.3 times the day before holds them together.
  assert.equal(firstRoomTotal(list, { domainRoom: (domain) => (domain === "talentharper.com" ? 50 : Infinity) }), 50);
  assert.equal(firstRoomTotal(list, { domainRoom: () => 50, reserved: new Map([["c@talentharper.com", 5]]) }), 45);
  // A mailbox stopped or off has none; one without a cold cap has its daily max.
  assert.equal(firstRoomTotal({ ...list, unavailable: new Map([["c@talentharper.com", "braked"]]) }), 73);
  assert.equal(firstRoomTotal(state([gmail], { [gmail.email]: 4 })), 6);
});
