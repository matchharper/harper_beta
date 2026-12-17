import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import {
  setCareerPeriodicCadence,
  setPeriodicContact,
} from "@/lib/career/schedules/server";
import type { CareerContactSettings } from "@/lib/career/accountSubscriptions";
import {
  readCareerContactSettings,
  setAllCareerContact,
} from "@/lib/talentOnboarding/contactSettings.server";
import {
  buildPreferenceActivitySummary,
  compactActivityChanges,
  insertTalentActivityEvent,
} from "@/lib/talentOnboarding/activityEvents";

/**
 * The contact controls in account settings: Harper's default periodic run (on/off and how often) and stopping or
 * restarting all contact (the run and profile sharing together).
 */
type Body = {
  requestId?: unknown;
  /** Stop (false) or restart (true) all contact. */
  all?: unknown;
  periodicContact?: unknown;
  everyDays?: unknown;
};

export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const contact = await readCareerContactSettings(
      getTalentSupabaseAdmin(),
      user.id
    );
    return NextResponse.json({ ok: true, contact });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load contact settings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Body;
  const everyDays = Number(body.everyDays);
  if (
    (body.all !== undefined && typeof body.all !== "boolean") ||
    (body.periodicContact !== undefined &&
      typeof body.periodicContact !== "boolean") ||
    (body.everyDays !== undefined &&
      !(Number.isFinite(everyDays) && everyDays > 0)) ||
    [body.all, body.periodicContact, body.everyDays].filter(
      (value) => value !== undefined
    ).length !== 1
  ) {
    return NextResponse.json(
      { error: "Send one of all, periodicContact or everyDays" },
      { status: 400 }
    );
  }
  const requestId =
    typeof body.requestId === "string" && body.requestId
      ? body.requestId
      : randomUUID();
  try {
    const admin = getTalentSupabaseAdmin();
    let before: CareerContactSettings;
    let after: CareerContactSettings;
    if (typeof body.all === "boolean") {
      ({ before, after } = await setAllCareerContact({
        admin,
        userId: user.id,
        on: body.all,
        requestId,
        actor: "user",
        reason: body.all
          ? "resumed all contact in account settings"
          : "stopped all contact in account settings",
      }));
    } else {
      before = await readCareerContactSettings(admin, user.id);
      if (typeof body.periodicContact === "boolean")
        await setPeriodicContact({
          admin,
          userId: user.id,
          on: body.periodicContact,
          requestId,
          actor: "user",
          reason: "account settings",
        });
      else
        await setCareerPeriodicCadence({
          admin,
          userId: user.id,
          everyDays,
          requestId,
          actor: "user",
          reason: "account settings",
        });
      after = await readCareerContactSettings(admin, user.id);
    }

    const changes = compactActivityChanges([
      {
        field: "periodicContact",
        from: before.periodicContact.on,
        to: after.periodicContact.on,
      },
      {
        field: "periodicEveryDays",
        from: before.periodicContact.everyDays,
        to: after.periodicContact.everyDays,
      },
      {
        field: "profileVisibility",
        from: before.profileVisibility,
        to: after.profileVisibility,
      },
    ]);
    const summary = buildPreferenceActivitySummary(changes);
    if (summary)
      await insertTalentActivityEvent({
        admin,
        changedDomains: [
          "preferences",
          ...changes.map((change) => change.field),
        ],
        eventType: "preferences_changed",
        impactLevel: "high",
        source: "account_settings",
        summary,
        userId: user.id,
      });

    return NextResponse.json({ ok: true, contact: after });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to save contact settings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
