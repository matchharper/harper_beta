/**
 * #5 where a recipient's day is (Shaun 12/9: "한국/인도/미국 등 각각 장소에따라 최적으로 발송할 시간대가 있다고 나는 생각함
 * … 일단 현재 주어진 정보만을 기준으로 최적의 시간을 설정하고 설계하자"), and the hours their first mail and follow-up
 * may go out. Pure: the send, the report and the tests share it.
 *
 * - The place they wrote (gtm_agent_people.location: "Seoul, South Korea", "Bengaluru, Karnataka, India (IN)",
 *   "Seattle, WA", "India (IST, UTC+5:30)") reads as a time zone by country, then US state or Canadian province, then
 *   city. Korea, or no place with a Korean mail: the Korea-time window Ops sets (평일 9~21시), as before. No place with an
 *   English mail: Korea time 21~23 on the chosen weekdays (midday in Europe, the morning on the US east coast).
 * - Anyone else gets their own weekdays and hours (SEND_TIME_TEST in agent/experiments.ts): 08~11 (primary) or 15~19
 *   (comparison) where they are. Before 12/9 everyone got Korea time 9~21, which is the evening and night in the
 *   Americas: North America's mails that arrived 15~21 local signed up 7.8% (90), 21~24 1.5% (66), 0~6 2.9% (70); members'
 *   own mails from North America were 70% at 06~18 local.
 * - The Korea-time limit of 8~21 (people.ts SEND_HOURS_LIMIT) stays on Korea's window. A mail to someone abroad goes in
 *   their daytime, which is Korea's night: 정보통신망법 제50조제3항 (no ad from 21:00 to 08:00 without separate consent)
 *   does not cover e-mail (시행령 제61조제2항: "대통령령으로 정하는 매체"란 전자우편).
 */
import { SEND_HOURS_LIMIT } from "./people";

export type SendZone =
  /** In Korea, or no place and a Korean mail: the Korea-time window from the settings. */
  | { kind: "korea" }
  /** Somewhere else, known: an IANA time zone. */
  | { kind: "abroad"; zone: string }
  /** No place known and an English mail. */
  | { kind: "unknown_abroad" };

/** The window a mail to someone abroad goes in, by their SEND_TIME_TEST arm: their own morning or late afternoon. */
export const ABROAD_HOURS = { primary: { start: 8, end: 11 }, comparison: { start: 15, end: 19 } } as const;
/**
 * Hours where they are that a follow-up sent at the hour they opened the first mail may still use: their daytime (12/9
 * review: a page opened at 2 a.m. must not set a 2 a.m. follow-up).
 */
export const LOCAL_DAY_HOURS = { start: 8, end: 21 } as const;
/** A follow-up to someone who opened the first mail's page goes in the two hours from the hour they opened it. */
export const OPENED_HOURS_SPAN = 2;

const KOREA = /\bkorea\b|\bseoul\b|\bgyeonggi|\bincheon\b|\bbusan\b|\bdaejeon\b|\bdaegu\b|\bgwangju\b|\bsuwon\b|\bseongnam\b|\byongin\b|\bpangyo\b|\bulsan\b|\bsejong\b|\bjeju\b|\bgoyang\b|\bhwaseong\b|\banyang\b|\bbucheon\b|\(kr\)|대한민국|한국|서울|경기|인천|부산|대전|대구|광주|판교|성남|수원|용인|울산|세종|제주/i;

/**
 * Country, region and city words → zone, the first match wins (so "Hyderabad, Pakistan" reads as Pakistan before
 * Hyderabad reads as India, and "Washington DC" as the east coast before Washington State).
 */
