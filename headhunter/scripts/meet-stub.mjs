// Test only: answers Google's token and Meet room calls with a made-up room, so that a wake tried
// on a copy (scripts/copy-live.ts) can set up a call without opening a real one.
//   NODE_OPTIONS=--import=./scripts/meet-stub.mjs
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input?.url ?? String(input);
  if (url.startsWith("https://oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "test" }), { status: 200, headers: { "Content-Type": "application/json" } });
  if (url.startsWith("https://meet.googleapis.com/v2/spaces")) return new Response(JSON.stringify({ meetingUri: `https://meet.google.com/tst-${Math.random().toString(36).slice(2, 6)}-prb`, config: { accessType: "OPEN" } }), { status: 200, headers: { "Content-Type": "application/json" } });
  return real(input, init);
};
