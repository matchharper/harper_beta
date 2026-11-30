import assert from "node:assert/strict";
import test from "node:test";
import { attachSessionMessageDetails } from "./messageDetails";

type Row = { id: number; role: string; content: string };
type Opportunity = { id: string; roleId: string; title: string };
type PreviewRow = {
  assistant_message_id: unknown;
  recommendation_id: unknown;
  rank: number;
};
type Message = { id: number; role: string; content: string; kind: "message" };

const toMessage = (row: Row): Message => ({
  id: row.id,
  role: row.role,
  content: row.content,
  kind: "message",
});
const toPreview = (item: Opportunity) => ({ ...item, candidateView: true });
const postingRoleIdsOf = (row: Row) =>
  Array.from(row.content.matchAll(/\[posting:([^\]]+)\]/g), (match) => match[1]);
const addMockInterviewOffers = async (messages: Message[]) =>
  messages.map((message) => ({
    ...message,
    mockInterviewOffers:
      message.role === "assistant" && message.content.includes("[mock]")
        ? [{ roleId: "mock-role" }]
        : [],
  }));
const addOpportunityRuns = async (messages: Message[]) =>
  messages.map((message) =>
    message.role === "assistant" && message.content.includes("[run]")
      ? {
          ...message,
          recommendationSearchRelation: "started" as const,
          recommendationSearchRun: { id: `run-${message.id}` },
        }
      : message
  );

type Fixture = {
  rows: Row[];
  knownOpportunities: Opportunity[];
  previewRows: { data: PreviewRow[] | null; error: unknown };
  byId: Record<string, Opportunity>;
  postingCards: Opportunity[];
  runsFallBack?: boolean;
};

function readers(fixture: Fixture) {
  return {
    readPreviewRows: async () => fixture.previewRows,
    readOpportunitiesByIds: async (ids: string[]) =>
      ids.flatMap((id) => (fixture.byId[id] ? [fixture.byId[id]] : [])),
    readPostingCards: async (roleIds: string[]) =>
      fixture.postingCards.filter((card) => roleIds.includes(card.roleId)),
    addMockInterviewOffers,
    // The route falls back to the messages it passed in when the run lookup fails.
    addOpportunityRuns: fixture.runsFallBack
      ? async (messages: Message[]) => messages
      : addOpportunityRuns,
  };
}

/** The sequential code the session route ran before this change, with the same readers. */
async function sequentialReference(fixture: Fixture) {
  const read = readers(fixture);
  const visibleMessages = fixture.rows;
  const historyOpportunities = fixture.knownOpportunities;
  const messageIds = visibleMessages
    .map((message) => message.id)
    .filter((id): id is number => typeof id === "number");
  const previewByMessageId = new Map<number, typeof historyOpportunities>();
  const postingRoleIdsByMessageId = new Map<number, string[]>();

  if (messageIds.length > 0) {
    const { data: previewRows, error: previewError } =
      await read.readPreviewRows();

    if (!previewError && Array.isArray(previewRows)) {
      const opportunityById = new Map(
        historyOpportunities.map((item) => [item.id, item])
      );
      const missingRecommendationIds = previewRows
        .map((row) => String(row.recommendation_id ?? "").trim())
        .filter((id) => id && !opportunityById.has(id));

      if (missingRecommendationIds.length > 0) {
        const previewOpportunities = await read.readOpportunitiesByIds(
          missingRecommendationIds
        );

        for (const item of previewOpportunities) {
          opportunityById.set(item.id, item);
        }
      }

      for (const row of previewRows) {
        const messageId = Number(row.assistant_message_id);
        const item = opportunityById.get(String(row.recommendation_id));
        if (!Number.isFinite(messageId) || !item) continue;
        const current = previewByMessageId.get(messageId) ?? [];
        current.push(item);
        previewByMessageId.set(messageId, current);
      }
    }
  }

  for (const message of visibleMessages) {
    const messageId = Number(message.id);
    if (!Number.isFinite(messageId)) continue;
    const postingRoleIds = postingRoleIdsOf(message);
    if (postingRoleIds.length > 0) {
      postingRoleIdsByMessageId.set(messageId, postingRoleIds);
    }
  }

  const postingRoleIds = Array.from(
    new Set(Array.from(postingRoleIdsByMessageId.values()).flatMap((ids) => ids))
  );
  if (postingRoleIds.length > 0) {
    const postingCards = await read.readPostingCards(postingRoleIds);
    const postingCardByRoleId = new Map(
      postingCards.map((item) => [item.roleId, item])
    );

    for (const [messageId, roleIds] of Array.from(
      postingRoleIdsByMessageId.entries()
    )) {
      const current = previewByMessageId.get(messageId) ?? [];
      const seenRoleIds = new Set(current.map((item) => item.roleId));
      const next = [...current];

      for (const roleId of roleIds) {
        const item = postingCardByRoleId.get(roleId);
        if (!item || seenRoleIds.has(item.roleId)) continue;
        seenRoleIds.add(item.roleId);
        next.push(item);
      }

      if (next.length > 0) {
        previewByMessageId.set(messageId, next);
      }
    }
  }

  const serializedMessages = await read.addMockInterviewOffers(
    visibleMessages.map((message) => ({
      ...toMessage(message),
      opportunityPreview: (previewByMessageId.get(message.id) ?? []).map(
        toPreview
      ),
    }))
  );
  return read.addOpportunityRuns(serializedMessages);
}

