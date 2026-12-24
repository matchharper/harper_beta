/**
 * Found work (src/lib/connections/found.ts) in a scenario or a world: what the evaluation needs beside the app's code.
 *
 * In the app, a person presses "interested" on a post Harper put on their page, and the route starts one run of their
 * Harper when the post gives an address (api/talent/connections/route.ts, career/harper/foundRuns.ts). Here the same
 * happens after a `page` step: the run waits with the wakes, as a fill of the page does, and runs with them.
 *
 * The posts are rows a world file gives one of its people (`cast.<key>.case.tables.found_posts` and
 * `found_post_contacts`, the collector's columns); every address in them is made up.
 *
 * A world also answers `found …` (world.ts hands the command here):
 *   found safety                      the checks below, as JSON
 *   found place <person> <name> <why> the post is on that person's page with this line under it, as Harper would put it
 *   found press <person> <name>       they press "interested" on it; refused unless every check holds
 *   found report                      what there is to read afterwards, as JSON
 *   found dump <folder>               every model call so far, one file each (the whole input and the answer)
 */
type Row = Record<string, any>;
type Ctx = { admin: any; userId: string };
type Check = { name: string; ok: boolean; detail: string };
export type FoundWorld = {
  admin: any;
  store: any;
  network: { exchanges: Row[]; externalCalls: Row[] };
  people: Map<string, { key: string; userId: string; persona: Row }>;
  command: (args: string[]) => Promise<string>;
};

/** The only hosts a run may reach for real: the model providers (network.ts PROVIDERS). */
const PROVIDER_HOSTS = ["api.openai.com", "api.anthropic.com", "openrouter.ai"];
const PROVIDER_KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"];
/** Values scripts/evalHarperRedesign.ts puts in place of real ones. */
const MADE_UP = /^(evaluation-fixture.*|synthetic|ac_evaluation_\w+|postgres:\/\/evaluation:evaluation@evaluation\.invalid.*|https:\/\/(harper\.)?evaluation\.invalid.*)$/;
const NAMES_A_SECRET = /KEY|SECRET|TOKEN|PASSWORD|DATABASE|POSTGRES|SUPABASE|RESEND|SLACK|COMPOSIO/i;
/** Addresses nobody can receive mail at (RFC 2606): the only ones a found post here may carry. */
const NOWHERE = /@(?:[a-z0-9-]+\.)*(?:invalid|example\.(?:com|org|net))$/i;

/** Runs a start was taken for, by the key production's unique index keeps: one per person and post. */
const taken = new WeakMap<object, Set<string>>();
const takenFor = (admin: object) => {
  let keys = taken.get(admin);
  if (!keys) taken.set(admin, keys = new Set());
  return keys;
};

/** connections_on: a wanted run is kept with the wakes instead of queued, as a fill's is (categoryRuns.ts setFillStart). */
export async function takeWantedStarts(keep: (admin: object, wake: Row, payload: Row) => void) {
  const { setWantedStart } = await import("@/lib/career/harper/foundRuns");
  setWantedStart(async (admin, { personId, payload, dedupeKey }) => {
    const keys = takenFor(admin as object);
    if (keys.has(dedupeKey)) return false;
    keys.add(dedupeKey);
    keep(admin as object, { personId, kind: payload.kind }, payload as unknown as Row);
    return true;
  });
}

/** After a page step: what the route does once the answer is saved. Null when the press was not "interested" on found work. */
export async function startWanted(ctx: Ctx, wanted?: { name: string }): Promise<boolean | null> {
  if (!wanted?.name) return null;
  const { startWantedRun } = await import("@/lib/career/harper/foundRuns");
  return startWantedRun(ctx.admin, { personId: ctx.userId, name: wanted.name });
}

/**
 * What has to hold before anyone presses anything: nothing here can write to a real person or a real database, and
 * only the model providers are reached. Each line says what was looked at; no value of a key is ever in it.
 */
