/**
 * Whether one person can take one piece of found work, by rules alone.
 *
 * A post is shown to a person when they can apply for it and left out when they cannot (Shaun, 2026-12-24). Here the
 * conditions a post states in so many words — where it is open, the languages it is done in, the least degree, the
 * fewest years of work, a licensed profession its title names — are set against what the person's profile shows.
 * The answer is one of three: they can, they cannot (with why), or it is not known. Only a certain "cannot" leaves a
 * post out; what is not known is shown, because most posts state no condition and most profiles are incomplete
 * (docs/found-work-ko.md, "할 수 있는 일인가"). No model is called, and nothing here judges whether the work suits
 * them: that stays with Harper, who reads the same conditions in the post's file.
 *
 * A profile proves little by what it leaves out, so every check leans toward showing: a language counts as theirs when
 * anything in the profile points at it (a country, a school, a test, the script it is written in), a degree row with
 * no level leaves the degree open, and years are counted from their first job to today.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

type Row = Record<string, any>;

/**
 * First values, set by Claude on 2026-12-24 and not confirmed by anyone.
 * `on` is the one switch: off, nothing is read for this and found work is handed over exactly as before.
 * `unknownShown`: posts whose conditions are not stated or could not be checked are shown (Shaun to review).
 * `yearsSlack`: how many years a profile may fall short of what a post asks before it counts as a no.
 */
export const FOUND_ABILITY: { on: boolean; unknownShown: boolean; yearsSlack: number } = { on: true, unknownShown: true, yearsSlack: 1 };

export type FoundDegree = "bachelor" | "master" | "doctor" | "md" | "jd";

/** What a post asks of whoever takes it, beyond where it is open (`FoundWork.countries`, `worldwide`). */
export type FoundAsks = {
  /** Countries it is closed to (ISO-2), as the platform lists them. */
  barred: string[];
  /** Languages the work is done in, as the board names them in English ("Japanese"). */
  languages: string[];
  /** The least degree it takes. */
  degree: FoundDegree | null;
  /** The fewest years of work it takes, and whether a field of the listing gave it (or a line of its requirements). */
  years: number | null;
  yearsFrom: "field" | "text" | null;
  /** Licensed professions its title names; any one of them will do. */
  professions: string[];
};

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map(item => item.trim()) : []);

// --- what a post asks ------------------------------------------------------------------------------------------------

/** Professions that take a licence. `title`: how a listing names the role; `trace`: anything in a profile that points at it. */
export const PROFESSIONS: Array<{ name: string; title: RegExp; trace: RegExp }> = [
  {
    name: "physician",
    title: /\b(physicians?|surgeons?|radiologists?|cardiologists?|dermatologists?|psychiatrists?|pediatricians?|anesthesiologists?|oncologists?|neurologists?|pathologists?|medical doctors?)\b/i,
    trace: /physician|surgeon|\bm\.?d\b|medic|clinic|hospital|radiolog|cardiolog|dermatolog|psychiatr|pediatric|anesthesi|oncolog|neurolog|patholog|의사|전문의|전공의|수련의|레지던트|의학|의과|병원/i,
  },
  { name: "attorney", title: /\b(attorneys?|lawyers?|solicitors?|barristers?)\b/i, trace: /attorney|lawyer|solicitor|barrister|\bj\.?d\b|\blaw\b|legal|\bcounsel\b|\bll\.?[bm]\b|변호사|법무|법학|법률|로스쿨|로펌/i },
  { name: "nurse", title: /\b(nurses?|nursing)\b/i, trace: /nurs|\brn\b|간호/i },
  { name: "pharmacist", title: /\bpharmacists?\b/i, trace: /pharmac|약사|약학|약국/i },
  { name: "dentist", title: /\bdentists?\b/i, trace: /dentist|dental|\bdds\b|\bdmd\b|치과|치의/i },
  { name: "veterinarian", title: /\b(veterinarians?|veterinary)\b/i, trace: /veterinar|\bdvm\b|수의/i },
  { name: "certified accountant", title: /\bcpa\b/i, trace: /\bcpa\b|accountan|audit|\btax\b|회계|세무/i },
];

function degreeAsked(value: unknown): FoundDegree | null {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!text) return null;
  if (/^m\.?d\.?$|doctor of medicine/.test(text)) return "md";
  if (/^j\.?d\.?$|juris doctor/.test(text)) return "jd";
  if (/ph\.?\s?d|doctor/.test(text)) return "doctor";
  if (/master/.test(text)) return "master";
  if (/bachelor/.test(text)) return "bachelor";
  return null;
}

