/**
 * Requests, asks and rooms (src/lib/connections) for local development: who can be found and asked, and what the local
 * store holds. The dev server shows them to every account; `on` adds a person to those others can find and ask, and
 * turns them on for scripts and evaluations, which do not run in the dev server.
 *
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/connections.ts on <email or user id> [...]
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/connections.ts off <email or user id> [...]
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/connections.ts list
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/connections.ts wider [request id]
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/connections.ts found <request id> <file> [--wake]
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/connections.ts tick [--wake] [--every=<minutes>] [--ahead=<days>]
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/connections.ts guests [email or id]
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/connections.ts guest-reply <email or id> <their mail's text>
 *
 * `guests` lists the people who are not members and were asked by mail (src/lib/connections/guests.ts), and with an
 * address prints the mail thread with them. From here no mail goes to them (only a production build writes to
 * guests), so Harper's mails are kept in the thread. `guest-reply` is their answer as if it had come by mail: it is
 * added to the thread and their Harper answers it with a real model call.
 *
 * `wider` and `found` are for whoever looks for people beyond the members (src/lib/connections/widerSearch.ts): the
 * requests Harper wants that for, each with what to start from, and where what was found goes. The asker knows of one
 * Harper and one search: the file for `found` is written in Harper's voice, says who and why, and nothing of where they
 * were looked for. `--wake` also starts a run of the asker's Harper, which writes a run row to the database and may
 * email them.
 *
 * `tick` is the periodic scan the Worker runs in production (tickConnections): requests on which nothing happened
 * for days, yeses and connections to look after, meetings a day away or just over, and asks waiting for their person's contact hours. Without `--wake` it only lists what is due; with it,
 * the runs start, which writes run rows to the database and may email those people. `--every=20` repeats it every 20
 * minutes until stopped: on a laptop nothing else runs the scan, so without it asks held for the morning, silences and
 * waiting yeses never wake anyone. `--ahead=7` lists what would be due seven days from now and starts nothing.
 *
 * The production database is only read, to find the account (read-only client). What changes is a file under
 * .local/connections/ (or HARPER_CONNECTIONS_DIR), which production never reads.
 *
 * Only test accounts (talent_test_accounts) are turned on unless --any is given. A person with connections on can
 * be found and asked by the others who have them on here, and being asked wakes their Harper with a real run that
 * may email them; a test account's mail goes nowhere.
 */
const args = process.argv.slice(2);
const flags = new Set(args.filter(arg => arg.startsWith("--")));
const [command, ...targets] = args.filter(arg => !arg.startsWith("--"));

type Account = { user_id: string; email: string | null; name: string | null };

