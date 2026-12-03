/**
 * Application forms that applicant tracking systems publish without sign-in. open_url reads them so the
 * questions, choices, required marks and consent text are known without filling the form in a browser.
 * Ashby, Greenhouse and Workable expose the form as JSON; Rippling, Breezy and Greeting put it in the page's
 * server data; Lever, JazzHR, Teamtailor and Recruitee render it as HTML; Ninehire serves it from the site's own
 * endpoint. Anything else returns null and open_url reads the page as before. SmartRecruiters (bot challenge),
 * Personio (custom question labels load on click), RoundHR (fields are codes), Toss (its own form over Greenhouse
 * data) and Workday (sign-in first) were checked on 2026-12-01 and are left to the browser.
 */
import TurndownService from "turndown";
import { JSDOM } from "jsdom";
import { withProviderUsage } from "@/lib/career/resources/providerUsage";

const TIMEOUT_MS = 8_000;
const MAX_PAGE_CHARACTERS = 3_000_000;
const USER_AGENT = "Mozilla/5.0 (compatible; HarperJobPostingReader/1.0)";

export type ApplicationFormProvider = "Ashby" | "Greenhouse" | "Lever" | "Greeting" | "Ninehire" | "Workable" | "Rippling"
  | "Breezy" | "JazzHR" | "Teamtailor" | "Recruitee";
export type PublicApplicationPage = {
  provider: ApplicationFormProvider;
  title: string;
  /** Posting facts and the form, as model-facing markdown. The form comes before the description so a capped read keeps it. */
  markdown: string;
  /** The "## Application form" part alone, for a reader that already has the posting. */
  form: string;
  resolvedUrl: string;
};

type Field = { label: string; required?: boolean | null; kind?: string; options?: string[]; note?: string; conditional?: boolean; maxLength?: number | null };
type Section = { title?: string; note?: string; fields: Field[] };

const turndown = new TurndownService({ bulletListMarker: "-", headingStyle: "atx" });
turndown.remove(["script", "style"]);
const markdownOf = (html: unknown) => (typeof html === "string" && html.trim() ? turndown.turndown(html).trim() : "");
const plain = (html: unknown) => markdownOf(html).replace(/\s+/g, " ").trim();
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const day = (value: unknown) => str(value)?.slice(0, 10) ?? null;

function decodeEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code[0] === "#") return String.fromCodePoint(code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
    return ({ lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'", nbsp: " " } as Record<string, string>)[code.toLowerCase()] ?? entity;
  });
}

type Fetcher = typeof fetch;
async function fetchResponse(fetcher: Fetcher, url: string, init: RequestInit = {}) {
  return withProviderUsage("public_job_page", "GET", () => fetcher(url, {
    ...init, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "User-Agent": USER_AGENT, ...(init.headers as Record<string, string> | undefined) },
  }));
}
async function fetchJson(fetcher: Fetcher, url: string, init: RequestInit = {}) {
  const response = await fetchResponse(fetcher, url, { ...init, headers: { Accept: "application/json", ...(init.headers as Record<string, string> | undefined) } });
  if (!response.ok) return null;
  try { return await response.json() as any; } catch { return null; }
}
async function fetchHtml(fetcher: Fetcher, url: string) {
  const response = await fetchResponse(fetcher, url, { headers: { Accept: "text/html" } });
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("text/html")) return null;
  const html = await response.text();
  return html.length > MAX_PAGE_CHARACTERS ? null : { html, url: response.url || url };
}

function formatField(field: Field) {
  const facts = [
    field.required === true ? "required" : field.required === false ? "optional" : null,
    field.kind,
    field.options?.length ? `options: ${field.options.join(" | ")}` : null,
    field.maxLength ? `up to ${field.maxLength} characters` : null,
    field.conditional ? "shown only after related answers" : null,
  ].filter(Boolean);
  const note = field.note && field.note !== field.label ? `\n  ${field.note.replace(/\n+/g, "\n  ")}` : "";
  return `- ${field.label}${facts.length ? ` (${facts.join("; ")})` : ""}${note}`;
}

const RENDERED_PAGE = new Set<ApplicationFormProvider>(["Lever", "JazzHR", "Teamtailor", "Recruitee"]);

function page(provider: ApplicationFormProvider, args: {
  title: string; resolvedUrl: string; facts?: (string | null)[]; sections: Section[]; description?: string;
}): PublicApplicationPage | null {
  const sections = args.sections.filter(section => section.fields.length || section.note);
  if (!sections.some(section => section.fields.length)) return null;
  const form = [
    // Where it came from decides whether this is the whole form: a hiring system's own form definition lists every
    // field the form can show, while a rendered page shows the fields present before any answer.
    `## Application form\n${RENDERED_PAGE.has(provider)
      ? `Read without a browser from the form ${provider}'s page renders before any answer.`
      : `Read without a browser from ${provider}'s own definition of this form: these are all its fields, including those shown only after earlier answers, and opening it in a browser shows no more.`}`,
    ...sections.map(section => [section.title ? `### ${section.title}` : "", section.note ?? "", ...section.fields.map(formatField)].filter(Boolean).join("\n")),
  ].join("\n\n");
  const markdown = [
    `# ${args.title}`,
    ...(args.facts ?? []).filter(Boolean),
    form,
    args.description ? `## Job description\n${args.description}` : "",
  ].filter(Boolean).join("\n\n");
  return { provider, title: args.title, markdown, form, resolvedUrl: args.resolvedUrl };
}

