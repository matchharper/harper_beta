// How to reach a person a search wants to approach. The system finds the address and keeps
// it; the model never sees it. First Harper's own people data (free), then one paid ask to
// treg (treg.to: one key in front of several people-data vendors), the way Harper's GTM
// agent asks it (src/lib/gtmPlays/agent/vendorEmail.server.ts). Every ask is recorded, and a
// profile that came back empty is not paid for again for a month.
//
// Only personal mailboxes are written to, as with the GTM agent (team decision, 11/16): a work
// address belongs to the employer, and a headhunter's mail there can cost the person their
// privacy. 12/15: of people in the people data with a current employer whose site is known,
// about 28% had an address at that employer.
import { createHash } from "node:crypto";
import { isPersonalMailAddress, mailboxCanExist } from "../../../src/lib/gtmPlays/personalMail.js";
import type { Store } from "../store.js";
import { lookupEmail } from "../data.js";

const TREG_URL = "https://treg.to/call/treg.people.email.find.personal";
// The most one ask may cost; treg leaves out a vendor that would pass it.
const MAX_USD = 0.12;
const RETRY_AFTER_DAYS = 30;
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

export const writableAddress = (email: string) => isPersonalMailAddress(email) && mailboxCanExist(email);

export async function lookupContact(name: string, profile: string, store: Store, at: Date): Promise<string[]> {
  const ref = profile.trim();
  const own = await lookupEmail(ref).catch(() => [] as string[]);
  const personal = own.filter(writableAddress);
  if (personal.length) {
    await store.recordLookup({ ref, name, source: "harper-people-data", found: true, costUsd: 0, at: at.toISOString() });
    return personal;
  }
  const li = linkedinProfile(ref);
  if (!li) return [];
  const earlier = await store.lookups(ref);
  const found = earlier.find((l) => l.found && typeof l.detail?.email === "string");
  if (found) return [found.detail.email as string];
  const recent = earlier.find((l) => l.source === "treg" && at.getTime() - new Date(l.at).getTime() < RETRY_AFTER_DAYS * 86_400_000);
  if (recent) return [];
  const token = process.env.TREG_API_KEY?.trim() || process.env.TREG_TOKEN?.trim();
  if (!token) return [];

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
    return [];
  }
  const email = status === 200 && typeof body?.output?.email === "string" ? body.output.email.trim().toLowerCase() : null;
  const verdict = String(body?._treg?.verification?.verdict ?? "").toLowerCase();
  const fitsName = Boolean(email && addressFitsName(email, [name, li.handle.replace(/-[0-9a-z]{6,}$/i, "")]));
  const usable = Boolean(email && TAKES_MAIL.has(verdict) && fitsName && writableAddress(email));
  const refused = !email || usable ? undefined : !fitsName ? "the address does not look like this person's" : !writableAddress(email) ? "not a personal mailbox" : undefined;
  await store.recordLookup({
    ref, name, source: "treg", found: usable, costUsd: cost,
    detail: { status, verdict, ...(usable ? { email } : refused ? { refused } : {}) },
    at: at.toISOString(),
  });
  return usable && email ? [email] : [];
}
