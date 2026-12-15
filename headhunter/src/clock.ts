import { TIME_ZONE } from "./config.js";

// Real time in production, a settable time in simulations so that "come back in three
// days" can be exercised in minutes.
export class Clock {
  private virtual?: Date;
  now() {
    return this.virtual ? new Date(this.virtual) : new Date();
  }
  get real() {
    return !this.virtual;
  }
  set(date: Date) {
    this.virtual = new Date(date);
  }
}

const parts = (date: Date) => {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    weekday: "short",
  });
  return Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
};

// Times shown to the model: `2026-12-14 09:12 (Mon)`. Never raw ISO.
export function fmt(date: Date | string) {
  const p = parts(typeof date === "string" ? new Date(date) : date);
  return `${p.year}-${p.month}-${p.day} ${p.hour === "24" ? "00" : p.hour}:${p.minute} (${p.weekday})`;
}

export function ago(then: Date | string, now: Date) {
  const ms = now.getTime() - new Date(then).getTime();
  const hours = Math.round(ms / 3_600_000);
  if (Math.abs(hours) < 1) return "just now";
  if (Math.abs(hours) < 48) return hours > 0 ? `${hours}h ago` : `in ${-hours}h`;
  const days = Math.round(hours / 24);
  return days > 0 ? `${days} days ago` : `in ${-days} days`;
}

// `when` from the model: "+3d", "+2h", "+30m", or "2026-12-17 09:00" in Asia/Seoul.
export function parseWhen(when: string, now: Date): Date | null {
  const rel = when.trim().match(/^\+\s*(\d+)\s*([mhdw])$/i);
  if (rel) {
    const unit = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[rel[2].toLowerCase()]!;
    return new Date(now.getTime() + Number(rel[1]) * unit);
  }
  const abs = when.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/);
  if (abs) {
    const [, y, mo, d, h = "09", mi = "00"] = abs;
    return new Date(`${y}-${mo}-${d}T${h}:${mi}:00+09:00`);
  }
  return null;
}
