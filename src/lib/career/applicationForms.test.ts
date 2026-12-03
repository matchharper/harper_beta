import assert from "node:assert/strict";
import test from "node:test";
import { applicationFormProvider, readPublicApplicationPage } from "./applicationForms";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const html = (body: string) => new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
const UUID = "13670a9a-2f49-48f3-9b15-1399d00aef9d";

test("recognizes the hiring systems whose forms are public, and leaves sign-in platforms to the page reader", () => {
  assert.equal(applicationFormProvider(`https://jobs.ashbyhq.com/granola/${UUID}/application`), "Ashby");
  assert.equal(applicationFormProvider("https://job-boards.greenhouse.io/anthropic/jobs/5474013008"), "Greenhouse");
  assert.equal(applicationFormProvider("https://boards.greenhouse.io/embed/job_app?for=coupang&token=8404952"), "Greenhouse");
  assert.equal(applicationFormProvider(`https://jobs.lever.co/Coda/${UUID}`), "Lever");
  assert.equal(applicationFormProvider("https://willog.career.greetinghr.com/ko/o/227979"), "Greeting");
  assert.equal(applicationFormProvider("https://www.musinsacareers.com/ko/o/240962/apply"), "Greeting");
  assert.equal(applicationFormProvider("https://codit.ninehire.site/job_posting/4e1GGDFG/apply"), "Ninehire");
  assert.equal(applicationFormProvider("https://www.wanted.co.kr/wd/400862"), null);
  assert.equal(applicationFormProvider("https://career.rememberapp.co.kr/job/posting/332719"), null);
});

