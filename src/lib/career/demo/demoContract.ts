// Live product demo on fixed internal accounts. The fixtures it replays hold
// real profile and conversation text, so they stay in the gitignored .local/demo.
// Accounts are named by sign-in email: a reset keeps the login, but a deleted
// account signs up again with a new id.
export const CAREER_DEMO_EMAILS = [
  "daniel@matchharper.com",
  "khj6051@optimizerai.xyz",
] as const;

export type CareerDemoAccount = { id: string; email: string };

export type CareerDemoAction =
  | "reset"
  | "skip_recommendation"
  | "finish_application"
  | "status";

export function careerDemoAccount(
  user: { id: string; email?: string | null } | null | undefined
): CareerDemoAccount | null {
  const email = user?.email?.trim().toLowerCase();
  if (!user?.id || !email) return null;
  return (CAREER_DEMO_EMAILS as readonly string[]).includes(email)
    ? { id: user.id, email }
    : null;
}

export function isCareerDemoAccount(
  user: { id: string; email?: string | null } | null | undefined
) {
  return careerDemoAccount(user) !== null;
}

export type CareerDemoStatus = {
  recommendationFixture: { capturedAt: string; opportunities: number } | null;
  applicationFixture: {
    capturedAt: string;
    companyName: string | null;
    roleName: string | null;
  } | null;
};