// ---- Ashby: the public GraphQL query its own application page sends.
const ASHBY_QUERY = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
  jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
    title locationName workplaceType employmentType descriptionHtml isListed applicationDeadline
    applicationForm { ...Form } surveyForms { ...Form }
  }
}
fragment Form on FormRender { sections { title descriptionHtml isHidden fieldEntries { ... on FormFieldEntry { field isRequired descriptionHtml isHidden } } } }`;
const ASHBY_KINDS: Record<string, string> = {
  String: "text", LongText: "long text", Email: "email", Phone: "phone", File: "file", Boolean: "yes/no",
  ValueSelect: "choose one", MultiValueSelect: "choose any", Location: "location", Date: "date", Number: "number", Score: "rating",
};
function ashbySections(form: any, title?: string): Section[] {
  return list(form?.sections).map((section, index) => ({
    title: str(section.title) ?? (index === 0 ? title : undefined),
    note: plain(section.descriptionHtml) || undefined,
    fields: list(section.fieldEntries).filter(entry => entry?.field).map(entry => ({
      label: str(entry.field.title) ?? str(entry.field.path) ?? "Untitled field",
      required: Boolean(entry.isRequired),
      kind: ASHBY_KINDS[entry.field.type] ?? str(entry.field.type)?.toLowerCase(),
      options: list(entry.field.selectableValues).map(value => str(value?.label)).filter((label): label is string => Boolean(label)),
      note: plain(entry.descriptionHtml) || undefined,
      conditional: Boolean(entry.isHidden || section.isHidden),
    })),
  }));
}
async function readAshby(url: URL, fetcher: Fetcher): Promise<PublicApplicationPage | null> {
  const [org, id] = url.pathname.split("/").filter(Boolean);
  if (!org || !id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const body = await fetchJson(fetcher, "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ operationName: "ApiJobPosting", query: ASHBY_QUERY, variables: { organizationHostedJobsPageName: decodeURIComponent(org), jobPostingId: id } }),
  });
  const job = body?.data?.jobPosting;
  if (!str(job?.title)) return null;
  return page("Ashby", {
    title: job.title, resolvedUrl: `https://jobs.ashbyhq.com/${org}/${id}/application`,
    facts: [
      str(job.locationName) && `Location: ${[job.locationName, job.workplaceType, job.employmentType].map(str).filter(Boolean).join(" · ")}`,
      job.isListed === false ? "Listed on the job board: no" : null,
      day(job.applicationDeadline) && `Application deadline: ${day(job.applicationDeadline)}`,
    ],
    sections: [
      ...ashbySections(job.applicationForm),
      ...list(job.surveyForms).flatMap(form => ashbySections(form, "Survey")),
    ],
    description: markdownOf(job.descriptionHtml),
  });
}

// ---- Greenhouse: the job board API with questions=true.
const GREENHOUSE_KINDS: Record<string, string> = {
  input_text: "text", textarea: "long text", input_file: "file", multi_value_single_select: "choose one", multi_value_multi_select: "choose any",
};
/** A question whose every input is hidden is filled by the page itself (the coordinates of the chosen Location), not asked. */
const greenhouseFields = (questions: unknown) => list(questions)
  .filter((question: any) => { const fields = list(question?.fields); return !fields.length || fields.some(field => field?.type !== "input_hidden"); })
  .map(greenhouseField);