/** A count of years a listing can mean: boards write 99 for "any". */
const yearCount = (value: unknown) => {
  const years = typeof value === "number" ? value : typeof value === "string" && /^\d{1,2}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(years) && years >= 1 && years < 40 ? years : null;
};

/** The fewest years a line of requirements asks for, when it says so as a requirement. Lines after a "preferred" heading are not read. */
function yearsInLines(lines: readonly string[]): number | null {
  for (const line of lines) {
    if (/우대|preferred|nice to have|a plus|bonus/i.test(line)) return null;
    const found = /^\s*경력\s*(\d{1,2})\s*년\s*$/.exec(line) ?? /(\d{1,2})\s*년\s*이상/.exec(line) ?? /(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/i.exec(line);
    const years = found ? yearCount(found[1]) : null;
    if (years !== null) return years;
  }
  return null;
}

/** What one post asks, read from the listing's own fields (`extra`), its requirement lines and its title. */
export function asksOf(post: { title: string; extra: Row | null | undefined; must: readonly string[] }): FoundAsks {
  const extra = post.extra && typeof post.extra === "object" ? post.extra : {};
  const fromField = yearCount(extra.career_years_min) ?? yearCount(/경력\s*(\d{1,2})\s*년/.exec(typeof extra.experience === "string" ? extra.experience : "")?.[1]);
  const fromText = fromField === null ? yearsInLines(post.must) : null;
  return {
    barred: strings(extra.barred).filter(code => /^[A-Za-z]{2}$/.test(code)).map(code => code.toUpperCase()),
    languages: [...new Set(strings(extra.languages))],
    degree: degreeAsked(extra.min_degree),
    years: fromField ?? fromText,
    yearsFrom: fromField !== null ? "field" : fromText !== null ? "text" : null,
    professions: PROFESSIONS.filter(profession => profession.title.test(post.title)).map(profession => profession.name),
  };
}

export const asksAnything = (asks: FoundAsks | undefined) =>
  Boolean(asks && (asks.barred.length || asks.languages.length || asks.degree || asks.years !== null || asks.professions.length));

const DEGREE_WORDS: Record<FoundDegree, string> = {
  bachelor: "a bachelor's degree or higher", master: "a master's degree or higher", doctor: "a doctorate", md: "a medical degree (MD)", jd: "a law degree (JD)",
};

/**
 * The conditions as one line of the file Harper reads, or "". Only what a field of the listing gives: years read out
 * of the requirement lines are already in those lines, and a profession is in the title.
 */
export function asksLine(asks: FoundAsks | undefined): string {
  if (!asks) return "";
  return [
    asks.languages.length ? `done in ${asks.languages.join(", ")}` : "",
    asks.degree ? DEGREE_WORDS[asks.degree] : "",
    asks.years !== null && asks.yearsFrom === "field" ? `${asks.years} or more years of work` : "",
    asks.barred.length ? `closed to people in ${asks.barred.join(", ")}` : "",
  ].filter(Boolean).join(" · ");
}

// --- what a profile shows --------------------------------------------------------------------------------------------

export type AbilityProfile = {
  country: string | null;
  /** False: the profile has no headline, job or school, so nothing can be told from what it leaves out. */
  filled: boolean;
  /** Everything the profile says, as one text. */
  text: string;
  /** The highest degree its education rows state: 1 associate, 2 bachelor, 3 master, 4 doctor. Null when no row states one. */
  degree: number | null;
  md: boolean;
  jd: boolean;
  /** A row states no level, so there may be a higher degree than `degree`. */
  degreeOpen: boolean;
  /** Years from the start of their first job to today. Null when no job gives a start. */
  years: number | null;
};

/** The level one education row states, with whether it is a medical or a law degree. Null when it states none. */
export function degreeShown(text: string): { level: number; md: boolean; jd: boolean } | null {
  const value = text.toLowerCase();
  const md = /\bm\.?d\b|doctor of medicine|\bmbbs\b|의학박사|의학전문|의과대학|의학과|의예과|의학사/.test(value);
  const jd = /\bj\.?d\b|juris doctor|law school|법학전문|로스쿨/.test(value);
  const level = md || jd || /ph\.?\s?d|d\.?\s?phil|doctor|\bsc\.?d\b|박사/.test(value) ? 4
    : /master|\bm\.?\s?(?:s|sc|a|eng|ba|phil|ed|fa|pa|res)\b|\bmba\b|\bll\.?m\b|석사|대학원/.test(value) ? 3
    : /bachelor|\bb\.?\s?(?:s|sc|a|eng|ba|fa|tech|e)\b|\bll\.?b\b|undergrad|학사|학부/.test(value) ? 2
    : /associate|전문학사/.test(value) ? 1
    : 0;
  return level ? { level, md, jd } : null;
}

/** The person's jobs and schools, read in full: the card keeps the newest few, and the first job and every degree are needed here. */
export async function abilityRows(admin: TalentAdminClient, personId: string): Promise<{ experiences: Row[]; educations: Row[] }> {
  const [experiences, educations] = await Promise.all([
    (admin as any).from("talent_experiences").select("role,company_name,company_location,description,start_date").eq("talent_id", personId),
    (admin as any).from("talent_educations").select("school,degree,field,description").eq("talent_id", personId),
  ]);
  if (experiences.error || educations.error) throw new Error(experiences.error?.message ?? educations.error?.message);
  return { experiences: (experiences.data ?? []) as Row[], educations: (educations.data ?? []) as Row[] };
}

export function abilityProfile(
  person: { headline?: string | null; bio?: string | null; location?: string | null; matching?: string | null },
  country: string | null,
  rows: { experiences: readonly Row[]; educations: readonly Row[] },
  now: Date = new Date(),
): AbilityProfile {
  const said = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const degrees = rows.educations.map(row => degreeShown([row.degree, row.field, row.school].map(said).join(" ")));
  const stated = degrees.flatMap(degree => degree ?? []);
  const starts = rows.experiences.map(row => Date.parse(said(row.start_date))).filter(time => Number.isFinite(time) && time <= now.getTime());
  return {
    country: country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null,
    filled: Boolean(said(person.headline) || rows.experiences.length || rows.educations.length),
    text: [
      person.headline, person.bio, person.location, person.matching,
      ...rows.experiences.flatMap(row => [row.role, row.company_name, row.company_location, row.description]),
      ...rows.educations.flatMap(row => [row.school, row.degree, row.field, row.description]),
    ].map(said).filter(Boolean).join("\n"),
    degree: stated.length ? Math.max(...stated.map(degree => degree.level)) : null,
    md: stated.some(degree => degree.md), jd: stated.some(degree => degree.jd),
    degreeOpen: degrees.some(degree => degree === null),
    years: starts.length ? (now.getTime() - Math.min(...starts)) / (365.25 * 86_400_000) : null,
  };
}

/**
 * Languages by the name boards use, with the countries where living there is enough and what else in a profile points
 * at one: its name in English or Korean, a test of it, a place it is spoken, the script the profile is written in.
 */
export const LANGUAGES: Record<string, { at: string[]; trace: RegExp }> = {
  english: { at: ["US", "GB", "CA", "AU", "NZ", "IE", "SG", "IN", "PH", "ZA", "NG"], trace: /english|bilingual|toeic|toefl|ielts|opic|영어|미국|영국|캐나다|호주|united states|\busa?\b|\buk\b|united kingdom|canada|australia|ireland|singapore|싱가포르/i },
  korean: { at: ["KR"], trace: /korean|topik|korea|seoul|[\uac00-\ud7a3]/i },
  japanese: { at: ["JP"], trace: /japanese|jlpt|\bjpt\b|japan|tokyo|osaka|일본|도쿄|오사카|[\u3040-\u30ff]/i },
  chinese: { at: ["CN", "TW", "HK", "MO"], trace: /chinese|mandarin|cantonese|\bhsk\b|china|taiwan|hong kong|beijing|shanghai|shenzhen|중국|대만|홍콩|베이징|상하이|中文|汉语|漢語/i },
  spanish: { at: ["ES", "MX", "AR", "CO", "CL", "PE", "VE", "EC", "UY", "PY", "BO", "CR", "PA", "DO", "GT"], trace: /spanish|español|espanol|\bdele\b|spain|mexico|argentina|colombia|\bchile\b|\bperu\b|latin america|스페인|멕시코|아르헨티나|콜롬비아|칠레|페루|중남미|남미/i },
  french: { at: ["FR", "BE", "CH", "CA", "LU", "SN", "CI"], trace: /french|français|francais|\bdelf\b|\bdalf\b|france|\bparis\b|quebec|montreal|프랑스|퀘벡/i },
  german: { at: ["DE", "AT", "CH"], trace: /german|deutsch|goethe|testdaf|berlin|munich|münchen|austria|vienna|zurich|독일|오스트리아|베를린|뮌헨/i },
  portuguese: { at: ["PT", "BR"], trace: /portugu|brazil|brasil|portugal|lisbon|são paulo|sao paulo|브라질|포르투갈/i },
  italian: { at: ["IT"], trace: /italian|italiano|italy|\bmilan\b|\brome\b|이탈리아|밀라노/i },
  russian: { at: ["RU", "BY", "KZ"], trace: /russia|moscow|러시아|모스크바|[\u0400-\u04ff]/i },
  ukrainian: { at: ["UA"], trace: /ukrain|kyiv|우크라이나|[\u0400-\u04ff]/i },
  polish: { at: ["PL"], trace: /polski|poland|warsaw|krak[oó]w|폴란드|바르샤바/i },
  dutch: { at: ["NL", "BE"], trace: /dutch|nederlands|netherlands|amsterdam|belgium|flemish|네덜란드|벨기에|암스테르담/i },
  swedish: { at: ["SE"], trace: /swed|svenska|stockholm|스웨덴|스톡홀름/i },
  norwegian: { at: ["NO"], trace: /norw|norsk|\boslo\b|노르웨이|오슬로/i },
  danish: { at: ["DK"], trace: /danish|dansk|denmark|copenhagen|덴마크|코펜하겐/i },
  finnish: { at: ["FI"], trace: /finnish|suomi|finland|helsinki|핀란드|헬싱키/i },
  turkish: { at: ["TR"], trace: /turk|türk|istanbul|ankara|터키|튀르키예|이스탄불/i },
  arabic: { at: ["SA", "AE", "EG", "QA", "KW", "JO", "MA", "DZ", "TN", "IQ", "LB", "OM", "BH"], trace: /arab|saudi|\buae\b|emirates|dubai|egypt|qatar|kuwait|jordan|morocco|아랍|사우디|두바이|이집트|카타르|[\u0600-\u06ff]/i },
  hindi: { at: ["IN"], trace: /hindi|\bindia\b|delhi|mumbai|bangalore|bengaluru|hyderabad|힌디|인도(?!네시아)|[\u0900-\u097f]/i },
  indonesian: { at: ["ID"], trace: /indonesia|bahasa|jakarta|인도네시아|자카르타/i },
  vietnamese: { at: ["VN"], trace: /vietnam|hanoi|ho chi minh|베트남|하노이|호치민/i },
  thai: { at: ["TH"], trace: /\bthai|bangkok|태국|방콕|[\u0e00-\u0e7f]/i },
  malay: { at: ["MY", "BN"], trace: /malay|kuala lumpur|말레이/i },
  tagalog: { at: ["PH"], trace: /tagalog|filipino|philippin|manila|필리핀|마닐라/i },
  hebrew: { at: ["IL"], trace: /hebrew|israel|tel aviv|이스라엘|히브리|[\u0590-\u05ff]/i },
  greek: { at: ["GR", "CY"], trace: /greek|greece|athens|그리스|아테네|[\u0370-\u03ff]/i },
  czech: { at: ["CZ"], trace: /czech|prague|체코|프라하/i },
  hungarian: { at: ["HU"], trace: /hungar|magyar|budapest|헝가리|부다페스트/i },
  romanian: { at: ["RO", "MD"], trace: /romania|bucharest|루마니아/i },
  bengali: { at: ["BD"], trace: /bengali|bangla|dhaka|방글라데시|벵골|[\u0980-\u09ff]/i },
  urdu: { at: ["PK"], trace: /urdu|pakistan|karachi|lahore|파키스탄|우르두/i },
};
export const LANGUAGE_NAMES: Record<string, string> = { mandarin: "chinese", cantonese: "chinese", "mandarin chinese": "chinese", filipino: "tagalog", "bahasa indonesia": "indonesian", "brazilian portuguese": "portuguese", farsi: "persian" };

/** Whether the profile points at a language: true, false, or null when the language is one this file does not know. */
function showsLanguage(profile: AbilityProfile, language: string): boolean | null {
  const name = language.trim().toLowerCase();
  const known = LANGUAGES[LANGUAGE_NAMES[name] ?? name];
  // The language named as languages are written, with a capital: "Polish", not a product someone polished.
  const named = /^[a-z][a-z ]+$/.test(name) && new RegExp(`\\b${name[0].toUpperCase()}${name.slice(1)}\\b`).test(profile.text);
  if (!known) return named ? true : null;
  // A profile written in English sentences shows English, whatever else it says.
  if (name === "english" && /[a-z]{2,}(?:[ ,.;:'-]+[a-z]{2,}){7,}/i.test(profile.text)) return true;
  return (profile.country !== null && known.at.includes(profile.country)) || named || known.trace.test(profile.text);
}

// --- the answer ------------------------------------------------------------------------------------------------------

export type Ability = {
  verdict: "can" | "cannot" | "unknown";
  /** For "cannot": each condition that rules them out, as "<condition>: <what the post asks and what the profile shows>". */
  why: string[];
  /** Conditions the post states that could not be checked against the profile. */
  open: string[];
  /** How many conditions the post states at all. Zero is the usual reason for "unknown". */
  stated: number;
};

const LEVEL: Record<FoundDegree, number> = { bachelor: 2, master: 3, doctor: 4, md: 4, jd: 4 };
const LEVEL_WORDS = ["no degree", "an associate degree", "a bachelor's", "a master's", "a doctorate"];

/** Whether the person can take the post, from what it states and what their profile shows. */
export function ableTo(
  post: { countries: readonly string[]; worldwide: boolean | null; asks?: FoundAsks },
  profile: AbilityProfile,
): Ability {
  const why: string[] = [], open: string[] = [];
  let stated = 0;
  const asks = post.asks;

  // Where it is open. The search already leaves out posts open only to other countries; the platform's closed list is read here.
  if (post.worldwide || post.countries.length || asks?.barred.length) {
    stated += 1;
    if (!profile.country) open.push("country");
    else if (asks?.barred.includes(profile.country)) why.push(`country: closed to people in ${profile.country}`);
    else if (!post.worldwide && post.countries.length && !post.countries.includes(profile.country)) why.push(`country: open to people in ${post.countries.join(", ")}`);
  }

  if (asks?.languages.length) {
    stated += 1;
    const shown = asks.languages.map(language => ({ language, shows: showsLanguage(profile, language) }));
    // A no only when none of the languages beside English shows: a list may mean any one of them. English is asked of
    // nearly everyone and written on few profiles, so its absence is never a no.
    const others = shown.filter(entry => entry.language.toLowerCase() !== "english");
    if (others.length && others.every(entry => entry.shows === false) && profile.filled) why.push(`language: done in ${others.map(entry => entry.language).join(", ")}`);
    else if (shown.some(entry => entry.shows !== true)) open.push("language");
  }

  if (asks?.degree) {
    stated += 1;
    const asked = asks.degree;
    const special = asked === "md" ? profile.md || PROFESSIONS[0].trace.test(profile.text) : asked === "jd" ? profile.jd || PROFESSIONS[1].trace.test(profile.text) : null;
    if (special === true || (special === null && profile.degree !== null && profile.degree >= LEVEL[asked])) {
      // Shown on the profile.
    } else if (profile.degree === null || profile.degreeOpen) open.push("degree");
    else why.push(`degree: asks for ${DEGREE_WORDS[asked]}, the profile shows ${LEVEL_WORDS[profile.degree]}`);
  }

  if (asks && asks.years !== null) {
    stated += 1;
    if (profile.years === null) open.push("years");
    else if (profile.years + FOUND_ABILITY.yearsSlack < asks.years) why.push(`years: asks for ${asks.years}, the profile shows about ${Math.max(0, Math.round(profile.years))}`);
  }

  if (asks?.professions.length) {
    stated += 1;
    const shows = PROFESSIONS.some(profession => asks.professions.includes(profession.name) && profession.trace.test(profile.text));
    if (!shows && profile.filled) why.push(`profession: ${asks.professions.join(" or ")}`);
    else if (!shows) open.push("profession");
  }

  return { verdict: why.length ? "cannot" : open.length || !stated ? "unknown" : "can", why, open, stated };
}

/** Why a post is left out for this person, or null when it is shown. */
export function leftOut(ability: Ability): string[] | null {
  if (ability.verdict === "cannot") return ability.why;
  if (ability.verdict === "unknown" && !FOUND_ABILITY.unknownShown) return [ability.open.length ? `not known: ${ability.open.join(", ")}` : "not known: the post states no condition"];
  return null;
}
