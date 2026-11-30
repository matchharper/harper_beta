/**
 * The reason a person gave with a reaction button, as they chose and wrote it. The card stores
 * `{"selectedOptions": [...], "customReason": "..."}`; the options are the labels they picked,
 * and "other" only opens the text box, so their own text stands for it.
 */
export function readableFeedbackReason(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw) as { customReason?: unknown; selectedOptions?: unknown };
    if (!parsed || typeof parsed !== "object") return raw;
    const options = Array.isArray(parsed.selectedOptions)
      ? parsed.selectedOptions.map(item => String(item ?? "").trim()).filter(item => item && item !== "other")
      : [];
    const custom = typeof parsed.customReason === "string" ? parsed.customReason.trim() : "";
    return [...options, custom].filter(Boolean).join(" / ");
  } catch {
    return raw;
  }
}