test("Ashby: lists every field with required marks, choices and conditional fields before the description", async () => {
  let body = "";
  const page = await readPublicApplicationPage(`https://jobs.ashbyhq.com/granola/${UUID}`, (async (_url: string, init?: RequestInit) => {
    body = String(init?.body);
    return json({ data: { jobPosting: {
      title: "Account Executive", locationName: "San Francisco", workplaceType: "OnSite", descriptionHtml: "<p>Close deals.</p>",
      applicationDeadline: "2026-12-20T00:00:00.000Z",
      applicationForm: { sections: [{ title: null, fieldEntries: [
        { field: { title: "Resume", type: "File" }, isRequired: true },
        { field: { title: "Office 5 days a week?", type: "Boolean" }, isRequired: true, descriptionHtml: "<p>We work in person.</p>" },
        { field: { title: "Start date", type: "ValueSelect", selectableValues: [{ label: "Now" }, { label: "Later" }] }, isRequired: false, isHidden: true },
      ] }] },
      surveyForms: [{ sections: [{ title: "EEO", fieldEntries: [{ field: { title: "Gender", type: "ValueSelect", selectableValues: [{ label: "Decline" }] }, isRequired: false }] }] }],
    } } });
  }) as typeof fetch);
  assert.match(body, /"jobPostingId":"13670a9a/);
  assert.ok(page);
  const text = page.markdown;
  assert.match(text, /- Resume \(required; file\)/);
  assert.match(text, /- Office 5 days a week\? \(required; yes\/no\)\n {2}We work in person\./);
  assert.match(text, /- Start date \(optional; choose one; options: Now \| Later; shown only after related answers\)/);
  assert.match(text, /### EEO\n- Gender \(optional; choose one; options: Decline\)/);
  assert.match(text, /Application deadline: 2026-12-20/);
  assert.ok(text.indexOf("## Application form") < text.indexOf("## Job description"));
});

test("Greenhouse: reads questions, demographic questions and data consent from the board API", async () => {
  let requested = "";
  const page = await readPublicApplicationPage("https://boards.greenhouse.io/embed/job_app?for=coupang&token=8404952", (async (url: string) => {
    requested = url;
    return json({
      title: "Program Manager", company_name: "Coupang", location: { name: "Seoul" }, content: "&lt;p&gt;Run programs.&lt;/p&gt;",
      questions: [
        { label: "Resume/CV", required: true, fields: [{ type: "input_file" }, { type: "textarea" }] },
        { label: "Visa sponsorship?", required: true, fields: [{ type: "multi_value_single_select", values: [{ label: "Yes" }, { label: "No" }] }] },
      ],
      location_questions: [
        { label: "Longitude", required: true, fields: [{ name: "longitude", type: "input_hidden" }] },
        { label: "Location", required: true, fields: [{ name: "location", type: "input_text" }] },
      ],
      demographic_questions: { header: "Voluntary self-identification", questions: [{ label: "Gender", required: false, answer_options: [{ label: "Woman" }, { label: "Decline" }] }] },
      data_compliance: [{ type: "gdpr", requires_consent: true, requires_processing_consent: true, requires_retention_consent: false }],
    });
  }) as typeof fetch);
  assert.equal(requested, "https://boards-api.greenhouse.io/v1/boards/coupang/jobs/8404952?questions=true");
  assert.ok(page);
  assert.match(page.markdown, /- Resume\/CV \(required; file or long text\)/);
  assert.match(page.markdown, /- Visa sponsorship\? \(required; choose one; options: Yes \| No\)/);
  // The page fills the coordinates when a location is chosen; only Location is asked.
  assert.match(page.markdown, /- Location \(required; text\)/);
  assert.doesNotMatch(page.markdown, /Longitude/);
  assert.match(page.markdown, /### Voluntary self-identification\n- Gender \(optional; choose one; options: Woman \| Decline\)/);
  assert.match(page.markdown, /### GDPR consent\nThe form asks for consent to process the application data\./);
  assert.match(page.markdown, /## Job description\nRun programs\./);
});

test("Lever: reads labels, required marks and choices from the server-rendered form", async () => {
  const page = await readPublicApplicationPage(`https://jobs.lever.co/Coda/${UUID}`, (async (url: string) => {
    if (url.startsWith("https://api.lever.co")) return json({ text: "Backend Engineer", description: "<p>Build APIs.</p>", lists: [], categories: { location: "Remote" } });
    assert.equal(url, `https://jobs.lever.co/Coda/${UUID}/apply`);
    return html(`<form id="application-form"><h4>Submit your application</h4><ul>
      <li class="application-question resume"><label><div class="application-label">Resume/CV <span class="required">✱</span></div><div class="application-field"><input type="file"></div></label></li>
      <li class="application-question"><label><div class="application-label">Current company</div><div class="application-field"><input type="text"></div></label></li></ul>
      <h4>Visa</h4><ul><li class="application-question custom-question"><div class="application-label"><div class="text">Need sponsorship?<span class="required">✱</span></div></div>
      <div class="application-field"><ul><li><label><input type="radio" value="Yes">Yes</label></li><li><label><input type="radio" value="No">No</label></li></ul></div></li></ul></form>`);
  }) as typeof fetch);
  assert.ok(page);
  assert.match(page.markdown, /Remote/);
  assert.match(page.markdown, /- Resume\/CV \(required; file\)/);
  assert.match(page.markdown, /- Current company \(optional; text\)/);
  assert.match(page.markdown, /### Visa\n- Need sponsorship\? \(required; choose one; options: Yes \| No\)/);
  assert.match(page.markdown, /## Job description\nBuild APIs\./);
});

test("Greeting: reads categories, choices, consent text and the description from the page's server payload", async () => {
  const detail = "<p>윌로그 소개</p>";
  const optional = "<p>선택 항목: 생년월일</p>";
  const payload = [
    `2a:["$","div",null,{"category":{"id":1,"categoryType":"BASIC_INFORMATION","title":{"ko":"기본정보"},"isActive":true,"components":[`,
    `{"componentType":"NAME","title":{"ko":"이름"},"isRequired":true,"isActive":true,"attributes":[{"title":{"ko":"이름"},"isRequired":true}]},`,
    `{"componentType":"CUSTOM_DROPDOWN","title":{"ko":"지원 경로"},"isRequired":false,"isActive":true,"guideLine":{"ko":"하나 골라 주세요"},"attributes":[{"title":{"ko":"지원 경로"},"isRequired":false,"isCustomInput":true,"optionList":[{"name":{"ko":"링크드인"}}]}]},`,
    `{"componentType":"PHOTO","title":{"ko":"사진"},"isRequired":false,"isActive":false,"attributes":[]}]}}]`,
    `\n3d:T${Buffer.byteLength(detail).toString(16)},${detail}3e:T${Buffer.byteLength(optional).toString(16)},${optional}`,
    `\n35:{"openingsInfo":{"openingId":227979,"status":"OPEN","title":"Senior PM","detail":"$3d","dueDate":null},`,
    `"terms":{"personalRequiredTerm":{"isRequired":true,"locales":{"ko":{"title":"필수 동의","content":"<p>성명, 이메일</p>"}}},`,
    `"personalOptionalTerm":{"isRequired":false,"locales":{"ko":{"title":"선택 동의","content":"$3e"}}},"thirdPartyTerm":null,"customTerms":[]}}`,
  ].join("");
  const page = await readPublicApplicationPage("https://willog.career.greetinghr.com/ko/o/227979", (async (url: string) => {
    assert.equal(url, "https://willog.career.greetinghr.com/ko/o/227979/apply");
    return html(`<html><body><script>self.__next_f.push([1,${JSON.stringify(payload)}])</script></body></html>`);
  }) as typeof fetch);
  assert.ok(page);
  assert.equal(page.title, "Senior PM");
  assert.match(page.markdown, /Status: OPEN/);
  assert.match(page.markdown, /### 기본정보\n- 이름 \(required\)\n- 지원 경로 \(optional; options: 링크드인 \| \(own answer\)\)\n {2}하나 골라 주세요/);
  assert.doesNotMatch(page.markdown, /사진/);
  assert.match(page.markdown, /- 필수 동의 \(required; checkbox\)\n {2}성명, 이메일/);
  assert.match(page.markdown, /- 선택 동의 \(optional; checkbox\)\n {2}선택 항목: 생년월일/);
  assert.match(page.markdown, /## Job description\n윌로그 소개/);
});

test("Ninehire: reads the recruitment from the page, then its form and consents", async () => {
  const requested: string[] = [];
  const page = await readPublicApplicationPage("https://genon.ninehire.site/job_posting/MyfFmIWC/apply", (async (url: string) => {
    requested.push(url);
    if (url.endsWith("/job_posting/MyfFmIWC")) return html(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: {
      recruitment: { recruitmentId: "rec-1", companyName: "제논", externalTitle: "AI Product Engineer", status: "in_progress" },
      jobPosting: { content: "<p>제논에서 일해요</p>" },
    } } })}</script>`);
    return json({ questions: [
      { type: "short_answer", required: true, title: "이름", maxLength: 50, options: [] },
      { type: "dropdown", required: true, title: "지원경로", options: [{ content: "회사 홈페이지" }, { content: "기타" }] },
    ], agreements: { sensitiveAgreement: { title: "민감정보 수집 및 이용에 동의합니다.", content: "<p>{회사명}은 장애 여부를 수집합니다.</p>" }, additionalAgreements: [] } });
  }) as typeof fetch);
  assert.deepEqual(requested, ["https://genon.ninehire.site/job_posting/MyfFmIWC",
    "https://genon.ninehire.site/_backend/recruiting/recruitments/rec-1/applications/application-forms/apply"]);
  assert.ok(page);
  assert.match(page.markdown, /- 이름 \(required; text; up to 50 characters\)/);
  assert.match(page.markdown, /- 지원경로 \(required; choose one; options: 회사 홈페이지 \| 기타\)/);
  assert.match(page.markdown, /- 민감정보 수집 및 이용에 동의합니다\. \(checkbox\)\n {2}제논은 장애 여부를 수집합니다\./);
});

test("returns null when the system has no such posting, so the page is read the usual way", async () => {
  const page = await readPublicApplicationPage(`https://jobs.ashbyhq.com/granola/${UUID}`, (async () => json({ data: { jobPosting: null } })) as typeof fetch);
  assert.equal(page, null);
});

test("recognizes the added hiring systems and a company site that embeds Greenhouse", () => {
  assert.equal(applicationFormProvider("https://apply.workable.com/rapsodo/j/581FE6206B"), "Workable");
  assert.equal(applicationFormProvider(`https://ats.rippling.com/abby-health/jobs/${UUID}`), "Rippling");
  assert.equal(applicationFormProvider("https://zendar.breezy.hr/p/a462adc47b64-mechatronics-engineer"), "Breezy");
  assert.equal(applicationFormProvider("https://tarana.applytojob.com/apply/P7cUsmpBPr/Engineer"), "JazzHR");
  assert.equal(applicationFormProvider("https://loft.teamtailor.com/jobs/8684666-closer"), "Teamtailor");
  assert.equal(applicationFormProvider("https://auditdata.recruitee.com/o/account-executive"), "Recruitee");
  assert.equal(applicationFormProvider("https://www.coupang.jobs/kr/jobs/8187897/designer/?gh_jid=8187897"), "Greenhouse");
  assert.equal(applicationFormProvider("https://toss.im/career/job-detail?job_id=7528489003"), null);
});

test("Greenhouse on a company site: uses the board named after the site only when Greenhouse lists the job there", async () => {
  const requested: string[] = [];
  const job = (site: string) => json({ title: "Designer", absolute_url: `https://${site}/en/jobs/?gh_jid=8187897`, questions: [{ label: "Resume", required: true, fields: [{ type: "input_file" }] }] });
  const page = await readPublicApplicationPage("https://www.coupang.jobs/kr/jobs/8187897/designer/?gh_jid=8187897", (async (url: string) => {
    requested.push(url);
    return job("www.coupang.jobs");
  }) as typeof fetch);
  assert.deepEqual(requested, ["https://boards-api.greenhouse.io/v1/boards/coupang/jobs/8187897?questions=true"]);
  assert.match(page?.markdown ?? "", /- Resume \(required; file\)/);
  const elsewhere = await readPublicApplicationPage("https://www.coupang.jobs/kr/jobs/8187897/designer/?gh_jid=8187897", (async () => job("other.example")) as typeof fetch);
  assert.equal(elsewhere, null);
});

test("Workable: reads sections, choice questions and grouped entries from the form endpoint", async () => {
  const page = await readPublicApplicationPage("https://apply.workable.com/rapsodo/j/581FE6206B", (async (url: string) => {
    if (url.endsWith("/form")) return json([
      { name: "Profile", fields: [{ id: "education", label: "Education", required: false, type: "group", fields: [{ label: "School", required: true }] },
        { id: "resume", label: "Resume", required: true, type: "file" }] },
      { name: "Details", fields: [{ id: "CA_1", label: "Worked for us before?", required: true, type: "multiple", singleOption: true, options: [{ name: "1", value: "Yes" }, { name: "2", value: "No" }] }] },
    ]);
    return json({ title: "Graduate Program", description: "<p>Learn.</p>", location: { city: "Singapore" } });
  }) as typeof fetch);
  assert.ok(page);
  assert.match(page.markdown, /### Profile\n- Education \(optional; can add several entries\)\n {2}Fields: School \(required\)\n- Resume \(required; file\)/);
  assert.match(page.markdown, /### Details\n- Worked for us before\? \(required; choose one; options: Yes \| No\)/);
  assert.match(page.markdown, /## Job description\nLearn\./);
});

test("Rippling: reads basic and additional questions from the apply page's server data", async () => {
  const jobPost = { name: "Senior Engineer", companyName: "Abby", workLocations: ["Sydney"], description: { role: "<p>Build care.</p>" },
    activeJobApplication: {
      basicQuestions: [{ oid: "first_name", fieldType: "SHORT_ANSWER", title: "First name", required: true }, { oid: "resume", fieldType: "FILE", title: "Resume", required: true }],
      additionalQuestions: [{ name: "Screening", form: { questions: [{ title: "Work rights?", questionType: "SINGLE_SELECT_RADIO", isRequired: true, strChoices: ["Citizen", "Visa"], isOtherEnabled: true }] } }],
    } };
  const page = await readPublicApplicationPage(`https://ats.rippling.com/abby/jobs/${UUID}`, (async (url: string) => {
    assert.equal(url, `https://ats.rippling.com/abby/jobs/${UUID}/apply?step=application`);
    return html(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { apiData: { jobPost } } } })}</script>`);
  }) as typeof fetch);
  assert.ok(page);
  assert.match(page.markdown, /- First name \(required; text\)\n- Resume \(required; file\)/);
  assert.match(page.markdown, /### Screening\n- Work rights\? \(required; choose one; options: Citizen \| Visa \| \(own answer\)\)/);
  assert.match(page.markdown, /## Job description\nBuild care\./);
});

test("Breezy: reads standard fields that are shown and the questionnaires", async () => {
  const data = { position: { name: "Mechatronics Engineer", application_form: { name: "required", resume: "required", salary: "hidden", cover_letter: "optional", questionnaire_in_experience: "true" } },
    questions: [{ title: "Export control", questions: [{ text: "Onsite?", body: "<p>On-site role.</p>", required: true, type: { id: "multiplechoice" }, options: [{ text: "Yes" }, { text: "No" }] }] }] };
  const page = await readPublicApplicationPage("https://zendar.breezy.hr/p/a462-mechatronics-engineer", (async (url: string) => url.endsWith("/apply")
    ? html(`<script>${JSON.stringify({ pageId: "apply", data })}</script>`)
    : html(`<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Mechatronics Engineer", description: "<p>Build radar.</p>", hiringOrganization: { name: "Zendar" } })}</script>`)) as typeof fetch);
  assert.ok(page);
  assert.match(page.markdown, /- Full name \(required\)\n- Resume \(required\)\n- Cover letter \(optional\)\n/);
  assert.doesNotMatch(page.markdown, /salary|questionnaire/i);
  assert.match(page.markdown, /### Export control\n- Onsite\? \(required; choose one; options: Yes \| No\)\n {2}On-site role\./);
  assert.match(page.markdown, /## Job description\nBuild radar\./);
});

test("server-rendered forms: required marks drawn for sighted users, choice groups and a Rails checkbox's hidden twin", async () => {
  const form = `<form><div><label for="first">First name <span aria-hidden="true">*</span><span class="sr-only">Required</span></label><input id="first" type="text"></div>
    <fieldset><legend>Worked here before? <span aria-hidden="true">*</span></legend><label><input type="radio" name="q1" value="y">Yes</label><label><input type="radio" name="q1" value="n">No</label></fieldset>
    <div><label for="level">Level</label><select id="level"><option value="">-- No answer --</option><option value="1">Junior</option><option value="2">Senior</option></select></div>
    <input type="hidden" name="consent" value="0"><label><input type="checkbox" name="consent" value="1" required>I accept the privacy policy</label>
    <input type="file" id="cv"><label for="cv">CV</label><textarea aria-label="Cover letter"></textarea><input type="submit" value="Send"></form>`;
  const page = await readPublicApplicationPage("https://loft.teamtailor.com/jobs/86-closer", (async (url: string) => url.endsWith("/applications/new")
    ? html(form) : html(`<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Closer", description: "<p>Sell.</p>" })}</script>`)) as typeof fetch);
  assert.ok(page);
  assert.equal(page.title, "Closer");
  assert.match(page.markdown, new RegExp([
    "- First name \\(required; text\\)",
    "- Worked here before\\? \\(required; choose one; options: Yes \\| No\\)",
    "- Level \\(optional; choose one; options: Junior \\| Senior\\)",
    "- I accept the privacy policy \\(required; checkbox\\)",
    "- CV \\(optional; file\\)",
    "- Cover letter \\(optional; long text\\)",
  ].join("\n")));
});
