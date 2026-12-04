/**
 * The level a posting's source gives, for an option line (Korean job sites give the years asked, such as "3년 이상"),
 * so whether the person can apply is read on the line. LinkedIn's "Not Applicable" means the source gave none.
 */
export function seniorityText(role: { seniority_level?: unknown }) {
  const value = String(role.seniority_level ?? "").replace(/\s+/g, " ").trim();
  return value && value.toLowerCase() !== "not applicable" ? `seniority ${value}` : "";
}