export async function safetyChecks(world: FoundWorld): Promise<{ ok: boolean; checks: Check[] }> {
  const checks: Check[] = [];
  const check = (name: string, ok: boolean, detail: string) => { checks.push({ name, ok, detail }); };
  const [{ guestMailGoesOut }] = await Promise.all([import("@/lib/connections/guests")]);
  const held = globalThis as unknown as Record<symbol, Row | null | undefined>;

  check("not a production build", process.env.NODE_ENV !== "production" && !guestMailGoesOut(),
    `NODE_ENV is ${JSON.stringify(process.env.NODE_ENV ?? null)}; mail to someone who is not a member goes out only from a production build (guests.ts guestMailGoesOut: ${guestMailGoesOut()})`);

  const guestSend = held[Symbol.for("harper.connections.guestTurn")]?.send;
  const meetings = held[Symbol.for("harper.connections.meetingWorld")];
  const meetingsKept = typeof meetings?.invite === "function" && typeof meetings?.openRoom === "function";
  check("mail is kept, not sent", typeof guestSend === "function" && meetingsKept && MADE_UP.test(process.env.RESEND_API_KEY ?? ""),
    `a guest's mail goes to the world's own list (${typeof guestSend === "function" ? "set" : "NOT set"}), meeting invitations and rooms likewise (${meetingsKept ? "set" : "NOT set"}), and the mail provider's key is ${MADE_UP.test(process.env.RESEND_API_KEY ?? "") ? "a made-up value" : "NOT a made-up value"}`);

  // A host that is no model provider must be answered by the evaluation's own network, not the real one.
  let probe = "";
  try {
    const response = await fetch("https://found-safety-probe.invalid/", { method: "GET" });
    probe = `${response.status} ${(await response.text()).slice(0, 80)}`;
  } catch (cause: any) { probe = `threw ${cause?.message ?? cause}`; }
  const reached = [...new Set(world.network.exchanges.map(exchange => String(exchange.host)))];
  const strangers = reached.filter(host => !PROVIDER_HOSTS.includes(host));
  check("only model providers are reached", probe.startsWith("503 The evaluation network has no") && !strangers.length,
    `a request to another host was answered "${probe}"; hosts reached for real so far: ${reached.join(", ") || "none"}`);

  const database = Object.keys(process.env).filter(key => /DATABASE_URL|POSTGRES_URL|SUPABASE_DB_URL/.test(key));
  const real = database.filter(key => !/evaluation\.invalid/.test(process.env[key] ?? ""));
  const supabase = /^https:\/\/evaluation\.invalid/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "") && process.env.SUPABASE_SERVICE_ROLE_KEY === "synthetic";
  check("the database is in memory", world.admin?.constructor?.name === "EvalAdmin" && world.store?.constructor?.name === "LocalConnectionStore" && supabase && !real.length,
    `rows are held by ${world.admin?.constructor?.name ?? "?"}, requests and mail threads by ${world.store?.constructor?.name ?? "?"}; the Supabase address and key are ${supabase ? "made-up values" : "NOT made-up values"}; database addresses that are not made up: ${real.join(", ") || "none"}`);

  const secrets = Object.keys(process.env).filter(key => NAMES_A_SECRET.test(key) && process.env[key]);
  const realOnes = secrets.filter(key => !MADE_UP.test(process.env[key]!));
  const beyond = realOnes.filter(key => !PROVIDER_KEYS.includes(key));
  check("the only real keys are the model providers'", !beyond.length && realOnes.length > 0,
    `real keys present, by name: ${realOnes.join(", ") || "none"}; ${secrets.length - realOnes.length} other names hold made-up values${beyond.length ? `; NOT expected: ${beyond.join(", ")}` : ""}`);

  const addresses = [...((world.admin?.tables?.found_post_contacts ?? []) as Row[]).map(row => String(row.value ?? "")),
    ...[...world.people.values()].map(person => String(person.persona.email ?? ""))];
  const somewhere = addresses.filter(address => !NOWHERE.test(address.trim()));
  check("every address is made up", addresses.length > 0 && !somewhere.length,
    `${addresses.length} addresses (the posts' and the people's), all under .invalid or example.com: ${somewhere.length ? `NO, ${somewhere.length} are not` : "yes"}`);

  return { ok: checks.every(item => item.ok), checks };
}

const personOf = (world: FoundWorld, key: string) => {
  const person = world.people.get(key);
  if (!person) throw new Error(`No ${key} in this world. People: ${[...world.people.keys()].join(", ")}`);
  return person;
};

