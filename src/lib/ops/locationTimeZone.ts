// 프로필 위치 글(talent_users.current_location "Country, City" 또는 location "City, Region, Country")로 받는 사람의
// 시간대를 추정한다. 브라우저 시간대(talent_users.time_zone)가 저장되기 전 메일을 받는 사람 시각으로 묶는 데 쓴다.
// 시간대가 여럿인 나라는 도시를 알아야 정해지고, 모르면 null이다.

/** 시간대가 하나인(또는 사람 대부분이 한 시간대인) 나라. */
const COUNTRY_TIME_ZONES: Record<string, string> = {
  albania: "Europe/Tirane",
  algeria: "Africa/Algiers",
  argentina: "America/Argentina/Buenos_Aires",
  armenia: "Asia/Yerevan",
  austria: "Europe/Vienna",
  azerbaijan: "Asia/Baku",
  bahrain: "Asia/Bahrain",
  bangladesh: "Asia/Dhaka",
  belarus: "Europe/Minsk",
  belgium: "Europe/Brussels",
  "bosnia & herzegovina": "Europe/Sarajevo",
  brazil: "America/Sao_Paulo",
  brunei: "Asia/Brunei",
  bulgaria: "Europe/Sofia",
  cambodia: "Asia/Phnom_Penh",
  cameroon: "Africa/Douala",
  chile: "America/Santiago",
  china: "Asia/Shanghai",
  colombia: "America/Bogota",
  "costa rica": "America/Costa_Rica",
  croatia: "Europe/Zagreb",
  cyprus: "Asia/Nicosia",
  czechia: "Europe/Prague",
  denmark: "Europe/Copenhagen",
  "dominican republic": "America/Santo_Domingo",
  ecuador: "America/Guayaquil",
  egypt: "Africa/Cairo",
  estonia: "Europe/Tallinn",
  ethiopia: "Africa/Addis_Ababa",
  finland: "Europe/Helsinki",
  france: "Europe/Paris",
  georgia: "Asia/Tbilisi",
  germany: "Europe/Berlin",
  ghana: "Africa/Accra",
  greece: "Europe/Athens",
  guam: "Pacific/Guam",
  "hong kong": "Asia/Hong_Kong",
  "hong kong sar china": "Asia/Hong_Kong",
  hungary: "Europe/Budapest",
  iceland: "Atlantic/Reykjavik",
  india: "Asia/Kolkata",
  // 인구 대부분이 서부 시간(WIB)이다. 발리·롬복 등은 아래 도시로 따로 잡는다.
  indonesia: "Asia/Jakarta",
  iran: "Asia/Tehran",
  ireland: "Europe/Dublin",
  israel: "Asia/Jerusalem",
  italy: "Europe/Rome",
  japan: "Asia/Tokyo",
  jordan: "Asia/Amman",
  kazakhstan: "Asia/Almaty",
  kenya: "Africa/Nairobi",
  korea: "Asia/Seoul",
  kuwait: "Asia/Kuwait",
  kyrgyzstan: "Asia/Bishkek",
  laos: "Asia/Vientiane",
  latvia: "Europe/Riga",
  lebanon: "Asia/Beirut",
  lithuania: "Europe/Vilnius",
  luxembourg: "Europe/Luxembourg",
  "macao sar china": "Asia/Macau",
  malaysia: "Asia/Kuala_Lumpur",
  malta: "Europe/Malta",
  // 인구 대부분이 중부 시간이다.
  mexico: "America/Mexico_City",
  moldova: "Europe/Chisinau",
  mongolia: "Asia/Ulaanbaatar",
  morocco: "Africa/Casablanca",
  myanmar: "Asia/Yangon",
  nepal: "Asia/Kathmandu",
  netherlands: "Europe/Amsterdam",
  "new zealand": "Pacific/Auckland",
  nigeria: "Africa/Lagos",
  norway: "Europe/Oslo",
  oman: "Asia/Muscat",
  pakistan: "Asia/Karachi",
  peru: "America/Lima",
  philippines: "Asia/Manila",
  poland: "Europe/Warsaw",
  portugal: "Europe/Lisbon",
  qatar: "Asia/Qatar",
  romania: "Europe/Bucharest",
  rwanda: "Africa/Kigali",
  "saudi arabia": "Asia/Riyadh",
  serbia: "Europe/Belgrade",
  singapore: "Asia/Singapore",
  slovakia: "Europe/Bratislava",
  slovenia: "Europe/Ljubljana",
  "south africa": "Africa/Johannesburg",
  "south korea": "Asia/Seoul",
  spain: "Europe/Madrid",
  "sri lanka": "Asia/Colombo",
  sweden: "Europe/Stockholm",
  switzerland: "Europe/Zurich",
  taiwan: "Asia/Taipei",
  tanzania: "Africa/Dar_es_Salaam",
  thailand: "Asia/Bangkok",
  tunisia: "Africa/Tunis",
  türkiye: "Europe/Istanbul",
  turkey: "Europe/Istanbul",
  uganda: "Africa/Kampala",
  ukraine: "Europe/Kyiv",
  "united arab emirates": "Asia/Dubai",
  "united kingdom": "Europe/London",
  uruguay: "America/Montevideo",
  uzbekistan: "Asia/Tashkent",
  vietnam: "Asia/Ho_Chi_Minh",
  zambia: "Africa/Lusaka",
};

