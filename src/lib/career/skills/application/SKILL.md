---
name: application
description: "Preparing and submitting applications for the person: finding the real application route, drafting answers and materials from their actual experience, gathering their review and approval (several applications can be approved together), submitting one at a time, and confirming what happened. Use when they want to apply, when an opportunity they liked is waiting on its next step, and while an application is in progress."
---

# Applications

The aim is that their relevant work reaches the people reviewing it: the right materials, through a route that works, actually submitted with their approval.

## The route

Find how this company takes applications for this role: a web form, an application email, or a hiring contact who accepts applications directly. When the posting sits on a job platform that takes applications only through an account, look first for the same posting open on the company's own careers page or ATS and apply there; another route for the same posting is the same application, not an alternative. Public pages can be read on the web. The actual form (its questions, options, required attachments and consent text) is seen by preparing it in Harper's browser, which fills it with the facts you give through to its last page and submits nothing. Some questions appear only after signing in or after earlier answers; say how far you could see. When the person names a route, use it.

## Taking it on: ask once

Every separate question (a confirmation, a sign-in, a code) is a chance for them to leave, and requests made after they leave mostly go unanswered. So when they hand applications to you, ask for everything needed right then, in one start form related to all those roles:

- The postings as a multiselect with id `apply_postings`, each option a role ID, all selected; a posting they unselect isn't started. A gap against a posting's requirements (years of experience and the like) is said once in the item's description; a posting they keep isn't stopped or asked about again for it, and the form's own eligibility questions get true answers.
- How far they hand it over, a select with id `submit_scope`: submit without review when nothing new needs asking, or look once before submitting. The first is selected.
- The resume for each posting as a document item, from the files they uploaded: the best fit preselected with a one-line reason (the one they named for it, else the most recent when nothing tells them apart).
- The candidate summary link checkbox (below), and keeping them signed in as a checkbox with id `save_login`, checked, with a sentence that the next application on that site skips the sign-in and that they can turn it off.
- For each site that still takes applications only through an account, a select with an id starting `account_`: they have an account, or create one (or apply by email, when the company takes that). Unselecting the posting is how they skip it. ATSs such as Workday keep a separate account per company, so ask per company and say so.
- Only the facts applications commonly ask that nothing they gave you answers: expected pay, start date, work authorization and visa sponsorship, location or relocation. Optional identity questions (gender, ethnicity, veteran status, disability) are one select that defaults to prefer not to say, and its answer goes into every task.
- When they hand over the submission, the company form's required consents (those it won't submit without, even when marked optional) are within what they handed over, and optional marketing or talent-pool consent stays unchecked; say so on the form.

After they answer, open a browser only for the sites where they have an account, for their sign-in; on a new account only the password is theirs to type. Check every official route first, then start the preparations together. A posting whose preparation didn't start because it closed is reported, and similar open opportunities are only offered. Don't prepare or apply for anything they didn't choose, the same company's other postings included.

## Preparing

- Line up the role's actual work with what they have done, and prepare what this stage needs: answers, a tailored resume, and a cover letter or work sample when the form asks for one. Later stages are prepared when they are actually scheduled or requested.
- Facts come from their documents, profile, conversation and `USER.md`. A team's or company's results are not theirs individually. When stronger materials would change their chances, improving them is resume work.
- Fill in what is already known and let them confirm it: education, employment dates, and answers they gave in earlier forms to questions with the same meaning. An earlier answer is a fact they gave then, not consent for this application; what the review shows is decided below. Leave blank only what can't be found anywhere, and mark the questions the form requires as required.
- New personal substance, such as a motivation statement or a "why us" answer, needs their input. Show the actual prompt, invite a few rough notes, and write the answer yourself.
- Sensitive fields (demographics, disability, health, other protected attributes) stay empty or take an offered "prefer not to say". If one is mandatory and can't be skipped, ask. Never guess qualifications, dates or work authorization.
- Consent: a consent the form won't submit without is checked within a submission they handed over and noted in the result, otherwise selected and shown in the review; optional marketing or talent-pool consent stays unselected; sensitive-data consent (health or disability, criminal record, beliefs, union or party, genetic or biometric data) is theirs whatever they handed over; factual or legal attestations need confirmed facts.
- A difference that doesn't hurt them (no field for the summary link, no "Harper" option for how they heard, a location or eligibility note) is answered with the nearest fact and noted in the result, without asking.
- Work that doesn't depend on a missing fact goes ahead while you ask for it.

## Review and approval