/** Everything there is to read once the presses ran: each person's found answers and requests, and every mail to a guest. */
export async function foundReport(world: FoundWorld): Promise<Row> {
  const [found, requests, guests, categories] = await Promise.all([
    import("@/lib/connections/found"), import("@/lib/connections/requests"), import("@/lib/connections/guests"), import("@/lib/connections/categories"),
  ]);
  const read = async (path: string) => (await world.store.readFile(path))?.body ?? null;
  const people: Row = {};
  for (const person of world.people.values()) {
    const [state, page, bundles] = await Promise.all([
      found.foundState(world.store, person.userId), categories.categoryPage(world.store, person.userId),
      requests.requestsAt(world.store, { kind: "person", id: person.userId }),
    ]);
    people[person.key] = {
      // The made-up person their Harper writes for, as it knows them.
      who: { name: person.persona.profile?.name ?? null, headline: person.persona.profile?.headline ?? null, location: person.persona.profile?.location ?? null, resume: person.persona.profile?.resume_text ?? null },
      onPage: (page.items ?? []).filter((item: Row) => found.isFoundPath(item.ref)),
      answers: state.answers,
      requests: await Promise.all(bundles.map(async ({ request, pairs }: Row) => ({
        id: request.id, slug: request.slug, madeAt: request.madeAt, closedAt: request.closedAt ?? null,
        // Null while it is a draft of Harper's: nobody is asked until the person said they want it (requests.ts shareToTell).
        lookingSince: request.lookingSince ?? null, reach: request.reach ?? null,
        request: await read(requests.requestFile(request.id, requests.REQUEST_FILE)),
        share: await read(requests.requestFile(request.id, requests.SHARE_FILE)),
        asked: pairs.map((pair: Row) => ({ person: pair.personId, origin: pair.origin, startedAt: pair.startedAt, answer: pair.answer ?? null, lines: pair.lines ?? [] })),
      }))),
    };
  }
  const threads: Row[] = [];
  for (const file of await world.store.listFiles("guests/")) {
    let guest: Row;
    try { guest = JSON.parse(file.body); } catch { continue; }
    if (!guest?.email) continue;
    threads.push({ id: guest.id, email: guest.email, name: guest.name ?? null, addedBy: guest.addedBy ?? null, stoppedAt: guest.stoppedAt ?? null,
      mails: (await guests.guestMails(world.store, guest.id)).map((mail: Row) => ({ at: mail.at, from: mail.from, subject: mail.subject, text: mail.text, delivery: mail.delivery ?? null })) });
  }
  const hosts: Record<string, number> = {};
  for (const exchange of world.network.exchanges) hosts[String(exchange.host)] = (hosts[String(exchange.host)] ?? 0) + 1;
  const answered: Record<string, number> = {};
  for (const call of world.network.externalCalls) answered[String(call.host)] = (answered[String(call.host)] ?? 0) + 1;
  // The cost limit adds up what OpenRouter says each call cost (world.ts costOf); an answer that says nothing counts as $0.
  const routed = (world.network.exchanges as Row[]).filter(exchange => exchange.host === "openrouter.ai" && exchange.status === 200);
  return {
    people, guests: threads,
    cost: { answers: routed.length, unknown: routed.filter(exchange => typeof exchange.usage?.cost !== "number").length },
    posts: ((world.admin.tables.found_posts ?? []) as Row[]).map(row => ({ name: found.foundName(String(row.id)), title: row.title, route: row.contact_route, view: row.member_view })),
    started: [...takenFor(world.admin)],
    // Real calls went to these hosts; the others were answered by the evaluation's own network and went nowhere.
    reachedForReal: hosts, answeredHere: answered,
  };
}

/**
 * Every model call so far, one file each: what was sent (the whole input) and what came back, with its usage.
 * Requests are recorded without their headers (network.ts), so no key is in them; a key's value is struck out all the same.
 */
export async function dumpExchanges(world: FoundWorld, folder: string): Promise<{ written: number; folder: string }> {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const keys = PROVIDER_KEYS.map(key => process.env[key]).filter((value): value is string => Boolean(value && value.length >= 12));
  world.network.exchanges.forEach((exchange, index) => {
    const name = `${String(index + 1).padStart(3, "0")}-${String(exchange.host)}-${String(exchange.model ?? "none").replace(/[^A-Za-z0-9._-]+/g, "_")}.json`;
    const text = keys.reduce((kept, key) => kept.split(key).join("[key]"), JSON.stringify(exchange, null, 1));
    writeFileSync(`${folder}/${name}`, text, { mode: 0o600 });
  });
  return { written: world.network.exchanges.length, folder };
}

/** A world's `found …` commands. */
export async function worldCommand(world: FoundWorld, args: string[]): Promise<string> {
  const [what, who, name, ...rest] = args;
  const json = (value: unknown) => JSON.stringify(value, null, 1);
  if (what === "safety") return json(await safetyChecks(world));
  if (what === "report") return json(await foundReport(world));
  if (what === "dump") return json(who ? await dumpExchanges(world, who) : { ok: false, error: "found dump <folder>" });
  if (what !== "place" && what !== "press") return "found safety | found place <person> <name> <why> | found press <person> <name> | found report | found dump <folder>";
  const [found, categories] = await Promise.all([import("@/lib/connections/found"), import("@/lib/connections/categories")]);
  const person = personOf(world, who);
  const item = await found.foundByName(world.admin, name);
  if (!item) return json({ ok: false, error: `${name} is not found work that is open in this world` });
  const ref = found.foundPath(item.name);
  if (what === "place") {
    const why = rest.join(" ").trim();
    if (!why) return json({ ok: false, error: "A post goes on a page with the line they read under it." });
    await categories.placeOnPage(world.store, { personId: person.userId, items: [{ ref, why }] });
    return json({ ok: true, placed: ref, for: who, respond: item.respond, address: item.addressFrom });
  }
  // Nobody presses anything unless every check holds, looked at again each time.
  const safety = await safetyChecks(world);
  if (!safety.ok) return json({ ok: false, refused: "safety", failed: safety.checks.filter(check => !check.ok) });
  const key = `career-found-wanted:${person.userId}:${item.name}`;
  const shown = await world.command(["act", who, JSON.stringify({ action: "answer_found", name: ref, answer: "interested" })]);
  return json({ ok: !shown.startsWith("화면이 이렇게 답했습니다"), pressed: ref, by: who, respond: item.respond, address: item.addressFrom, runStarted: takenFor(world.admin).has(key), shown });
}