const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bpakistan\b|\bkarachi\b|\blahore\b|\bislamabad\b|\brawalpindi\b|\bfaisalabad\b|\(pk\)/i, "Asia/Karachi"],
  [/\bbangladesh\b|\bdhaka\b|\(bd\)/i, "Asia/Dhaka"],
  [/\bsri lanka\b|\bcolombo\b|\(lk\)/i, "Asia/Colombo"],
  [/\bnepal\b|\bkathmandu\b|\(np\)/i, "Asia/Kathmandu"],
  [/\bindia\b|\(in\)|\bbengaluru\b|\bbangalore\b|\bmumbai\b|\bdelhi\b|\bnoida\b|\bgurugram\b|\bgurgaon\b|\bhyderabad\b|\bpune\b|\bchennai\b|\bkolkata\b|\bahmedabad\b|\bindore\b|\bchandigarh\b|\bcoimbatore\b|\bvadodara\b|\bjaipur\b|\bkochi\b|\bthiruvananthapuram\b|\btrivandrum\b|\blucknow\b|\bbhubaneswar\b|\bnagpur\b|\bmysuru\b|\bmysore\b|\bvisakhapatnam\b|\bsurat\b|\bkarnataka\b|\bmaharashtra\b|\btelangana\b|\btamil nadu\b|\bkerala\b|\bist\b/i, "Asia/Kolkata"],
  [/\bjapan\b|\btokyo\b|\bosaka\b|\bkyoto\b|\bfukuoka\b|\(jp\)/i, "Asia/Tokyo"],
  [/\btaiwan\b|\btaipei\b|\(tw\)/i, "Asia/Taipei"],
  [/\bhong kong\b|\(hk\)/i, "Asia/Hong_Kong"],
  [/\bchina\b|\bshanghai\b|\bbeijing\b|\bshenzhen\b|\bhangzhou\b|\bguangzhou\b|\(cn\)/i, "Asia/Shanghai"],
  [/\bsingapore\b|\(sg\)/i, "Asia/Singapore"],
  [/\bmalaysia\b|\bkuala lumpur\b|\bpenang\b|\(my\)/i, "Asia/Kuala_Lumpur"],
  [/\bvietnam\b|\bviet nam\b|\bhanoi\b|\bha noi\b|\bho chi minh\b|\bsaigon\b|\bda nang\b|\(vn\)/i, "Asia/Ho_Chi_Minh"],
  [/\bthailand\b|\bbangkok\b|\(th\)/i, "Asia/Bangkok"],
  [/\bindonesia\b|\bjakarta\b|\bbandung\b|\bsurabaya\b|\(id\)/i, "Asia/Jakarta"],
  [/\bphilippines\b|\bmanila\b|\bcebu\b|\bmakati\b|\btaguig\b|\(ph\)/i, "Asia/Manila"],
  [/\bunited arab emirates\b|\buae\b|\bdubai\b|\babu dhabi\b|\(ae\)/i, "Asia/Dubai"],
  [/\bisrael\b|\btel aviv\b|\bjerusalem\b|\bhaifa\b|\(il\)/i, "Asia/Jerusalem"],
  [/\bsaudi\b|\briyadh\b|\bjeddah\b|\(sa\)/i, "Asia/Riyadh"],
  [/\bqatar\b|\bdoha\b|\(qa\)/i, "Asia/Qatar"],
  [/\bt[uü]rkiye\b|\bturkey\b|\bistanbul\b|\bankara\b|\bizmir\b|\(tr\)/i, "Europe/Istanbul"],
  [/\barmenia\b|\byerevan\b|\(am\)/i, "Asia/Yerevan"],
  [/\btbilisi\b/i, "Asia/Tbilisi"],
  [/\bkazakhstan\b|\balmaty\b|\bastana\b/i, "Asia/Almaty"],
  [/\buzbekistan\b|\btashkent\b/i, "Asia/Tashkent"],
  [/\begypt\b|\bcairo\b|\balexandria\b|\(eg\)/i, "Africa/Cairo"],
  [/\bnigeria\b|\blagos\b|\babuja\b|\(ng\)/i, "Africa/Lagos"],
  [/\bkenya\b|\bnairobi\b|\(ke\)/i, "Africa/Nairobi"],
  [/\bsouth africa\b|\bcape town\b|\bjohannesburg\b|\(za\)/i, "Africa/Johannesburg"],
  [/\bmorocco\b|\bcasablanca\b|\brabat\b/i, "Africa/Casablanca"],
  [/\bghana\b|\baccra\b/i, "Africa/Accra"],
  [/\bethiopia\b|\baddis ababa\b/i, "Africa/Addis_Ababa"],
  [/\bunited kingdom\b|\buk\b|\(gb\)|\bengland\b|\bscotland\b|\bwales\b|\blondon\b|\bmanchester\b|\bedinburgh\b|\bcambridge, uk\b|\boxford\b|\bbristol\b|\bbelfast\b/i, "Europe/London"],
  [/\bireland\b|\bdublin\b|\(ie\)/i, "Europe/Dublin"],
  [/\bportugal\b|\blisbon\b|\bporto\b|\(pt\)/i, "Europe/Lisbon"],
  [/\bspain\b|\bmadrid\b|\bbarcelona\b|\bvalencia\b|\bmalaga\b|\(es\)/i, "Europe/Madrid"],
  [/\bfrance\b|\bparis\b|\blyon\b|\btoulouse\b|\(fr\)/i, "Europe/Paris"],
  [/\bgermany\b|\bdeutschland\b|\(de\)|\bberlin\b|\bmunich\b|\bm[uü]nchen\b|\bhamburg\b|\bfrankfurt\b|\bcologne\b|\bk[oö]ln\b|\bstuttgart\b|\bd[uü]sseldorf\b/i, "Europe/Berlin"],
  [/\bnetherlands\b|\bholland\b|\bamsterdam\b|\brotterdam\b|\butrecht\b|\beindhoven\b|\bthe hague\b|\(nl\)/i, "Europe/Amsterdam"],
  [/\bbelgium\b|\bbrussels\b|\bantwerp\b|\(be\)/i, "Europe/Brussels"],
  [/\bswitzerland\b|\bz[uü]rich\b|\bgeneva\b|\blausanne\b|\bbasel\b|\(ch\)/i, "Europe/Zurich"],
  [/\baustria\b|\bvienna\b|\bwien\b|\(at\)/i, "Europe/Vienna"],
  [/\bitaly\b|\bmilan\b|\bmilano\b|\brome\b|\broma\b|\bturin\b|\btorino\b|\(it\)/i, "Europe/Rome"],
  [/\bpoland\b|\bwarsaw\b|\bkrak[oó]w\b|\bwroc[lł]aw\b|\bgda[nń]sk\b|\bpozna[nń]\b|\(pl\)/i, "Europe/Warsaw"],
  [/\bczech\b|\bprague\b|\bbrno\b|\(cz\)/i, "Europe/Prague"],
  [/\bhungary\b|\bbudapest\b|\(hu\)/i, "Europe/Budapest"],
  [/\bromania\b|\bbucharest\b|\bcluj\b|\(ro\)/i, "Europe/Bucharest"],
  [/\bbulgaria\b|\bsofia\b|\(bg\)/i, "Europe/Sofia"],
  [/\bgreece\b|\bathens\b|\(gr\)/i, "Europe/Athens"],
  [/\bukraine\b|\bkyiv\b|\bkiev\b|\blviv\b|\bkharkiv\b|\bodesa\b|\(ua\)/i, "Europe/Kyiv"],
  [/\bsweden\b|\bstockholm\b|\bgothenburg\b|\(se\)/i, "Europe/Stockholm"],
  [/\bnorway\b|\boslo\b|\(no\)/i, "Europe/Oslo"],
  [/\bdenmark\b|\bcopenhagen\b|\(dk\)/i, "Europe/Copenhagen"],
  [/\bfinland\b|\bhelsinki\b|\(fi\)/i, "Europe/Helsinki"],
  [/\bestonia\b|\btallinn\b|\(ee\)/i, "Europe/Tallinn"],
  [/\blatvia\b|\briga\b|\(lv\)/i, "Europe/Riga"],
  [/\blithuania\b|\bvilnius\b|\(lt\)/i, "Europe/Vilnius"],
  [/\bserbia\b|\bbelgrade\b|\(rs\)/i, "Europe/Belgrade"],
  [/\bcroatia\b|\bzagreb\b|\(hr\)/i, "Europe/Zagreb"],
  [/\brussia\b|\bmoscow\b|\bsaint petersburg\b|\(ru\)/i, "Europe/Moscow"],
  [/\bbrazil\b|\bbrasil\b|\bs[aã]o paulo\b|\brio de janeiro\b|\bbelo horizonte\b|\bcuritiba\b|\bporto alegre\b|\(br\)/i, "America/Sao_Paulo"],
  [/\bargentina\b|\bbuenos aires\b|\bc[oó]rdoba, argentina\b|\(ar\)/i, "America/Argentina/Buenos_Aires"],
  [/\bchile\b|\bsantiago\b|\(cl\)/i, "America/Santiago"],
  [/\bcolombia\b|\bbogot[aá]\b|\bmedell[ií]n\b|\(co\)/i, "America/Bogota"],
  [/\bperu\b|\blima\b|\(pe\)/i, "America/Lima"],
  [/\bmexico\b|\bm[eé]xico\b|\bcdmx\b|\bguadalajara\b|\bmonterrey\b|\(mx\)/i, "America/Mexico_City"],
  [/\bnew zealand\b|\bauckland\b|\bwellington\b|\(nz\)/i, "Pacific/Auckland"],
  [/\bperth\b|\bwestern australia\b/i, "Australia/Perth"],
  [/\bbrisbane\b|\bqueensland\b/i, "Australia/Brisbane"],
  [/\badelaide\b|\bsouth australia\b/i, "Australia/Adelaide"],
  [/\baustralia\b|\bsydney\b|\bmelbourne\b|\bcanberra\b|\bnsw\b|\(au\)/i, "Australia/Sydney"],
  [/\bvancouver\b|\bcalgary\b|\bedmonton\b|\bwinnipeg\b|\btoronto\b|\bottawa\b|\bmontr[eé]al\b/i, "canada"],
];

