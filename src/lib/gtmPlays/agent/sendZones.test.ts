import assert from "node:assert/strict";
import test from "node:test";
import {
  ABROAD_HOURS, askNoticeWindow, firstMailWindow, followupWindow, koreaWindow, sendZoneOf, windowNextOpen, windowOpenAt, windowTicksLeftToday,
  zoneOffsetMinutes, zoneOfPlace,
} from "./sendZones";
import { sendWindowOpen } from "./sendTiming";

const kst = (day: string, time: string) => new Date(new Date(`${day}T${time}:00Z`).getTime() - 9 * 3_600_000);
const korea = { startHour: 9, endHour: 21, weekdays: [1, 2, 3, 4, 5] };

test("places as people write them read as their time zone (12/9: the prod sample)", () => {
  const cases: Array<[string, string | null]> = [
    ["Seoul, South Korea", "korea"], ["South Korea", "korea"], ["Republic of Korea", "korea"], ["Seoul Incheon Metropolitan Area", "korea"],
    ["Gyeonggi, South Korea", "korea"], ["대한민국 서울", "korea"], ["Suwon, Korea", "korea"], ["seoul", "korea"],
    ["India", "Asia/Kolkata"], ["Bengaluru, Karnataka, India (IN)", "Asia/Kolkata"], ["Greater Bengaluru Area", "Asia/Kolkata"],
    ["Pune District, Maharashtra, India", "Asia/Kolkata"], ["Hyderabad, Telangana, India", "Asia/Kolkata"], ["Noida", "Asia/Kolkata"],
    ["India (IST, UTC+5:30)", "Asia/Kolkata"], ["Hyderabad, Pakistan", "Asia/Karachi"], ["Islamabad, Pakistan", "Asia/Karachi"],
    ["United States", "America/Chicago"], ["United States (US)", "America/Chicago"], ["USA", "America/Chicago"], ["US", "America/Chicago"],
    ["San Francisco Bay Area (US)", "America/Los_Angeles"], ["Seattle, WA", "America/Los_Angeles"], ["Bay Area", "America/Los_Angeles"],
    ["Redmond, Washington, United States (US)", "America/Los_Angeles"], ["Portland, OR", "America/Los_Angeles"], ["Portland, ME", "America/New_York"],
    ["NYC", "America/New_York"], ["New York City Metropolitan Area (US)", "America/New_York"], ["Washington DC-Baltimore Area (US)", "America/New_York"],
    ["Boston, MA", "America/New_York"], ["Atlanta Metropolitan Area", "America/New_York"], ["Charlotte, North Carolina, United States (US)", "America/New_York"],
    ["Austin, TX", "America/Chicago"], ["Chicago, IL, USA", "America/Chicago"], ["Dallas-Fort Worth Metroplex (US)", "America/Chicago"],
    ["Denver Metropolitan Area", "America/Denver"], ["Phoenix, AZ", "America/Phoenix"], ["Colorado, USA", "America/Denver"],
    ["Vancouver, BC, Canada", "America/Vancouver"], ["Toronto, Ontario, Canada", "America/Toronto"], ["Canada", "America/Toronto"],
    ["Berlin, Germany", "Europe/Berlin"], ["Berlin, Berlin, Germany (DE)", "Europe/Berlin"], ["London", "Europe/London"], ["UK", "Europe/London"],
    ["United Kingdom (GB)", "Europe/London"], ["Warsaw", "Europe/Warsaw"], ["Prague, Czech Republic", "Europe/Prague"], ["Italy", "Europe/Rome"],
    ["Istanbul, Türkiye", "Europe/Istanbul"], ["Istanbul, Turkey (UTC+3)", "Europe/Istanbul"], ["Brazil", "America/Sao_Paulo"],
    ["São Paulo, Brazil", "America/Sao_Paulo"], ["Ho Chi Minh City, Vietnam", "Asia/Ho_Chi_Minh"], ["Cairo, Egypt", "Africa/Cairo"],
    ["Dhaka, Bangladesh", "Asia/Dhaka"], ["Sydney, Australia", "Australia/Sydney"], ["Yerevan, Armenia", "Asia/Yerevan"], ["Shanghai, China", "Asia/Shanghai"],
    ["Remote", null], ["", null], ["Somewhere (UTC+2)", "Etc/GMT-2"], ["Somewhere (GMT-5)", "Etc/GMT+5"],
  ];
  for (const [place, zone] of cases) assert.equal(zoneOfPlace(place), zone, place);
});

