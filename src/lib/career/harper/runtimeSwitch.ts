/**
 * The runtime switch (docs/harper-redesign/implementation-plan-ko.md B5). Harper is the default;
 * `CAREER_AGENT_RUNTIME=legacy` reverts every Career call to the previous runtime for one release.
 * No imports, so any module can read it without pulling in the runtime.
 */
export function isHarperRuntime(env: Record<string, string | undefined> = process.env) {
  return (env.CAREER_AGENT_RUNTIME ?? "").trim().toLowerCase() !== "legacy";
}
