import { handleCallback } from "@vercel/queue";
import { processCareerAgentReply } from "@/lib/career/agentReplyWorker";
import { CareerInvocationRetryLater } from "@/lib/career/agentReplyError";
export const runtime = "nodejs";
export const maxDuration = 1200;
class CareerReplyDeferred extends Error {}
const callback = handleCallback(async (message) => {
  if (await processCareerAgentReply(message) === false) throw new CareerReplyDeferred("Career execution is waiting");
}, {
  // A reply runs up to 1200 seconds (above 800 is Vercel's extended-duration beta); the message stays locked past that so it is not delivered twice.
  visibilityTimeoutSeconds: 1300,
  retry: error => error instanceof CareerReplyDeferred ? { afterSeconds: 5 }
    : error instanceof CareerInvocationRetryLater ? { afterSeconds: error.retryAfterSeconds } : undefined,
});
export async function POST(request: Request) { return callback(request); }
