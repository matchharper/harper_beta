/** The PC aside card's wrapper; Talk to Harper scrolls here where it is on screen (lg). */
export const OFFICIAL_JOBS_ONESCREEN_ANCHOR_ID = "harper-onescreen";

/** Sent on window when Talk to Harper scrolls to the PC card: the card opens its sign-up box. */
export const OFFICIAL_JOBS_ONESCREEN_OPEN_EVENT = "harper:onescreen-open-join";

export type OfficialJobsOneScreenHrefs = {
  /** ?onescreen=1: the one screen's page, on the sign-up and introduction form. */
  join: string;
  /** ?onescreen=1&mode=similar: the one screen's page, on the similar-postings form. */
  similar: string;
  /** The posting itself, without the one screen's params. */
  posting: string;
};

/** Screens from this width show the posting with its card beside it (the PC card's `lg:block`, Tailwind lg). */
export const OFFICIAL_JOBS_ONESCREEN_CARD_MEDIA = "(min-width: 1024px)";

/**
 * ?onescreen=1 is the phone's full-screen card: the posting's button opens it below lg, and the in-app browser's
 * Safari hop lands there. A wide screen that opens such a link (an unfinished sign-up sent back to finish it, the
 * sign-up mail's "가입 이어 하기": signupDestination's postingCardDestination) goes to the posting itself, where the PC
 * card sits beside it with its sign-up box open (12/10). Null: stay.
 */
export function officialJobsOneScreenWideHref(args: {
  onescreenPage: boolean;
  wide: boolean;
  postingHref: string;
}) {
  return args.onescreenPage && args.wide ? args.postingHref : null;
}

/**
 * Where "진행 상황 보기" goes for a member who already applied to a 1:1 posting's Role, from the card and from the
 * posting page's buttons alike: their saved opportunities, opened on that Role when it is known.
 */
export function buildOfficialJobsOneScreenProgressHref(roleId: string | null) {
  const params = new URLSearchParams({ historyTab: "saved" });
  if (roleId) params.set("id", roleId);
  return `/career/history?${params.toString()}`;
}

/**
 * The one screen's URLs for this posting. The rest of the current query (utm,
 * gtm, referral) is kept, so events and sign-up attribution still see it.
 */
export function buildOfficialJobsOneScreenHrefs(
  jobPath: string,
  asPath: string
): OfficialJobsOneScreenHrefs {
  const search = asPath.split("#")[0]?.split("?")[1] ?? "";
  const build = (set: Record<string, string>) => {
    const params = new URLSearchParams(search);
    params.delete("onescreen");
    params.delete("mode");
    for (const [key, value] of Object.entries(set)) params.set(key, value);
    const query = params.toString();
    return query ? `${jobPath}?${query}` : jobPath;
  };
  return {
    join: build({ onescreen: "1" }),
    similar: build({ onescreen: "1", mode: "similar" }),
    posting: build({}),
  };
}
