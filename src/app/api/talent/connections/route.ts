import { after, NextRequest, NextResponse } from "next/server";
import { startCategoryFill } from "@/lib/career/harper/categoryRuns";
import { startWantedRun } from "@/lib/career/harper/foundRuns";
import { deliverWakes, personBecameAvailable } from "@/lib/career/harper/connectionWakes";
import { keepDeskInStep } from "@/lib/connections/hiringDesk";
import { ConnectionError } from "@/lib/connections/requests";
import { openScreens, screenAct, screenOverview, screenSession, type ScreenAction } from "@/lib/connections/screens";
import { connectionStore } from "@/lib/connections/store";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";

/** Telling the other side runs after the response is sent: a decision to meet has a mail written and sent. */
export const maxDuration = 120;

/** Everything the 기회 and 요청 pages and the list of rooms show. `{ on: false }` for a person without connections. */
export async function GET(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const session = await openScreens(getTalentSupabaseAdmin(), user);
  if (!session) return NextResponse.json({ on: false });
  return NextResponse.json(await screenOverview(session, user.email));
}

/** One button: the person's own decision. A boundary that refuses it answers 409 with why. */
export async function POST(req: NextRequest) {
  const user = await getRequestUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = getTalentSupabaseAdmin();
  const session = await screenSession(admin, user.id);
  if (!session) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const { data, wakes, fill, wanted, hire, matchingChanged } = await screenAct(session, (await req.json()) as ScreenAction);
    after(() => deliverWakes(admin, wakes));
    if (hire) after(async () => keepDeskInStep(admin, await connectionStore(admin), hire));
    if (matchingChanged) after(() => personBecameAvailable(admin, user.id));
    // They said they want a piece of found work: where the post gives an address, their Harper writes there for them.
    if (wanted?.name) after(() => startWantedRun(admin, { personId: user.id, name: wanted.name }).then(() => undefined));
    // Started before the answer: the page reads itself again and shows that Harper is looking.
    if (fill) await startCategoryFill(admin, { personId: user.id, ...fill });
    return NextResponse.json(data);
  } catch (error) {
    if (error instanceof ConnectionError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
