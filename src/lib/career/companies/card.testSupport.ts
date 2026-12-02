/**
 * Test support for company cards: an in-memory admin whose tables answer chained
 * reads and whose RPCs answer by name, plus one company's saved fixture rows.
 * Every read is recorded, so a test can say what was never read.
 */
type Row = Record<string, any>;
export type AdminCall = { kind: "from" | "rpc"; name: string; args?: any };

export function memoryAdmin(tables: Record<string, Row[]>, rpcs: Record<string, (args: any) => unknown> = {}) {
  const calls: AdminCall[] = [];
  const admin = {
    from(table: string) {
      calls.push({ kind: "from", name: table });
      const filters: ((row: Row) => boolean)[] = [];
      let single = false;
      const query: any = {
        select: () => query,
        eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
        in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query; },
        gte: (key: string, value: number) => { filters.push(row => Number(row[key]) >= value); return query; },
        is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return query; },
        not: (key: string, op: string, value: unknown) => {
          if (op === "is" && value === null) filters.push(row => row[key] != null);
          return query;
        },
        or: () => query, order: () => query, limit: () => query, range: () => query,
        maybeSingle: () => { single = true; return query; },
        single: () => { single = true; return query; },
        then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
          const rows = (tables[table] ?? []).filter(row => filters.every(filter => filter(row)));
          return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name: string, args: any) {
      calls.push({ kind: "rpc", name, args });
      const handler = rpcs[name];
      if (!handler) return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name}` } };
      try {
        return { data: await handler(args), error: null };
      } catch (error) {
        return { data: null, error: { message: error instanceof Error ? error.message : String(error) } };
      }
    },
  };
  return { admin: admin as any, calls };
}

export const ids = {
  user: "00000000-0000-4000-8000-000000000001",
  acme: "00000000-0000-4000-8000-000000000101",
  blank: "00000000-0000-4000-8000-000000000102",
  robo: "00000000-0000-4000-8000-000000000103",
  backend: "00000000-0000-4000-8000-000000000201",
  platform: "00000000-0000-4000-8000-000000000202",
};

export const ACME_OVERVIEW = "Acme builds payment APIs for 3,000 merchants and raised a $20M Series B in 2026-05 ([1](https://news.example/acme-b)).";
export const ACME_DETAIL = "Founders and products in detail, for a reader who wants the whole briefing.";
export const PENSION_MONTHS = [
  ["2025-11", 92, 4, 1], ["2025-12", 95, 4, 1], ["2026-01", 99, 5, 1], ["2026-02", 103, 5, 1],
  ["2026-03", 107, 5, 1], ["2026-04", 111, 5, 1], ["2026-05", 115, 5, 1], ["2026-06", 119, 5, 1],
  ["2026-07", 122, 4, 1], ["2026-08", 125, 4, 1], ["2026-09", 129, 5, 1], ["2026-10", 132, 4, 1],
] as const;
const pensionTable = [
  "사업장: 에이크미 · 사업자등록번호 123456**** · 서울 강남구 · 법인", "",
  "| 월 | 가입자수 | 입사(신규취득) | 퇴사(상실) | 당월고지금액(원) |", "| --- | ---: | ---: | ---: | ---: |",
  ...PENSION_MONTHS.map(([month, members, hires, leaves]) => `| ${month} | ${members} | ${hires} | ${leaves} | 41,000,000 |`),
  "", "국민연금공단 공공데이터의 사업장별 월간 기록이다(전월 기준, 최근 12개월).",
].join("\n");

const datum = (id: string, label: string, content: string, checkedAt: string) => ({
  dataRef: { kind: "company_datum", id, revision: "1" }, label, content, checkedAt,
  sourceRefs: [{ kind: "observation", id: `${id}-source` }],
  sources: [{ ref: { kind: "observation", id: `${id}-source` }, url: "https://news.example/acme-b", title: "Acme raises" }],
});

/** One known company (Acme), one with only a description (Robo), one Harper knows nothing about (blank). */
export function companyFixture(options: { summaryCheckedAt?: string; facts?: (args: any) => unknown } = {}) {
  const checkedAt = options.summaryCheckedAt ?? new Date().toISOString();
  const tables: Record<string, Row[]> = {
    company_workspace: [
      { company_workspace_id: ids.acme, company_name: "Acme", company_description: "Payments infrastructure", homepage_url: "https://acme.example" },
      { company_workspace_id: ids.robo, company_name: "Robo", company_description: "Warehouse robotics startup", homepage_url: null },
    ],
    // Researched funding reaches the card only with enough confidence; the low-confidence row stays out.
    company_data: [
      { company_workspace_id: ids.acme, total_funding_raised: "USD 24M", last_funding_stage: "Series B", main_investors: "Altos Ventures, Kakao Ventures",
        confidence: 95, searched_at: "2026-10-09T00:00:00Z", updated_at: "2026-10-09T00:00:00Z" },
      { company_workspace_id: ids.robo, total_funding_raised: "USD 4M", last_funding_stage: "Seed", confidence: 40, updated_at: "2026-10-01T00:00:00Z" },
    ],
    talent_contexts: [{ talent_id: ids.user, collection: "memory", deleted_at: null, company_workspace_id: ids.acme, ref: 4,
      content: "Wants product-facing backend work", updated_at: "2026-11-02T01:00:00Z" }],
    talent_experiences: [],
    talent_notes: [],
    talent_opportunity_recommendation: [{ talent_id: ids.user, role_id: ids.backend, company_workspace_id: null,
      feedback: "like", feedback_reason: "Strong team", updated_at: "2026-11-05T01:00:00Z" }],
    company_roles: [{ role_id: ids.backend, name: "Backend Engineer", company_workspace_id: ids.acme }],
  };
  const bundle = (requestedId: string, labels: string[] | null) => requestedId === ids.acme ? {
    companyRef: { kind: "company_workspace", id: ids.acme }, requestedId, name: "Acme", website: "https://acme.example",
    labels: [{ label: "summary", count: 1, checkedAt }, { label: "hiring signal", count: 1, checkedAt },
      { label: "국민연금 가입 현황", count: 1, checkedAt: "2026-11-15T00:00:00Z" }],
    summary: datum("summary-acme", "summary", `${ACME_OVERVIEW}\n\n${ACME_DETAIL}`, checkedAt),
    items: labels?.includes("국민연금 가입 현황") ? [datum("pension-acme", "국민연금 가입 현황", pensionTable, "2026-11-15T00:00:00Z")] : [],
    total: labels?.includes("국민연금 가입 현황") ? 1 : 0,
  } : requestedId === ids.robo ? {
    companyRef: { kind: "company_workspace", id: ids.robo }, requestedId, name: "Robo", labels: [], summary: null, items: [], total: 0,
  } : undefined;
  const rpcs: Record<string, (args: any) => unknown> = {
    // The standing's LinkedIn read (companies/standing.ts) is the one raw SQL read here: Acme's directory company.
    set_timeout_and_execute_raw_sql: args => String(args.sql_query).includes(ids.acme)
      ? [{ company_workspace_id: ids.acme, employees: 140, people: null, last_harvestapi_updated_at: "2026-11-01T00:00:00+00:00" }] : [],
    career_read_company_datas_v2: args => (args.p_workspaces as string[]).map(id => bundle(id, args.p_labels)).filter(Boolean),
    career_company_facts_v1: options.facts ?? (args => (args.p_workspaces as string[]).includes(ids.acme) ? [{
      company_workspace_id: ids.acme,
      facts: {
        profile: { size: { start: 51, end: 200 }, founded: 2015, location: "Seoul" },
        team: { asOf: "2026-11-01", staff: 120, joined12m: 30, left12m: 10, cameFrom: [{ company: "Toss", n: 3 }] },
        leaders: [{ title: "CEO", school: "KAIST", before: "Toss" }],
        hiring: { openRoles: 5, relatedTitles: ["Backend Engineer"] },
        reach: { sameSchool: 2, sameCompany: 1 },
      },
    }] : []),
    career_company_signals_v1: args => (args.p_workspaces as string[]).includes(ids.acme) ? [{
      requestedId: ids.acme, companyRef: { kind: "company_workspace", id: ids.acme }, name: "Acme", website: "https://acme.example",
      linkedinUrl: null, checkedAt: "2026-11-10T00:00:00Z", total: 1,
      items: [{ dataRef: { kind: "company_datum", id: "signal-acme" }, date: "2026-11-03", content: "Building an applied AI team in Seoul.",
        url: "https://www.linkedin.com/posts/acme-ai" }],
    }] : [],
  };
  return { tables, rpcs };
}