/**
 * Canada (12/9 review: "London, Ontario" read as London, "Paris, Ontario" as Paris): a place that names Canada or one of
 * its provinces is read here, before the world's cities; the east coast's hours when it names no province.
 */
const CANADA_NAME = /\bcanada\b|\(ca\)|\bontario\b|\bqu[eé]bec\b|\bbritish columbia\b|\balberta\b|\bmanitoba\b|\bsaskatchewan\b|\bnova scotia\b|\bnew brunswick\b|\bnewfoundland\b|\bprince edward island\b/i;
/**
 * A province's code after a comma, in capitals ("Waterloo, ON"); not SK, NL or PE, which are also Slovakia's, the
 * Netherlands' and Peru's codes ("Amsterdam, NL").
 */
const CANADA_CODE = /,\s*(?:ON|QC|BC|AB|MB|NS|NB)\b/;
const CANADA_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bvancouver\b|\bbritish columbia\b|\bvictoria, bc\b|,\s*bc\b/i, "America/Vancouver"],
  [/\bcalgary\b|\bedmonton\b|\balberta\b/i, "America/Edmonton"],
  [/\bwinnipeg\b|\bmanitoba\b/i, "America/Winnipeg"],
  [/\bsaskatchewan\b|\bregina\b|\bsaskatoon\b|,\s*sk\b/i, "America/Regina"],
  [/\bnova scotia\b|\bhalifax\b|\bnew brunswick\b|\bprince edward island\b|,\s*(?:ns|nb|pe)\b/i, "America/Halifax"],
  [/\bnewfoundland\b|,\s*nl\b/i, "America/St_Johns"],
];
const CANADA_DEFAULT = "America/Toronto";