test("a place that says it is in the United States or Canada is read there before the world's city names", () => {
  // 12/9 review: real places that read as another country before.
  const cases: Array<[string, string]> = [
    ["Alexandria, Virginia, United States (US)", "America/New_York"], ["Dublin, California, United States (US)", "America/Los_Angeles"],
    ["London, Ontario, Canada", "America/Toronto"], ["Paris, Ontario", "America/Toronto"], ["United States (moved there from India)", "America/Chicago"],
    ["Waterloo, ON", "America/Toronto"], ["Halifax, Nova Scotia", "America/Halifax"], ["Toronto", "America/Toronto"], ["Vancouver", "America/Vancouver"],
    // Without the United States or Canada named, the world's names still come first.
    ["London, UK", "Europe/London"], ["Tbilisi, Georgia (UTC+4)", "Asia/Tbilisi"], ["Mumbai, India (IN)", "Asia/Kolkata"],
    ["Amsterdam, NL", "Europe/Amsterdam"],
    // The United States named only as a preference after another country (second review).
    ["Singapore or US", "Asia/Singapore"], ["India (IST, flexible overlap with US/EU)", "Asia/Kolkata"], ["Pakistan and the US", "Asia/Karachi"],
    ["Melbourne, Florida, United States", "America/New_York"],
  ];
  for (const [place, zone] of cases) assert.equal(zoneOfPlace(place), zone, place);
});

test("no place: a Korean mail is Korea, an English one is unknown abroad", () => {
  assert.deepEqual(sendZoneOf({ location: null, language: "ko" }), { kind: "korea" });
  assert.deepEqual(sendZoneOf({ location: "Remote", language: "en" }), { kind: "unknown_abroad" });
  assert.deepEqual(sendZoneOf({ location: null, language: null }), { kind: "korea" });
  assert.deepEqual(sendZoneOf({ location: "Seoul", language: "en" }), { kind: "korea" });
  assert.deepEqual(sendZoneOf({ location: "Seattle, WA", language: "en" }), { kind: "abroad", zone: "America/Los_Angeles" });
});

test("a zone's offset follows daylight saving", () => {
  assert.equal(zoneOffsetMinutes("Asia/Kolkata", new Date("2026-12-10T00:00:00Z")), 330);
  assert.equal(zoneOffsetMinutes("America/Los_Angeles", new Date("2026-12-10T00:00:00Z")), -480);
  assert.equal(zoneOffsetMinutes("America/Los_Angeles", new Date("2026-07-10T00:00:00Z")), -420);
  assert.equal(zoneOffsetMinutes("Asia/Seoul", new Date("2026-12-10T00:00:00Z")), 540);
  assert.equal(zoneOffsetMinutes("Not/AZone", new Date("2026-12-10T00:00:00Z")), 0);
});

test("Korea's window is the settings' window, the same as before", () => {
  const window = koreaWindow(korea);
  for (let minutes = 0; minutes < 7 * 24 * 60; minutes += 13) {
    const at = new Date(kst("2026-12-07", "00:00").getTime() + minutes * 60_000);
    assert.equal(windowOpenAt(window, at), sendWindowOpen(at, korea), at.toISOString());
  }
  // Outside 8~21 Korea time even when the settings say otherwise (SEND_HOURS_LIMIT).
  assert.equal(windowOpenAt(koreaWindow({ ...korea, startHour: 6, endHour: 23 }), kst("2026-12-10", "22:00")), false);
});