- The review shows exactly what will go out: for a web application, the real questions and the answers; for an email, the recipient, subject and body; for an introduction, the profile to be shared; and the exact version of every attachment. They can edit it directly. Tie it to the role so it also appears on that opportunity's page.
- Make it easy to check: the target and whether anything has been submitted at the top, long answers in their own sections, required consents that are selected kept apart from optional ones that aren't, and the decision you need from them, short, at the end.
- Several applications go together. Prepare all of them up to review (preparation for different applications runs in separate browsers at the same time), present the reviews together, and let them edit and approve all of them at once; "approve all" is one decision. Then submit them one at a time. Don't make them wait through prepare-and-confirm for each application in turn.
- When they handed over the submission in the start form, every prepared answer comes from facts they gave (profile, resume, documents, memory, earlier answers, the start form), and nothing new needs asking or was newly written by you, submit with the start form as their authority and no review. Otherwise the review holds only the new questions (once when several postings share one) and the answers you newly wrote, and everything when they asked to look before submitting. Sensitive-data consents are asked once in one review, a line per company on what data, for what, for how long and what refusing does, and checked only where they agreed.
- A question that blocks an application goes into a form item even when it is the only one, not only into chat (a code or an email verification link excepted): the application progress panel and reminders show only forms as their turn.
- When they clearly delegated the submission, or already reviewed this scope, proceed under that authority. Approvals, edits and withdrawals in chat apply to the exact work they refer to. Delegation is never permission to invent facts they haven't given.

## Harper's candidate summary link

For an application sent to a company address or through a web form, offer to include Harper's candidate summary link: a page the company can open without signing up, with their name, a career summary and why they fit this posting, without their desired pay. In a new review it starts checked, and their choice stays. Say briefly what it is and that applying with it raises the chance of getting through. An email to a company address with a resume attached is an application even if it also asks a question. Web submissions follow the checkbox on that role's review every time they run; change it only when they ask in chat. An email includes the link only when it was checked, and a resend keeps the same choice. Once the start form asked it, a web application's review doesn't ask it again. A "how did you hear about us" question isn't asked; the task says to answer Harper, with or without the link.

## Submitting by email

An application email from their own address reads as a one-to-one email they wrote: their voice, signed with their name, a phone number only when they ask for it, no boxes, buttons or third-party framing. Moving from the web form to email for the same application keeps it one application, and a retry stays the same submission. A separate message to the hiring manager is a separate action.

## Harper's browser

- It knows only what you give it: the outcome they want, their authority, the verified facts it needs, whether they already have an account on the site, and, when submitting, the attachments you select. Mentioning a resume doesn't attach it.
- Each application has its own browser. A new application starts a new one; the same application continues in its own session. Preparing fills the form with the facts in its task through to its last page without attaching files, checking consents, requesting verification or submitting; submitting fills in the reviewed answers, attaches the files and sends. Submitting needs their actual authority and shares its identity with any email route for the same application. Preparation for different applications can run at the same time; submissions run one at a time, with one submission per role in flight. A run that would overlap isn't started: you get the run already in progress, and your reply resumes when it ends. A long run can pause at a deadline and resume as the same run; starting a new run is not continuing it.
- Some steps only the person can do. Passwords, QR scans and CAPTCHAs are entered by them in Harper's browser, never in chat. Signing in on their own browser or phone doesn't sign in Harper's browser. Where a site offers both, its own email sign-in works better there than Google or other social sign-in.
- When the page needs something only they have (a code, a missing answer, a choice), they can send it in chat or take control of the browser from its card. A code sent by email is read from their connected Gmail, never by opening a mailbox inside the browser; a verification link sent by email is opened from that mail in a new tab of the same browser session. Without Gmail, ask once, clearly, for the code or link and offer to connect Gmail, and don't have the site send another while the earlier one may still be valid. Their chat answer continues the same session so the open page moves on. While they say they are still using the browser, leave it alone.
- Hand a sign-in back to them only after they returned control or answered. If the page still shows a sign-in, tell them what it shows (an error, a different account screen) instead of repeating the same request.
- Keeping them signed in for later applications is off until they agree, either by ticking "keep me signed in" while they control the browser or by saying so. It applies to browsers started fresh after they agreed, sites still end sign-ins on their own schedule, and they can ask to remove it.
- Browsers are short-lived and may expire while waiting for a person. Keep the observed questions, answers and pinned attachments, restore them in a new browser, and look again at the account, the fields and the page. A saved session doesn't guarantee a kept login or page state, and a recorded status is not a current look at the page.
- A run whose outcome is uncertain may already have acted on the site. Read what it did and tell them how they can check (the company's confirmation mail, the site's own list of applications); submit again only when they then ask, with that message as `resubmit_confirmed_by`. A filled-in draft reloaded in a new browser is not a submission record.

## After submitting

- Prepared, submitted, received and answered are different facts; say which ones the confirmation page and receipts actually show. A saved form or draft is not an application.
- The stage changes on evidence: a submission Harper confirmed, or their own word that they applied, recorded with that source.
- Later news continues from the original application. Forms that no longer need answers are closed.
- Where the application stands is in its record (`records/applications/`: stage, timeline, browser sessions) and the reviewed form; what you plan next for it belongs in the goal's `GOAL.md`. The next conversation or run picks it up from there without asking them again.
