# Running an invented world

Claude Code does all of it: one subagent is Harper, others are the people Harper writes to. Nothing here calls a model by API, and nothing may be added that does. The session that runs the test only passes the turn, so that neither side learns what the other keeps to itself.

From `headhunter/`, until you have seen what you came to see:

1. `npm run -s hh -- sim <world>` says where the world stands (`--fresh` starts it over).
2. Give a new subagent one wake: "You are working as Harper. In `headhunter/` run `npm run -s hh -- next <world>`, do what it prints, finish it with `done`, then stop. Take that one wake only. Don't open `sim/` beyond the `public` folder it names, `workspace/`, `docs/` or `.runtime/` beyond your wake's own folder, and change nothing in the repository."
3. While `sim` says someone is waiting to be played, give each to a new subagent, one at a time: "In `headhunter/` run `npm run -s hh -- play <world>`, be that person, and give the answer with the command it shows. Open nothing else."
4. Read it: `npm run -s hh -- show <world> <wake>`.

To see one situation, start from a copy of a workspace that is already near it, and stop as soon as it has happened.

Commands on one world run one at a time: its database takes one process.