function greenhouseField(question: any): Field {
  const fields = list(question.fields).filter(field => field?.type !== "input_hidden");
  const kinds = [...new Set(fields.map(field => GREENHOUSE_KINDS[field.type] ?? String(field.type ?? "")).filter(Boolean))];
  return {
    label: str(question.label) ?? "Untitled question", required: Boolean(question.required),
    kind: kinds.join(" or ") || undefined,
    options: fields.flatMap(field => list(field.values).map(value => str(value?.label))).filter((label): label is string => Boolean(label)),
    note: plain(decodeEntities(String(question.description ?? ""))) || undefined,
  };
}
const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");
/** A company's own careers site that embeds Greenhouse (…?gh_jid=123): its board is usually named after the site. */
function greenhouseBoardsOfSite(url: URL) {
  const labels = bareHost(url.hostname).split(".").slice(0, -1).filter(label => !["careers", "career", "jobs", "job", "co"].includes(label));
  return labels.slice(0, 2);
}
async function readGreenhouse(url: URL, fetcher: Fetcher): Promise<PublicApplicationPage | null> {
  const region = /^(?:job-)?boards\.([a-z]+)\.greenhouse\.io$/.exec(url.hostname)?.[1];
  const hosted = url.hostname.endsWith("greenhouse.io");
  const segments = url.pathname.split("/").filter(Boolean);
  const jobIndex = segments.indexOf("jobs");
  const id = hosted ? (jobIndex === 1 ? segments[2] : url.searchParams.get("token")) : url.searchParams.get("gh_jid");
  const tokens = hosted ? [jobIndex === 1 ? segments[0] : url.searchParams.get("for")].filter((token): token is string => Boolean(token))
    : greenhouseBoardsOfSite(url);
  if (!tokens.length || !id || !/^\d+$/.test(id)) return null;
  let job: any = null, token = "";
  for (const candidate of tokens) {
    // One board API serves every region (boards-api.eu does not exist).
    const found = await fetchJson(fetcher, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(candidate)}/jobs/${id}?questions=true`);
    // On a company's own site, the board is the right one only when Greenhouse lists this job at that same site.
    let site = "";
    try { site = bareHost(new URL(String(found?.absolute_url)).hostname); } catch { site = ""; }
    if (str(found?.title) && (hosted || site === bareHost(url.hostname))) { job = found; token = candidate; break; }
  }
  if (!job) return null;
  const demographic = job.demographic_questions;
  return page("Greenhouse", {
    title: job.title, resolvedUrl: hosted ? `https://job-boards${region ? `.${region}` : ""}.greenhouse.io/${token}/jobs/${id}` : url.toString(),
    facts: [str(job.company_name) && `Company: ${job.company_name}`, str(job.location?.name) && `Location: ${job.location.name}`],
    sections: [
      { fields: greenhouseFields([...list(job.questions), ...list(job.location_questions)]) },
      ...list(job.compliance).map(group => ({
        title: `Voluntary ${String(group.type ?? "compliance").toUpperCase()} questions`,
        note: plain(decodeEntities(String(group.description ?? ""))) || undefined, fields: greenhouseFields(group.questions),
      })),
      ...(demographic ? [{
        title: str(demographic.header) ?? "Demographic questions", note: plain(decodeEntities(String(demographic.description ?? ""))) || undefined,
        fields: list(demographic.questions).map(question => ({
          label: str(question.label) ?? "Untitled question", required: Boolean(question.required),
          kind: question.type === "multi_value_multi_select" ? "choose any" : "choose one",
          options: list(question.answer_options).map(option => str(option?.label)).filter((label): label is string => Boolean(label)),
        })),
      }] : []),
      ...list(job.data_compliance).filter(rule => rule?.requires_consent || rule?.requires_processing_consent || rule?.requires_retention_consent).map(rule => ({
        title: `${String(rule.type ?? "Data").toUpperCase()} consent`,
        note: [rule.requires_processing_consent && "The form asks for consent to process the application data.",
          rule.requires_retention_consent && `The form asks for consent to keep the data${rule.retention_period ? ` for ${rule.retention_period} days` : ""}.`,
          rule.requires_consent && !rule.requires_processing_consent && !rule.requires_retention_consent && "The form asks for data consent."].filter(Boolean).join(" "),
        fields: [],
      })),
    ],
    description: markdownOf(decodeEntities(String(job.content ?? ""))),
  });
}