/**
 * The United States by city and state names, after the two-letter state codes (so "Portland, ME" is Maine): the east
 * coast's capital before Washington State.
 */
const US_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bwashington,? d\.?c\b|\bwashington dc\b|\bd\.c\.|\bdc-baltimore\b/i, "America/New_York"],
  [/\bhawaii\b|\bhonolulu\b/i, "Pacific/Honolulu"],
  [/\balaska\b|\banchorage\b/i, "America/Anchorage"],
  [/\bcalifornia\b|\bsan francisco\b|\bbay area\b|\bsilicon valley\b|\bsan jose\b|\blos angeles\b|\bsan diego\b|\birvine\b|\bsanta clara\b|\bsunnyvale\b|\bmountain view\b|\bpalo alto\b|\bmenlo park\b|\boakland\b|\bberkeley\b|\bsacramento\b|\bseattle\b|\bwashington state\b|\bbellevue\b|\bredmond\b|\bbothell\b|\bkirkland\b|\btacoma\b|\bportland\b|\boregon\b|\bnevada\b|\blas vegas\b/i, "America/Los_Angeles"],
  [/\barizona\b|\bphoenix\b|\btucson\b|\bscottsdale\b|\btempe\b/i, "America/Phoenix"],
  [/\bcolorado\b|\bdenver\b|\bboulder\b|\butah\b|\bsalt lake\b|\bboise\b|\bidaho\b|\balbuquerque\b|\bnew mexico\b|\bmontana\b|\bwyoming\b/i, "America/Denver"],
  [/\btexas\b|\baustin\b|\bdallas\b|\bhouston\b|\bsan antonio\b|\bchicago\b|\billinois\b|\bminneapolis\b|\bminnesota\b|\bwisconsin\b|\bmilwaukee\b|\bmissouri\b|\bst\.? louis\b|\bkansas\b|\bnashville\b|\btennessee\b|\biowa\b|\boklahoma\b|\blouisiana\b|\bnew orleans\b|\balabama\b|\barkansas\b|\bnebraska\b|\bmadison, wi\b/i, "America/Chicago"],
  [/\bnew york\b|\bnyc\b|\bbrooklyn\b|\bmanhattan\b|\bboston\b|\bmassachusetts\b|\bcambridge, ma\b|\bvirginia\b|\bmaryland\b|\bbaltimore\b|\bphiladelphia\b|\bpennsylvania\b|\bpittsburgh\b|\bnew jersey\b|\bjersey city\b|\batlanta\b|\bgeorgia\b|\bflorida\b|\bmiami\b|\borlando\b|\btampa\b|\bjacksonville\b|\bcarolina\b|\bcharlotte\b|\braleigh\b|\bdurham\b|\bohio\b|\bcolumbus\b|\bcleveland\b|\bcincinnati\b|\bmichigan\b|\bdetroit\b|\bann arbor\b|\bconnecticut\b|\brhode island\b|\bdelaware\b|\bmaine\b|\bnew hampshire\b|\bvermont\b|\bindiana\b|\bindianapolis\b|\bkentucky\b|\blouisville\b/i, "America/New_York"],
];