async function main() {
  process.loadEnvFile(".env.local");
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { connectionStore, peopleWithConnections, turnConnectionsOff, turnConnectionsOn } = await import("@/lib/connections/store");
  const admin = getTalentSupabaseAdmin({ readOnly: true });
  const store = await connectionStore(admin);
  const users = () => (admin.from("talent_users" as never) as any).select("user_id,email,name");
  const tests = new Set<string>(((await (admin.from("talent_test_accounts" as never) as any).select("user_id")).data ?? []).map((row: { user_id: string }) => String(row.user_id)));
  const label = (account: Account) => `${account.name ?? "(no name)"} <${account.email ?? "no email"}> ${account.user_id}${tests.has(account.user_id) ? " · test account" : ""}`;

  if (command === "list") {
    const ids = await peopleWithConnections(store);
    const { data } = ids.length ? await users().in("user_id", ids) : { data: [] };
    const known = new Map<string, Account>(((data ?? []) as Account[]).map(account => [account.user_id, account]));
    console.log(ids.length ? ids.map(id => (known.has(id) ? label(known.get(id)!) : `${id} · no such account`)).join("\n") : "Nobody has connections on in this store.");
    return;
  }
  if (command === "wider") {
    const { widerSearches } = await import("@/lib/connections/widerSearch");
    const searches = (await widerSearches(admin, store)).filter(item => !targets.length || targets.includes(item.request.id));
    if (!searches.length) return void console.log("Harper looks beyond the members for no request in this store.");
    for (const item of searches) {
      console.log(`\n=== ${item.request.id} · made ${item.request.madeAt.slice(0, 10)}, wider since ${item.request.widenedAt?.slice(0, 10)}${item.request.widenedFor ? ` · ${item.request.widenedFor}` : ""} ===`);
      if (item.onHold) console.log(`On hold, tell nobody new: ${item.onHold}`);
      if (!targets.length) {
        console.log(`(${item.found ? "SEARCH.md has something" : "nothing found yet"}; \`wider ${item.request.id}\` prints everything)`);
        continue;
      }
      console.log(item.brief);
      console.log(`\n--- SEARCH.md now ---\n${item.found ?? "(nothing yet)"}`);
      console.log(`\nTo work it as a trial desk (nothing is sent, nothing live is written):\n  cd headhunter && HEADHUNTER_WORKSPACE=<name> npm run hh -- new --company "<company>" --contact "<name> <email>" --request "$(cat <file with the brief>)"`);
    }
    return;
  }
  if (command === "found") {
    const [requestId, file] = targets;
    if (!requestId || !file) throw new Error("Usage: connections.ts found <request id> <file> [--wake]");
    const { writeFound } = await import("@/lib/connections/widerSearch");
    const { loadRequest } = await import("@/lib/connections/requests");
    const bundle = await loadRequest(store, requestId);
    if (!bundle) throw new Error(`No request ${requestId} in this store.`);
    const { readFileSync } = await import("node:fs");
    const { wakes } = await writeFound(store, { requestId, text: readFileSync(file, "utf8"), by: bundle.request.madeBy });
    console.log(`SEARCH.md of ${requestId} now holds ${file}.`);
    if (flags.has("--wake")) {
      const { deliverWakes } = await import("@/lib/career/harper/connectionWakes");
      await deliverWakes(getTalentSupabaseAdmin(), wakes);
      console.log("The asker's Harper was woken with it.");
    } else console.log("The asker's Harper reads it on their next turn or default run (--wake starts a run now).");
    return;
  }
  if (command === "guests" || command === "guest-reply") {
    const { guestById, guestIdOf, guestMails, addGuestMail } = await import("@/lib/connections/guests");
    const [target, ...words] = targets;
    if (!target) {
      if (command === "guest-reply") throw new Error("Usage: connections.ts guest-reply <email or id> <their mail's text>");
      const files = await store.listFiles("guests/");
      console.log(files.length ? files.map(file => JSON.parse(file.body)).map(guest => `${guest.name ?? "(no name)"} <${guest.email}> ${guest.id}${guest.stoppedAt ? ` · asked for no more mail ${guest.stoppedAt.slice(0, 10)}` : ""}`).join("\n") : "Nobody outside Harper was asked in this store.");
      return;
    }
    const guest = await guestById(store, target.includes("@") ? guestIdOf(target) : target);
    if (!guest) throw new Error(`No guest ${target} in this store.`);
    if (command === "guest-reply") {
      const text = words.join(" ").trim();
      if (!text) throw new Error("Usage: connections.ts guest-reply <email or id> <their mail's text>");
      const key = `script-${Date.now()}`;
      await addGuestMail(store, guest.id, { at: new Date().toISOString(), from: "guest", subject: "", text, messageId: null, key: `in:mail:${key}` });
      const { runGuestTurn } = await import("@/lib/career/harper/guestTurn");
      await runGuestTurn({ admin: getTalentSupabaseAdmin(), guestId: guest.id, key: `mail:${key}` });
    }
    for (const mail of await guestMails(store, guest.id)) {
      console.log(`\n--- ${mail.at} · ${mail.from === "harper" ? `Harper → ${guest.email}${mail.delivery ? ` (${mail.delivery === "recorded" ? "kept, not sent" : mail.delivery})` : ""}` : mail.from === "guest" ? `${mail.sender ?? guest.email} → Harper` : "what woke Harper"}${mail.subject ? ` · ${mail.subject}` : ""} ---\n${mail.text}`);
    }
    return;
  }
  if (command === "tick") {
    const [{ neglectedPairs, quietRequests }, { tickConnections }] = await Promise.all([import("@/lib/connections/requests"), import("@/lib/career/harper/connectionWakes")]);
    const value = (name: string) => Number([...flags].find(flag => flag.startsWith(`${name}=`))?.slice(name.length + 1)) || 0;
    const ahead = value("--ahead");
    const every = value("--every");
    const { dueMeetingWakes } = await import("@/lib/connections/meetings");
    const { waitingOn, quietWaitDays } = await import("@/lib/connections/requests");
    const once = async () => {
      const now = new Date(Date.now() + ahead * 86_400_000);
      const [quiet, neglected, waiting] = await Promise.all([quietRequests(store, now), neglectedPairs(store, now), store.listFiles("held/")]);
      console.log(`--- ${now.toISOString()}${ahead ? ` (${ahead} days ahead: what would be due then; nothing is started)` : ""}`);
      console.log(quiet.length ? quiet.map(({ bundle, days }) => `quiet ${days} days · look ${bundle.request.quietLooks + 1} · next after ${quietWaitDays(bundle.request.quietLooks + 1, waitingOn(bundle))} more days · ${bundle.request.slug} · ${bundle.request.id}`).join("\n") : "No request has gone quiet.");
      const WHAT = { waiting: "a yes waits for a decision", passed_over: "said yes, and the asking side has since chosen someone else" } as const;
      for (const look of neglected) console.log(`${look.what === "connected" ? `connected with no meeting set, ${look.side === "ask" ? "the one who was asked" : "the one who asked"} not looked after yet` : WHAT[look.what]} · ${look.request.slug} · ${look.wake.personId}`);
      console.log(`${waiting.length} wait to be told: asks held for their person's contact hours, and news gathered on one request.`);
      for (const due of await dueMeetingWakes(store, now)) console.log(`meeting ${due.what === "before" ? "within a day" : "over for 30 minutes"} · ${due.meeting.start} · ${due.side === "ask" ? "the one who was asked" : "the one who asked"} not woken yet · ${due.request.id}`);
      if (flags.has("--wake") && !ahead) console.log(JSON.stringify(await tickConnections(getTalentSupabaseAdmin(), { force: true })));
    };
    await once();
    // Nothing but the Worker scans in production, and nothing at all does on a laptop: this keeps a local store moving.
    while (every > 0) {
      await new Promise(resolve => setTimeout(resolve, every * 60_000));
      await once();
    }
    return;
  }
  if ((command !== "on" && command !== "off") || !targets.length) throw new Error("Usage: connections.ts on|off <email or user id> [...] | list | wider [request id] | tick [--wake] | found <request id> <file> [--wake] | guests [email or id] | guest-reply <email or id> <text>");

  for (const target of targets) {
    const { data } = await (target.includes("@") ? users().ilike("email", target) : users().eq("user_id", target)).limit(2);
    const found = (data ?? []) as Account[];
    if (found.length !== 1) {
      console.log(`${target}: ${found.length ? "more than one account" : "no account"}; skipped.`);
      continue;
    }
    const [account] = found;
    if (command === "off") {
      await turnConnectionsOff(store, account.user_id);
      console.log(`off  ${label(account)}`);
      continue;
    }
    if (!tests.has(account.user_id) && !flags.has("--any")) {
      console.log(`${label(account)}: not a test account, so left off. Their Harper would be woken by real runs here and may email them; pass --any to turn it on anyway.`);
      continue;
    }
    await turnConnectionsOn(store, account.user_id, `turned on by scripts/connections.ts at ${new Date().toISOString()}`);
    console.log(`on   ${label(account)}`);
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

// Keeps this file a module, so its names stay its own.
export {};