/** 시간대가 여럿이라 도시를 알아야 하는 나라와, 그 나라 도시를 IANA 이름으로 찾을 때 허용하는 앞부분. */
const MULTI_ZONE_COUNTRIES: Record<string, { cities: Record<string, string>; zonePrefixes: string[] }> = {
  australia: {
    cities: {
      bungarribee: "Australia/Sydney",
      canberra: "Australia/Sydney",
      "clyde north": "Australia/Melbourne",
      "gold coast": "Australia/Brisbane",
      "northern nsw": "Australia/Sydney",
      warragul: "Australia/Melbourne",
    },
    zonePrefixes: ["Australia/"],
  },
  canada: {
    cities: Object.fromEntries([
      ...[
        "brampton", "east gwillimbury", "etobicoke", "hamilton", "holland landing", "kingston", "kitchener",
        "london", "markham", "mississauga", "montréal", "montreal", "nepean", "north york", "oakville",
        "oshawa", "ottawa", "repentigny", "richmond hill", "thornhill", "vaughan", "verdun", "waterloo",
        "willowdale", "windsor", "québec", "quebec city", "laval", "gatineau", "burlington",
      ].map((city) => [city, "America/Toronto"]),
      ...["burnaby", "castlegar", "pitt meadows", "richmond", "surrey", "victoria", "west vancouver", "kelowna"].map(
        (city) => [city, "America/Vancouver"]
      ),
      ...["calgary", "edmonton"].map((city) => [city, "America/Edmonton"]),
      ...["winnipeg"].map((city) => [city, "America/Winnipeg"]),
      ...["halifax"].map((city) => [city, "America/Halifax"]),
    ]),
    zonePrefixes: ["America/"],
  },
  indonesia: {
    cities: Object.fromEntries(
      ["bali", "denpasar", "makassar", "mataram", "sumbawa besar", "balikpapan", "manado"].map((city) => [
        city,
        "Asia/Makassar",
      ])
    ),
    zonePrefixes: ["Asia/"],
  },
  russia: { cities: {}, zonePrefixes: ["Europe/", "Asia/"] },
  "united states": {
    cities: Object.fromEntries([
      ...[
        "berkeley", "burbank", "carmichael", "castro valley", "chico", "cupertino", "everett", "fontana", "fremont",
        "fullerton", "gardena", "hayward", "hidden hills", "inglewood", "irvine", "kirkland", "la mirada", "lacey",
        "las vegas", "long beach", "marina del rey", "marysville", "menlo park", "mission viejo", "moreno valley",
        "mountain view", "novato", "oakland", "palo alto", "pasadena", "portland", "rancho santa margarita",
        "redmond", "bellevue", "reno", "riverside", "rohnert park", "sacramento", "san bernardino", "san diego",
        "san francisco", "san jose", "san leandro", "san mateo", "santa clara", "santa cruz", "santa monica",
        "seattle", "south san francisco", "sparks", "spokane", "stanford", "stockton", "sunnyvale", "tacoma",
        "tracy", "troutdale", "union city", "victorville", "bay area", "san francisco bay area", "silicon valley",
      ].map((city) => [city, "America/Los_Angeles"]),
      ...[
        "denver", "salt lake city", "fort collins", "orem", "murray", "thornton", "commerce city", "englewood",
        "boulder", "provo",
      ].map((city) => [city, "America/Denver"]),
      ...["phoenix", "tempe", "tucson", "nogales", "scottsdale", "mesa", "chandler"].map((city) => [
        city,
        "America/Phoenix",
      ]),
      ...[
        "ames", "austin", "barrington", "belleville", "brownsville", "chicago", "dallas", "denton", "elgin",
        "euless", "fort worth", "frisco", "harker heights", "hickory hills", "houston", "iowa city", "irving",
        "kansas city", "leander", "little elm", "lubbock", "madison", "mesquite", "minneapolis", "olivette",
        "plano", "prosper", "richardson", "san antonio", "shreveport", "southaven", "st louis", "st. louis",
        "tuscaloosa", "hoover", "weldon spring", "nashville", "new orleans", "milwaukee", "omaha",
      ].map((city) => [city, "America/Chicago"]),
      ...[
        "albany", "alexandria", "ann arbor", "ashburn", "asheville", "atlanta", "boardman", "boston", "brooklyn",
        "buffalo", "burke", "cambridge", "centreville", "chapel hill", "charlotte", "detroit", "dorchester",
        "east orange", "easton", "edgewater", "edison", "fairfax", "fort lee", "fort myers", "gainesville",
        "garfield", "greensboro", "hackensack", "harrison", "herndon", "hickory", "irvington", "ithaca",
        "jacksonville", "jersey city", "knoxville", "livonia", "lyndhurst", "macon", "malden", "massapequa",
        "mechanicsville", "miami", "miami beach", "miramar", "new york", "new york city", "newark", "norwalk",
        "orlando", "paoli", "philadelphia", "pittsburgh", "princeton", "providence", "queens", "raleigh",
        "ronkonkoma", "secaucus", "stamford", "tampa", "tappan", "vestal", "washington", "washington dc",
        "white plains", "woodhaven", "yonkers", "baltimore", "columbus", "durham", "manhattan", "hoboken",
      ].map((city) => [city, "America/New_York"]),
      ["honolulu", "Pacific/Honolulu"],
      ["anchorage", "America/Anchorage"],
    ]),
    zonePrefixes: ["America/", "Pacific/Honolulu"],
  },
};