// ---- Lever: the server-rendered apply page, and the postings API for the description.
async function readLever(url: URL, fetcher: Fetcher): Promise<PublicApplicationPage | null> {
  const [company, id] = url.pathname.split("/").filter(Boolean);
  if (!company || !id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const eu = url.hostname === "jobs.eu.lever.co";
  const [fetched, posting] = await Promise.all([
    fetchHtml(fetcher, `https://${url.hostname}/${company}/${id}/apply`),
    fetchJson(fetcher, `https://api${eu ? ".eu" : ""}.lever.co/v0/postings/${encodeURIComponent(company)}/${id}`).catch(() => null),
  ]);
  if (!fetched) return null;
  const doc = new JSDOM(fetched.html).window.document;
  const form = doc.querySelector("form#application-form") ?? doc.querySelector("form");
  if (!form) return null;
  const text = (node: Element | null | undefined) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
  const sections: Section[] = [{ fields: [] }];
  form.querySelectorAll("h4, li.application-question, .application-additional").forEach(node => {
    if (node.tagName === "H4") { sections.push({ title: text(node), fields: [] }); return; }
    const labelNode = node.querySelector(".application-label .text") ?? node.querySelector(".application-label") ?? node.querySelector("label");
    const label = text(labelNode).replace(/✱/g, "").trim();
    if (!label) return;
    const fieldNode = node.querySelector(".application-field") ?? node;
    const select = fieldNode.querySelector("select");
    const choices = [...fieldNode.querySelectorAll("input[type=radio], input[type=checkbox]")];
    const kind = fieldNode.querySelector("input[type=file]") ? "file" : select ? "choose one"
      : choices.length ? (choices[0].getAttribute("type") === "radio" ? "choose one" : choices.length > 1 ? "choose any" : "checkbox")
      : fieldNode.querySelector("textarea") ? "long text" : "text";
    const options = select
      ? [...select.querySelectorAll("option")].filter(option => option.getAttribute("value")).map(option => text(option))
      : choices.length > 1 ? choices.map(input => text(input.closest("label")) || input.getAttribute("value") || "").filter(Boolean) : [];
    const description = text(node.querySelector(".application-label .description"));
    sections.at(-1)!.fields.push({
      label, required: Boolean(node.querySelector(".required")) || text(labelNode).includes("✱"), kind, options,
      note: description || (choices.length === 1 ? text(choices[0].closest("label")) : "") || undefined,
    });
  });
  const title = str(posting?.text) ?? text(doc.querySelector(".posting-header h2")) ?? "";
  if (!title) return null;
  const description = posting ? [markdownOf(posting.description),
    ...list(posting.lists).map(item => `### ${item.text}\n${markdownOf(`<ul>${item.content}</ul>`)}`),
    markdownOf(posting.additional)].filter(Boolean).join("\n\n") : "";
  const categories = posting?.categories ?? {};
  return page("Lever", {
    title, resolvedUrl: `https://${url.hostname}/${company}/${id}/apply`,
    facts: [[categories.location, categories.commitment, categories.team].map(str).filter(Boolean).join(" · ") || null],
    sections, description,
  });
}

// ---- Greeting: the React Server Components payload of the server-rendered apply page.
function rscPayload(html: string) {
  return [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map(match => {
    try { return JSON.parse(`"${match[1]}"`) as string; } catch { return ""; }
  }).join("");
}
function rscObject(payload: string, start: number) {
  // A JSON object starting at `start`; the payload continues after it, so parse the balanced part only.
  let depth = 0, inString = false;
  for (let index = start; index < payload.length; index++) {
    const char = payload[index];
    if (inString) { if (char === "\\") index++; else if (char === "\"") inString = false; continue; }
    if (char === "\"") inString = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) {
      try { return JSON.parse(payload.slice(start, index + 1)); } catch { return null; }
    }
  }
  return null;
}
function rscText(payload: string, reference: unknown) {
  // "$3d" points at a text row "3d:T<hex byte length>,<text>". Text rows are length-delimited, so one can
  // follow the previous text with no line break.
  const id = typeof reference === "string" && /^\$[0-9a-f]+$/.test(reference) ? reference.slice(1) : null;
  if (!id) return typeof reference === "string" ? reference : "";
  const row = new RegExp(`(?:^|\\n|>|[^0-9a-f])${id}:T([0-9a-f]+),`).exec(payload);
  if (!row) return "";
  const bytes = Buffer.from(payload.slice(row.index + row[0].length), "utf8");
  return bytes.subarray(0, parseInt(row[1], 16)).toString("utf8");
}
async function readGreeting(url: URL, fetcher: Fetcher): Promise<PublicApplicationPage | null> {
  const match = /^\/(?:([a-z]{2})\/)?o\/(\d+)/.exec(url.pathname);
  if (!match) return null;
  const language = match[1] ?? "ko";
  const fetched = await fetchHtml(fetcher, `${url.origin}/${language}/o/${match[2]}/apply`);
  if (!fetched) return null;
  const payload = rscPayload(fetched.html);
  const localized = (value: any) => str(language === "en" ? value?.en ?? value?.ko : value?.ko ?? value?.en);
  const categories = new Map<unknown, any>();
  for (const found of payload.matchAll(/"categoryType"/g)) {
    const category = rscObject(payload, payload.lastIndexOf("{", found.index));
    const key = category?.id ?? category?.categoryType;
    if (category?.categoryType && Array.isArray(category.components) && !categories.has(key)) categories.set(key, category);
  }
  const sections: Section[] = [...categories.values()].filter(category => category.isActive && category.categoryType !== "TERMS").map(category => ({
    title: localized(category.title) ?? undefined,
    fields: list(category.components).filter(component => component.isActive).map(component => {
      const attributes = list(component.attributes).filter(attribute => attribute.isActive !== false);
      const single = attributes.length === 1 ? attributes[0] : null;
      const parts = attributes.length > 1
        ? `Fields: ${attributes.map(attribute => `${localized(attribute.title)} (${attribute.isRequired ? "required" : "optional"})`).join(", ")}` : "";
      return {
        label: localized(component.title) ?? String(component.componentType),
        required: Boolean(component.isRequired),
        kind: component.multipleType === "MULTIPLE" ? "can add several entries" : undefined,
        options: list(single?.optionList).map(option => localized(option?.name)).filter((name): name is string => Boolean(name))
          .concat(single?.isCustomInput ? ["(own answer)"] : []),
        maxLength: single?.maximumLength ?? null,
        note: [localized(component.guideLine), parts].filter(Boolean).join("\n") || undefined,
      };
    }),
  }));
  const termsAt = payload.indexOf("\"terms\":{");
  const terms = termsAt >= 0 ? rscObject(payload, termsAt + 8) : null;
  const termEntries = terms ? [...Object.values(terms).filter(term => term && !Array.isArray(term)), ...list(terms.customTerms)] : [];
  sections.push({
    title: "Consents",
    fields: termEntries.map((term: any) => {
      const locale = language === "en" ? term.locales?.en ?? term.locales?.ko : term.locales?.ko ?? term.locales?.en;
      return { label: str(locale?.title) ?? "Consent", required: Boolean(term.isRequired), kind: "checkbox", note: plain(rscText(payload, locale?.content)) || undefined };
    }).filter(field => field.label),
  });
  const infoAt = payload.indexOf("\"openingsInfo\":{");
  const info = infoAt >= 0 ? rscObject(payload, infoAt + 15) : null;
  const title = str(info?.title) ?? str(/<title>([^<]+)<\/title>/.exec(fetched.html)?.[1]);
  if (!title) return null;
  return page("Greeting", {
    title, resolvedUrl: `${url.origin}/${language}/o/${match[2]}/apply`,
    facts: [str(info?.status) && `Status: ${info.status}`, day(info?.dueDate) && `Application deadline: ${day(info.dueDate)}`],
    sections, description: markdownOf(rscText(payload, info?.detail)),
  });
}

// ---- Ninehire: the page's recruitment ID, then the site's own application-form endpoint.
const NINEHIRE_KINDS: Record<string, string> = {
  short_answer: "text", long_answer: "long text", phone_number: "phone", email: "email", dropdown: "choose one",
  multiple_choice: "choose one", checkbox: "choose any", document_upload: "file", url: "URL", date: "date",
};
async function readNinehire(url: URL, fetcher: Fetcher): Promise<PublicApplicationPage | null> {
  const key = /^\/job_posting\/([A-Za-z0-9]+)/.exec(url.pathname)?.[1];
  if (!key) return null;
  const fetched = await fetchHtml(fetcher, `${url.origin}/job_posting/${key}`);
  const data = fetched && /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(fetched.html)?.[1];
  let props: any = null;
  try { props = data ? JSON.parse(data)?.props?.pageProps : null; } catch { props = null; }
  const recruitment = props?.recruitment;
  if (!str(recruitment?.recruitmentId)) return null;
  const form = await fetchJson(fetcher, `${url.origin}/_backend/recruiting/recruitments/${recruitment.recruitmentId}/applications/application-forms/apply`);
  if (!Array.isArray(form?.questions)) return null;
  const company = str(recruitment.companyName) ?? "";
  const named = (html: unknown) => plain(String(html ?? "").replace(/\{회사명\}/g, company));
  return page("Ninehire", {
    title: str(recruitment.externalTitle) ?? str(recruitment.title) ?? key, resolvedUrl: `${url.origin}/job_posting/${key}/apply`,
    facts: [company && `Company: ${company}`, str(recruitment.status) && `Status: ${recruitment.status}`,
      day(recruitment.endAt) && `Application deadline: ${day(recruitment.endAt)}`,
      recruitment.applicantLoginEnabled ? `Applicant sign-in: enabled${str(recruitment.applicantLoginType) ? ` (${recruitment.applicantLoginType})` : ""}` : null],
    sections: [
      { fields: form.questions.map((question: any) => ({
        label: str(question.title) ?? "Untitled question", required: Boolean(question.required),
        kind: NINEHIRE_KINDS[question.type] ?? String(question.type ?? "").replace(/_/g, " "),
        options: list(question.options).map(option => str(option?.content)).filter((label): label is string => Boolean(label)),
        maxLength: question.maxLength ?? null, note: plain(question.description) || undefined,
      })) },
      { title: "Consents", note: "The form data does not mark these as required or optional.",
        fields: [...Object.values(form.agreements ?? {}).filter(agreement => agreement && !Array.isArray(agreement)), ...list(form.agreements?.additionalAgreements)]
          .filter((agreement: any) => agreement.isOn !== false && str(agreement.title))
          .map((agreement: any) => ({ label: agreement.title, kind: "checkbox", note: named(agreement.content) || undefined })) },
    ],
    description: markdownOf(String(props?.jobPosting?.content ?? "")),
  });
}

// ---- JSON-LD JobPosting: the posting text for readers whose form data carries no description.
function jsonLdPosting(html: string) {
  for (const match of html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const values = [JSON.parse(match[1].trim())].flat().flatMap((value: any) => [value, ...list(value?.["@graph"])]);
      const posting = values.find((value: any) => [value?.["@type"]].flat().includes("JobPosting"));
      if (posting) return { title: str(posting.title), company: str(posting.hiringOrganization?.name), description: markdownOf(decodeEntities(String(posting.description ?? ""))) };
    } catch { /* another block may hold it */ }
  }
  return null;
}