/** A US state's two-letter code after a comma ("Seattle, WA", "Chicago, IL, USA") → zone. */
const US_STATES: Record<string, string> = {
  CA: "America/Los_Angeles", WA: "America/Los_Angeles", OR: "America/Los_Angeles", NV: "America/Los_Angeles",
  AZ: "America/Phoenix",
  CO: "America/Denver", UT: "America/Denver", ID: "America/Denver", NM: "America/Denver", MT: "America/Denver", WY: "America/Denver",
  TX: "America/Chicago", IL: "America/Chicago", MN: "America/Chicago", WI: "America/Chicago", MO: "America/Chicago", KS: "America/Chicago",
  TN: "America/Chicago", IA: "America/Chicago", OK: "America/Chicago", LA: "America/Chicago", AL: "America/Chicago", AR: "America/Chicago",
  NE: "America/Chicago", MS: "America/Chicago", ND: "America/Chicago", SD: "America/Chicago",
  NY: "America/New_York", MA: "America/New_York", VA: "America/New_York", MD: "America/New_York", PA: "America/New_York",
  NJ: "America/New_York", GA: "America/New_York", FL: "America/New_York", NC: "America/New_York", SC: "America/New_York",
  OH: "America/New_York", MI: "America/New_York", CT: "America/New_York", RI: "America/New_York", DE: "America/New_York",
  ME: "America/New_York", NH: "America/New_York", VT: "America/New_York", IN: "America/New_York", KY: "America/New_York",
  WV: "America/New_York", DC: "America/New_York",
  HI: "Pacific/Honolulu", AK: "America/Anchorage",
};

/** The United States without a state: the middle of the country (a morning there is a morning on both coasts). */
const US_DEFAULT = "America/Chicago";
const US_NAME = /\bunited states\b|\(us\)|\bnorth america\b/i;
/** "US", "USA", "U.S." in capitals only ("us" is also a word). */
const US_CODE = /\bUSA?\b|\bU\.S\.(?:A\.)?/;

/** "UTC+5:30", "GMT-8", "UTC +3" as minutes east of UTC; null when the text has none. */
function writtenOffset(text: string): number | null {
  const match = /\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b/i.exec(text);
  if (!match) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return minutes > 14 * 60 ? null : (match[1] === "-" ? -minutes : minutes);
}