test("abroad: their own weekdays and hours by arm; no place and English: Korea time 21~23", () => {
  const now = kst("2026-12-10", "12:00"); // Thursday
  const seattle = firstMailWindow({ kind: "abroad", zone: "America/Los_Angeles" }, "primary", korea, now);
  // 08:00-11:00 Pacific on Thursday 12/10 = 01:00-04:00 Korea time on Friday 12/11.
  assert.equal(windowOpenAt(seattle, kst("2026-12-11", "00:59")), false);
  assert.equal(windowOpenAt(seattle, kst("2026-12-11", "01:00")), true);
  assert.equal(windowOpenAt(seattle, kst("2026-12-11", "03:59")), true);
  assert.equal(windowOpenAt(seattle, kst("2026-12-11", "04:00")), false);
  // Their Saturday morning (Korea's Sunday 01:00): not a weekday where they are.
  assert.equal(windowOpenAt(seattle, kst("2026-12-13", "02:00")), false);
  const later = firstMailWindow({ kind: "abroad", zone: "America/Los_Angeles" }, "comparison", korea, now);
  assert.equal(windowOpenAt(later, kst("2026-12-11", "08:00")), true); // 15:00 Pacific Thursday
  assert.equal(windowOpenAt(later, kst("2026-12-11", "12:00")), false); // 19:00 Pacific
  const india = firstMailWindow({ kind: "abroad", zone: "Asia/Kolkata" }, "primary", korea, now);
  assert.equal(windowOpenAt(india, kst("2026-12-10", "11:30")), true); // 08:00 IST
  assert.equal(windowOpenAt(india, kst("2026-12-10", "14:30")), false); // 11:00 IST
  // No place, an English mail: Korea's window (often someone in Korea; 12/9 review).
  assert.equal(firstMailWindow({ kind: "unknown_abroad" }, "primary", korea, now).key, koreaWindow(korea).key);
  assert.deepEqual(ABROAD_HOURS.primary, { start: 8, end: 11 });
});

test("ticks left in the Korea-time day and the next chance", () => {
  const now = kst("2026-12-10", "12:00");
  const window = koreaWindow(korea);
  assert.equal(windowTicksLeftToday(window, now), 9 * 12);
  assert.equal(windowTicksLeftToday(window, kst("2026-12-10", "21:00")), 0);
  assert.equal(windowNextOpen(window, kst("2026-12-10", "21:00"))?.toISOString(), kst("2026-12-11", "09:00").toISOString());
  // East coast mornings (08-11 Eastern = 22:00-01:00 Korea time): two of the three hours fall in today's Korea day.
  const eastern = firstMailWindow({ kind: "abroad", zone: "America/New_York" }, "primary", korea, now);
  assert.equal(windowTicksLeftToday(eastern, now), 2 * 12);
  // Pacific mornings start after Korea's midnight: none left today.
  const pacific = firstMailWindow({ kind: "abroad", zone: "America/Los_Angeles" }, "primary", korea, now);
  assert.equal(windowTicksLeftToday(pacific, now), 0);
  assert.equal(windowNextOpen(pacific, now)?.toISOString(), kst("2026-12-11", "01:00").toISOString());
});