// ---- Workable: the form endpoint its apply page calls, and the job endpoint for the description.
const WORKABLE_KINDS: Record<string, string> = { text: "text", paragraph: "long text", email: "email", phone: "phone", file: "file",
  boolean: "yes/no", date: "date", number: "number", group: "can add several entries" };
function workableField(field: any): Field {
  const options = list(field.options).map(option => str(option?.value) ?? str(option?.name)).filter((value): value is string => Boolean(value));
  const parts = list(field.fields);
  return {
    label: str(field.label) ?? String(field.id ?? "Untitled field"), required: Boolean(field.required),
    kind: options.length ? (field.singleOption === false ? "choose any" : "choose one") : WORKABLE_KINDS[field.type] ?? str(field.type) ?? undefined,
    options, maxLength: field.maxLength && field.maxLength < 10_000 ? field.maxLength : null,
    note: [str(field.helper), parts.length ? `Fields: ${parts.map(part => `${part.label} (${part.required ? "required" : "optional"})`).join(", ")}` : null].filter(Boolean).join("\n") || undefined,
  };
}
async function readWorkable(url: URL, fetcher: Fetcher): Promise<PublicApplicationPage | null> {
  const [account, j, code] = url.pathname.split("/").filter(Boolean);
  if (!account || j !== "j" || !code) return null;
  const [form, job] = await Promise.all([
    fetchJson(fetcher, `https://apply.workable.com/api/v1/jobs/${encodeURIComponent(code)}/form`),
    fetchJson(fetcher, `https://apply.workable.com/api/v2/accounts/${encodeURIComponent(account)}/jobs/${encodeURIComponent(code)}`),
  ]);
  if (!Array.isArray(form) || !str(job?.title)) return null;
  return page("Workable", {
    title: job.title, resolvedUrl: `https://apply.workable.com/${account}/j/${code}/apply/`,
    facts: [[job.location?.city, job.location?.country].map(str).filter(Boolean).join(", ") || null, job.remote ? "Remote" : null],
    sections: form.map((section: any) => ({ title: str(section.name) ?? undefined, fields: list(section.fields).map(workableField) })),
    description: [markdownOf(job.description), job.requirements ? `### Requirements\n${markdownOf(job.requirements)}` : "",
      job.benefits ? `### Benefits\n${markdownOf(job.benefits)}` : ""].filter(Boolean).join("\n\n"),
  });
}

