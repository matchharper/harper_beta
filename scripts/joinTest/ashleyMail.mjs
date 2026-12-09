// Walk through the Ashley-mail sign-up yourself on a local dev server: a test account plus a test copy of a sent
// Ashley mail addressed to it. Talks to the database .env.local points at (production) with the service role.
// No dependencies; never prints keys or tokens.
//
// From harper_beta:
//   node --env-file=.env.local scripts/joinTest/ashleyMail.mjs create [sourceMailId]
//   node --env-file=.env.local scripts/joinTest/ashleyMail.mjs remove <testMailId>
//
// create  A new test account (talent_test_accounts, so the database keeps it from companies, schedules and mail) with
//         an undeliverable .test address, and a copy of an Ashley mail (the newest Korean one, or sourceMailId) sent to
//         it. Prints the mail page to open: http://localhost:3000/jobs/invite/<id>. The dev server shows the code on
//         the code screen (no mail goes to .test).
// remove  Deletes a test mail made here (only rows this script made), so GTM lists stop counting it. The account stays.
//
// The copy carries the mail's postings, Roles and events, not its Ashley person (agent_person_id): sign-up would
// otherwise move that real person's thread and mark their company relay as joined.

const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing. Use --env-file=.env.local");
  process.exit(1);
}
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const TEST_PREFIX = "join-test-";
const ORIGIN = process.env.ORIGIN ?? "http://localhost:3000";

async function call(method, url, body, extra = {}) {
  const res = await fetch(base + url, { method, headers: { ...headers, ...extra }, body: body && JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url.split("?")[0]} → ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const COPIED = [
  "campaign", "audience", "from_name", "from_email", "company_name", "company_workspace_id", "role_id", "posting_url",
  "language", "subject", "sent_by", "posting", "postings", "events",
].join(",");

async function sourceMail(id) {
  const filter = id
    ? `id=eq.${id}`
    : "campaign=eq.agent&audience=eq.candidate&status=eq.sent&language=eq.ko&posting->>title=not.is.null&order=created_at.desc";
  const [mail] = await call("GET", `/rest/v1/gtm_mails?${filter}&select=id,${COPIED}&limit=1`);
  if (!mail) throw new Error(id ? `No mail ${id}` : "No sent Korean Ashley mail found");
  if (mail.audience !== "candidate" || !mail.posting?.title) throw new Error(`${mail.id} is not a candidate mail with a posting`);
  return mail;
}

const [command, ...args] = process.argv.slice(2);

if (command === "create") {
  const source = await sourceMail(args[0]);
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 12);
  // RFC 2606 .test never delivers mail; the app also refuses to send to it.
  const email = `ashley-${stamp}@join.harper.test`;
  const user = await call("POST", "/auth/v1/admin/users", { email, email_confirm: true, user_metadata: { joinTest: true } });
  try {
    // Register before anything else so the database isolates the account from the start.
    await call("POST", "/rest/v1/talent_test_accounts", { user_id: user.id, email, purpose: "career_join_ashley_test" });
    const { id: _sourceId, ...copied } = source;
    const [mail] = await call("POST", "/rest/v1/gtm_mails", {
      ...copied,
      to_email: email,
      subject: `[테스트] ${source.subject}`,
      html: "<p>테스트 메일 (scripts/joinTest/ashleyMail.mjs)</p>",
      text_body: "테스트 메일 (scripts/joinTest/ashleyMail.mjs)",
      status: "sent",
      provider_message_id: `${TEST_PREFIX}${stamp}`,
    }, { Prefer: "return=representation" });
    const postings = (mail.postings ?? []).map((item) => `${item.companyName} · ${item.title}`);
    console.log(JSON.stringify({
      open: `${ORIGIN}/jobs/invite/${mail.id}`,
      testMailId: mail.id,
      email,
      userId: user.id,
      copiedFrom: source.id,
      postings: postings.length ? postings : [`${source.posting.companyName} · ${source.posting.title}`],
    }, null, 2));
  } catch (error) {
    // Never leave a half-made account: deleting the auth user cascades to its test row.
    await call("DELETE", `/auth/v1/admin/users/${user.id}`).catch((e) =>
      console.error(`Rollback failed; delete auth user ${user.id} (${email}) by hand: ${e.message}`));
    throw error;
  }
} else if (command === "remove") {
  const id = args[0];
  if (!id) throw new Error("Usage: remove <testMailId>");
  const [mail] = await call("GET", `/rest/v1/gtm_mails?id=eq.${id}&select=id,provider_message_id,to_email`);
  if (!mail) throw new Error(`No mail ${id}`);
  if (!String(mail.provider_message_id ?? "").startsWith(TEST_PREFIX) || !String(mail.to_email).endsWith(".test")) {
    throw new Error(`${id} was not made by this script; refusing to delete it.`);
  }
  await call("DELETE", `/rest/v1/gtm_mails?id=eq.${id}`);
  console.log(`Deleted test mail ${id} (${mail.to_email}). The test account stays.`);
} else {
  console.log("Commands: create [sourceMailId] | remove <testMailId>");
}