/** 나라 이름 없이 도시만 적힌 위치. 이름이 겹치지 않는 도시만 둔다. */
const CITY_ONLY_TIME_ZONES: Record<string, string> = {
  ansan: "Asia/Seoul",
  bangalore: "Asia/Kolkata",
  bengaluru: "Asia/Kolkata",
  batumi: "Asia/Tbilisi",
  chennai: "Asia/Kolkata",
  incheon: "Asia/Seoul",
  nirmal: "Asia/Kolkata",
  nuremberg: "Europe/Berlin",
  "samut prakan": "Asia/Bangkok",
  "san francisco": "America/Los_Angeles",
  "san jose": "America/Los_Angeles",
  seoul: "Asia/Seoul",
  "shah alam": "Asia/Kuala_Lumpur",
  solapur: "Asia/Kolkata",
  "holland landing": "America/Toronto",
  fairfax: "America/New_York",
  paoli: "America/New_York",
  "new york": "America/New_York",
  "new york city": "America/New_York",
};

const KOREAN_PLACE = /서울|경기|인천|부산|대구|대전|광주|울산|세종|강원|충청|충북|충남|전라|전북|전남|경상|경북|경남|제주|대한민국|한국/;

let ianaCityZones: Map<string, string> | null = null;

/** "Australia/Sydney" → "sydney"처럼 IANA 이름의 마지막 부분으로 찾는 표. */
function ianaCityZoneMap() {
  if (ianaCityZones) return ianaCityZones;
  ianaCityZones = new Map();
  for (const zone of Intl.supportedValuesOf("timeZone")) {
    const city = zone.split("/").pop()?.replaceAll("_", " ").toLowerCase();
    if (city && !ianaCityZones.has(city)) ianaCityZones.set(city, zone);
  }
  return ianaCityZones;
}

