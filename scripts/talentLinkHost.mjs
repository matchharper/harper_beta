// #5 link host (G, Shaun 12/14): what next.config serves on jobs.talentharper.com, the link host of mails sent from a
// talentharper.com mailbox (src/lib/gtmPlays/agent/linkHost.ts builds the links). The domain is attached to the Vercel
// project (Production). Plain data, so the tests read the same rules next.config uses.
//
// - /i/<mail id>            → the mail's page on matchharper.com (/jobs/invite/<mail id>, query kept), which records
//                             the visit as before.
// - /u/<mail id>/<token>    → served by the opt-out endpoint (/api/email/gtm-unsubscribe): a rewrite, not a redirect,
//                             so Gmail's one-click POST (List-Unsubscribe-Post) reaches it as it is.
// - anything else           → https://matchharper.com/.

export const TALENT_LINK_HOST = "jobs.talentharper.com";
const onHost = [{ type: "host", value: TALENT_LINK_HOST }];

export function talentLinkHostRedirects() {
  return [
    { source: "/i/:mailId", has: onHost, destination: "https://matchharper.com/jobs/invite/:mailId", permanent: false },
    { source: "/", has: onHost, destination: "https://matchharper.com/", permanent: false },
    // Every other path, except the page link (above) and the opt-out (a rewrite below).
    { source: "/:path((?!i/|u/).*)", has: onHost, destination: "https://matchharper.com/", permanent: false },
  ];
}

export function talentLinkHostRewrites() {
  return [
    { source: "/u/:mailId/:token", has: onHost, destination: "/api/email/gtm-unsubscribe?m=:mailId&t=:token" },
  ];
}
