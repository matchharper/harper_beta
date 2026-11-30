import { z } from "zod";

const employerRefKinds = ["role", "posting", "opportunity"] as const;
const targetRefKinds = [
  "company",
  "company_workspace",
  ...employerRefKinds,
] as const;
const nonempty = z.string().trim().min(1);
export const officialCompanySchema = z
  .object({
    name: nonempty,
    officialWebsite: z.string().url().optional(),
    linkedinUrl: z.string().url().optional(),
    linkedinCompanyId: z.string().regex(/^\d+$/).optional(),
  })
  .strict();
export const publicCompanyTargetSchema = z.union([
  z
    .object({
      kind: z.enum(targetRefKinds),
      id: nonempty,
      revision: nonempty.optional(),
    })
    .strict(),
  officialCompanySchema,
]);
export type PublicCompanyTarget = z.infer<typeof publicCompanyTargetSchema>;

export const officialCompanyInput = {
  type: "object",
  properties: {
    name: { type: "string" },
    officialWebsite: { type: "string" },
    linkedinUrl: { type: "string" },
    linkedinCompanyId: { type: "string" },
  },
  required: ["name"],
  additionalProperties: false,
};

export const publicCompanyTargetInput = {
  description:
    "Use a company, workspace or public employer ref you already have, or the company's public name. Add its official website or LinkedIn company identity when another company shares the name.",
  anyOf: [
    {
      type: "object",
      properties: {
        kind: { type: "string", enum: targetRefKinds },
        id: { type: "string" },
        revision: { type: "string" },
      },
      required: ["kind", "id"],
      additionalProperties: false,
    },
    officialCompanyInput,
  ],
};

const UUID_TEXT = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const WRITTEN_REF = new RegExp(`^(${targetRefKinds.join("|")})\\s*:\\s*(${UUID_TEXT})(?:\\s+revision\\s+\\S+|@\\S+)?$`, "i");

/**
 * A ref written the way Harper's receipts print it ("company_workspace:<id>", "role:<id> revision 3").
 * The model copies those back as a company; read as a name, the write made a new company called
 * "company_workspace:<id>" and saved the research there, out of every other reader's sight (2026-11-26).
 */
export function writtenTargetRef(value: string): { kind: (typeof targetRefKinds)[number]; id: string } | null {
  const match = WRITTEN_REF.exec(value.trim());
  return match ? { kind: match[1].toLowerCase() as (typeof targetRefKinds)[number], id: match[2].toLowerCase() } : null;
}

/** A name target that is really a written ref becomes that ref; a real name stays as it is. */
export function readWrittenRefTarget(target: PublicCompanyTarget): PublicCompanyTarget {
  if ("kind" in target) return target;
  return writtenTargetRef(target.name) ?? target;
}

export const isEmployerTarget = (target: PublicCompanyTarget) =>
  "kind" in target &&
  (target.kind === "role" ||
    target.kind === "posting" ||
    target.kind === "opportunity");
