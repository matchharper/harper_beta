/**
 * MailReach's spam test answers, read (pure; agent/mailreach.server.ts calls the API). See there for the API.
 */

export type MailReachSeed = { email: string; provider: string | null; receivedIn: string | null };
export type MailReachTest = {
  publicId: string; publicFullId: string; completed: boolean; seeds: MailReachSeed[];
  btocScore: number | null; btobScore: number | null;
};

/** no_key: none on this server; credits: the plan refused (402/403: no credits left, or the plan has no API); http/network: other. */
export class MailReachError extends Error {
  constructor(readonly kind: "no_key" | "credits" | "http" | "network", message: string, readonly status: number | null = null) {
    super(message);
    this.name = "MailReachError";
  }
}

export function mailreachConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.MAILREACH_API_KEY?.trim());
}

/** The body may carry the test as it is or under `data`. */
function testOf(body: unknown): Record<string, unknown> {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const data = record.data;
  return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : record;
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const score = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function parseMailReachTest(body: unknown): MailReachTest {
  const test = testOf(body);
  const publicId = text(test.public_id);
  const publicFullId = text(test.public_full_id);
  if (!publicId || !publicFullId) throw new MailReachError("http", "MailReach 응답에 점검 번호가 없어요");
  const seeds = (Array.isArray(test.results) ? test.results : []).flatMap((item): MailReachSeed[] => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const email = text(row.email)?.toLowerCase();
    return email ? [{ email, provider: text(row.provider), receivedIn: text(row.received_in) }] : [];
  });
  return {
    publicId, publicFullId, completed: test.completed === true, seeds,
    btocScore: score(test.btoc_score), btobScore: score(test.btob_score),
  };
}