/** An offset as an IANA zone when there is one for it (whole hours, and India's half hour). */
function zoneOfOffset(minutes: number): string | null {
  if (minutes === 330) return "Asia/Kolkata";
  if (minutes === 540) return "Asia/Seoul";
  if (minutes % 60) return null;
  const hours = minutes / 60;
  // Etc/GMT-3 is three hours east of UTC (POSIX signs).
  return hours === 0 ? "Etc/UTC" : `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`;
}

/** A US place's zone by its state's code ("Seattle, WA") or a city or state name; null when it names none. */
function usZone(text: string): string | null {
  const state = /,\s*([A-Z]{2})(?=\s*(?:,|$|\(|\s+\d|\s+USA?\b))/.exec(text)?.[1];
  if (state && US_STATES[state]) return US_STATES[state];
  for (const [pattern, zone] of US_RULES) if (pattern.test(text)) return zone;
  return null;
}

/** Where in the text the first of these patterns matches, or -1. */
function firstMatchAt(text: string, patterns: readonly RegExp[]): number {
  const found = patterns.flatMap((pattern) => {
    const match = pattern.exec(text);
    return match ? [match.index] : [];
  });
  return found.length ? Math.min(...found) : -1;
}

/** The first world rule that matches (in RULES' order), and where in the text. */
function worldZone(text: string): { zone: string; at: number } | null {
  for (const [pattern, zone] of RULES) {
    const match = pattern.exec(text);
    if (match) return { zone, at: match.index };
  }
  return null;
}

/** A Canadian city named without its province or country ("Toronto"). */
function canadaZone(text: string): string {
  for (const [pattern, zone] of CANADA_RULES) if (pattern.test(text)) return zone;
  return CANADA_DEFAULT;
}

/** The time zone a written place reads as (IANA), "korea", or null when it does not say. */
export function zoneOfPlace(place: string | null | undefined): string | "korea" | null {
  const text = String(place ?? "").replace(/\s+/g, " ").trim();
  if (!text || /^(?:remote|anywhere|worldwide|global|n\/a|none|-)$/i.test(text)) return null;
  if (KOREA.test(text)) return "korea";
  // A place that says it is in the United States or Canada is read there first (12/9 review: "Alexandria, Virginia,
  // United States" read as Egypt, "Dublin, California" as Ireland, "United States (moved there from India)" as India),
  // unless it names no US city or state and another country comes first ("Singapore or US", "India (IST, overlap with
  // US/EU)": second review).
  const usAt = firstMatchAt(text, [US_NAME, US_CODE]);
  if (usAt >= 0) {
    const us = usZone(text);
    if (us) return us;
    const world = worldZone(text);
    if (world && world.at < usAt) return world.zone === "canada" ? canadaZone(text) : world.zone;
    return US_DEFAULT;
  }
  if (CANADA_NAME.test(text) || CANADA_CODE.test(text)) return canadaZone(text);
  for (const [pattern, zone] of RULES) if (pattern.test(text)) return zone === "canada" ? canadaZone(text) : zone;
  const byUs = usZone(text);
  if (byUs) return byUs;
  const offset = writtenOffset(text);
  if (offset !== null) {
    const zone = zoneOfOffset(offset);
    return zone === "Asia/Seoul" ? "korea" : zone;
  }
  return null;
}

// A tick reads the same places many times (thousands of waiting people and follow-ups): each place once.
const places = new Map<string, string | "korea" | null>();

function cachedZoneOfPlace(place: string | null | undefined): string | "korea" | null {
  const key = String(place ?? "");
  if (places.has(key)) return places.get(key) ?? null;
  const zone = zoneOfPlace(key);
  if (places.size > 20_000) places.clear();
  places.set(key, zone);
  return zone;
}

/** Where a recipient's day is: their place, else the mail's language (a Korean mail: Korea). */
export function sendZoneOf(person: { location?: string | null; language?: "ko" | "en" | null }): SendZone {
  const zone = cachedZoneOfPlace(person.location);
  if (zone === "korea") return { kind: "korea" };
  if (zone) return { kind: "abroad", zone };
  return person.language === "en" ? { kind: "unknown_abroad" } : { kind: "korea" };
}

/** A zone's name as the sent line keeps it ("Asia/Seoul" for Korea; "unknown" with no place and an English mail). */
export function zoneLabel(zone: SendZone): string {
  return zone.kind === "korea" ? "Asia/Seoul" : zone.kind === "abroad" ? zone.zone : "unknown";
}

// ---------------------------------------------------------------------------------------------------------------
// Windows

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const KST_OFFSET_MINUTES = 9 * 60;
/** The send tick's cron runs every 5 minutes (sendTiming.ts SEND_TICK_MINUTES). */
const TICK_MS = 5 * MINUTE_MS;

/**
 * Hours a mail may go out where the recipient is: their weekdays (0 = Sunday), [start, end) in minutes of their day, at
 * their UTC offset (read once at `now`: a daylight-saving change within the day moves a window by an hour at most).
 */
export type SendWindowSpec = {
  /** Tells windows apart for the counts a tick keeps (same key, same window). */
  key: string;
  offsetMinutes: number;
  weekdays: readonly number[];
  /** [start, end) in minutes of the day; start after end wraps over midnight. */
  startMinute: number;
  endMinute: number;
  /** Korea's window only: also inside SEND_HOURS_LIMIT, [start, end) in minutes. */
  limitMinutes?: readonly [number, number];
};

const offsets = new Map<string, number>();

/** The UTC offset of an IANA zone at a moment, in minutes east of UTC; 0 for a zone this machine does not know. */
export function zoneOffsetMinutes(zone: string, at: Date): number {
  const key = `${zone}@${Math.floor(at.getTime() / (6 * 3_600_000))}`;
  const known = offsets.get(key);
  if (known !== undefined) return known;
  let minutes = 0;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(at);
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const local = Date.UTC(value("year"), value("month") - 1, value("day"), value("hour") % 24, value("minute"));
    minutes = Math.round((local - Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS) / MINUTE_MS);
  } catch {
    minutes = 0;
  }
  if (offsets.size > 2_000) offsets.clear();
  offsets.set(key, minutes);
  return minutes;
}

