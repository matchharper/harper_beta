import { DEFAULT_ADMIN_EXCLUDED_EMAILS } from "@/lib/adminEmailExclusions";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";

/**
 * Test talent accounts (`talent_test_accounts`) never reach companies, the team's
 * Slack or real recipients. The database pins their sharing and background work;
 * these helpers cover the checks that live in application code.
 */
type UntypedClient = {
  rpc: (
    name: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  from: (table: string) => {
    select: (columns: string) => PromiseLike<{
      data: Array<Record<string, unknown>> | null;
      error: { message: string } | null;
    }>;
  };
};

const CACHE_MS = 60_000;
const accountCache = new Map<string, { value: boolean; expiresAt: number }>();
let emailCache: { value: string[]; expiresAt: number } | null = null;
let userIdCache: { value: string[]; expiresAt: number } | null = null;

function admin() {
  return getTalentSupabaseAdmin() as unknown as UntypedClient;
}

export async function isTestTalentAccount(userId: string | null | undefined) {
  const id = userId?.trim();
  if (!id) return false;
  const cached = accountCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const { data, error } = await admin().rpc("is_talent_test_account", {
    p_user_id: id,
  });
  if (error) throw new Error(`Test account check failed: ${error.message}`);
  const value = data === true;
  accountCache.set(id, { value, expiresAt: Date.now() + CACHE_MS });
  return value;
}

/** Emails of test accounts, for analytics that exclude users by email term. */
export async function listTestTalentAccountEmails() {
  if (emailCache && emailCache.expiresAt > Date.now()) return emailCache.value;
  const { data, error } = await admin()
    .from("talent_test_accounts")
    .select("email");
  if (error) throw new Error(`Test account list failed: ${error.message}`);
  const value = (data ?? [])
    .map((row) => String(row.email ?? "").trim().toLowerCase())
    .filter(Boolean);
  emailCache = { value, expiresAt: Date.now() + CACHE_MS };
  return value;
}

/** User ids of test accounts, for ops lists that must not show or count them. */
export async function listTestTalentAccountUserIds() {
  if (userIdCache && userIdCache.expiresAt > Date.now()) return userIdCache.value;
  const { data, error } = await admin()
    .from("talent_test_accounts")
    .select("user_id");
  if (error) throw new Error(`Test account list failed: ${error.message}`);
  const value = (data ?? []).map((row) => String(row.user_id ?? "")).filter(Boolean);
  userIdCache = { value, expiresAt: Date.now() + CACHE_MS };
  return value;
}

/** Staff emails plus test account emails, for analytics that exclude users by email. */
export async function listAnalyticsExcludedEmails(extra: string[] = []) {
  return [...DEFAULT_ADMIN_EXCLUDED_EMAILS, ...extra, ...(await listTestTalentAccountEmails())];
}

/** PostgREST filter value that excludes test accounts: `.not(column, "in", value)`. */
export async function testTalentAccountExclusion() {
  const ids = await listTestTalentAccountUserIds();
  // An empty "in" list is invalid PostgREST; a nil uuid matches nobody.
  return `(${(ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]).join(",")})`;
}

type RoleReader = {
  from: (table: string) => {
    select: (columns: string) => {
      in: (column: string, values: string[]) => PromiseLike<{
        data: Array<Record<string, unknown>> | null;
        error: { message: string } | null;
      }>;
    };
  };
};

function testOnlyRoleAllows(information: unknown, userId: string) {
  const info = information && typeof information === "object" ? (information as Record<string, unknown>) : {};
  const flag = info.testOnly;
  const testOnly = flag === true || ["true", "1", "yes", "on"].includes(String(flag ?? "").trim().toLowerCase());
  const allowed = Array.isArray(info.testTalentIds) ? info.testTalentIds.map((id) => String(id).trim()) : [];
  return testOnly && allowed.includes(userId);
}

function origin(value: unknown) {
  try {
    return new URL(String(value)).origin;
  } catch {
    return null;
  }
}

/**
 * The one submission a test account may make: to test-only Roles (`information.testOnly`) that list
 * it in `testTalentIds`, on those Roles' own posting site. Their fixture receives the application;
 * no company does. Every other outward action of a test account stays refused.
 */
export async function testAccountMaySubmitToRoles(
  userId: string,
  input: { roleRefs?: unknown; url?: unknown }
) {
  const roleIds = Array.isArray(input.roleRefs)
    ? [...new Set(input.roleRefs.map((id) => String(id).trim()).filter(Boolean))]
    : [];
  if (!roleIds.length) return false;
  const { data, error } = await (getTalentSupabaseAdmin() as unknown as RoleReader)
    .from("company_roles")
    .select("role_id,information,external_jd_url")
    .in("role_id", roleIds);
  if (error) throw new Error(`Test role check failed: ${error.message}`);
  return testRolesAllowSubmission(data ?? [], roleIds.length, userId, input.url);
}

/** Every named Role was found, is test-only and lists this account; a given URL is on one of their posting sites. */
export function testRolesAllowSubmission(
  roles: Array<Record<string, unknown>>,
  expected: number,
  userId: string,
  url?: unknown
) {
  if (!expected || roles.length !== expected || !roles.every((role) => testOnlyRoleAllows(role.information, userId)))
    return false;
  if (url === undefined || url === null || url === "") return true;
  const target = origin(url);
  return !!target && roles.some((role) => origin(role.external_jd_url) === target);
}

export const TEST_ACCOUNT_OUTWARD_ACTION_REFUSAL =
  "This is a Harper test account, so nothing was sent, submitted or scheduled outside Harper. Tell the user the action was prepared but not carried out for that reason.";

// RFC 2606/6761 reserved names never deliver mail. Test accounts use them.
const RESERVED_MAIL_TLDS = ["test", "invalid", "example", "localhost"];

export function isUndeliverableEmail(email: string | null | undefined) {
  const domain = (email ?? "").trim().toLowerCase().split("@")[1] ?? "";
  const tld = domain.split(".").pop() ?? "";
  return RESERVED_MAIL_TLDS.includes(tld);
}
