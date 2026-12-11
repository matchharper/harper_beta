import { guessTimeZoneFromLocation, validTimeZone } from "@/lib/ops/locationTimeZone";

/**
 * The hours in which Harper's default run may start for someone, in their own time: 08:00 up to 20:00
 * (사용자 결정 2026-12-10). The run writes its email a few minutes after it starts, so the start is what is kept
 * inside the hours. Runs the person asked for and the daily check keep their own times.
 */
export const CONTACT_HOURS: ContactHours = { from: 8, until: 20 };
/** `null` where it is passed means any hour. */
export type ContactHours = { from: number; until: number };

function localMinutes(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value ?? 0);
  return part("hour") * 60 + part("minute");
}

export function inContactHours(at: Date, timeZone: string, hours: ContactHours | null = CONTACT_HOURS) {
  if (!hours) return true;
  const minutes = localMinutes(at, timeZone);
  return minutes >= hours.from * 60 && minutes < hours.until * 60;
}

/**
 * The same instant when it is inside the hours, otherwise 12 hours later. The night is as long as the day, so
 * this spreads night times evenly over the next day (22:00 → 10:00, 03:00 → 15:00) instead of starting every
 * one of them at 08:00.
 */
export function contactTime(at: Date, timeZone: string, hours: ContactHours | null = CONTACT_HOURS) {
  return inContactHours(at, timeZone, hours) ? at : new Date(at.getTime() + 12 * 3_600_000);
}

/** Their time zone: what their browser last reported, else a guess from where their profile says they live. */
export function contactTimeZone(
  person: { time_zone?: string | null; current_location?: string | null; location?: string | null } | null | undefined,
  fallback: string
) {
  return validTimeZone(person?.time_zone)
    ?? guessTimeZoneFromLocation(person?.current_location)
    ?? guessTimeZoneFromLocation(person?.location)
    ?? validTimeZone(fallback)
    ?? "Asia/Seoul";
}
