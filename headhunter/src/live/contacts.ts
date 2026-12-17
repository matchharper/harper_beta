// How to reach a person a search wants to approach. The system finds the address and keeps
// it; the model never sees it. First Harper's own people data (free), then one paid ask to
// treg (treg.to: one key in front of several people-data vendors), the way Harper's GTM
// agent asks it (src/lib/gtmPlays/agent/vendorEmail.server.ts). Every ask is recorded, and a
// profile that came back empty is not paid for again for a month.
//
// Personal mailboxes and university addresses are written to (Hojin, 12/16); a work address
// belongs to the employer, and a mail about another job there can cost the person their
// privacy. A personal one comes first: a school address may outlive its owner's time there. 12/15: of people in the people data with a current employer whose site is known,
// about 28% had an address at that employer.
import { createHash } from "node:crypto";
import { isPersonalMailAddress, mailboxCanExist } from "../../../src/lib/gtmPlays/personalMail.js";
import type { Store } from "../store.js";
import { lookupEmail } from "../data.js";

const TREG_URL = "https://treg.to/call/treg.people.email.find.personal";
// The most one ask may cost; treg leaves out a vendor that would pass it.
const MAX_USD = 0.12;
const RETRY_AFTER_DAYS = 30;

// Nobody looked, so nothing is known about the person: not the same as "no address".
export class LookupDown extends Error {
  constructor(message: string, readonly needsTeam = false) {
    super(message);
  }
}

const TAKES_MAIL = new Set(["valid", "deliverable", "ok"]);

export function linkedinProfile(profile: string) {
  const handle = profile.match(/(?:^|\/\/|\.)linkedin\.com\/in\/([^/?#\s]+)/i)?.[1];
  return handle ? { handle: decodeURIComponent(handle), url: `https://www.linkedin.com/in/${handle}` } : null;
}

// A vendor's address has no page to check it against, so it is used only when its name part
// holds a piece of the person's name (or of their profile handle): otherwise it may well be
// someone else's.
export function addressFitsName(email: string, names: string[]) {
  const local = email.toLowerCase().split("@")[0]?.replace(/[^a-z]/g, "") ?? "";
  if (!local) return false;
  return names.some((name) => {
    const parts = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[\s,.\-_]+/).filter((p) => /^[a-z]+$/.test(p));
    if (parts.some((p) => p.length >= 4 && local.includes(p))) return true;
    const [first, last] = [parts[0], parts.length > 1 ? parts.at(-1)! : null];
    if (!first || !last) return false;
    return [first + last, last + first, first[0] + last, last + first[0]].filter((p) => p.length >= 4).some((p) => local.includes(p));
  });
}

const UNIVERSITY = /(?:@|\.)(?:[a-z0-9-]+\.(?:edu|ac\.[a-z]{2}|edu\.[a-z]{2})|ethz\.ch|epfl\.ch|tum\.de|mcgill\.ca|utoronto\.ca|ubc\.ca)$/i;
export const writableAddress = (email: string) => (isPersonalMailAddress(email) || UNIVERSITY.test(email.trim())) && mailboxCanExist(email);

export async function lookupContact(name: string, profile: string, store: Store, at: Date): Promise<string[]> {
  const ref = profile.trim();
  const found = (await lookupEmail(ref).catch(() => [] as { email: string; career: boolean }[])).filter((f) => writableAddress(f.email));
  const own = [...new Set(found.map((f) => f.email))];
  const personal = own.filter(isPersonalMailAddress);
  const asked = personal.length ? [] : await askVendor(name, ref, store, at).catch((error) => {
    if (own.length && error instanceof LookupDown) return [] as string[];
    throw error;
  });
  if (asked.length || !own.length) return asked;
  const chosen = personal.length ? personal : own;
  // A person asked where Harper got their address is told the truth: their Career sign-up is not public data.
  const career = chosen.some((email) => found.some((f) => f.email === email && f.career));
  await store.recordLookup({ ref, name, source: career ? "harper-career" : "harper-people-data", found: true, costUsd: 0, at: at.toISOString() });
  return chosen;
}

async function askVendor(name: string, ref: string, store: Store, at: Date): Promise<string[]> {
  const li = linkedinProfile(ref);
  if (!li) return [];
  const earlier = await store.lookups(ref);
  const found = earlier.find((l) => l.found && typeof l.detail?.email === "string");
  if (found) return [found.detail.email as string];
  // An ask that never got through is not an answer.
  const recent = earlier.find((l) => l.source === "treg" && !l.detail?.error && at.getTime() - new Date(l.at).getTime() < RETRY_AFTER_DAYS * 86_400_000);
  if (recent) return [];
  const token = process.env.TREG_API_KEY?.trim() || process.env.TREG_TOKEN?.trim();
  // Trials set the key to "off" so that nothing is asked or paid.
  if (!token || token === "off") throw new LookupDown("looking up addresses is switched off in this setting");

  const key = createHash("sha256").update(li.url.toLowerCase()).digest("hex").slice(0, 32);
  let status = 0;
  let body: any = {};
  let cost = 0;
  try {
    const response = await fetch(TREG_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Treg-Token": token,
        "X-Treg-Route-Verify": "true",
        "X-Treg-Route-Max-Cost": String(MAX_USD),
        "Idempotency-Key": `harper-headhunter-${key}`,
      },
      body: JSON.stringify({ linkedin_url: li.url }),
      signal: AbortSignal.timeout(75_000),
    });
    status = response.status;
    body = await response.json().catch(() => ({}));
    const replayed = response.headers.get("x-treg-idempotent-replay")?.toLowerCase() === "true";
    const micro = Number(response.headers.get(replayed ? "x-treg-original-cost-micro" : "x-treg-cost-micro") ?? body?._treg?.charged_micro ?? 0);
    cost = Number.isFinite(micro) ? Math.max(0, micro) / 1_000_000 : 0;
  } catch (error) {
    await store.recordLookup({ ref, name, source: "treg", found: false, costUsd: 0, detail: { error: (error as Error).message.slice(0, 200) }, at: at.toISOString() });
    throw new LookupDown("the address service did not answer");
  }
  // 404 is a vendor's "no such person", and "route_max_cost" means none within the price. Any
  // other refusal (a wrong key, no balance, too many asks) is not an answer about them.
  if (status !== 200 && status !== 404 && !JSON.stringify(body).includes("route_max_cost")) {
    await store.recordLookup({ ref, name, source: "treg", found: false, costUsd: cost, detail: { status, error: `treg answered ${status}` }, at: at.toISOString() });
    throw new LookupDown(`the address service refused (${status})`, [401, 402, 403].includes(status));
  }
  const email = status === 200 && typeof body?.output?.email === "string" ? body.output.email.trim().toLowerCase() : null;
  const verdict = String(body?._treg?.verification?.verdict ?? "").toLowerCase();
  const fitsName = Boolean(email && addressFitsName(email, [name, li.handle.replace(/-[0-9a-z]{6,}$/i, "")]));
  const usable = Boolean(email && TAKES_MAIL.has(verdict) && fitsName && writableAddress(email));
  const refused = !email || usable ? undefined : !fitsName ? "the address does not look like this person's" : !writableAddress(email) ? "a work address" : undefined;
  await store.recordLookup({
    ref, name, source: "treg", found: usable, costUsd: cost,
    detail: { status, verdict, ...(usable ? { email } : refused ? { refused } : {}) },
    at: at.toISOString(),
  });
  return usable && email ? [email] : [];
}
