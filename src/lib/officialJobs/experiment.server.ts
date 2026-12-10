import { randomInt } from "node:crypto";
import type { GetServerSidePropsContext } from "next";
import {
  OFFICIAL_JOBS_LAYOUT_COOKIE,
  parseOfficialJobsLayoutVariant,
  type OfficialJobsLayoutVariant,
} from "./experiment";

type ExperimentContext = Pick<
  GetServerSidePropsContext,
  "req" | "res" | "query"
>;

/** A browser's arm of a two-arm job-page experiment, kept in a cookie for a year. */
function assignTwoArmCookie({
  context: { req, res, query },
  cookie,
  previewParam,
}: {
  context: ExperimentContext;
  cookie: string;
  previewParam: string;
}): "A" | "B" {
  // Local previews persist across navigation; production ignores overrides.
  const preview =
    process.env.NODE_ENV !== "production"
      ? parseOfficialJobsLayoutVariant(query[previewParam])
      : null;
  const existing = parseOfficialJobsLayoutVariant(req.cookies[cookie]);
  const variant = preview ?? existing ?? (randomInt(2) === 0 ? "A" : "B");
  res.setHeader("Cache-Control", "private, no-store");
  if (variant !== existing) {
    const prior = res.getHeader("Set-Cookie");
    const cookies = prior
      ? Array.isArray(prior)
        ? prior.map(String)
        : [String(prior)]
      : [];
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    res.setHeader("Set-Cookie", [
      ...cookies,
      `${cookie}=${variant}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`,
    ]);
  }
  return variant;
}

export function assignOfficialJobsLayoutVariant(
  context: ExperimentContext
): OfficialJobsLayoutVariant {
  return assignTwoArmCookie({
    context,
    cookie: OFFICIAL_JOBS_LAYOUT_COOKIE,
    previewParam: "jobs_layout",
  });
}
