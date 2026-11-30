import { timingSafeEqual } from "crypto";

/**
 * Whether a cron call (or an internal worker) may run the #5 agent's routes (dispatch, work): `Authorization: Bearer`
 * with CRON_SECRET or INTERNAL_WORKER_API_SECRET, compared in constant time.
 */
export function agentCronAuthorized(authorization: string | null): boolean {
  const provided = Buffer.from((authorization ?? "").replace(/^bearer\s+/i, "").trim());
  return [process.env.CRON_SECRET?.trim(), process.env.INTERNAL_WORKER_API_SECRET?.trim()]
    .filter((secret): secret is string => Boolean(secret))
    .map((secret) => Buffer.from(secret))
    .some((secret) => provided.length === secret.length && timingSafeEqual(secret, provided));
}
