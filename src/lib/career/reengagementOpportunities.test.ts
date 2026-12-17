import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readCareerReengagementOpportunities } from "./reengagementOpportunities";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("return context reads real SQL: matching-wide top ten, exclusions, latest assessments and run history", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE company_db(id uuid,name text,website_url text);
      CREATE TABLE talent_opportunity_membership_index(id uuid,talent_id uuid,matching_id uuid,role_id uuid,
        recommendation_id uuid,role jsonb,recommendation jsonb,explanation text);
      CREATE TABLE company_workspace(company_workspace_id uuid,company_name text,company_db_id uuid,external_roles_enabled boolean DEFAULT true,homepage_url text,published_name text,private_to_talent_id uuid);
      CREATE TABLE company_roles(role_id uuid,name text,company_workspace_id uuid,source_type text DEFAULT 'external',source_provider text,
        is_expired boolean DEFAULT false,expires_at timestamptz,status text DEFAULT 'active',information jsonb DEFAULT '{}',summary jsonb,
        location_text text,work_mode text,salary_range text,external_jd_url text,
        salary_min numeric,salary_max numeric,salary_currency text,salary_period text,salary_is_predicted boolean DEFAULT false,seniority_level text,posted_at timestamptz);
      CREATE TABLE talent_matchings(id uuid,talent_id uuid,title text,criteria jsonb,revision int,archived_at timestamptz);
      CREATE TABLE external_recommendation_runs(id uuid,talent_id uuid,matching_id uuid,variant text DEFAULT 'career_agent',status text,created_at timestamptz,finished_at timestamptz,evaluation_ids uuid[] DEFAULT '{}',operation_id text);
      CREATE TABLE talent_external_evaluations(id uuid,talent_id uuid,role_id uuid,assessment jsonb,evaluated_at timestamptz,input_fingerprint text,input_snapshot jsonb,company_workspace_id uuid);
      CREATE VIEW talent_external_evaluation_index AS SELECT e.*,(assessment#>>'{fit,mutualFit}')::float AS mutual_fit_score FROM talent_external_evaluations e;
      CREATE TABLE talent_opportunity_recommendation(talent_id uuid,role_id uuid,opportunity_type text DEFAULT 'external_jd',company_workspace_id uuid);
      CREATE TABLE talent_external_fit(talent_id uuid,role_id uuid,evaluations jsonb,meta jsonb,created_at timestamptz);
      INSERT INTO company_workspace VALUES('${id(50)}','Allowed',null,true),('${id(51)}','Blocked',null,true);
      INSERT INTO talent_matchings VALUES('${id(7)}','${id(1)}','Backend roles','{"brief":[{"label":"Direction","content":"Backend ownership"}]}',1,null);
      INSERT INTO external_recommendation_runs(id,talent_id,matching_id,status,created_at,finished_at) VALUES
        ('${id(101)}','${id(1)}','${id(7)}','completed','2026-10-30','2026-10-30 01:00Z'),
        ('${id(102)}','${id(1)}','${id(7)}','failed','2026-11-01','2026-11-01 01:00Z'),
        ('${id(103)}','${id(1)}','${id(7)}','running','2026-11-02',null),
        ('${id(104)}','${id(2)}',null,'completed','2026-11-03',null);
      -- A periodic run's opening search is not one of the searches the latest and unfinished lines read.
      INSERT INTO external_recommendation_runs(id,talent_id,matching_id,status,created_at,operation_id) VALUES
        ('${id(109)}','${id(1)}','${id(7)}','partial','2026-11-04','periodic-recent:${id(90)}');
      INSERT INTO company_roles(role_id,name,company_workspace_id,summary,location_text)
        SELECT md5(i::text)::uuid,'Role '||i,md5('company'||i)::uuid,'{"ko":"Backend ownership"}','Seoul' FROM generate_series(1,18) g(i);
      -- One employer per posting, all named Allowed: the list shows one option per company.
      INSERT INTO company_workspace(company_workspace_id,company_name) SELECT md5('company'||i)::uuid,'Allowed' FROM generate_series(1,18) g(i);
      INSERT INTO talent_external_evaluations
        SELECT md5(('eval'||i)::text)::uuid,'${id(1)}',md5(i::text)::uuid,jsonb_build_object('fit',jsonb_build_object('mutualFit',100-i,'candidateInterest',100-i,'companyInterest',100-i)),'2026-10-30',i::text,'{}' FROM generate_series(1,18) g(i);
      UPDATE company_roles SET salary_min=80000000,salary_max=110000000,salary_currency='KRW',salary_period='year' WHERE name IN ('Role 6','Role 7');
      UPDATE company_roles SET salary_is_predicted=true WHERE name='Role 7';
      UPDATE company_roles SET is_expired=true WHERE name='Role 1';
      INSERT INTO talent_opportunity_recommendation VALUES('${id(1)}',md5('2')::uuid,'external_jd');
      UPDATE company_roles SET information='{"testOnly":true}' WHERE name='Role 3';
      UPDATE company_roles SET company_workspace_id='${id(51)}' WHERE name='Role 4';
      INSERT INTO talent_external_evaluations VALUES('${id(900)}','${id(1)}',md5('5')::uuid,'{"fit":{"mutualFit":1,"candidateInterest":1,"companyInterest":1}}','2026-11-01','new assessment','{}');
      UPDATE external_recommendation_runs SET evaluation_ids=ARRAY(SELECT id FROM talent_external_evaluations) WHERE id='${id(101)}';
    `);
    const admin = {
      rpc: async (name: string, args: any) =>
        name === "career_opportunity_list_revision"
          ? { data: "revision-1", error: null }
          : { data: (await db.query(args.sql_query)).rows, error: null },
      // Employer cards are tested below; this fixture holds no card tables, so those reads come back empty.
      from: (table: string) => table !== "company_roles" ? (() => { const q: any = { then: (done: any) => Promise.resolve({ data: [], error: null }).then(done) };
        for (const step of ["select", "in", "eq", "gte", "order", "limit"]) q[step] = () => q; return q; })() : ({
        select: (columns: string) => ({
          in: async (_key: string, ids: string[]) => ({
            data: (
              await db.query(
                `SELECT ${columns} FROM ${table} WHERE role_id=ANY($1::uuid[])`,
                [ids]
              )
            ).rows,
            error: null,
          }),
        }),
      }),
    } as any;
    const context = await readCareerReengagementOpportunities({
      admin,
      userId: id(1),
      blockedCompanies: ["Blocked"],
    });
    assert.match(context, /showing 10 of 14/);
    assert.match(context, /Allowed \/ Role 6/);
    assert.doesNotMatch(context, /Allowed \/ Role [1235](?:\n|$)/);
    assert.doesNotMatch(context, /Blocked \/ Role 4/);
    assert.match(
      context,
      new RegExp(`Latest search attempt: ${id(103)}; running`)
    );
    assert.match(
      context,
      new RegExp(`Last completed search: ${id(101)}; completed`)
    );
    assert.doesNotMatch(context, new RegExp(id(104)));
    assert.match(context, /Opportunity list \(matchingId: [^)]+\): expectedRevision: revision-1/);
    assert.match(context, /Backend ownership/);
    assert.doesNotMatch(context, /T\d\d:\d\d:\d\d/);
    // Pay stored only as amounts is the employer's; an estimate (Role 7) is never read as posted.
    assert.equal(context.match(/^  Compensation: year 80000000-110000000 KRW$/gm)?.length, 1);
    const page = await readCareerReengagementOpportunities({ admin, userId: id(1), blockedCompanies: ["Blocked"], compact: true });
    assert.equal(page.match(/^  Posted pay: year 80000000-110000000 KRW$/gm)?.length, 1);
    // A run nobody waits on asks the job sites of the top candidates and a few spares: a posting found closed
    // is left out, the next candidate takes its place, and the counts are as if the database had it closed.
    const asked: string[] = [];
    let facts: { shown: number; remaining: number } | undefined;
    const checked = await readCareerReengagementOpportunities({
      admin, userId: id(1), blockedCompanies: ["Blocked"], compact: true, onFacts: (value) => { facts = value; },
      findClosed: async (roles) => {
        asked.push(...roles.map((role: any) => role.name));
        return new Set(roles.filter((role: any) => role.name === "Role 6").map((role) => role.role_id));
      },
    });
    assert.equal(asked.length, 14);
    assert.doesNotMatch(checked, /Allowed \/ Role 6(?:\n|$)/);
    assert.match(checked, /Allowed \/ Role 7/);
    assert.match(checked, /Allowed \/ Role 16/);
    assert.doesNotMatch(checked, /Allowed \/ Role 17/);
    assert.match(checked, /showing 10 of 13/);
    assert.deepEqual([facts?.shown, facts?.remaining], [10, 13]);
    // A job site check that fails leaves the list as the database has it.
    const unchecked = await readCareerReengagementOpportunities({
      admin, userId: id(1), blockedCompanies: ["Blocked"], compact: true, findClosed: async () => { throw new Error("job sites down"); },
    });
    assert.equal(unchecked, page);
    // A periodic run opens with a search of recently posted roles. Its five best that the candidates do not
    // hold follow them, each with when it was posted; the candidates stay the list they were.
    await db.exec(`
      INSERT INTO company_roles(role_id,name,company_workspace_id,summary,location_text,posted_at)
        SELECT md5(i::text)::uuid,'Role '||i,md5('company'||i)::uuid,'{"ko":"New backend role"}','Seoul',now()-interval '3 days' FROM generate_series(19,26) g(i);
      INSERT INTO company_workspace(company_workspace_id,company_name) SELECT md5('company'||i)::uuid,'Allowed' FROM generate_series(19,26) g(i);
      INSERT INTO talent_external_evaluations
        SELECT md5(('eval'||i)::text)::uuid,'${id(1)}',md5(i::text)::uuid,jsonb_build_object('fit',jsonb_build_object('mutualFit',100-i,'candidateInterest',100-i,'companyInterest',100-i)),'2026-11-04'
        FROM generate_series(19,26) g(i);
      INSERT INTO external_recommendation_runs(id,talent_id,matching_id,status,created_at,finished_at,evaluation_ids) VALUES
        ('${id(105)}','${id(1)}','${id(7)}','completed','2026-11-04','2026-11-04 00:01Z',ARRAY(SELECT e.id FROM talent_external_evaluations e
          WHERE e.role_id IN (md5('6')::uuid,md5('7')::uuid) OR e.role_id IN (SELECT md5(i::text)::uuid FROM generate_series(19,26) g(i))));`);
    const searched: string[] = [];
    let recentFacts: { shown: number; recentShown?: number } | undefined;
    const opened = await readCareerReengagementOpportunities({
      admin, userId: id(1), blockedCompanies: ["Blocked"], compact: true, onFacts: (value) => { recentFacts = value; },
      recent: async (matchingId) => { searched.push(matchingId); return { runId: id(105), days: 14, finished: true }; },
    });
    assert.deepEqual(searched, [id(7)]);
    const [saved, fresh] = opened.split("Posted in the last 14 days, searched and scored as this run began; the 5 first in the same order (one per company, fit times the company's weight) whose companies are not above:");
    assert.match(saved, /showing 10 of /);
    assert.match(saved, /Allowed \/ Role 6/);
    assert.deepEqual(fresh.match(/Allowed \/ Role \d+/g), [19, 20, 21, 22, 23].map(n => `Allowed / Role ${n}`));
    assert.equal(fresh.match(/ · posted \d{4}-\d\d-\d\d \(3 days ago\)/g)?.length, 5);
    assert.equal(opened.match(/fit is a private 0–100 judgment/g)?.length, 1);
    assert.deepEqual([recentFacts?.shown, recentFacts?.recentShown], [10, 5]);
    // A recent posting its job site says is closed is left out, like a candidate.
    const openedChecked = await readCareerReengagementOpportunities({
      admin, userId: id(1), blockedCompanies: ["Blocked"], compact: true, recent: async () => ({ runId: id(105), days: 14, finished: true }),
      findClosed: async (roles) => new Set(roles.filter((role: any) => role.name === "Role 19").map((role) => role.role_id)),
    });
    assert.deepEqual(openedChecked.split("whose companies are not above:")[1].match(/Allowed \/ Role \d+/g), [20, 21, 22, 23, 24].map(n => `Allowed / Role ${n}`));
    // A search still running, one that failed and a matching with no plan to search by each say what happened; none reads as "no new roles".
    const plain = await readCareerReengagementOpportunities({ admin, userId: id(1), blockedCompanies: ["Blocked"], compact: true });
    const withSearch = (recent: () => Promise<any>) => readCareerReengagementOpportunities({ admin, userId: id(1), blockedCompanies: ["Blocked"], compact: true, recent });
    assert.equal(await withSearch(async () => null), plain);
    assert.equal(await withSearch(async () => ({ runId: id(105), days: 14, finished: false })),
      `${plain}\nA search of roles posted in the last 14 days was started for this run and had not finished when the run began; its results will be in the saved search.`);
    assert.equal(await withSearch(async () => { throw new Error("search down"); }),
      `${plain}\nA search of recently posted roles was started for this run and failed; whether there are new ones is unknown here.`);
    await db.exec(`UPDATE external_recommendation_runs SET evaluation_ids=ARRAY(SELECT e.id FROM talent_external_evaluations e WHERE e.role_id IN (md5('6')::uuid,md5('7')::uuid)) WHERE id='${id(105)}'`);
    assert.match(await withSearch(async () => ({ runId: id(105), days: 14, finished: true })),
      /\nRoles posted in the last 14 days were searched and scored as this run began: none that is not already above or already recommended\.$/);
    // A scheduled run reads the matching it continues; one without saved runs shows none,
    // not unrelated historical candidates.
    const scheduled = await readCareerReengagementOpportunities({
      admin, userId: id(1), blockedCompanies: ["Blocked"], matchingId: id(7), heading: "## Saved search for this run",
    });
    assert.match(scheduled, /^## Saved search for this run/);
    assert.match(scheduled, /The matching this run continues\./);
    assert.match(scheduled, /Allowed \/ Role 6/);
    const unsearched = await readCareerReengagementOpportunities({
      admin, userId: id(1), blockedCompanies: [], matchingId: id(8),
    });
    assert.match(unsearched, /has no saved search results yet/);
    assert.doesNotMatch(unsearched, /Historical candidates/);
    // No modern matching: reuse the historical source, not an empty modern-only page.
    await db.exec(`DELETE FROM external_recommendation_runs WHERE talent_id='${id(1)}';
      INSERT INTO external_recommendation_runs(id,talent_id,variant,status,created_at,finished_at)
      VALUES('${id(110)}','${id(1)}','v2','completed','2026-10-29','2026-10-29 01:00Z');
      INSERT INTO talent_external_fit VALUES('${id(1)}',md5('6')::uuid,'{"v2":{"mutualFit":81,"evaluatedAt":"2026-10-29T00:00:00Z","evidence":"sufficient"}}','{}','2026-10-29'),
      ('${id(1)}',md5('7')::uuid,'{}','{"score":90,"reason":"Backend ownership"}','2026-10-28');`);
    const historical = await readCareerReengagementOpportunities({
      admin,
      userId: id(1),
      blockedCompanies: [],
    });
    assert.match(historical, /Historical candidates: showing 2 of 2/);
    assert.match(historical, /Allowed \/ Role 6/);
    assert.match(historical, /Allowed \/ Role 7/);
    assert.match(historical, /mutualFit: 81/);
    assert.equal(historical.match(/^  Compensation: year 80000000-110000000 KRW$/gm)?.length, 1);
    assert.match(historical, /Backend ownership/);
    assert.match(
      historical,
      /not a new search or a current evaluation reference/
    );
  } finally {
    await db.close();
  }
});

test("each candidate's employer card sits under its first candidate, with one hiring word for the list", async () => {
  const { formatCareerReengagementOpportunities } = await import("./reengagementOpportunities");
  const evaluation = (n: number, extra: Record<string, unknown>) => ({ id: id(900 + n), is_recommended: false, evaluated_at: "2026-11-20T01:00:00Z",
    input_fingerprint: String(n), assessment: { fit: { mutualFit: 80 - n, candidateInterest: 70, companyInterest: 60 } }, ...extra });
  const text = formatCareerReengagementOpportunities({
    matching: { id: id(7), title: "Backend roles", criteria: {}, revision: 1 },
    latestRun: null, lastCompletedRun: null, activeRuns: [], listRevision: "revision-1",
    results: {
      evaluations: [
        evaluation(1, { role_id: id(11), company_workspace_id: null, company: null,
          role: { name: "Backend Engineer", summary: { en: { content: "Owns payments APIs" } }, company_workspace_id: id(50), company_workspace: { company_name: "Acme" } } }),
        evaluation(2, { role_id: id(12), company_workspace_id: null, company: null,
          role: { name: "Platform Engineer", summary: null, company_workspace_id: id(50), company_workspace: { company_name: "Acme" } } }),
        evaluation(3, { role_id: null, company_workspace_id: id(51), role: null,
          company: { company_workspace_id: id(51), company_name: "Robo", homepage_url: null, description: "Description the evaluation saw", open_role_count: 0 } }),
      ] as any,
      evaluationCount: 3, remainingEvaluationCount: 0, expiredRoleCount: 1, evaluationCursor: null,
    },
    companyCards: { [id(50)]: "Acme builds payment APIs.\nteam 120 (12 months +30/−10; as of 2026-11-01)", [id(51)]: "Warehouse robotics startup" },
  }, { heading: "## Saved search for this run", requestedMatching: true });
  assert.equal(text.split("Acme builds payment APIs.").length - 1, 1);
  // The card follows the first Acme candidate, before the second one starts.
  assert.ok(text.indexOf("Acme builds payment APIs.") > text.indexOf(`roleId: ${id(11)}`));
  assert.ok(text.indexOf("Acme builds payment APIs.") < text.indexOf(`roleId: ${id(12)}`));
  assert.match(text, /\n  team 120 \(12 months/);
  // A company opportunity's card says what it does now, in place of what the evaluation saw.
  assert.match(text, /\n  Warehouse robotics startup/);
  assert.doesNotMatch(text, /Description the evaluation saw/);
  assert.equal(text.match(/roles are hiring/g)?.length, 1);
  assert.doesNotMatch(text, /read_recommended_opportunities|read_matching|read_companies/);
});

test("Harper's compact candidate page gives one weighted score, the caveats once and each role's public facts on its item", async () => {
  const { formatCareerReengagementOpportunities } = await import("./reengagementOpportunities");
  const estimate = (range: string) => `Model-estimated base salary: KRW ${range} per year; rough prediction; may be substantially inaccurate; not employer-disclosed; bonus and equity excluded.`;
  const run = { id: id(101), status: "completed", created_at: "2026-11-20T01:00:00Z", finished_at: "2026-11-20T01:05:00Z" };
  const snapshot = {
    matching: { id: id(7), title: "Backend roles", criteria: { brief: [{ ref: "1", label: "Next role", content: "Owns a product area" }], scope: "Seoul backend roles" }, revision: 1 },
    latestRun: run, lastCompletedRun: run, activeRuns: [], listRevision: "revision-1",
    results: {
      evaluations: [
        { id: id(901), role_id: id(11), evaluated_at: "2026-11-20T01:00:00Z", estimated_base_salary: estimate("90,000,000–120,000,000"),
          assessment: { fit: { mutualFit: 80, candidateInterest: 90, companyInterest: 70, constraintPass: 95 } },
          role: { name: "Backend Engineer", summary: { en: { content: "Owns payments APIs" } }, company_workspace_id: id(50), company_workspace: { company_name: "Acme" } } },
        { id: id(902), role_id: id(12), evaluated_at: "2026-11-20T01:00:00Z", estimated_base_salary: estimate("80,000,000–100,000,000"),
          assessment: { fit: { mutualFit: 70, candidateInterest: 60 } },
          role: { name: "Platform Engineer", summary: null, company_workspace_id: id(51), company_workspace: { company_name: "Robo" } } },
      ] as any,
      evaluationCount: 2, remainingEvaluationCount: 0, expiredRoleCount: 0, evaluationCursor: id(902),
    },
    roleFacts: [
      { role_id: id(11), name: "Backend Engineer", summary: { en: { content: "Owns payments APIs" }, ko: { content: "결제 API" } }, location_text: "Seoul", work_mode: "hybrid", external_jd_url: "https://jobs.example.test/1" },
      { role_id: id(12), name: "Platform Engineer", location_text: "Busan" },
    ],
  };
  const text = formatCareerReengagementOpportunities(snapshot as any, { heading: "## Candidates", compact: true });
  assert.match(text, /^Last search: completed, started 2026-11-20 10:00, finished 2026-11-20 10:05\.$/m);
  assert.doesNotMatch(text, new RegExp(id(101)));
  assert.match(text, /Search "Backend roles" \(matchingId [^)]+\): Seoul backend roles/);
  assert.doesNotMatch(text, /Owns a product area|expectedRevision|evaluationCursor|Private assessment|Public role facts|Expired or closed/);
  assert.match(text, /showing 2 of 2/);
  // 0.55*80 + 0.35*90 + 0.1*70
  assert.match(text, new RegExp(`- roleId ${id(11)}: Acme / Backend Engineer\n  fit 82\\.5 · evaluated 2026-11-20 · Seoul · hybrid · https://jobs\\.example\\.test/1\n  Owns payments APIs\n  Est\\. base KRW 90,000,000–120,000,000/year`));
  assert.equal(text.split("Owns payments APIs").length - 1, 1);
  assert.equal(text.match(/not employer-disclosed/g)?.length, 1);
  // A fit missing some inputs of the weighted score shows what it has.
  assert.match(text, /- roleId [^\n]+Robo \/ Platform Engineer\n  evaluated 2026-11-20 · Busan\n  Est\. base [^\n]+\n  assessment: mutualFit: 70; candidateInterest: 60/);
});

