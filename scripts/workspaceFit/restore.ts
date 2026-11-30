/**
 * Returns the experiment account to the baseline of docs/evaluation/career-workspace-fit: the Workspace role is
 * recommended and nothing has been said about it since. Everything the later conversation about it left behind is
 * removed; the recommendation message and every other conversation stay.
 *
 *   pnpm workspace-fit:restore                      # lists what would change, changes nothing
 *   pnpm workspace-fit:restore --apply              # backs the rows up under private/backups, then changes them
 *   pnpm workspace-fit:restore --apply --include-shared   # also removes company material the conversation added
 *                                                    for every user (company_datas)
 *
 * A turn is removed when it came after the recommendation message and everything the person said in it names
 * Workspace; turns that mix other conversation are only listed. Nothing is applied while a reply is being written.
 * Deleted rows are kept in the backup file; they are not re-inserted automatically (inserting a message would
 * start a new reply).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { readConfig, TASK_DIR } from "./env";

type Row = Record<string, any>;

const MENTION = /워프스페이스|케이브덕|caveduck|warp ?space/i;

export async function restoreWorkspaceFitBaseline(options: { apply?: boolean; includeShared?: boolean } = {}) {
  const config = readConfig();
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const admin = getTalentSupabaseAdmin() as any;
  const rows = async (query: PromiseLike<{ data: unknown; error: any }>): Promise<Row[]> => {
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data ?? []) as Row[];
  };
  const mentions = (value: unknown) => MENTION.test(JSON.stringify(value ?? "")) || JSON.stringify(value ?? "").includes(config.roleId);
  const { userId, conversationId, cutoff } = config;

  // 1. Messages: whole turns (the person's message and every reply to it) that name Workspace.
  const messages = await rows(admin.from("talent_messages").select("*").eq("user_id", userId)
    .gt("id", config.recommendationMessageId).order("id", { ascending: true }).limit(2000));
  const operations = await rows(admin.from("talent_external_operations").select("*").eq("user_id", userId)
    .gte("created_at", cutoff).order("created_at", { ascending: true }).limit(2000));
  const invocations = operations.filter(op => op.kind === "career_invocation");
  const replyOf = (message: Row) => {
    const payload = message.payload ?? {};
    const reply = payload.careerTextReplyId ?? payload.careerPrefaceReplyId ?? payload.agentTurn?.record?.replyId;
    if (reply) return String(reply);
    const invocation = invocations.find(op => (op.request?.input_message_ids ?? []).map(Number).includes(Number(message.id)));
    return invocation ? `invocation:${invocation.id}` : `message:${message.id}`;
  };
  // A turn goes only when everything the person said in it names Workspace. A turn that also answers something
  // else, or only mentions Workspace in the reply, holds other conversation: it is listed and left as it is.
  // (A reply's tool log lists other companies' files, Workspace among them, so only what was said counts.)
  const turns = new Map<string, Row[]>();
  for (const message of messages) turns.set(replyOf(message), [...(turns.get(replyOf(message)) ?? []), message]);
  const aboutReplies = new Set<string>();
  const mixed: string[] = [];
  for (const [reply, turn] of turns) {
    if (!turn.some(message => mentions(message.content))) continue;
    const said = turn.filter(message => message.role === "user" && message.message_type === "chat");
    if (said.length && said.every(message => mentions(message.content))) aboutReplies.add(reply);
    else mixed.push(`messages ${turn.map(message => `#${message.id}`).join(" ")}: a turn that mentions Workspace beside other conversation`);
  }
  const deletedMessages = messages.filter(message => aboutReplies.has(replyOf(message)));
  const deletedIds = new Set(deletedMessages.map(message => Number(message.id)));

  // 2. The execution records of those replies.
  const invocationIds = new Set([...aboutReplies].filter(id => id.startsWith("invocation:")).map(id => id.slice("invocation:".length)));
  const deletedOperations = operations.filter(op => invocationIds.has(op.id)
    || [...invocationIds].some(id => String(op.idempotency_key ?? "").includes(id) || op.parent_id === id));

  // 3. The saved runtime state points at the last reply that remains.
  const runtime = await rows(admin.from("talent_agent_runtime").select("*").eq("user_id", userId).eq("conversation_id", conversationId));
  // Writing the state while Harper is answering could undo what that reply just saved, so nothing is applied then.
  const active = runtime.find(row => Date.parse(row.state?.activeReply?.expiresAt ?? "") > Date.now());
  const staleRuntime = runtime.find(row => aboutReplies.has(row.state?.previous?.replyId));
  const lastRecord = staleRuntime ? (await rows(admin.from("talent_messages").select("id,payload").eq("user_id", userId)
    .eq("conversation_id", conversationId).eq("role", "assistant").not("payload->agentTurn", "is", null)
    .order("id", { ascending: false }).limit(50))).find(row => !deletedIds.has(Number(row.id)))?.payload?.agentTurn?.record ?? null : null;

  // 4. The recommendation as it was recommended; only differing columns are written (their triggers record changes).
  const [recommendation] = await rows(admin.from("talent_opportunity_recommendation").select("*").eq("id", config.recommendationId));
  const sameTime = (a: unknown, b: unknown) => (a && b ? Date.parse(String(a)) === Date.parse(String(b)) : (a ?? null) === (b ?? null));
  const recommendationPatch = Object.fromEntries(Object.entries(config.recommendationBaseline)
    .filter(([key, value]) => key in recommendation && !(key.endsWith("_at") ? sameTime(recommendation[key], value) : (recommendation[key] ?? null) === value)));

  // 5. What the conversation wrote down about it.
  const decisions = await rows(admin.from("talent_decision_events").select("*").eq("talent_id", userId).eq("role_id", config.roleId).gte("created_at", cutoff));
  const contexts = await rows(admin.from("talent_contexts").select("*").eq("talent_id", userId).gte("updated_at", cutoff));
  const aboutContext = (row: Row) => row.company_workspace_id === config.companyWorkspaceId || mentions(row.content);
  const deletedContexts = contexts.filter(row => row.created_at >= cutoff && aboutContext(row));
  const notes = await rows(admin.from("talent_notes").select("*").eq("talent_id", userId).gte("updated_at", cutoff));
  const deletedNotes = notes.filter(row => row.created_at >= cutoff && mentions([row.title, row.content]));
  const actionItems = (await rows(admin.from("career_action_items").select("*").eq("user_id", userId).gte("created_at", cutoff)))
    .filter(row => mentions([row.title, row.description, row.action]));
  const sharedData = await rows(admin.from("company_datas").select("*").eq("company_workspace_id", config.companyWorkspaceId).gte("created_at", cutoff));
  // Older rows the conversation may have edited are listed for a person to check; they are not changed.
  const toCheck = [
    ...mixed,
    ...contexts.filter(row => row.created_at < cutoff && aboutContext(row)).map(row => `talent_contexts ${row.id} (edited after the cutoff)`),
    ...notes.filter(row => row.created_at < cutoff && mentions(row.content)).map(row => `talent_notes ${row.id} "${row.title}" (edited after the cutoff)`),
  ];

  const plan: Array<[string, Row[]]> = [
    ["talent_messages", deletedMessages], ["talent_external_operations", deletedOperations],
    ["talent_decision_events", decisions], ["talent_contexts", deletedContexts], ["talent_notes", deletedNotes],
    ["career_action_items", actionItems], ["company_datas", options.includeShared ? sharedData : []],
  ];
  console.log(options.apply ? "Restoring to the baseline:" : "Dry run (nothing is changed). --apply would:");
  for (const [table, list] of plan) if (list.length) console.log(`  delete ${list.length} from ${table}`);
  for (const message of deletedMessages) console.log(`    #${message.id} ${message.created_at.slice(0, 16)} ${message.role}/${message.message_type} ${String(message.content ?? "").split("\n")[0].slice(0, 60)}`);
  if (Object.keys(recommendationPatch).length) console.log(`  set recommendation ${config.recommendationId}: ${JSON.stringify(recommendationPatch)} (now ${JSON.stringify(Object.fromEntries(Object.keys(recommendationPatch).map(key => [key, recommendation[key]])))})`);
  if (staleRuntime) console.log(`  point the runtime state back from ${staleRuntime.state.previous.replyId} to ${(lastRecord as Row | null)?.replyId ?? "nothing"}`);
  if (!options.includeShared && sharedData.length) console.log(`  keep ${sharedData.length} shared company_datas row(s) the conversation added (--include-shared removes them)`);
  for (const line of toCheck) console.log(`  check by hand: ${line}`);

  const changes = plan.reduce((sum, [, list]) => sum + list.length, 0) + Object.keys(recommendationPatch).length + (staleRuntime ? 1 : 0);
  if (!changes) console.log("  nothing: the account is at the baseline.");
  if (active) console.log("  a reply is being written on this conversation: --apply waits until it ends.");
  if (!options.apply || !changes || active) return { changes, applied: false };

  const backupDir = `${TASK_DIR}/private/backups`;
  mkdirSync(backupDir, { recursive: true });
  const backup = `${backupDir}/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(backup, JSON.stringify({ deleted: Object.fromEntries(plan), recommendation, runtime: staleRuntime ?? null }, null, 2), { mode: 0o600 });
  console.log(`  backup: ${backup}`);

  const remove = async (table: string, list: Row[]) => {
    if (list.length) await rows(admin.from(table).delete().in("id", list.map(row => row.id)).select("id"));
  };
  // Children before the operations and messages they point at.
  await remove("talent_decision_events", decisions);
  await remove("talent_contexts", deletedContexts);
  await remove("talent_notes", deletedNotes);
  await remove("career_action_items", actionItems);
  if (options.includeShared) await remove("company_datas", sharedData);
  await remove("talent_external_operations", deletedOperations.filter(op => op.parent_id));
  await remove("talent_external_operations", deletedOperations.filter(op => !op.parent_id));
  await remove("talent_messages", deletedMessages);
  if (Object.keys(recommendationPatch).length)
    await rows(admin.from("talent_opportunity_recommendation").update(recommendationPatch).eq("id", config.recommendationId).eq("talent_id", userId).select("id"));
  if (staleRuntime)
    await rows(admin.from("talent_agent_runtime").update({ state: { ...staleRuntime.state, previous: lastRecord } })
      .eq("user_id", userId).eq("conversation_id", conversationId).select("conversation_id"));
  console.log("  done.");
  return { changes, applied: true, backup };
}

if (process.argv[1]?.endsWith("restore.ts")) {
  process.loadEnvFile(".env.local");
  restoreWorkspaceFitBaseline({ apply: process.argv.includes("--apply"), includeShared: process.argv.includes("--include-shared") })
    .then(() => process.exit(0), error => { console.error(error); process.exit(1); });
}