function parallel(fixture: Fixture) {
  return attachSessionMessageDetails({
    rows: fixture.rows,
    knownOpportunities: fixture.knownOpportunities,
    toMessage,
    toPreview,
    postingRoleIdsOf,
    ...readers(fixture),
  });
}

const opportunity = (id: string, roleId: string): Opportunity => ({
  id,
  roleId,
  title: `${id} title`,
});

const richFixture: Fixture = {
  rows: [
    { id: 1, role: "user", content: "hello [posting:role-x]" },
    { id: 2, role: "assistant", content: "see these [run]" },
    {
      id: 3,
      role: "assistant",
      content: "cards [posting:role-a] [posting:role-c] [posting:role-z] [mock]",
    },
    { id: 4, role: "assistant", content: "plain" },
    { id: 5, role: "assistant", content: "[mock] [run] [posting:role-c]" },
  ],
  knownOpportunities: [opportunity("rec-known", "role-k")],
  previewRows: {
    data: [
      { assistant_message_id: 2, recommendation_id: "rec-known", rank: 1 },
      { assistant_message_id: 2, recommendation_id: "rec-missing", rank: 2 },
      { assistant_message_id: 3, recommendation_id: "rec-a", rank: 1 },
      { assistant_message_id: "x", recommendation_id: "rec-a", rank: 3 },
      { assistant_message_id: 4, recommendation_id: "rec-gone", rank: 1 },
      { assistant_message_id: 4, recommendation_id: null, rank: 2 },
    ],
    error: null,
  },
  byId: {
    "rec-missing": opportunity("rec-missing", "role-m"),
    "rec-a": opportunity("rec-a", "role-a"),
  },
  postingCards: [
    opportunity("posting-a", "role-a"),
    opportunity("posting-c", "role-c"),
    opportunity("posting-x", "role-x"),
  ],
};

const fixtures: Record<string, Fixture> = {
  "previews, posting cards, mock offers and runs together": richFixture,
  "no messages": {
    ...richFixture,
    rows: [],
    previewRows: { data: [], error: null },
  },
  "preview read failed": {
    ...richFixture,
    previewRows: { data: null, error: { message: "preview failed" } },
  },
  "run lookup fell back": { ...richFixture, runsFallBack: true },
  "no posting links": {
    ...richFixture,
    rows: richFixture.rows.map((row) => ({
      ...row,
      content: row.content.replace(/\[posting:[^\]]+\]/g, ""),
    })),
  },
};

for (const [name, fixture] of Object.entries(fixtures)) {
  test(`message details match the sequential version: ${name}`, async () => {
    const expected = await sequentialReference(fixture);
    const actual = await parallel(fixture);
    assert.deepStrictEqual(actual, expected);
    // The response is JSON, so key order is part of what the client receives.
    assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  });
}

test("message lookups start before the preview lookup finishes", async () => {
  const started: string[] = [];
  let releasePreview!: () => void;
  const previewGate = new Promise<void>((resolve) => {
    releasePreview = resolve;
  });
  const fixture = richFixture;
  const read = readers(fixture);

  const result = attachSessionMessageDetails({
    rows: fixture.rows,
    knownOpportunities: fixture.knownOpportunities,
    toMessage,
    toPreview,
    postingRoleIdsOf,
    readPreviewRows: async () => {
      started.push("preview");
      await previewGate;
      return fixture.previewRows;
    },
    readOpportunitiesByIds: read.readOpportunitiesByIds,
    readPostingCards: async (roleIds) => {
      started.push("posting");
      return read.readPostingCards(roleIds);
    },
    addMockInterviewOffers: async (messages) => {
      started.push("mock");
      return addMockInterviewOffers(messages);
    },
    addOpportunityRuns: async (messages) => {
      started.push("runs");
      return addOpportunityRuns(messages);
    },
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...started].sort(), ["mock", "posting", "preview", "runs"]);
  releasePreview();
  assert.deepStrictEqual(await result, await sequentialReference(fixture));
});

test("the first failure in the original order is the one thrown", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const previewFailure = new Error("history lookup failed");
    const postingFailure = new Error("posting lookup failed");
    await assert.rejects(
      attachSessionMessageDetails({
        rows: richFixture.rows,
        knownOpportunities: richFixture.knownOpportunities,
        toMessage,
        toPreview,
        postingRoleIdsOf,
        readPreviewRows: async () => richFixture.previewRows,
        readOpportunitiesByIds: async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          throw previewFailure;
        },
        readPostingCards: () => {
          throw postingFailure;
        },
        addMockInterviewOffers,
        addOpportunityRuns,
      }),
      previewFailure
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});
