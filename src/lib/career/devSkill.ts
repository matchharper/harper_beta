/** Explicit developer invocation; never a saved preference or an automatic trigger. */
export const CAREER_DEV_SKILL = "target-company-strategy" as const;
export type CareerDevSkill = typeof CAREER_DEV_SKILL;

export function resolveCareerDevSkill(value: unknown, allowed: boolean, channel: string): CareerDevSkill | undefined {
  return allowed && channel === "chat" && value === CAREER_DEV_SKILL ? CAREER_DEV_SKILL : undefined;
}

/** Only server-admitted user inputs carry this field; text and assistant replies cannot select a skill. */
export function careerDevSkillsForMessages(rows: readonly { role: string; payload?: unknown }[]): CareerDevSkill[] {
  return rows.some(row => {
    const payload = row.payload;
    return row.role === "user" && payload !== null && typeof payload === "object" && !Array.isArray(payload)
      && "careerDevSkill" in payload && payload.careerDevSkill === CAREER_DEV_SKILL;
  }) ? [CAREER_DEV_SKILL] : [];
}
