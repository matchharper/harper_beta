import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { daysFrom, type FeedDraft } from "../types";

/**
 * Market numbers, counted by SQL from the postings Harper has collected: for each field and country, how many
 * postings went up in the last 7 days, who posted the most, and the pay on the last five weeks' postings. They are
 * not set against earlier weeks: how much Harper collects changes from week to week (2026-12-14: every field in
 * Korea read 1.5 to 2.6 times its earlier pace, every field in the US below it), so a change would say more about
 * the collection than about the market. A field is the postings whose title holds one of its names (FIELDS); it
 * is a count over titles, not a judgment of what the job is. Pay in Korea is Harper's estimate (postings there
 * rarely state it); pay in the US is what the postings state.
 *
 * News of a company hiring at scale is not made from these counts (2026-12-14): the scheduled editor finds it
 * (docs/career-feed-editor-ko.md).
 */
/** ISO week of a date ("2026-W51"), so one company or field has one item a week. */
export function isoWeek(now: Date) {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const week = Math.ceil(((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** A field is the postings whose title matches its pattern (case-insensitive). */
export const FIELDS: { key: string; ko: string; en: string; pattern: string }[] = [
  { key: "backend", ko: "백엔드", en: "Backend", pattern: "backend|back-end|백엔드|서버 ?개발" },
  { key: "frontend", ko: "프론트엔드", en: "Frontend", pattern: "frontend|front-end|프론트엔드|프론트 ?개발" },
  { key: "mobile", ko: "모바일", en: "Mobile", pattern: "\\mios\\M|android|안드로이드|flutter|react native|모바일 ?(앱 ?)?개발" },
  { key: "ml", ko: "ML·AI", en: "ML and AI", pattern: "machine learning|deep learning|\\mml\\M|\\mllm\\M|\\mai\\M.*(engineer|research|scientist)|research scientist|머신러닝|딥러닝|ai ?(엔지니어|리서치|리서처|연구)" },
  { key: "data", ko: "데이터", en: "Data", pattern: "data (scientist|analyst|engineer)|analytics engineer|데이터 ?(분석|엔지니어|사이언티스트)" },
  { key: "infra", ko: "인프라·DevOps", en: "Infrastructure and DevOps", pattern: "devops|\\msre\\M|site reliability|platform engineer|infrastructure|인프라|데브옵스" },
  { key: "security", ko: "보안", en: "Security", pattern: "security|보안" },
  { key: "pm", ko: "프로덕트 매니저·기획", en: "Product management", pattern: "product manager|product owner|\\mpm\\M|\\mpo\\M|프로덕트 ?(매니저|오너)|서비스 ?기획" },
  { key: "design", ko: "프로덕트 디자인", en: "Product design", pattern: "product designer|\\mux\\M|ui/ux|ui ?디자이너|프로덕트 ?디자이너" },
  { key: "marketing", ko: "마케팅", en: "Marketing", pattern: "marketing|마케팅|마케터" },
  { key: "sales", ko: "영업·사업개발", en: "Sales and business development", pattern: "\\msales\\M|account executive|business development|영업|사업 ?개발" },
  { key: "recruiting", ko: "채용·HR", en: "Recruiting and HR", pattern: "recruit|talent acquisition|\\mhr\\M|리크루터|채용 ?담당|인사" },
  { key: "finance", ko: "재무·회계", en: "Finance and accounting", pattern: "finance|accounting|accountant|fp&a|재무|회계" },
  { key: "hardware", ko: "하드웨어·로보틱스", en: "Hardware and robotics", pattern: "robot|embedded|firmware|hardware|로봇|임베디드|펌웨어|하드웨어" },
  { key: "solutions", ko: "솔루션·FDE", en: "Solutions and forward deployed", pattern: "forward deployed|solutions? (engineer|architect)|sales engineer|솔루션 ?(엔지니어|아키텍트)" },
];
const MARKET_COUNTRIES: Record<string, { ko: string; en: string; pay: "estimated" | "posted" }> = {
  KR: { ko: "한국", en: "Korea", pay: "estimated" },
  US: { ko: "미국", en: "the US", pay: "posted" },
};
/** A field with fewer new postings than this in a week is left out: the numbers would be a handful of companies. */
const MARKET_MIN_NEW = 30;
const MARKET_MIN_PAY = 30;

const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;
export const MARKET_SQL = `
WITH fam(key, pattern) AS (VALUES ${FIELDS.map(field => `(${literal(field.key)}, ${literal(field.pattern)})`).join(", ")}),
roles AS (
  SELECT r.name, r.country_code, r.posted_at, r.company_workspace_id, r.salary_period, r.salary_currency,
    (r.salary_min + coalesce(r.salary_max, r.salary_min)) / 2 AS pay, coalesce(r.salary_is_predicted, false) AS predicted
  FROM public.company_roles r
  WHERE r.posted_at > now() - interval '35 days' AND r.posted_at <= now()
    AND r.country_code IN (${Object.keys(MARKET_COUNTRIES).map(literal).join(", ")}) AND lower(coalesce(r.source_type, '')) = 'external'),
hit AS (SELECT f.key, r.*, (r.salary_period = 'year' AND r.pay > 0 AND ((r.country_code = 'KR' AND r.salary_currency = 'KRW')
    OR (r.country_code = 'US' AND r.salary_currency = 'USD' AND NOT r.predicted))) AS has_pay
  FROM fam f JOIN roles r ON r.name ~* f.pattern),
top AS (
  SELECT h.key, h.country_code, w.company_name, count(*) AS n,
    row_number() OVER (PARTITION BY h.key, h.country_code ORDER BY count(*) DESC, w.company_name) AS rank
  FROM hit h JOIN public.company_workspace w USING (company_workspace_id)
  WHERE h.posted_at > now() - interval '7 days' AND coalesce(w.is_internal, false) = false AND w.private_to_talent_id IS NULL
  GROUP BY 1, 2, 3)
SELECT h.key, h.country_code,
  count(*) FILTER (WHERE h.posted_at > now() - interval '7 days') AS new7,
  count(*) FILTER (WHERE h.posted_at <= now() - interval '7 days') AS prev28,
  count(*) FILTER (WHERE h.has_pay) AS pay_n,
  percentile_cont(0.25) WITHIN GROUP (ORDER BY h.pay) FILTER (WHERE h.has_pay) AS pay_low,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY h.pay) FILTER (WHERE h.has_pay) AS pay_mid,
  percentile_cont(0.75) WITHIN GROUP (ORDER BY h.pay) FILTER (WHERE h.has_pay) AS pay_high,
  (SELECT string_agg(t.company_name || ' ' || t.n, ', ' ORDER BY t.rank) FROM top t
    WHERE t.key = h.key AND t.country_code = h.country_code AND t.rank <= 3) AS top_companies
FROM hit h GROUP BY 1, 2`;

type MarketRow = {
  key: string; country_code: string; new7: number | string; prev28: number | string; pay_n: number | string;
  pay_low: number | string | null; pay_mid: number | string | null; pay_high: number | string | null; top_companies: string | null;
};
const won = (value: number) => `${Math.round(value / 100_000) / 10 >= 10000 ? `${Math.round(value / 10_000_000) / 10}억` : `${Math.round(value / 10_000).toLocaleString("en-US")}만`} 원`;
const wonEn = (value: number) => `₩${Math.round(value / 100_000) / 10}M`;
const usd = (value: number) => `$${Math.round(value / 1000)}k`;

export async function collectMarketNumbers(args: { admin: TalentAdminClient; now: Date }) {
  const rows = await executeSql<MarketRow>(args.admin, MARKET_SQL, 200);
  const week = isoWeek(args.now);
  const drafts = rows.flatMap((row): FeedDraft[] => {
    const field = FIELDS.find(item => item.key === row.key), country = MARKET_COUNTRIES[row.country_code];
    const new7 = Number(row.new7), payN = Number(row.pay_n);
    if (!field || !country || new7 < MARKET_MIN_NEW) return [];
    const money = row.country_code === "KR" ? won : usd;
    const pay = payN >= MARKET_MIN_PAY && row.pay_mid != null
      ? { low: Number(row.pay_low), mid: Number(row.pay_mid), high: Number(row.pay_high) } : null;
    const payKo = pay ? ` ${country.pay === "estimated" ? "연봉(Harper 추정" : "연봉(공고에 적힌 값"}, 지난 5주 공고 ${payN.toLocaleString("en-US")}개)은 가운데값 ${money(pay.mid)}, 절반이 ${money(pay.low)}~${money(pay.high)}입니다.` : "";
    const moneyEn = row.country_code === "KR" ? wonEn : usd;
    const payEn = pay ? ` Pay (${country.pay === "estimated" ? "Harper's estimate" : "as posted"}, ${payN.toLocaleString("en-US")} postings over 5 weeks): median ${moneyEn(pay.mid)}, the middle half ${moneyEn(pay.low)} to ${moneyEn(pay.high)}.` : "";
    const top = row.top_companies?.trim();
    return [{
      kind: "market",
      source: "market",
      sourceKey: `${row.key}:${row.country_code}:${week}`,
      url: null,
      title: `${country.ko} ${field.ko} 공고, 지난 7일 ${new7.toLocaleString("en-US")}개`,
      body: `${top ? `많이 올린 곳: ${top}.` : ""}${payKo} 제목에 직무 이름이 들어간 공고를 센 숫자입니다.`.trim(),
      countries: [row.country_code],
      publishedAt: args.now.toISOString(),
      expiresAt: daysFrom(args.now, 8),
      facts: { field: field.en, country: country.en, newPostings7d: new7, topCompanies: top ?? null, pay, payBasis: country.pay, countedFrom: "postings Harper collected, by title" },
      localized: {
        en: {
          title: `${field.en} postings in ${country.en}: ${new7.toLocaleString("en-US")} in the last 7 days`,
          body: `${top ? `Posted the most: ${top}.` : ""}${payEn} Counted from postings whose title names the field.`.trim(),
        },
      },
    }];
  });
  return { drafts, report: { fields: drafts.length } };
}
