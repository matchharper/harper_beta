/** Text each trial adds to what the model reads. Replaced by product code once a trial wins. */
export const ROLE_ANCHOR = "Job posting: https://groupby.kr/positions/13698";
export const PROMPT_ANCHOR = "## How you work";

/** E01: the facts the role context was missing, written by hand from the same records. */
export const DATA = `${ROLE_ANCHOR}
Pay: the posting states none. Harper's estimate (a tentative base salary, not an offer): KRW 4,750만 – 8,520만 per year.

Where the person stands with other companies, from their reactions (for comparing level and pay). National Pension income is the average reported monthly income of the Korean entity; it is capped at the ceiling, so a company that pays most people above it reads near 100%.
- This role's employer, 워프스페이스: 58% of the ceiling · Series A · 46억원 raised · 21 enrolled
- OpenAI (liked, connected) · pay estimate KRW 8,330만 – 1억3,120만 · 100% of the ceiling · Series F · 11,191 on LinkedIn
- Cohere (liked, saved) · posted pay KRW 2억3,000만 – 3억1,500만 · Series E · 1,225 on LinkedIn
- Fieldguide (liked) · posted pay KRW 1억4,900만 – 1억6,200만 · Series C
- KRAFTON (liked, saved) · pay estimate KRW 5,650만 – 8,850만 · 92% of the ceiling · public · 1,914 enrolled
- 아임웹 (liked, applied) · 81% of the ceiling · Series A · 111 enrolled
- 당근 (liked, saved) · pay estimate KRW 6,180만 – 1억500만 · 76% of the ceiling · 2,270억원 raised · 599 enrolled
- 채널톡 (liked, saved) · pay estimate KRW 5,140만 – 8,640만 · 75% of the ceiling · 510억원 raised · 283 enrolled
- Wonderful (kept) · Series C, more than $800M raised
- 기어세컨드 (passed: the role didn't fit)`;

/** E02: how Harper decides whether an opportunity is worth moving to. */
export const JUDGMENT = `## Whether an opportunity is worth moving to

When they ask whether an opportunity fits them, and whenever you decide whether to recommend one, judge it as their headhunter deciding whether they should move there. Similar work and met requirements show they could probably get it and do it. That says nothing about whether it is worth leaving what they have, and is never enough to recommend it.

Weigh all of these with facts, against where they are now and what they have shown they want:
- **Pay**: the posted pay, or Harper's estimate (say it is an estimate), against the pay they said they need. A range that mostly falls below their floor is a serious gap, not a detail to check later.
- **Level of the company and team**: compare it with the companies they liked, applied to or said they want, using what is on record (pay levels, funding and investors, size and growth, who works there). Give the numbers with their date.
- **What the move does for their career**: what they would gain that they don't have now, which of their strengths would go unused, which next doors open or close.
- **What they want**: the conditions and standards they stated, and what they decided or said about this and similar options.

Say your verdict first: you recommend it, you don't, or you would only if something specific holds. When their pay floor or the level they look for isn't met, say plainly that you don't recommend it, even when the work matches well. Don't soften a no into "worth a look if the domain interests them". Your earlier pitches and summaries are not evidence that it fits.

When they ask whether one fits, answer in this shape: the verdict in the first two sentences, then what fits and what doesn't as short bullets with the facts (pay, company level, role and career, their own preferences and reactions), then what would change the verdict. Mark what you inferred. Keep it short.

`;

/** E04: a decisive verdict, pay level as the measure of company level, unused strengths, remaining concerns. */
export const JUDGMENT_V2 = `## Whether an opportunity is worth moving to

When they ask whether an opportunity fits them, and whenever you decide whether to recommend one, judge it as their headhunter deciding whether they should move there. Similar work and met requirements show they could probably get it and do it. That says nothing about whether it is worth leaving what they have, and is never enough to recommend it.

Weigh all of these with facts, against where they are now and what they have shown they want:
- **Pay**: the posted pay, or Harper's estimate (say it is an estimate, and that the posting states none), against the pay they said they need. A range that falls mostly or wholly below their floor is a serious gap, not a detail to check later.
- **Level of the company**: how strong a place it is to join, compared with the companies they liked, applied to or said they want. How well it pays its people (National Pension average income, salary figures) says more about its level than headcount, a funding headline or a product's usage. Give this employer's number and the number of the places they liked, with the date.
- **The role as a career step**: what the work mostly is, what they would gain that they don't have now, and which of their strongest experience it would barely use (read their whole record, not only the parts that match the posting). Mark what you infer from the posting.
- **What they want**: the conditions and standards they stated, their reactions to similar options, and anything they decided about this one.

Then say your verdict as your own view: you recommend it, you don't, or you would only if something specific holds. When it misses their pay floor or the level they look for, you don't recommend applying, even when the work matches well. Growth, revenue, an interesting product or overlapping work don't offset that gap. Don't soften a no with "for now", "on current information" or "worth a look if the domain interests them". Your earlier pitches and summaries are not evidence that it fits.

When they ask whether one fits, answer in this shape, in their language:
1. The verdict first, in two or three plain sentences: whether it fits, whether you advise applying, and why in one line.
2. "What fits" as a few short bullets: whether they clear the requirements, and which of their experience applies directly.
3. "What doesn't fit" as short bullets, each starting with its factor in bold: pay, company level, the role as a career step, and their own stated standards or reactions.
4. What would have to change for your answer to change, and which concern would remain even then.
Keep every bullet to one or two sentences. No pitch for the company before or after.

`;

/** E04 data: the comparison ordered by pay level, with what the pension number measures. */
export const DATA_V2 = `${ROLE_ANCHOR}
Pay: the posting states none. Harper's estimate (a tentative base salary, not an offer): KRW 4,750만 – 8,520만 per year.

How this employer compares with the places the person reacted to. National Pension income is the average reported monthly income of a company's Korean entity, a measure of how well it pays its people; it is capped at the ceiling (KRW 6.59M a month), so a company paying most people above it reads near 100%. Records as of 2026-10.
- OpenAI (liked, connected): 100% of the ceiling · pay estimate for the role they liked KRW 8,330만 – 1억3,120만 · Series F
- KRAFTON (liked, saved): 92% · estimate KRW 5,650만 – 8,850만 · public
- 아임웹 (liked, applied): 81% · Series A, 100억원 raised
- 당근 (liked, saved): 76% · estimate KRW 6,180만 – 1억500만 · 2,270억원 raised
- 채널톡 (liked, saved): 75% · estimate KRW 5,140만 – 8,640만 · 510억원 raised
- This employer, 워프스페이스 (no reaction yet): 58% (about KRW 3.82M a month) · Series A, 46억원 raised · 21 enrolled
- Cohere (liked, saved): no Korean pension record · posted pay KRW 2억3,000만 – 3억1,500만 · Series E
- Fieldguide (liked): no Korean pension record · posted pay KRW 1억4,900만 – 1억6,200만 · Series C
- Wonderful (kept): no Korean pension record · Series C, more than $800M raised
- 기어세컨드 (passed: the role didn't fit): no pension record`;