test("a follow-up goes in the two hours from when they opened the first mail's page", () => {
  const now = kst("2026-12-14", "12:00");
  const opened = kst("2026-12-10", "14:20").toISOString();
  const window = followupWindow({ kind: "korea" }, "primary", korea, now, opened);
  assert.equal(windowOpenAt(window, kst("2026-12-14", "13:59")), false);
  assert.equal(windowOpenAt(window, kst("2026-12-14", "14:00")), true);
  assert.equal(windowOpenAt(window, kst("2026-12-14", "15:59")), true);
  assert.equal(windowOpenAt(window, kst("2026-12-14", "16:00")), false);
  // Opened at Korea's night: Korea's own window.
  const night = followupWindow({ kind: "korea" }, "primary", korea, now, kst("2026-12-10", "23:30").toISOString());
  assert.equal(night.key, koreaWindow(korea).key);
  // Not opened: the first mail's window. Abroad: their own hour (opened 13:10 Eastern → 13:00-15:00 Eastern).
  assert.equal(followupWindow({ kind: "korea" }, "primary", korea, now, null).key, koreaWindow(korea).key);
  const eastern = followupWindow({ kind: "abroad", zone: "America/New_York" }, "primary", korea, now, "2026-12-10T18:10:00Z");
  assert.equal(windowOpenAt(eastern, new Date("2026-12-14T18:30:00Z")), true);
  assert.equal(windowOpenAt(eastern, new Date("2026-12-14T20:00:00Z")), false);
  // Opened in their night (02:10 Eastern): their first mail's window, not 2 a.m.; opened at 20:10, only 20:00-21:00.
  const late = followupWindow({ kind: "abroad", zone: "America/New_York" }, "primary", korea, now, "2026-12-10T07:10:00Z");
  assert.equal(late.key, firstMailWindow({ kind: "abroad", zone: "America/New_York" }, "primary", korea, now).key);
  const evening = followupWindow({ kind: "abroad", zone: "America/New_York" }, "primary", korea, now, "2026-12-11T01:10:00Z");
  assert.equal(evening.startMinute, 20 * 60);
  assert.equal(evening.endMinute, 21 * 60);
  // No place: inside Korea's window like Korea.
  const unknown = followupWindow({ kind: "unknown_abroad" }, "primary", korea, now, kst("2026-12-10", "22:30").toISOString());
  assert.equal(unknown.key, koreaWindow(korea).key);
});

test("a follow-up notice reaches someone in their weekday daytime: a weekend close moves to their Monday (Shaun 12/10)", () => {
  const newYork = sendZoneOf({ location: "New York, NY", language: "en" });
  const open = (at: Date) => windowOpenAt(askNoticeWindow(newYork, korea, at), at);
  // Saturday 10:00 in New York (EST): their weekend, whatever day it is in Korea.
  const saturday = new Date("2026-12-12T15:00:00Z");
  assert.equal(open(saturday), false);
  assert.equal(open(new Date("2026-12-13T15:00:00Z")), false, "Sunday");
  // The next open moment is their Monday 08:00.
  assert.equal(windowNextOpen(askNoticeWindow(newYork, korea, saturday), saturday)?.toISOString(), "2026-12-14T13:00:00.000Z");
  assert.equal(open(new Date("2026-12-14T15:00:00Z")), true, "Monday 10:00 there");
  assert.equal(open(new Date("2026-12-15T03:00:00Z")), false, "22:00 on Monday there");
  // Friday evening in New York is Saturday in Korea: still their weekday daytime.
  assert.equal(open(new Date("2026-12-11T23:00:00Z")), true);
  // In Korea (or with no place): Korea's window, weekdays only even when the settings add a weekend day.
  const seoul = sendZoneOf({ location: "Seoul", language: "ko" });
  const withSaturday = { ...korea, weekdays: [1, 2, 3, 4, 5, 6] };
  assert.equal(windowOpenAt(askNoticeWindow(seoul, withSaturday, kst("2026-12-12", "11:00")), kst("2026-12-12", "11:00")), false);
  assert.equal(windowOpenAt(askNoticeWindow(seoul, withSaturday, kst("2026-12-14", "11:00")), kst("2026-12-14", "11:00")), true);
  assert.equal(windowOpenAt(askNoticeWindow(seoul, korea, kst("2026-12-14", "21:30")), kst("2026-12-14", "21:30")), false);
  const unknown = sendZoneOf({ location: null, language: "en" });
  assert.equal(windowOpenAt(askNoticeWindow(unknown, korea, kst("2026-12-14", "10:00")), kst("2026-12-14", "10:00")), true);
});