// ---- Rippling: the apply page's server data (basic questions, then the posting's own questions).
const RIPPLING_KINDS: Record<string, string> = { SHORT_ANSWER: "text", LONG_ANSWER: "long text", PARAGRAPH: "long text", PHONE_NUMBER: "phone",
  FILE: "file", FILE_UPLOAD: "file", RESUME: "file", PRONOUN: "text", DATE: "date", NUMBER: "number" };
async function readRippling(url: URL, fetcher: Fetcher): Promise<PublicApplicationPage | null> {
  const [board, jobs, id] = url.pathname.split("/").filter(Boolean);
  if (!board || jobs !== "jobs" || !id) return null;
  const fetched = await fetchHtml(fetcher, `${url.origin}/${board}/jobs/${id}/apply?step=application`);
  const data = fetched && /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(fetched.html)?.[1];
  let post: any = null;
  try { post = data ? JSON.parse(data)?.props?.pageProps?.apiData?.jobPost : null; } catch { post = null; }
  const application = post?.activeJobApplication;
  if (!str(post?.name) || !application) return null;
  const kind = (type: unknown, choices: string[], multiple?: boolean) => choices.length ? (multiple ? "choose any" : "choose one")
    : RIPPLING_KINDS[String(type)] ?? (str(type)?.toLowerCase().replace(/_/g, " ") ?? undefined);
  return page("Rippling", {
    title: post.name, resolvedUrl: `${url.origin}/${board}/jobs/${id}/apply?step=application`,
    facts: [str(post.companyName) && `Company: ${post.companyName}`, list(post.workLocations).length ? `Location: ${list(post.workLocations).join(" · ")}` : null],
    sections: [
      { fields: list(application.basicQuestions).map(question => ({ label: str(question.title) ?? String(question.oid), required: Boolean(question.required), kind: kind(question.fieldType, []) })) },
      ...list(application.additionalQuestions).map(group => ({ title: str(group.name) ?? undefined,
        fields: list(group.form?.questions).map(question => {
          const choices = list(question.strChoices).map(str).filter((choice): choice is string => Boolean(choice));
          const multiple = /MULTI/.test(String(question.questionType));
          return { label: str(question.title) ?? "Untitled question", required: Boolean(question.isRequired), kind: kind(question.questionType, choices, multiple),
            options: question.isOtherEnabled ? [...choices, "(own answer)"] : choices, note: plain(question.description) || undefined };
        }) })),
      ...(post.eeocQuestionnaireEnabledForJobPost ? [{ title: "Voluntary EEO questions", note: "The form also asks the voluntary US EEO questions.", fields: [] }] : []),
    ],
    description: Object.values(post.description ?? {}).filter((html): html is string => typeof html === "string").map(markdownOf).filter(Boolean).join("\n\n"),
  });
}

