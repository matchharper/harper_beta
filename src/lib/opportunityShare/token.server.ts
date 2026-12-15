import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { isOpportunityShareToken, type OpportunityShareKind } from "./shared";

/**
 * A share link's token: the target, who shared it and when, sealed with AES-256-GCM. Sealed rather than only signed
 * so the link does not carry the sharer's account id in readable form; the tag makes a changed or made-up token fail.
 * Layout before sealing: version (1) · kind (1) · target uuid (16) · sharer uuid (16) · issued at, unix seconds (4).
 */

const VERSION = 1;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const PAYLOAD_BYTES = 38;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS: readonly OpportunityShareKind[] = ["role", "company"];

export type OpportunityShareTokenPayload = {
  kind: OpportunityShareKind;
  /** company_roles.role_id, or company_workspace.company_workspace_id. */
  targetId: string;
  /** The talent (auth user) who made the link. */
  sharerId: string;
  issuedAt: Date;
};

function shareKey(env: Record<string, string | undefined> = process.env) {
  // The same chain other Harper links fall back on (pendingActionRef.server.ts, email/security.ts).
  const secret =
    env.OPPORTUNITY_SHARE_TOKEN_SECRET?.trim() ||
    env.EMAIL_REPLY_TOKEN_SECRET?.trim() ||
    env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) throw new Error("OPPORTUNITY_SHARE_TOKEN_SECRET, EMAIL_REPLY_TOKEN_SECRET or SUPABASE_SERVICE_ROLE_KEY is required");
  return createHash("sha256").update(`opportunity-share:v${VERSION}\n${secret}`).digest();
}

const uuidBytes = (value: string) => Buffer.from(value.replace(/-/g, ""), "hex");
const uuidText = (bytes: Buffer) => {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export function createOpportunityShareToken(
  args: { kind: OpportunityShareKind; targetId: string; sharerId: string; issuedAt?: Date },
  env?: Record<string, string | undefined>
) {
  if (!KINDS.includes(args.kind) || !UUID.test(args.targetId) || !UUID.test(args.sharerId)) {
    throw new Error("Invalid opportunity share");
  }
  const payload = Buffer.alloc(PAYLOAD_BYTES);
  payload.writeUInt8(VERSION, 0);
  payload.writeUInt8(KINDS.indexOf(args.kind), 1);
  uuidBytes(args.targetId).copy(payload, 2);
  uuidBytes(args.sharerId).copy(payload, 18);
  payload.writeUInt32BE(Math.floor((args.issuedAt ?? new Date()).getTime() / 1000), 34);

  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", shareKey(env), nonce, { authTagLength: TAG_BYTES });
  const sealed = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([nonce, sealed, cipher.getAuthTag()]).toString("base64url");
}

/** The share a token names, or null for anything Harper did not make (or made with another key). */
export function readOpportunityShareToken(
  token: unknown,
  env?: Record<string, string | undefined>
): OpportunityShareTokenPayload | null {
  if (!isOpportunityShareToken(token)) return null;
  const bytes = Buffer.from(token, "base64url");
  if (bytes.length !== NONCE_BYTES + PAYLOAD_BYTES + TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", shareKey(env), bytes.subarray(0, NONCE_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(bytes.subarray(NONCE_BYTES + PAYLOAD_BYTES));
    const payload = Buffer.concat([decipher.update(bytes.subarray(NONCE_BYTES, NONCE_BYTES + PAYLOAD_BYTES)), decipher.final()]);
    if (payload.readUInt8(0) !== VERSION) return null;
    const kind = KINDS[payload.readUInt8(1)];
    if (!kind) return null;
    return {
      kind,
      targetId: uuidText(payload.subarray(2, 18)),
      sharerId: uuidText(payload.subarray(18, 34)),
      issuedAt: new Date(payload.readUInt32BE(34) * 1000),
    };
  } catch {
    return null;
  }
}

/** A short id for one link in logs, so its views, presses and sign-ups line up without repeating the token. */
export function opportunityShareId(token: string) {
  return createHash("sha256").update(token).digest("base64url").slice(0, 16);
}
