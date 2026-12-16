# Papers and labs

Commands that read public records, run from the `headhunter` directory. Anyone can use them, subagents too.

| Command | Gives |
| --- | --- |
| `npm run -s hh -- papers "quadruped locomotion" --since 2021` | Papers with at least one author in Korea (`--country any`, or another country's code; `--most 200` reads further). Who tends to be last author, who led the papers, with record ids and affiliations |
| `npm run -s hh -- paper 10.1109/lra.2026.3662534 ...` | What a paper says it did, its authors in order, and where it can be read for free. Takes several DOIs or arXiv links. Works for many papers whose own page is closed |
| `npm run -s hh -- group A5080397455 --since 2018` | Everyone who published with that person: years, how many papers they led, latest affiliation |
| `npm run -s hh -- author A5016125108` | One person's papers, newest first: place among the authors, venue, citations, affiliation on each, who they work with. Give a name instead to see who carries it |
| `npm run -s hh -- page <url>` | A page's whole text with its links. For lists: a web tool that summarises will leave people out. `--from 40000` reads on |

`papers`, `paper`, `group` and `author` read OpenAlex. Searches match words in titles and abstracts, so use two or three words at a time and several searches: "legged locomotion", "quadrupedal robot", "whole-body control", "magnetic climbing robot". There is a small free budget a day for this machine (a search is about a hundredth of it, a repeat is free); when it runs out, lab pages, Google Scholar, arXiv and DBLP still work through the web tools.

What the record gets wrong:

- It mixes people who share a name ("Jinwoo Kim") and splits one person in two. The id is a guess. Affiliation, subject and co-authors settle it. A record that holds several people is nobody's page: use the lab's page or the paper as that person's profile instead.
- The latest affiliation is the one on the latest paper: someone who left for a company still shows the lab until they publish again. Papers appear months after the work.
- Domestic conferences (제어로봇시스템학회, 한국로봇학회, 대한기계학회) are only partly there, and theses hardly at all. Search RISS, DBpia and KCI on the web for them. A master's thesis often names the exact thing someone built.
- Conference order is not contribution in every field; "equal contribution" is in the paper, not here.

Labs list members under names like Members, People, Team, 구성원, 졸업생, Alumni. Alumni entries often say where each went. A professor's news page says who defended and who won what, with dates.

An address someone put on their own page, their lab's page or a paper can be given to `open_conversation` as `address`, with the page that shows it. A paper's first page shows its authors' addresses, and `hh page` reads PDFs (`https://arxiv.org/pdf/<id>`) as well as arXiv's HTML version. The latest paper has the address most likely to be open: a school one may close after they graduate. Personal and university addresses are used, an employer's is not.