function normalizePart(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** "Greater Sydney Area", "Seoul Incheon Metropolitan Area"처럼 지역 이름이 붙은 위치에서 도시 후보를 꺼낸다. */
function placeCandidates(part: string) {
  const stripped = part
    .replace(/^greater /, "")
    .replace(/ (metropolitan area|metro area|metropolitan region|area|region)$/, "")
    .trim();
  const words = stripped.split(" ");
  return Array.from(new Set([part, stripped, ...(words.length > 1 ? words : [])])).filter(Boolean);
}

/** IANA 시간대 이름인지 확인한다. 아니면 null. */
export function validTimeZone(value: unknown) {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (!candidate || candidate.length > 100) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format();
    return candidate;
  } catch {
    return null;
  }
}

/** 위치 글 하나에서 시간대를 추정한다. 모르면 null. */
export function guessTimeZoneFromLocation(location: string | null | undefined) {
  const text = location?.trim();
  if (!text) return null;
  if (KOREAN_PLACE.test(text)) return "Asia/Seoul";
  const parts = text.split(",").map(normalizePart).filter(Boolean);
  const cities = ianaCityZoneMap();

  const multiCountry = parts.find((part) => part in MULTI_ZONE_COUNTRIES);
  if (multiCountry) {
    const country = MULTI_ZONE_COUNTRIES[multiCountry];
    for (const part of parts) {
      if (part === multiCountry) continue;
      const known = country.cities[part];
      if (known) return known;
      const iana = cities.get(part);
      if (iana && country.zonePrefixes.some((prefix) => iana.startsWith(prefix))) return iana;
    }
    return COUNTRY_TIME_ZONES[multiCountry] ?? null;
  }

  for (const part of parts) {
    const zone = COUNTRY_TIME_ZONES[part];
    if (zone) return zone;
  }
  for (const part of parts) {
    for (const candidate of placeCandidates(part)) {
      const zone = CITY_ONLY_TIME_ZONES[candidate] ?? cities.get(candidate);
      if (zone) return zone;
    }
  }
  return null;
}

/** 위치 글에 적힌 나라 이름이 서로 다를 때 하나로 모은다. */
const COUNTRY_ALIASES: Record<string, string> = {
  "hong kong sar china": "Hong Kong",
  korea: "South Korea",
  "macao sar china": "Macao",
  turkey: "Türkiye",
};

/** 나라 이름 없이 도시만 적힌 위치를, 추정한 시간대로 나라에 붙인다. */
const ZONE_COUNTRIES: Record<string, string> = {
  "America/Los_Angeles": "United States",
  "America/New_York": "United States",
  "America/Toronto": "Canada",
  "Asia/Bangkok": "Thailand",
  "Asia/Kolkata": "India",
  "Asia/Kuala_Lumpur": "Malaysia",
  "Asia/Seoul": "South Korea",
  "Asia/Tbilisi": "Georgia",
  "Asia/Tokyo": "Japan",
  "Australia/Sydney": "Australia",
  "Australia/Melbourne": "Australia",
  "Europe/Berlin": "Germany",
  "Europe/London": "United Kingdom",
};

function titleCase(value: string) {
  return value.replace(/(^|[\s&-])(\p{L})/gu, (_, gap: string, letter: string) => gap + letter.toUpperCase());
}

/** 위치 글에서 나라 이름(영어)을 꺼낸다. 모르면 null. */
export function countryFromLocation(location: string | null | undefined) {
  const text = location?.trim();
  if (!text) return null;
  if (KOREAN_PLACE.test(text)) return "South Korea";
  const parts = text.split(",").map(normalizePart).filter(Boolean);
  for (const part of [...parts].reverse()) {
    if (part in COUNTRY_TIME_ZONES || part in MULTI_ZONE_COUNTRIES) {
      return COUNTRY_ALIASES[part] ?? titleCase(part);
    }
  }
  const zone = guessTimeZoneFromLocation(text);
  return zone ? ZONE_COUNTRIES[zone] ?? null : null;
}
