import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { TALENT_LINK_HOST, talentLinkHostRedirects, talentLinkHostRewrites } from "../../../../scripts/talentLinkHost.mjs";
import { GTM_HARPER_ORIGIN } from "../shared";
import { TALENT_LINK_ORIGIN, agentMailLinkUrls, mailLinkOriginFor } from "./linkHost";

const MAIL = "8b2f6c1e-0d3a-4c55-9a1e-2f7d3b9c4e10";
const TOKEN = "0123456789abcdef0123456789abcdef";

test("a talentharper.com mailbox's mail links to jobs.talentharper.com; matchharper.com keeps its links", () => {
  assert.deepEqual(agentMailLinkUrls({ mailId: MAIL, token: TOKEN, fromEmail: "Ashley@TalentHarper.com" }), {
    harperUrl: `${TALENT_LINK_ORIGIN}/i/${MAIL}`,
    unsubscribeUrl: `${TALENT_LINK_ORIGIN}/u/${MAIL}/${TOKEN}`,
  });
  assert.deepEqual(agentMailLinkUrls({ mailId: MAIL, token: TOKEN, fromEmail: "ashley@matchharper.com" }), {
    harperUrl: `${GTM_HARPER_ORIGIN}/jobs/invite/${MAIL}`,
    unsubscribeUrl: `${GTM_HARPER_ORIGIN}/api/email/gtm-unsubscribe?m=${MAIL}&t=${TOKEN}`,
  });
  // Links on a local server (GTM_MAIL_LINK_ORIGIN) stay local whatever the mailbox: the link host is not there.
  assert.equal(mailLinkOriginFor("ashley@talentharper.com", "http://127.0.0.1:3000"), null);
  assert.equal(agentMailLinkUrls({ mailId: MAIL, token: TOKEN, fromEmail: "ashley@talentharper.com", origin: "http://127.0.0.1:3000" }).harperUrl,
    `http://127.0.0.1:3000/jobs/invite/${MAIL}`);
  assert.equal(mailLinkOriginFor(null), null);
});

type Rule = { source: string; destination: string; has?: Array<{ type: string; value: string }> };
const { pathToRegexp, compile } = createRequire(import.meta.url)("next/dist/compiled/path-to-regexp") as {
  pathToRegexp: (path: string, keys?: Array<{ name: string | number }>) => RegExp;
  compile: (path: string) => (params: Record<string, string>) => string;
};

/** Where a request to the link host goes: the first redirect that matches, else a rewrite, else the app itself. */
function route(path: string): { redirect?: string; rewrite?: string } {
  const apply = (rules: Rule[]) => {
    for (const rule of rules) {
      assert.deepEqual(rule.has, [{ type: "host", value: TALENT_LINK_HOST }]);
      const keys: Array<{ name: string | number }> = [];
      const found = pathToRegexp(rule.source, keys).exec(path);
      if (!found) continue;
      const params = Object.fromEntries(keys.map((key, index) => [String(key.name), found[index + 1] ?? ""]));
      const [base, query] = rule.destination.split("?");
      const target = base.startsWith("http") ? base.replace(/:(\w+)/g, (_all, name: string) => params[name] ?? "") : compile(base)(params);
      return query ? `${target}?${query.replace(/:(\w+)/g, (_all, name: string) => params[name] ?? "")}` : target;
    }
    return null;
  };
  const redirect = apply(talentLinkHostRedirects() as Rule[]);
  if (redirect) return { redirect };
  const rewrite = apply(talentLinkHostRewrites() as Rule[]);
  return rewrite ? { rewrite } : {};
}

test("the link host: /i goes to the mail's page, /u to the opt-out endpoint, the rest to matchharper.com", () => {
  assert.deepEqual(route(`/i/${MAIL}`), { redirect: `https://matchharper.com/jobs/invite/${MAIL}` });
  assert.deepEqual(route(`/u/${MAIL}/${TOKEN}`), { rewrite: `/api/email/gtm-unsubscribe?m=${MAIL}&t=${TOKEN}` });
  assert.deepEqual(route("/"), { redirect: "https://matchharper.com/" });
  assert.deepEqual(route("/jobs/abc"), { redirect: "https://matchharper.com/" });
  assert.deepEqual(route("/career"), { redirect: "https://matchharper.com/" });
  // The opt-out is served, not redirected (Gmail's one-click POST does not follow redirects).
  assert.equal(route(`/u/${MAIL}/${TOKEN}`).redirect, undefined);
  // Every redirect is temporary (a later change of host must not stick in browsers).
  assert.ok((talentLinkHostRedirects() as Array<{ permanent: boolean }>).every((rule) => rule.permanent === false));
});