/** Whether a moment is inside a window. */
export function windowOpenAt(window: SendWindowSpec, at: Date): boolean {
  const local = at.getTime() + window.offsetMinutes * MINUTE_MS;
  const weekday = new Date(local).getUTCDay();
  if (!window.weekdays.includes(weekday)) return false;
  const minute = Math.floor((((local % DAY_MS) + DAY_MS) % DAY_MS) / MINUTE_MS);
  if (window.limitMinutes && (minute < window.limitMinutes[0] || minute >= window.limitMinutes[1])) return false;
  return window.startMinute <= window.endMinute
    ? minute >= window.startMinute && minute < window.endMinute
    : minute >= window.startMinute || minute < window.endMinute;
}

/** The end of the Korea-time day `now` is in (the mailboxes' day: their caps start over at midnight). */
export function kstDayEnd(now: Date): number {
  const offset = KST_OFFSET_MINUTES * MINUTE_MS;
  return Math.floor((now.getTime() + offset) / DAY_MS) * DAY_MS + DAY_MS - offset;
}

/** The ticks from `now` (this one included) to the end of the Korea-time day that are inside the window. */
export function windowTicksLeftToday(window: SendWindowSpec, now: Date): number {
  const end = kstDayEnd(now);
  let ticks = 0;
  for (let at = now.getTime(); at < end; at += TICK_MS) if (windowOpenAt(window, new Date(at))) ticks += 1;
  return ticks;
}

/** The next tick after `now` inside the window (the next chance to send), within 8 days; null when there is none. */
export function windowNextOpen(window: SendWindowSpec, now: Date): Date | null {
  for (let at = now.getTime() + TICK_MS, end = now.getTime() + 8 * DAY_MS; at <= end; at += TICK_MS) {
    if (windowOpenAt(window, new Date(at))) return new Date(at);
  }
  return null;
}

/**
 * Korea's window from the settings: Korea-time weekdays and hours, always inside SEND_HOURS_LIMIT (the same rule as
 * sendTiming.ts sendWindowOpen).
 */
