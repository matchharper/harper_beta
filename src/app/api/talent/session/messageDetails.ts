type PreviewRow = {
  assistant_message_id?: unknown;
  recommendation_id?: unknown;
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Starts a read now and holds its outcome, so a failure is raised only when its turn comes. */
export const settle = <T>(read: () => PromiseLike<T> | T): Promise<Settled<T>> =>
  new Promise<T>((resolve) => resolve(read())).then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error })
  );

export const unwrapSettled = <T>(settled: Settled<T>) => {
  if (!settled.ok) throw settled.error;
  return settled.value;
};

/**
 * Adds opportunity previews, posting cards, mock interview offers and linked search runs to the
 * session's messages. Each lookup depends only on the messages, so all four run at once; their
 * results are combined, and any failure raised, in the order the route used to run them.
 */
export async function attachSessionMessageDetails<
  Row extends { id: number },
  Message,
  Opportunity extends { id: string; roleId: string },
  Preview,
  MockOffers,
  RunRelation,
  Run,
>(args: {
  rows: Row[];
  knownOpportunities: Opportunity[];
  toMessage: (row: Row) => Message;
  toPreview: (item: Opportunity) => Preview;
  postingRoleIdsOf: (row: Row) => string[];
  readPreviewRows: (
    messageIds: number[]
  ) => PromiseLike<{ data: PreviewRow[] | null; error: unknown }>;
  readOpportunitiesByIds: (ids: string[]) => Promise<Opportunity[]>;
  readPostingCards: (roleIds: string[]) => Promise<Opportunity[]>;
  /** Reads only each message's role and content. */
  addMockInterviewOffers: (
    messages: Message[]
  ) => Promise<Array<{ mockInterviewOffers: MockOffers }>>;
  /** Reads only each message's role and content; returns a message unchanged when it has no run. */
  addOpportunityRuns: (
    messages: Message[]
  ) => Promise<
    Array<
      Message & { recommendationSearchRelation?: RunRelation; recommendationSearchRun?: Run }
    >
  >;
}) {
  const messages = args.rows.map(args.toMessage);
  const messageIds = args.rows
    .map((row) => row.id)
    .filter((id): id is number => typeof id === "number");
  const postingRoleIdsByMessageId = new Map<number, string[]>();
  for (const row of args.rows) {
    const messageId = Number(row.id);
    if (!Number.isFinite(messageId)) continue;
    const roleIds = args.postingRoleIdsOf(row);
    if (roleIds.length > 0) postingRoleIdsByMessageId.set(messageId, roleIds);
  }
  const postingRoleIds = Array.from(
    new Set(Array.from(postingRoleIdsByMessageId.values()).flat())
  );

  const previews = settle(async () => {
    if (messageIds.length === 0) return null;
    const { data, error } = await args.readPreviewRows(messageIds);
    if (error || !Array.isArray(data)) return null;
    const opportunityById = new Map(
      args.knownOpportunities.map((item) => [item.id, item])
    );
    const missing = data
      .map((row) => String(row.recommendation_id ?? "").trim())
      .filter((id) => id && !opportunityById.has(id));
    if (missing.length > 0) {
      for (const item of await args.readOpportunitiesByIds(missing)) {
        opportunityById.set(item.id, item);
      }
    }
    return { rows: data, opportunityById };
  });
  const postingCards = settle(() =>
    postingRoleIds.length > 0 ? args.readPostingCards(postingRoleIds) : null
  );
  const offers = settle(() => args.addMockInterviewOffers(messages));
  const runs = settle(() => args.addOpportunityRuns(messages));

  const previewByMessageId = new Map<number, Opportunity[]>();
  const preview = unwrapSettled(await previews);
  for (const row of preview?.rows ?? []) {
    const messageId = Number(row.assistant_message_id);
    const item = preview?.opportunityById.get(String(row.recommendation_id));
    if (!Number.isFinite(messageId) || !item) continue;
    const current = previewByMessageId.get(messageId) ?? [];
    current.push(item);
    previewByMessageId.set(messageId, current);
  }

  const cards = unwrapSettled(await postingCards);
  if (cards) {
    const cardByRoleId = new Map(cards.map((item) => [item.roleId, item]));
    for (const [messageId, roleIds] of Array.from(postingRoleIdsByMessageId)) {
      const current = previewByMessageId.get(messageId) ?? [];
      const seen = new Set(current.map((item) => item.roleId));
      const next = [...current];
      for (const roleId of roleIds) {
        const item = cardByRoleId.get(roleId);
        if (!item || seen.has(item.roleId)) continue;
        seen.add(item.roleId);
        next.push(item);
      }
      if (next.length > 0) previewByMessageId.set(messageId, next);
    }
  }

  const messageOffers = unwrapSettled(await offers);
  const messageRuns = unwrapSettled(await runs);
  return messages.map((message, index) => {
    const withRun = messageRuns[index];
    return {
      ...message,
      opportunityPreview: (
        previewByMessageId.get(args.rows[index].id) ?? []
      ).map(args.toPreview),
      mockInterviewOffers: messageOffers[index].mockInterviewOffers,
      ...(withRun === message
        ? {}
        : {
            recommendationSearchRelation: withRun.recommendationSearchRelation,
            recommendationSearchRun: withRun.recommendationSearchRun,
          }),
    };
  });
}
