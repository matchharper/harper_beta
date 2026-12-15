import assert from "node:assert/strict";
import test from "node:test";
import { contactLookupNote, type FoundContact } from "./contactFinder";
import { formatCompanyContacts } from "./contacts";

const found = (over: Partial<Extract<FoundContact, { found: true }>>): FoundContact => ({
  found: true, role: "ceo", name: "Dana Lee", title: "CEO", linkedinUrl: null, source: "candid", evidence: null,
  email: "dana@acme.io", offDomainEmail: null, verdict: "valid", domainMatch: true, emailServedBy: null, emailStatus: 200, advice: null,
  ...over,
});

test("the contact line Harper reads gives each address with what its mailbox check said, and no date", () => {
  const line = formatCompanyContacts([
    { companyWorkspaceId: "c1", name: "Dana Lee", title: "CEO", role: "ceo", linkedinUrl: "https://www.linkedin.com/in/dana", email: "dana@acme.io", emailVerdict: "valid" },
    { companyWorkspaceId: "c1", name: "Min Park", title: "CTO", role: "cto", linkedinUrl: null, email: "min@acme.io", emailVerdict: null },
    { companyWorkspaceId: "c1", name: "Jo Kim", title: null, role: "cto", linkedinUrl: null, email: null, emailVerdict: null },
  ]);
  assert.equal(line, "People to contact (found by Harper from vendor data, not public pages): "
    + "Dana Lee · CEO · https://www.linkedin.com/in/dana · dana@acme.io (mailbox valid); "
    + "Min Park · CTO · min@acme.io (mailbox not checked); Jo Kim · no address found");
  assert.doesNotMatch(line, /\d{4}-\d{2}-\d{2}/);
  assert.equal(formatCompanyContacts([]), "");
});

test("a lookup's note says what it found, not when", () => {
  const notes = [
    contactLookupNote({ people: [found({}), found({ role: "cto", name: "Min Park" })] }),
    contactLookupNote({ people: [found({ email: null, verdict: null, emailStatus: 502 })] }),
    contactLookupNote({ people: [{ role: "ceo", found: false, searchStatus: 200, searchServedBy: null, searchRows: 0 }] }),
    contactLookupNote({ people: [], skipped: "no_company_domain" }),
  ];
  assert.deepEqual(notes, [
    "Contacts: the lookup found Dana Lee (CEO) and Min Park (CTO), with a work address whose mailbox takes mail.",
    "Contacts: the lookup found Dana Lee (CEO), but no work address whose mailbox takes mail (the address lookup failed this time for Dana Lee (CEO)).",
    "Contacts: the lookup found no CEO or CTO.",
    "Contacts: no company website on record, so no work address could be looked up.",
  ]);
  for (const note of notes) assert.doesNotMatch(note, /just now|\d{4}-\d{2}-\d{2}/);
});
