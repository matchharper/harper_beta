import assert from "node:assert/strict";
import test from "node:test";
import type { OfficialJob } from "@/lib/officialJobs";
import { buildOfficialJobPostingDescriptionHtml } from "./jobPostingHtml.server";
import {
  buildOfficialJobStructuredData,
  OFFICIAL_JOB_CONFIDENTIAL_EMPLOYER,
  serializeStructuredData,
} from "./seo";

const job: OfficialJob = {
  ashbyJobPostingId: null,
  companyLogoUrl: "https://example.com/logo.png",
  companyName: "Hypergrowth $5B Enterprise AI OS company",
  companyWebsiteUrl: null,
  compensation: null,
  displayOrder: 0,
  employmentType: "Full-time",
  id: "00000000-0000-4000-8000-000000000001",
  location: "🇸🇬 Singapore, Singapore",
  publishedAt: "2026-11-20T00:00:00.000Z",
  roleDescriptionMarkdown: "## What You'll Do\n\n- Build agents\n- Ship [fast](https://example.com)",
  roleId: "role-1",
  roleTitle: "Forward Deployed Engineer",
  seniority: null,
  shortDescription: "Embed with enterprise clients.",
  slug: "fde-singapore",
  updatedAt: "2026-11-21T00:00:00.000Z",
  vertical: "B2B AI",
};

function graphTypes(data: ReturnType<typeof buildOfficialJobStructuredData>) {
  return data["@graph"].map((node) => node["@type"]);
}

function hasUndefined(value: unknown): boolean {
  if (value === undefined) return true;
  if (value && typeof value === "object") return Object.values(value).some(hasUndefined);
  return false;
}

test("a posting left out of JobPosting keeps only its breadcrumbs", () => {
  const data = buildOfficialJobStructuredData(job, "en", null);
  assert.deepEqual(graphTypes(data), ["BreadcrumbList"]);
});

test("a marked-up posting names its country, hides an unnamed employer and carries HTML", () => {
  const data = buildOfficialJobStructuredData(job, "en", {
    confidential: true,
    descriptionHtml: "<p>Embed</p>",
    location: { country: "SG", locality: "Singapore" },
  });
  assert.deepEqual(graphTypes(data), ["JobPosting", "BreadcrumbList"]);
  const posting = data["@graph"][0] as Record<string, unknown>;
  assert.deepEqual(posting.hiringOrganization, { "@type": "Organization", name: OFFICIAL_JOB_CONFIDENTIAL_EMPLOYER });
  assert.deepEqual(posting.jobLocation, {
    "@type": "Place",
    address: { "@type": "PostalAddress", addressCountry: "SG", addressLocality: "Singapore" },
  });
  assert.equal(posting.description, "<p>Embed</p>");
  // Google would not show an expiry we do not know, a salary we cannot vouch for, or a one-step apply we do not have.
  assert.equal("validThrough" in posting, false);
  assert.equal("baseSalary" in posting, false);
  assert.equal("directApply" in posting, false);
  // getServerSideProps cannot return undefined.
  assert.equal(hasUndefined(data), false);
});

test("a named employer keeps its name, site and logo; a country alone has no locality", () => {
  const data = buildOfficialJobStructuredData(
    { ...job, companyName: "Blockit", companyWebsiteUrl: "https://www.blockit.com" },
    "en",
    { confidential: false, descriptionHtml: "<p>x</p>", location: { country: "KR", locality: null } }
  );
  const posting = data["@graph"][0] as Record<string, unknown>;
  assert.deepEqual(posting.hiringOrganization, {
    "@type": "Organization",
    logo: "https://example.com/logo.png",
    name: "Blockit",
    sameAs: "https://www.blockit.com",
  });
  assert.deepEqual(posting.jobLocation, { "@type": "Place", address: { "@type": "PostalAddress", addressCountry: "KR" } });
  assert.equal(hasUndefined(data), false);
});

test("the description is HTML with paragraphs and lists, headings in bold and links as text", () => {
  const html = buildOfficialJobPostingDescriptionHtml({
    roleDescriptionMarkdown: job.roleDescriptionMarkdown,
    summary: "Embed with <enterprise> clients.",
  });
  assert.equal(
    html,
    "<p>Embed with &lt;enterprise&gt; clients.</p><p><strong>What You&#x27;ll Do</strong></p>\n<ul>\n<li>Build agents</li>\n<li>Ship fast</li>\n</ul>"
  );
  assert.equal(buildOfficialJobPostingDescriptionHtml({ roleDescriptionMarkdown: "", summary: "Only" }), "<p>Only</p>");
});

test("serialized structured data cannot close the script tag it sits in", () => {
  const text = serializeStructuredData({ description: "<p>a</p></script><script>alert(1)</script>" });
  assert.equal(text.includes("<"), false);
  assert.deepEqual(JSON.parse(text), { description: "<p>a</p></script><script>alert(1)</script>" });
});
