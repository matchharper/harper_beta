/**
 * Whether a rate is really over (or under) a limit, or only looks so in few mails (Shaun 12/24). The agent's automatic
 * stops compare a share of recent mails with a limit on every tick, so a few mails by chance were enough: 12/17 and
 * 12/21 two channels stopped at 3 opt-outs in 111-120 mails ("2% over"), while their month was at 1.1% and 2.3%. At a
 * true 1.5% that rule stopped a healthy channel within 4 weeks 2 times in 3 (simulated, 110 mails a day).
 *
 * So a stop asks for evidence: the one-sided 95% bound (Wilson) of the rate must be past the limit, not the rate alone.
 * The limits stay; the fewer the mails, the further past the limit the rate has to be (2%: 5 of 100, 10 of 300, 28 of
 * 1,000). Bounces, spam complaints and seed checks do not use it: they stop on their own counts, at once.
 *
 * Pure: channelQuality.ts, healthGate.ts and the tests share it.
 */

/** One-sided 95%. */
const Z = 1.645;

function wilson(hits: number, sent: number, side: 1 | -1): number {
  const p = hits / sent;
  const z2 = Z * Z;
  return (p + z2 / (2 * sent) + side * Z * Math.sqrt((p * (1 - p)) / sent + z2 / (4 * sent * sent))) / (1 + z2 / sent);
}

/** The rate is over `limit` beyond chance (its lower 95% bound is). */
export function surelyOver(hits: number, sent: number, limit: number): boolean {
  return sent > 0 && wilson(hits, sent, -1) > limit;
}

/** The rate is under `limit` beyond chance (its upper 95% bound is). */
export function surelyUnder(hits: number, sent: number, limit: number): boolean {
  return sent > 0 && wilson(hits, sent, 1) < limit;
}
