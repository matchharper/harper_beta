/**
 * A role ID as tool results print it (role:<id>) or as the ID alone. Code stores and compares the ID alone: the
 * tools' role inputs, a form's postings and the approvals checked against them (harper_incidents#170).
 */
export const roleRef = (value: string) => value.trim().replace(/^role:(?=[\da-f]{8}-)/i, "");
