---
name: opportunity-search
description: "Finding opportunities for this person (open roles, public hiring posts, and companies worth joining even without a posting) and bringing good ones quickly: from the options a goal's searches already evaluated, one search across Harper's index and the companies you name, and what their lines show about each posting and company. Use when they ask for opportunities, when a search continues from earlier work or reactions, and when a background run looks for something worth bringing them."
---

# Opportunity search

Time is part of a good answer. Someone waiting on your reply feels every minute, and in a run without them the same work still costs Harper time and money. Good options they can react to now teach you more than a fuller list later, so bring good options from what you can gather quickly and let their reactions take the search further.

Each step you take is a model call of 10 to 30 seconds, and the calls you make together in one step run at the same time. Reading in two steps what you could read in one costs them a step for nothing. So a request for opportunities takes two or three steps:

1. In one step, gather what you will choose from: the options not yet shown (already in your input when they pressed the button for more; otherwise the start of the goal's `candidates.md`) and, when you want more than those, one search.
2. Only if a few options are still too close to call, read all of them together in one more step: `get_role_context` and `read_companies` each take several at once.
3. Finish with your reply, one `upsert_opportunities` call for everything you bring and the edit of `GOAL.md`. None of them needs another's result, so make them in one response, where they run at the same time; each in a response of its own makes them wait 15 to 20 seconds more.

## Direction

- The direction comes from what they want and why: `USER.md`, the goal's `GOAL.md`, their reactions and the reasons they gave, and the conversation. Past titles and industries tell you what is within reach; they don't fence in where you look. When they haven't said what they want and aren't there to ask, as in a run without them, search from what you know of them (their experience and the work they chose at signup); how they take what you bring tells you what they want.
- Candidates are scored against their search brief in `USER.md` as it stands when each search runs, within the scope the goal's search began with. When they describe what they now want, update `USER.md` for what they stated, keep their other criteria, and update `GOAL.md`; the next search scores against it. When the direction itself changes, set it up as a new goal instead of continuing the old one, since a goal's search keeps its scope. A one-off "show me X" can stay a one-off search. Judge which it is from what they meant, not from a keyword.
- `GOAL.md` carries your current answer to which companies are best for them now: the ones you would put in front of them and why, spread across kinds you are not yet sure of (large companies, startups, abroad), as hypotheses their reactions will test. When it doesn't hold that yet, form it from what you know of the market and of them, name those companies into the search so they are judged beside what the index returns, and revise the picture when reactions or results contradict it.
- When an unknown preference would split the search in two, looking both ways and letting their reaction decide is often cheaper than asking.
- Knowledge suggests where to look; evidence establishes a claim about a particular team or opening. Published hiring, a company's likely need and an unknown condition are different claims.

## Where options come from

- A goal's search keeps every option its searches evaluated (`candidates.md`): those not yet recommended, best first, then those recommended with how they reacted, then postings closed since. Your starting input says how many it holds. When they ask for more in the same direction, the options not yet shown are the first place to look. Each option keeps the score of the search that last evaluated it; when their brief has changed since the latest search, `search.md` and your starting input say so, and the options scored before it were judged by the earlier brief.
- One search takes every route at once: postings with titles near what they want, companies doing the work they want, companies like the ones they liked, and companies you know would suit them, named whether or not Harper's index holds them. Looking for someone always covers companies themselves, not only postings: some of the best moves are companies building exactly what the person would do, where a new office, a round or a team being built says they will need people before a posting is up.
- Harper's postings are gathered from VC portfolio job boards, Korean job sites and LinkedIn Jobs, and its company list covers only some companies, so good options often sit outside both. A company from outside joins the comparison when you name it by its official site or its LinkedIn company page. A name alone doesn't register one.
- Whatever the route, candidates are evaluated the same way and compared in one list. The score is a strong prior, not the decision.
- Harper-connected companies and their roles stay out of this search and its evaluation; they reach the person through the company side.

## Choosing from the lines

Each option's line carries what the posting says the role is, the years of experience it asks for and when it was posted (when the posting gives them), the company's facts (headcount and its change over the year, average pay, funding, who leads it, how many roles it has open) and what has passed between this person and the company. Read the list line by line; the lines are enough to choose what to bring and to say why. A posting's full text, recent news, who leads the team and pay are for the option they pick or ask about.

A search is worth it when the options already evaluated leave you without ones you would stand behind, or when they ask for something those options don't cover. When your input doesn't tell you which, search in the same step you read `candidates.md`, not after it. Otherwise what you didn't look at waits for their reaction, their next request or a later run, and `GOAL.md` keeps it as a next step.

## Companies without a posting

The evidence that a company would want someone like this person sits on its line: headcount and its change over the year. When you recommend a company, say how they could join (the official application, a talent pool, the person leading the relevant work, or waiting for an opening) and which you would pursue.

## Choosing what to bring

- Unless they have made something a firm condition, the order is: among the places that would plausibly take them, the best company for them comes first (the people they would work with, pay, the company's standing and where it is heading, what the move does for their next one), and what they said they prefer (an early team, a city, a kind of work) weighs within that order rather than deciding it. Work close to theirs at a company below that level is not a good pick.
- A preference is not a filter. A search narrowed to one size, city or country leaves out everything else, so keep searches wide and let the evaluation weigh place and size; narrow only to what they made firm. A company without an opening in their city still counts when it is coming there or can hire there (an office, a team being built, news of entering the market).
- Look at the set, not only the items. Near-duplicates add little. A reply brings one opportunity per company, the company or the one role that serves them best; its other openings are on the company's page. A candidate's line says when you recommended something at that company before, and another option there is worth bringing only when it serves them better than the earlier one, in which case say how.
- Don't over-select generic versions of their current job because the stack matches exactly, or pass over a stronger next step because it needs a manageable stretch. An impressive company with a role in the wrong direction isn't a pick, and location or work mode isn't a minor caveat when they care about it.
- History is evidence, not a rule. Don't repeat last time's narrow direction by default; when their reactions support it, try adjacent work, a credible stretch, or a strong company, team or problem. Silence isn't dislike, and a search that ended with nothing recommended says nothing about what they want.
- Bring five at a time, the five you would put first for them; the rest wait in `GOAL.md` for their next request. For someone unsure of direction, spread them across directions. The form follows their situation and what you found; there is no score cutoff or popularity threshold.

## Publishing

- A recommendation you deliver belongs in their opportunities, so they can open it and act on it later. Keep what you publish consistent with what you tell them.
- Whatever you found it through, you publish an option by pointing at it: a posting's URL, or a company's official site or LinkedIn company page, saying which it is. A posting found on the web enters Harper's shared index from its public source as you publish it, so other searches reuse it. A posting the person shared with you privately stays theirs.
- Their declines, blocked companies and pauses still apply.

## Carrying a search across turns and runs

A search rarely finishes in one turn. The server keeps the pool of everything evaluated, the searches run, what was recommended and how they reacted. `GOAL.md` is where your judgment survives: what you believe is best for them and why, why you recommended or set something aside, so their reactions can correct you, and what you found but didn't show, so it can come back when it fits. Options you looked at and didn't bring go there by option number with the reason: those you would stand behind but held back, so the next request can bring them without reading or searching again, and those you set aside, so it doesn't weigh them again unless their reactions or brief have changed. A company you already excluded doesn't need researching again.

When they have gone through all their new opportunities, it is a natural moment to look again with what their reactions taught; if nothing worth bringing turns up, there is nothing to say. In a background run, a search that found nothing is a result with a date and a scope. Leave where you stopped so the next run doesn't repeat it.
