// A Google Meet room for a call Harper holds itself. The room lets in anyone who has the link
// without someone on the inside admitting them, because Harper comes in as a guest and no host
// is there. It is made as a Workspace user (HEADHUNTER_MEET_USER) through the service account
// Harper's Gmail already uses; that account needs the scope below allowed in the Workspace
// admin console and the Google Meet API turned on in its Cloud project.
import { createSign } from "node:crypto";

const SCOPE = "https://www.googleapis.com/auth/meetings.space.created";

const b64 = (v: string | Buffer) => Buffer.from(v).toString("base64url");

async function accessToken() {
  const email = process.env.HEADHUNTER_GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() || process.env.GTM_OUTREACH_GMAIL_SERVICE_ACCOUNT_EMAIL?.trim();
  const key = (process.env.HEADHUNTER_GOOGLE_PRIVATE_KEY || process.env.GTM_OUTREACH_GMAIL_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  const user = process.env.HEADHUNTER_MEET_USER?.trim() || process.env.GTM_OUTREACH_GMAIL_USER?.trim();
  if (!email || !key || !user) throw new Error("no Google account is set up to open Meet rooms");
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify({ iss: email, sub: user, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 600 }))}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(key);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64(signature)}` }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (!data.access_token) throw new Error(`Google did not let ${user} open Meet rooms (${data.error ?? response.status}${data.error_description ? `: ${data.error_description}` : ""})`);
  return data.access_token;
}

export async function openMeetRoom(): Promise<string> {
  // The website sends Harper into the room with this key. A link nobody answers is worse than no call.
  if (!process.env.RECALL_API_KEY?.trim()) throw new Error("RECALL_API_KEY is not set, so Harper cannot come into a room");
  const response = await fetch("https://meet.googleapis.com/v2/spaces", {
    method: "POST",
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ config: { accessType: "OPEN", entryPointAccess: "ALL" } }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as { meetingUri?: string; config?: { accessType?: string }; error?: { message?: string } };
  if (!response.ok || !data.meetingUri) throw new Error(`Google Meet answered ${response.status}: ${data.error?.message ?? "no room"}`);
  // A Workspace policy can turn "open" down. Nobody would be there to let either side in.
  if (data.config?.accessType !== "OPEN") throw new Error(`the Workspace only allows Meet rooms of type ${data.config?.accessType ?? "unknown"}, which Harper and a guest cannot enter by themselves`);
  return data.meetingUri;
}
