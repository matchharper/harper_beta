import assert from "node:assert/strict";
import { test } from "node:test";
import { requestGroup, requestName, requestStanding, requestStep, waitedDays } from "./requestStatus";

type Person = { stage: "waiting_for_requester" | "connected" | "passed" | "closed_after_yes" };
const request = (over: Partial<{ closed: boolean; share: string | null; started: boolean; reach: "open" | "asked" | null; people: Person[]; connected: number; reached: number }> = {}) =>
  ({ closed: false, share: "text", started: true, reach: "asked", people: [], connected: 0, reached: 0, ...over }) as unknown as Parameters<typeof requestStanding>[0] & Parameters<typeof requestStep>[0];

test("a request says whose turn it is: the asking side's when someone waits or the text needs a yes", () => {
  const cases: Array<[ReturnType<typeof request>, string, string]> = [
    [request({ share: null, started: false }), "drafting", "going"],
    [request({ started: false }), "offer", "mine"],
    [request(), "looking", "going"],
    [request({ reach: "open" }), "open", "going"],
    [request({ people: [{ stage: "connected" }] }), "looking", "going"],
    // Someone waiting comes before a text that changed: a person is kept waiting, a text is not.
    [request({ started: false, people: [{ stage: "waiting_for_requester" }] }), "decide", "mine"],
    [request({ closed: true, people: [{ stage: "closed_after_yes" }] }), "closed", "closed"],
  ];
  for (const [given, standing, group] of cases) {
    assert.equal(requestStanding(given), standing);
    assert.equal(requestGroup(requestStanding(given)), group);
  }
});

test("the steps go text, looking, a yes, connected, and a closed request keeps the step it reached", () => {
  assert.equal(requestStep(request({ share: null, started: false })), 0);
  assert.equal(requestStep(request()), 1);
  assert.equal(requestStep(request({ started: false, reached: 3 })), 1);
  assert.equal(requestStep(request({ people: [{ stage: "waiting_for_requester" }] })), 2);
  assert.equal(requestStep(request({ closed: true, connected: 1, people: [{ stage: "connected" }] })), 3);
});

test("an address names a request by its last folder, whichever way the letters were composed", () => {
  assert.equal(requestName("requests/weekend-ml-advisor/"), "weekend-ml-advisor");
  assert.equal(requestName("rooms/harper-채용/requests/백엔드-시니어/".normalize("NFD")), "백엔드-시니어");
});

test("how long someone has waited is counted from the one who said yes first, in whole days", () => {
  const now = Date.parse("2026-12-26T03:00:00Z");
  const people = (...since: Array<string | null>) =>
    ({ people: since.map(at => ({ stage: at ? "waiting_for_requester" : "connected", waitingSince: at })) }) as unknown as Parameters<typeof waitedDays>[0];
  assert.equal(waitedDays(people(), now), 0);
  assert.equal(waitedDays(people("2026-12-26T01:00:00Z"), now), 0);
  assert.equal(waitedDays(people("2026-12-25T02:00:00Z", "2026-12-23T03:00:00Z"), now), 3);
  // Someone already connected is not waiting.
  assert.equal(waitedDays(people(null), now), 0);
});