// ---- Breezy: the apply page's server data (standard fields and the position's questionnaires).
const BREEZY_FIELDS: Record<string, string> = { name: "Full name", email_address: "Email address", phone_number: "Phone number", resume: "Resume",
  cover_letter: "Cover letter", summary: "Summary", work_history: "Work history", education: "Education", address: "Address",
  salary: "Desired salary", preferred_location: "Preferred location" };
function breezyKind(type: any, options: string[]) {
  const id = String(type?.id ?? "");
  if (options.length) return id === "checkboxes" ? "choose any" : "choose one";
  return ({ paragraph: "long text", text: "text", file: "file", date: "date", number: "number" } as Record<string, string>)[id] ?? str(type?.name)?.toLowerCase() ?? undefined;
}
async function readBreezy(url: URL, fetcher: Fetcher): Promise<PublicApplicationPage | null> {
  const position = /^\/p\/([^/]+)/.exec(url.pathname)?.[1];
  if (!position) return null;
  const [apply, posting] = await Promise.all([fetchHtml(fetcher, `${url.origin}/p/${position}/apply`), fetchHtml(fetcher, `${url.origin}/p/${position}`).catch(() => null)]);
  let data: any = null;
  for (const match of apply?.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g) ?? []) {
    const text = match[1].trim();
    if (!text.startsWith("{\"pageId\"")) continue;
    try { data = JSON.parse(text)?.data; } catch { data = null; }
    break;
  }
  const standard = data?.position?.application_form;
  if (!standard || typeof standard !== "object") return null;
  const jobPosting = posting ? jsonLdPosting(posting.html) : null;
  return page("Breezy", {
    title: str(data.position.name) ?? jobPosting?.title ?? position, resolvedUrl: `${url.origin}/p/${position}/apply`,
    facts: [jobPosting?.company ? `Company: ${jobPosting.company}` : null],
    sections: [
      // Keys other than a field's state (questionnaire placement and the like) are settings, not fields.
      { fields: Object.entries(standard).filter(([, state]) => state === "required" || state === "optional")
        .filter(([key]) => !key.startsWith("questionnaire"))
        .map(([key, state]) => ({ label: BREEZY_FIELDS[key] ?? key.replace(/_/g, " "), required: state === "required" })) },
      ...list(data.questions).map(group => ({ title: str(group.title) ?? undefined, note: plain(group.description) || undefined,
        fields: list(group.questions).map(question => {
          const options = list(question.options).map(option => str(option?.text)).filter((text): text is string => Boolean(text));
          return { label: str(question.text) ?? "Untitled question", required: Boolean(question.required), kind: breezyKind(question.type, options), options, note: plain(question.body) || undefined };
        }) })),
    ],
    description: jobPosting?.description,
  });
}