test("the return and periodic-run reader attaches each employer's card from saved rows", async () => {
  process.env.OPENAI_API_KEY ??= "synthetic-no-network";
  const { companyFixture, ids, memoryAdmin } = await import("./companies/card.testSupport");
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE company_db(id uuid,name text,website_url text);
      CREATE TABLE company_workspace(company_workspace_id uuid,company_name text,company_db_id uuid,external_roles_enabled boolean DEFAULT true,homepage_url text,published_name text,is_internal boolean DEFAULT false,private_to_talent_id uuid);
      CREATE TABLE company_roles(role_id uuid,name text,company_workspace_id uuid,source_type text DEFAULT 'external',source_provider text,
        is_expired boolean DEFAULT false,expires_at timestamptz,status text DEFAULT 'active',information jsonb DEFAULT '{}',summary jsonb,
        location_text text,work_mode text,salary_range jsonb,external_jd_url text);
      CREATE TABLE talent_matchings(id uuid,talent_id uuid,title text,criteria jsonb,revision int,archived_at timestamptz);
      CREATE TABLE external_recommendation_runs(id uuid,talent_id uuid,matching_id uuid,variant text DEFAULT 'career_agent',status text,created_at timestamptz,finished_at timestamptz,evaluation_ids uuid[] DEFAULT '{}',operation_id text);
      CREATE TABLE talent_external_evaluations(id uuid,talent_id uuid,role_id uuid,assessment jsonb,evaluated_at timestamptz,input_fingerprint text,input_snapshot jsonb,company_workspace_id uuid);
      CREATE VIEW talent_external_evaluation_index AS SELECT e.*,(assessment#>>'{fit,mutualFit}')::float AS mutual_fit_score FROM talent_external_evaluations e;
      CREATE TABLE talent_opportunity_recommendation(talent_id uuid,role_id uuid,opportunity_type text DEFAULT 'external_jd',company_workspace_id uuid);
      CREATE TABLE talent_external_fit(talent_id uuid,role_id uuid,evaluations jsonb,meta jsonb,created_at timestamptz);
      INSERT INTO company_workspace(company_workspace_id,company_name) VALUES('${ids.acme}','Acme');
      INSERT INTO talent_matchings VALUES('${id(7)}','${ids.user}','Backend roles','{}',1,null);
      INSERT INTO company_roles(role_id,name,company_workspace_id,summary) VALUES
        ('${ids.backend}','Backend Engineer','${ids.acme}','{"en":{"content":"Owns payments APIs"}}'),
        ('${ids.platform}','Platform Engineer','${ids.acme}','{"en":{"content":"Runs the platform"}}');
      INSERT INTO talent_external_evaluations VALUES
        ('${id(901)}','${ids.user}','${ids.backend}','{"fit":{"mutualFit":90,"candidateInterest":90,"companyInterest":90}}','2026-11-20','a','{}',null),
        ('${id(902)}','${ids.user}','${ids.platform}','{"fit":{"mutualFit":80,"candidateInterest":80,"companyInterest":80}}','2026-11-20','b','{}',null);
      INSERT INTO external_recommendation_runs(id,talent_id,matching_id,status,created_at,finished_at,evaluation_ids) VALUES
        ('${id(101)}','${ids.user}','${id(7)}','completed','2026-11-20','2026-11-20 01:00Z',ARRAY['${id(901)}'::uuid,'${id(902)}'::uuid]);
    `);
    const { tables, rpcs } = companyFixture();
    const memory = memoryAdmin(tables, rpcs);
    const admin = {
      rpc: async (name: string, args: any) => name === "set_timeout_and_execute_raw_sql"
        ? { data: (await db.query(args.sql_query)).rows, error: null }
        : name === "career_opportunity_list_revision" ? { data: "revision-1", error: null } : memory.admin.rpc(name, args),
      from: (table: string) => table === "company_roles"
        ? { select: () => ({ in: async (_key: string, roleIds: string[]) => ({
            data: (await db.query("SELECT * FROM company_roles WHERE role_id=ANY($1::uuid[])", [roleIds])).rows, error: null }) }) }
        : memory.admin.from(table),
    } as any;
    const text = await readCareerReengagementOpportunities({ admin, userId: ids.user, blockedCompanies: [], matchingId: id(7),
      heading: "## Saved search for this run" });
    assert.match(text, /Acme \/ Backend Engineer/);
    assert.equal(text.split("Acme builds payment APIs").length - 1, 1);
    assert.match(text, /headcount 132 as of 2026-10/);
    assert.match(text, /This person and the company: Memory \[4\]/);
    assert.doesNotMatch(text, /USD 4M/);
    assert.equal(text.match(/roles are hiring/g)?.length, 1);
    assert.ok(!memory.calls.some(call => call.name === "company_data"));
  } finally {
    await db.close();
  }
});
