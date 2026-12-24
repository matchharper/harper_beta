/**
 * When a person says they want a piece of found work (src/lib/connections/found.ts) and there is an address for it,
 * their Harper is woken once with where things stand. The run is the same kind as Harper's other runs without the
 * person: what to write, what of theirs to tell, and whether to ask them something first is its judgment. Whoever
 * posted the work is not a member and has never heard of Harper; writing to them is asking a person by their address
 * (skills/people-request), so the stop list and the one mail thread kept for people who are not members apply as they are.
 *
 * The address is the one the post gives or, when it gives none, one found elsewhere for whoever posted it (counted
 * since 2026-12-24); the run is told which, because only the first is certain to reach them.
 * Nothing starts for a post without either: they read it and apply where it was posted.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { FOUND_WRITING, addressFor, addressLine, foundByName, foundIndexLine, foundPath, noteWanted, pastAsking, type FoundWork } from "@/lib/connections/found";
import type { PosterStanding } from "@/lib/connections/foundPosters";
import { connectionStore } from "@/lib/connections/store";
import type { ConnectionRunPayload } from "@/lib/connections/types";
import { startConnectionRun } from "./connectionWakes";

type StartWanted = (admin: TalentAdminClient, args: { personId: string; payload: ConnectionRunPayload; dedupeKey: string }) => Promise<boolean>;

/** Tests and evaluation runs take the start instead of making a run. On globalThis like the fills' override. */
const OVERRIDE = Symbol.for("harper.connections.wantedStart");
const held = globalThis as unknown as Record<symbol, StartWanted | null | undefined>;
export function setWantedStart(start: StartWanted | null) { held[OVERRIDE] = start; }

const start: StartWanted = (admin, { personId, payload, dedupeKey }) =>
  startConnectionRun(admin, { personId, payload, dedupeKey, contactScope: "delegated_work" });

/** What Harper has since learned of whoever posted it, for a post that was on the person's page before that. */
const PAST: Partial<Record<PosterStanding, string>> = {
  filled: "Whoever posted it has since written to Harper that the place is taken. The post itself may still be up.",
  stopped: "Whoever posted it has since asked Harper not to write to them again: nothing can be sent to this address.",
  dead: "Mail from Harper to this address did not go through before.",
};

/** What the run is told: what they pressed, what the post is, the address there is and how it is written to. No instruction on what to write. */
export function describeWanted(item: FoundWork, address: string, from: "post" | "elsewhere" = "post", past?: PosterStanding): ConnectionRunPayload {
  const path = foundPath(item.name);
  return {
    kind: "found_wanted", side: "category", requestId: "",
    summary: `They pressed "interested" on ${path} on their opportunities page just now.`,
    facts: [
      foundIndexLine(item).replace(/^- /, ""),
      addressLine(address, from),
      ...(past && PAST[past] ? [PAST[past]!] : []),
      "Whoever posted it is not on Harper and has not heard from Harper about this person. Nothing has been written to them.",
      FOUND_WRITING,
      "Pressing the button told you they want it. It did not say that its pay, hours or length suit them, or what about them may be told to whoever posted it.",
    ],
    refs: [path],
    theirWord: true,
  };
}

/** Starts the run. False when the post is gone, gives no address, or a run for this person and post was already made. */
export async function startWantedRun(admin: TalentAdminClient, args: { personId: string; name: string }): Promise<boolean> {
  const item = await foundByName(admin, args.name);
  if (!item) return false;
  const found = await addressFor(admin, item);
  if (!found) return false;
  const past = (await pastAsking(admin, await connectionStore(admin), [item], { personId: args.personId, unasked: false })).get(item.id);
  const started = await (held[OVERRIDE] ?? start)(admin, { personId: args.personId, payload: describeWanted(item, found.address, found.from, past), dedupeKey: `career-found-wanted:${args.personId}:${item.name}` });
  if (started) {
    // For the counts (found.ts foundFunnel). A run that started is not undone because its count could not be kept.
    try {
      await noteWanted(await connectionStore(admin), { personId: args.personId, name: item.name, from: found.from, address: found.address });
    } catch (error) {
      console.warn("[connections] a started run for found work was not counted", error instanceof Error ? error.message : String(error));
    }
  }
  return started;
}
