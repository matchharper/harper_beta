/**
 * Demo account tooling (src/lib/career/demo/demoContract.ts accounts).
 *
 *   NODE_ENV=development NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server \
 *     pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/careerDemo.ts <command> --env-file .env.local
 *
 * reset --email <demo email>   the moment before sign-up, Wonderful Korea FDE recommended
 * capture-recommendation --user <talent id> --request <user message id>
 *                              saves that request's completed reply and opportunities as the replay fixture
 * capture-application --user <talent id> --request <user message id> --subject <s> --body <b>
 *                              saves that completed application preparation and its notice email
 * status                       which fixtures exist
 */
function option(name: string, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

async function main() {
  const envFile = option("--env-file");
  if (envFile) process.loadEnvFile(envFile);
  const command = process.argv[2];
  if (command === "reset") {
    const { resetCareerDemo } = await import("@/lib/career/demo/demoReset.server");
    const { careerDemoAccount } = await import("@/lib/career/demo/demoContract");
    const { getCareerDevSqlClient } = await import("@/lib/career/devSql");
    const email = option("--email", "daniel@matchharper.com").toLowerCase();
    const [user] = await getCareerDevSqlClient()`select id, email from auth.users where lower(email) = ${email}`;
    const account = careerDemoAccount(user ? { id: String(user.id), email: String(user.email) } : null);
    if (!account) throw new Error("데모 계정이 아니거나 아직 가입하지 않은 이메일입니다.");
    console.log(JSON.stringify(await resetCareerDemo(account), null, 2));
  } else if (command === "capture-recommendation") {
    const { captureCareerDemoRecommendation } = await import("@/lib/career/demo/demoFixtures.server");
    console.log(JSON.stringify(await captureCareerDemoRecommendation({
      userId: option("--user"), requestMessageId: Number(option("--request")),
    }), null, 2));
  } else if (command === "capture-application") {
    const { captureCareerDemoApplication } = await import("@/lib/career/demo/demoFixtures.server");
    console.log(JSON.stringify(await captureCareerDemoApplication({
      userId: option("--user"), requestMessageId: Number(option("--request")),
      email: { subject: option("--subject"), body: option("--body").replaceAll("\\n", "\n") },
    }), null, 2));
  } else if (command === "skip-recommendation") {
    // --user runs it on a persona test account to check the replay.
    const { skipCareerDemoRecommendation } = await import("@/lib/career/demo/demoRecommendation.server");
    console.log(JSON.stringify(await skipCareerDemoRecommendation(option("--user")), null, 2));
  } else if (command === "finish-application") {
    // --user runs the replay on a persona test account (its reserved address gets no mail).
    const { completeApplication } = await import("@/lib/career/demo/demoApplication.server");
    const { readDemoFixture } = await import("@/lib/career/demo/demoFixtures.server");
    const { readLiveTurn } = await import("@/lib/career/demo/demoReplay.server");
    const { getCareerDevSqlClient } = await import("@/lib/career/devSql");
    const sql = getCareerDevSqlClient();
    const [user] = await sql`select user_id, email from public.talent_users where user_id = ${option("--user")}::uuid`;
    const fixture = await readDemoFixture("application");
    const turn = await readLiveTurn(sql, String(user.user_id));
    await completeApplication(fixture as never, turn, { id: String(user.user_id), email: String(user.email) }, "http://localhost:3000")
      .catch((error) => console.error("finished with error:", error instanceof Error ? error.message : error));
    console.log(JSON.stringify(turn, null, 2));
  } else if (command === "status") {
    const { readCareerDemoStatus } = await import("@/lib/career/demo/demoFixtures.server");
    console.log(JSON.stringify(await readCareerDemoStatus(), null, 2));
  } else {
    throw new Error("Unknown command");
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