// ---- Server-rendered HTML forms (JazzHR, Teamtailor, Recruitee): labels, required marks and choices of the page's form.
const textOf = (node: Element | null | undefined) => {
  if (!node) return "";
  const copy = node.cloneNode(true) as Element;
  copy.querySelectorAll("script, style, .sr-only, .visually-hidden, [class*='sr-only'], [aria-hidden='true']").forEach(hidden => hidden.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
};
function htmlFormFields(html: string): Field[] {
  const doc = new JSDOM(html).window.document;
  const form = [...doc.querySelectorAll("form")].sort((a, b) => b.querySelectorAll("input,select,textarea").length - a.querySelectorAll("input,select,textarea").length)[0];
  if (!form) return [];
  const labelFor = (id: string) => (id ? [...doc.querySelectorAll("label")].find(label => label.htmlFor === id) : undefined);
  const fields: Field[] = [];
  const groups = new Set<string>();
  for (const control of form.querySelectorAll("input, select, textarea")) {
    const element = control as HTMLInputElement;
    const type = (element.getAttribute("type") ?? element.tagName).toLowerCase();
    if (["hidden", "submit", "button", "reset", "image"].includes(type)) continue;
    const choice = type === "radio" || type === "checkbox";
    // A Rails checkbox pairs with a hidden input of the same name; only the visible choices count.
    const members = choice && element.name ? ([...form.querySelectorAll(`input[name="${element.name.replace(/"/g, "\\\"")}"]`)] as HTMLInputElement[])
      .filter(member => ["radio", "checkbox"].includes(member.type)) : [element];
    if (choice && element.name) { if (groups.has(element.name)) continue; groups.add(element.name); }
    const legend = choice && members.length > 1 ? element.closest("fieldset")?.querySelector("legend") : null;
    const labelNode = legend ?? labelFor(element.id) ?? element.closest("label");
    const raw = textOf(labelNode) || str(element.getAttribute("aria-label")) || str(element.getAttribute("placeholder")) || "";
    if (!raw) continue;
    // A required mark is often drawn in an aria-hidden span, so look for it in the full label text.
    const marked = (labelNode?.textContent ?? raw).includes("*");
    const label = raw.replace(/\s*\*\s*/g, " ").trim();
    const options = element.tagName === "SELECT"
      ? [...element.querySelectorAll("option")].filter(option => option.getAttribute("value") && !/^-.*-$/.test(textOf(option))).map(option => textOf(option))
      : members.length > 1 ? members.map(member => textOf(labelFor(member.id) ?? member.closest("label")) || member.value).filter(Boolean) : [];
    const required = members.some(member => member.required || member.getAttribute("aria-required") === "true") || marked;
    const kind = type === "file" ? "file" : element.tagName === "SELECT" ? ((element as unknown as HTMLSelectElement).multiple ? "choose any" : "choose one")
      : choice ? (members.length > 1 ? (type === "radio" ? "choose one" : "choose any") : "checkbox")
      : element.tagName === "TEXTAREA" ? "long text" : ({ email: "email", tel: "phone", number: "number", range: "number", date: "date", url: "URL" } as Record<string, string>)[type] ?? "text";
    fields.push({ label, required, kind, options });
  }
  return fields;
}
async function readHtmlForm(provider: "JazzHR" | "Teamtailor" | "Recruitee", url: URL, fetcher: Fetcher): Promise<PublicApplicationPage | null> {
  const path = url.pathname.replace(/\/+$/, "");
  const target = provider === "JazzHR" ? { posting: path, form: path }
    : provider === "Teamtailor" ? { posting: path.replace(/\/applications\/new$/, ""), form: `${path.replace(/\/applications\/new$/, "")}/applications/new` }
    : { posting: path.replace(/\/c\/new$/, ""), form: `${path.replace(/\/c\/new$/, "")}/c/new` };
  const [formPage, postingPage] = await Promise.all([
    fetchHtml(fetcher, `${url.origin}${target.form}`),
    target.posting === target.form ? null : fetchHtml(fetcher, `${url.origin}${target.posting}`).catch(() => null),
  ]);
  if (!formPage) return null;
  const jobPosting = jsonLdPosting((postingPage ?? formPage).html);
  const title = jobPosting?.title ?? str(/<title>([^<]+)<\/title>/.exec(formPage.html)?.[1]);
  if (!title) return null;
  return page(provider, {
    title, resolvedUrl: `${url.origin}${target.form}`, facts: [jobPosting?.company ? `Company: ${jobPosting.company}` : null],
    sections: [{ fields: htmlFormFields(formPage.html) }], description: jobPosting?.description,
  });
}

/** Which reader handles this URL, without fetching; null when open_url reads it as an ordinary page. */
export function applicationFormProvider(rawUrl: string): ApplicationFormProvider | null {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (host === "jobs.ashbyhq.com") return "Ashby";
  if (/^(?:job-)?boards(?:\.[a-z]+)?\.greenhouse\.io$/.test(host)) return "Greenhouse";
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") return "Lever";
  if (host === "apply.workable.com") return "Workable";
  if (host === "ats.rippling.com") return "Rippling";
  if (host.endsWith(".breezy.hr")) return "Breezy";
  if (host.endsWith(".applytojob.com") && url.pathname.startsWith("/apply/")) return "JazzHR";
  if (host.endsWith(".teamtailor.com") && url.pathname.includes("/jobs/")) return "Teamtailor";
  if (host.endsWith(".recruitee.com") && url.pathname.startsWith("/o/")) return "Recruitee";
  if (url.searchParams.has("gh_jid")) return "Greenhouse";
  if (host.endsWith(".greetinghr.com") || /^\/(?:[a-z]{2}\/)?o\/\d+(?:\/apply)?\/?$/.test(url.pathname)) return "Greeting";
  if (/^\/job_posting\/[A-Za-z0-9]+/.test(url.pathname)) return "Ninehire";
  return null;
}

/** The posting and its application form, or null when the URL is not one of these systems or the data is unavailable. */
export async function readPublicApplicationPage(rawUrl: string, fetcher: Fetcher = fetch): Promise<PublicApplicationPage | null> {
  const provider = applicationFormProvider(rawUrl);
  if (!provider) return null;
  const url = new URL(rawUrl);
  const reader: Record<ApplicationFormProvider, (url: URL, fetcher: Fetcher) => Promise<PublicApplicationPage | null>> = {
    Ashby: readAshby, Greenhouse: readGreenhouse, Lever: readLever, Greeting: readGreeting, Ninehire: readNinehire, Workable: readWorkable,
    Rippling: readRippling, Breezy: readBreezy, JazzHR: (target, get) => readHtmlForm("JazzHR", target, get),
    Teamtailor: (target, get) => readHtmlForm("Teamtailor", target, get), Recruitee: (target, get) => readHtmlForm("Recruitee", target, get),
  };
  return reader[provider](url, fetcher);
}
