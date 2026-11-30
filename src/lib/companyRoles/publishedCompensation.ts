// Public compensation remains employer-disclosed. Private assessments can use
// the separately labelled estimate below without turning it into a salary fact.
export function publishedCompensation<
  T extends { salary_is_predicted?: boolean },
>(role: T): T {
  return role.salary_is_predicted === true
    ? {
        ...role,
        salary_min: null,
        salary_max: null,
        salary_currency: null,
        salary_period: null,
        salary_range: null,
      }
    : role;
}

/**
 * Pay the employer disclosed: its own pay text, otherwise the stored amounts with their currency and period.
 * Null for an estimate, and for amounts whose currency or period is unknown.
 */
export function publishedPayText(row: {
  salary_is_predicted?: unknown;
  salary_range?: unknown;
  salary_min?: unknown;
  salary_max?: unknown;
  salary_currency?: unknown;
  salary_period?: unknown;
}) {
  if (row.salary_is_predicted === true) return null;
  const text = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  const written = text(row.salary_range);
  if (written) return written;
  const min = text(row.salary_min), max = text(row.salary_max);
  const currency = text(row.salary_currency), period = text(row.salary_period);
  if ((!min && !max) || !currency || !period) return null;
  const range = min && max ? `${min}-${max}` : min ? `≥${min}` : `≤${max}`;
  return `${period} ${range} ${currency}`;
}

const ESTIMATE_LABEL = "Model-estimated base salary: ";

/** The stored estimate (estimatedBaseSalaryText) without its caveats, for a list that states them once. */
export function shortEstimatedBaseSalary(text: string) {
  return text.startsWith(ESTIMATE_LABEL) ? `Est. base ${text.slice(ESTIMATE_LABEL.length).split(";")[0].replace(" per ", "/")}` : text;
}

export function estimatedBaseSalaryText(row: {
  salary_is_predicted?: boolean;
  salary_min?: number | string | null;
  salary_max?: number | string | null;
  salary_currency?: string | null;
  salary_period?: string | null;
}) {
  if (!row.salary_is_predicted || !row.salary_currency || !row.salary_period) return null;
  const amount = (value: unknown) => value != null && Number.isFinite(Number(value)) && Number(value) > 0
    ? Number(value).toLocaleString("en-US") : null;
  const min = amount(row.salary_min), max = amount(row.salary_max);
  if (!min && !max) return null;
  const range = min && max ? `${min}–${max}` : min ? `≥${min}` : `≤${max}`;
  return `${ESTIMATE_LABEL}${row.salary_currency} ${range} per ${row.salary_period}; rough prediction; may be substantially inaccurate; not employer-disclosed; bonus and equity excluded.`;
}
