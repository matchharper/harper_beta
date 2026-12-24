/**
 * When a person says they want a piece of found work (src/lib/connections/found.ts) and its post gives an address,
 * their Harper is woken once with where things stand. The run is the same kind as Harper's other runs without the
 * person: what to write, what of theirs to tell, and whether to ask them something first is its judgment. Whoever
 * posted the work is not a member and has never heard of Harper; writing to them is asking a person by their address
 * (skills/people-request), so the stop list and the one mail thread kept for people who are not members apply as they are.
 *
 * Nothing starts for a post that gives no address: they read it and apply where it was posted.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { foundByName, foundIndexLine, foundPath, postedAddress, type FoundWork } from "@/lib/connections/found";
import type { ConnectionRunPayload } from "@/lib/connections/types";
import { startConnectionRun } from "./connectionWakes";

type StartWanted = (admin: TalentAdminClient, args: { personId: string; payload: ConnectionRunPayload; dedupeKey: string }) => Promise<boolean>;

/** Tests and evaluation runs take the start instead of making a run. On globalThis like the fills' override. */
const OVERRIDE = Symbol.for("harper.connections.wantedStart");
const held = globalThis as unknown as Record<symbol, StartWanted | null | undefined>;
export function setWantedStart(start: StartWanted | null) { held[OVERRIDE] = start; }

const start: StartWanted = (admin, { personId, payload, dedupeKey }) =>
  startConnectionRun(admin, { personId, payload, dedupeKey, contactScope: "delegated_work" });

/** What the run is told: what they pressed, what the post is, and the address it gives. No instruction on what to write. */
export function describeWanted(item: FoundWork, address: string): ConnectionRunPayload {
  const path = foundPath(item.name);
  return {
    kind: "found_wanted", side: "category", requestId: "",
    summary: `They pressed "interested" on ${path} on their opportunities page just now.`,
    facts: [
      foundIndexLine(item).replace(/^- /, ""),
      `The post gives this address for answering it: ${address}`,
      "Whoever posted it is not on Harper and has not heard from Harper about this person. Nothing has been written to them.",
      "Pressing the button told you they want it. It did not say what about them may be told to whoever posted it.",
    ],
    refs: [path],
    theirWord: true,
  };
}

/** Starts the run. False when the post is gone, gives no address, or a run for this person and post was already made. */
export async function startWantedRun(admin: TalentAdminClient, args: { personId: string; name: string }): Promise<boolean> {
  const item = await foundByName(admin, args.name);
  if (!item) return false;
  const address = await postedAddress(admin, item);
  if (!address) return false;
  return (held[OVERRIDE] ?? start)(admin, { personId: args.personId, payload: describeWanted(item, address), dedupeKey: `career-found-wanted:${args.personId}:${item.name}` });
}
