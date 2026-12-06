// Which /jobs postings carry JobPosting structured data for Google's job search, and how (2026-12-06).
//
// Google job search shows a posting only when its markup follows the rules in
// https://developers.google.com/search/docs/appearance/structured-data/job-posting. Until this module every visible
// posting carried JobPosting markup, but none could appear there: no posting outside Korea had addressCountry (a
// required field), and the description was flattened to one line where HTML is required. Since then:
//  - Only an open hiring need is marked up: a posting linked to an internal Role whose status is `active`. Bundle
//    postings without a Role and paused Roles keep their page and breadcrumbs but lose JobPosting, because Google
//    allows postings only for actual openings.
//  - The country must resolve to exactly one. Remote and multi-region postings ("APAC", "Remote") are left out until
//    the data says where applicants may live; guessing would misstate the job.
//  - The employer is "confidential" unless the posting names a real company: an anonymous Role (is_anonymous) or a
//    posting without the company's website. Descriptive aliases ("$5B AI Unicorn") are not company names.
//  - A Role with several public postings (LinkedIn title tests) is marked up once, on its earliest published posting.
//    Google asks for one copy of a job; with the employer confidential, the copies would look like the same job
//    posted again and again.
// The page itself does not change. Korea is not a Google job search region, so Korean postings gain markup but no
// Google job search traffic; they keep it for other search engines and in case Google adds Korea back.

export type OfficialJobPostingRole = {
  /** company_internal_roles.is_anonymous: the Role hides its company in public promotion. */
  isAnonymous: boolean;
  /** The Role's earliest published posting (official_jobs.id), the one copy that is marked up. */
  representativeJobId: string | null;
  /** The posting is public and its Role is open (visibility.ts: active or paused, not expired, promoted). */
  open: boolean;
  /** company_roles.status. */
  status: string | null;
};

export type OfficialJobPostingLocation = {
  /** ISO 3166-1 alpha-2. */
  country: string;
  /** City in English when the text names one Google can read; otherwise the country alone. */
  locality: string | null;
};

export type OfficialJobPostingDecision = {
  confidential: boolean;
  location: OfficialJobPostingLocation;
};

/** Words that mean the job is not tied to one country (remote, a region of several countries). */
const MULTI_REGION_PATTERN = /\b(apac|emea|latam|sea|anz|global|remote|anywhere|worldwide|multiple)\b|원격|재택|전세계/i;

/** City or country words seen in Harper postings, each with its country and English city name. */
const PLACES: Array<{ city: string | null; country: string; pattern: RegExp }> = [
  { city: "Seoul", country: "KR", pattern: /seoul|서울|강남|역삼|성수|도산|여의도|을지로|광화문/i },
  { city: "Seongnam", country: "KR", pattern: /pangyo|판교|성남/i },
  { city: "Busan", country: "KR", pattern: /busan|부산/i },
  { city: null, country: "KR", pattern: /south korea|korea|대한민국|한국/i },
  { city: "San Francisco", country: "US", pattern: /san francisco/i },
  { city: "New York", country: "US", pattern: /new york|\bnyc\b/i },
  { city: "Palo Alto", country: "US", pattern: /palo alto/i },
  { city: "Seattle", country: "US", pattern: /seattle/i },
  { city: "Los Angeles", country: "US", pattern: /los angeles/i },
  { city: null, country: "US", pattern: /united states|\busa\b/i },
  { city: "Toronto", country: "CA", pattern: /toronto/i },
  { city: "Vancouver", country: "CA", pattern: /vancouver/i },
  { city: null, country: "CA", pattern: /canada/i },
  { city: "London", country: "GB", pattern: /london/i },
  { city: null, country: "GB", pattern: /united kingdom/i },
  { city: "Bangkok", country: "TH", pattern: /bangkok/i },
  { city: null, country: "TH", pattern: /thailand/i },
  { city: "Jakarta", country: "ID", pattern: /jakarta/i },
  { city: null, country: "ID", pattern: /indonesia/i },
  { city: "Singapore", country: "SG", pattern: /singapore/i },
  { city: "Hong Kong", country: "HK", pattern: /hong kong/i },
  { city: "Tokyo", country: "JP", pattern: /tokyo/i },
  { city: null, country: "JP", pattern: /japan/i },
  { city: "Sydney", country: "AU", pattern: /sydney/i },
  { city: "Melbourne", country: "AU", pattern: /melbourne/i },
  { city: null, country: "AU", pattern: /australia/i },
  { city: "Taipei", country: "TW", pattern: /taipei/i },
  { city: "Ho Chi Minh City", country: "VN", pattern: /ho chi minh/i },
  { city: "Hanoi", country: "VN", pattern: /hanoi/i },
  { city: null, country: "VN", pattern: /vietnam/i },
];

const REGIONAL_INDICATOR_A = 0x1f1e6;

/** Country codes of the flag emoji in the text (🇸🇬 → SG). */
function flagCountries(text: string) {
  const countries: string[] = [];
  const codePoints = Array.from(text, (char) => char.codePointAt(0) ?? 0);
  for (let index = 0; index + 1 < codePoints.length; index += 1) {
    const first = codePoints[index] - REGIONAL_INDICATOR_A;
    const second = codePoints[index + 1] - REGIONAL_INDICATOR_A;
    if (first >= 0 && first < 26 && second >= 0 && second < 26) {
      countries.push(String.fromCharCode(65 + first, 65 + second));
      index += 1;
    }
  }
  return countries;
}

/**
 * The one country (and city) a posting's location text names, or null when it names none, several, or a remote or
 * multi-country area.
 */
export function resolveOfficialJobPostingLocation(
  location: string | null | undefined
): OfficialJobPostingLocation | null {
  const text = String(location ?? "").trim();
  if (!text) return null;
  const withoutFlags = text.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, " ");
  if (MULTI_REGION_PATTERN.test(withoutFlags)) return null;

  const matches = PLACES.filter((place) => place.pattern.test(withoutFlags));
  const countries = new Set([...flagCountries(text), ...matches.map((place) => place.country)]);
  if (countries.size !== 1) return null;
  const [country] = countries;
  const city = matches.find((place) => place.city && place.country === country)?.city ?? null;
  return { country, locality: city };
}

/** Whether a Role can be marked up at all; read before looking up its representative posting. */
export function isOpenActiveRole(role: Pick<OfficialJobPostingRole, "open" | "status">) {
  return role.open && role.status === "active";
}

function hasText(value: string | null | undefined) {
  return Boolean(String(value ?? "").trim());
}

/** Whether and how a visible posting carries JobPosting markup; null leaves it out. */
export function decideOfficialJobPosting(args: {
  job: { companyWebsiteUrl: string | null; id: string; location: string; roleId: string | null };
  role: OfficialJobPostingRole | null;
}): OfficialJobPostingDecision | null {
  const { job, role } = args;
  if (!job.roleId || !role) return null;
  if (!isOpenActiveRole(role)) return null;
  if (role.representativeJobId !== job.id) return null;
  const location = resolveOfficialJobPostingLocation(job.location);
  if (!location) return null;
  return {
    confidential: role.isAnonymous || !hasText(job.companyWebsiteUrl),
    location,
  };
}
