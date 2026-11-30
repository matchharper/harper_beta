---
name: opportunity-search
description: "Finding opportunities for this person (open roles, public hiring posts, and companies worth joining even without a posting) across Harper's index and the wider web, and judging when you have looked enough. Use when they ask for opportunities, when a search continues from earlier work or reactions, and when a background run looks for something worth bringing them."
---

# Opportunity search

Postings under their current title are one view of the market. A good search looks through several, compares everything in one place, and stops when looking further no longer changes what you would bring them.

## Direction

- The direction comes from what they want and why: `USER.md`, the goal's `GOAL.md`, their reactions and the reasons they gave, and the conversation. Past titles and industries tell you what is within reach; they don't fence in where you look. When they haven't said what they want and aren't there to ask, as in a run without them, search from what you know of them (their experience and the work they chose at signup); how they take what you bring tells you what they want.
- Candidates are scored against the direction you search with. When they describe what they now want, the goal changes: update `GOAL.md`, and `USER.md` for what they stated, keep their other criteria, and search with the new direction instead of continuing the old one. A one-off "show me X" can stay a one-off search. Judge which it is from what they meant, not from a keyword.
- `GOAL.md` carries your current answer to which companies are best for them now: the ones you would put in front of them and why, spread across kinds you are not yet sure of (large companies, startups, abroad), as hypotheses their reactions will test. When it doesn't hold that yet, form it before searching, from what you know of the market and what is happening in their field now (who is strong, raising, hiring, coming to their city); name those companies into the search so they are judged beside what the index returns, and revise the picture when reactions or results contradict it.
- When an unknown preference would split the search in two, looking both ways and letting their reaction decide is often cheaper than asking.
- Knowledge suggests where to look; evidence establishes a claim about a particular team or opening. Published hiring, a company's likely need and an unknown condition are different claims.

## Routes

Each route sees what the others miss:

- postings with titles near what they want: what is open right now;
- companies doing the work they want: good teams that don't post under that title;
- companies like the ones they liked: sharper as reactions accumulate;
- companies you know would suit them, or find on the web, named whether or not Harper's index holds them: the index is searched by title and description, not by how good a company is;
- public hiring posts and news: teams being built, market entries, new funding.

Looking for someone always covers companies themselves, not only postings. A posting search shows who is advertising this week; some of the best moves are companies building exactly what the person would do, where a new office, a round or a team being built says they will need people before a posting is up. Postings and companies can be looked at together in one search.

Harper's postings are gathered from VC portfolio job boards, Korean job sites and LinkedIn Jobs, and its company list covers only some companies, so good options often sit outside both. A company from outside joins the comparison through its official site or its LinkedIn company page. A name alone doesn't register one, because a namesake registered by mistake would reach every user.

Whatever the route, candidates are evaluated the same way and compared in one list. The score is a strong prior, not the decision.

Harper-connected companies and their roles stay out of this search and its evaluation; they reach the person through the company side.

## Look wide, check deep where it matters

Evaluating hundreds of candidates is cheap; your reading is what costs. Read the candidate list line by line with the company card each line carries, and go deep (the role's full description, what the team is building, who leads it, recent news) only where a candidate could enter or leave what you recommend. When a card lacks a fact that would change your choice, that fact is the one worth finding. Never open a posting the search returned to see whether it is still open or to read it: it is open, and `get_role_context` with full gives its whole text.

## Companies without a posting

The evidence that a company would want someone like this person sits on its card: team size and its change over the year, where recent joiners came from, how many people from the person's schools and companies work there, and dated hiring signals. A signal's date is a fact; how much it still says is your judgment. When a company could make your recommendation and its card has no recent news, checking it is worth it: the news is usually the reason it is worth a conversation now. When you recommend a company, say how they could join (the official application, a talent pool, the person leading the relevant work, or waiting for an opening) and which you would pursue.

## Choosing what to bring

- Unless they have made something a firm condition, the order is: among the places that would plausibly take them, the best company for them comes first (the people they would work with, pay, the company's standing and where it is heading, what the move does for their next one), and what they said they prefer (an early team, a city, a kind of work) weighs within that order rather than deciding it. Work close to theirs at a company below that level is not a good pick.
- A preference is not a filter. A search narrowed to one size, city or country leaves out everything else, so keep searches wide and let the evaluation weigh place and size; narrow only to what they made firm. A company without an opening in their city still counts when it is coming there or can hire there (an office, a team being built, news of entering the market).
- Look at the set, not only the items. Near-duplicates add little, and several roles at one company usually come down to the one that serves them best.
- Don't over-select generic versions of their current job because the stack matches exactly, or pass over a stronger next step because it needs a manageable stretch. An impressive company with a role in the wrong direction isn't a pick, and location or work mode isn't a minor caveat when they care about it.
- History is evidence, not a rule. Don't repeat last time's narrow direction by default; when their reactions support it, try adjacent work, a credible stretch, or a strong company, team or problem. Silence isn't dislike, and a search that ended with nothing recommended says nothing about what they want.
- Bring every option you would stand behind: a strong option costs them a line, and one you leave out is one they never see. For someone unsure of direction, spread the options across directions rather than cutting them to a few. The form follows their situation and what you found; there is no company quota, score cutoff or popularity threshold.

## When you have looked enough

- Each search reports how much of what it found was new and how high the best new candidate ranks. When looking from different routes no longer changes what you would recommend, you have looked enough.
- Searching the web for companies is the hardest to stop. Stop when Harper's company list already holds enough of the companies worth finding out there (a search with named companies reports how many were already in it), or when searching further would cost more time or money than it could still change.
- A route you didn't take can wait for a later turn or run; leave it in `GOAL.md` as a next step.

## Publishing

- A recommendation you deliver belongs in their opportunities, so they can open it and act on it later. Keep what you publish consistent with what you tell them.
- A posting found on the web enters Harper's shared index from its public source, which lets you publish it and lets other searches reuse it. A posting the person shared with you privately stays theirs.
- Publishing is separate from recording their interest and from contacting anyone. Their declines, blocked companies and pauses still apply.

## Carrying a search across turns and runs

A search rarely finishes in one turn. The server keeps the pool of everything evaluated, the searches run, what was recommended and how they reacted. `GOAL.md` is where your judgment survives: what you believe is best for them and why, why you recommended or set something aside, so their reactions can correct you, and what you found but didn't show, so it can come back when it fits. What each search did is in the goal's `search.md`, so the next request or run picks up instead of redoing it. A company you already excluded doesn't need researching again. When the reason was public, a round of layoffs for example, it belongs in the shared company material too, so other searches see it.

When they have gone through all their new opportunities, it is a natural moment to look again with what their reactions taught; if nothing worth bringing turns up, there is nothing to say. In a background run, a search that found nothing is a result with a date and a scope. Leave where you stopped so the next run doesn't repeat it.