export function koreaWindow(settings: { startHour: number; endHour: number; weekdays: readonly number[] }): SendWindowSpec {
  return {
    key: `korea:${settings.startHour}-${settings.endHour}:${settings.weekdays.join("")}`, offsetMinutes: KST_OFFSET_MINUTES,
    weekdays: settings.weekdays, startMinute: settings.startHour * 60, endMinute: settings.endHour * 60,
    limitMinutes: [SEND_HOURS_LIMIT.start * 60, SEND_HOURS_LIMIT.end * 60],
  };
}

/** Monday to Friday where the recipient is: a notice Ashley starts never reaches someone on their weekend. */
const WORK_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];

/**
 * When a notice Ashley starts (askFollowup.ts: the company asked once more, or left there) may reach someone: in Korea,
 * or with no place, Korea's window from the settings (as a first mail); abroad, their daytime (LOCAL_DAY_HOURS) where
 * they are. Either way only on the sending weekdays that are not a weekend there (Shaun 12/10: a weekend moves to Monday).
 */
export function askNoticeWindow(zone: SendZone, settings: { startHour: number; endHour: number; weekdays: readonly number[] }, now: Date): SendWindowSpec {
  const weekdays = settings.weekdays.filter((day) => WORK_WEEKDAYS.includes(day));
  const days = weekdays.length ? weekdays : WORK_WEEKDAYS;
  if (zone.kind !== "abroad") return koreaWindow({ ...settings, weekdays: days });
  const offsetMinutes = zoneOffsetMinutes(zone.zone, now);
  return {
    key: `${zone.zone}:${offsetMinutes}:notice:${days.join("")}`, offsetMinutes, weekdays: days,
    startMinute: LOCAL_DAY_HOURS.start * 60, endMinute: LOCAL_DAY_HOURS.end * 60,
  };
}

export type AbroadArm = keyof typeof ABROAD_HOURS;

/**
 * The window a person's first mail goes in: Korea's from the settings, also with no place (12/9 review: an English mail
 * with no place is often someone in Korea, an applicant to a Seoul role); abroad, their own weekdays (the chosen ones,
 * as their weekdays) and hours by their arm.
 */
export function firstMailWindow(zone: SendZone, arm: AbroadArm, settings: { startHour: number; endHour: number; weekdays: readonly number[] }, now: Date): SendWindowSpec {
  if (zone.kind !== "abroad") return koreaWindow(settings);
  const hours = ABROAD_HOURS[arm];
  const offsetMinutes = zoneOffsetMinutes(zone.zone, now);
  return {
    key: `${zone.zone}:${offsetMinutes}:${arm}:${settings.weekdays.join("")}`, offsetMinutes, weekdays: settings.weekdays,
    startMinute: hours.start * 60, endMinute: hours.end * 60,
  };
}

/**
 * The window a follow-up goes in: the two hours from the hour (where they are) they opened the first mail's page, on
 * the chosen weekdays, kept inside Korea's window in Korea (and with no place) and inside their daytime abroad
 * (LOCAL_DAY_HOURS); the first mail's window when they did not open it or nothing of those hours is left.
 */
export function followupWindow(
  zone: SendZone, arm: AbroadArm, settings: { startHour: number; endHour: number; weekdays: readonly number[] }, now: Date,
  openedAt: string | null | undefined,
): SendWindowSpec {
  const first = firstMailWindow(zone, arm, settings, now);
  const opened = Date.parse(String(openedAt ?? ""));
  if (!Number.isFinite(opened)) return first;
  const local = opened + first.offsetMinutes * MINUTE_MS;
  const hour = Math.floor((((local % DAY_MS) + DAY_MS) % DAY_MS) / 3_600_000);
  // Only the part of those hours inside Korea's window (Korea, no place) or their daytime (abroad); a Korea window that
  // wraps is left as it is.
  const bounds = zone.kind === "abroad"
    ? { start: LOCAL_DAY_HOURS.start * 60, end: LOCAL_DAY_HOURS.end * 60 }
    : first.startMinute > first.endMinute ? null : { start: first.startMinute, end: first.endMinute };
  if (!bounds) return first;
  const start = Math.max(hour * 60, bounds.start);
  const end = Math.min(24 * 60, (hour + OPENED_HOURS_SPAN) * 60, bounds.end);
  if (start >= end) return first;
  return { ...first, key: `${first.key}:opened${start}-${end}`, startMinute: start, endMinute: end };
}
