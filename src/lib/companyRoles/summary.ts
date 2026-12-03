export function getLocalizedRoleSummaryContent(
  value: unknown,
  locale?: string | null
) {
  const normalizedLocale = String(locale ?? "")
    .trim()
    .toLowerCase();
  if (!normalizedLocale) return null;

  const languageKey = normalizedLocale.startsWith("ko") ? "ko" : "en";
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const entry = (value as Record<string, unknown>)[languageKey];
  const rawContent =
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? (entry as Record<string, unknown>).content
      : entry;
  const content = String(rawContent ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
  return content || null;
}


export type RoleSummarySection = { label: string; content: string };

/**
 * The summary's labeled sections in the reader's language (summary[lang].sections, written since 2026-12-01). An
 * older summary has only its text, so this is null and the text is shown as it is.
 */
export function getLocalizedRoleSummarySections(value: unknown, locale?: string | null): RoleSummarySection[] | null {
  const normalizedLocale = String(locale ?? "").trim().toLowerCase();
  if (!normalizedLocale || !value || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = (value as Record<string, unknown>)[normalizedLocale.startsWith("ko") ? "ko" : "en"];
  const sections = entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>).sections : null;
  if (!Array.isArray(sections)) return null;
  const clean = (text: unknown) => String(text ?? "").replace(/\s+/g, " ").trim();
  const kept = sections.flatMap((section) => {
    const item = section && typeof section === "object" ? section as Record<string, unknown> : {};
    const label = clean(item.label), content = clean(item.content);
    return label && content ? [{ label, content }] : [];
  });
  return kept.length ? kept : null;
}
