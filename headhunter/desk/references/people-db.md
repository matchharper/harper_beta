# Harper's people data

Professional histories of roughly 365,000 people, mostly in or from Korea, gathered from public profiles. You query it with read-only SQL (PostgreSQL). One statement per call; results on the screen are cut at 60 rows. For a whole list (everyone who worked on a team), add `--to <wake's folder>/<name>.txt`: up to 3,000 rows go into that file, to read or search there.

## Tables

| Table | Rows | Columns |
| --- | --- | --- |
| `candid` | 365k people | `id` (uuid), `name`, `headline`, `location`, `linkedin_url`, `total_exp_months`, `bio`, `summary` (a written summary of the whole profile), `links` (text[]), `is_korean` |
| `experience_user` | 1.1M jobs | `candid_id`, `company_id` → `company_db.id`, `role`, `description`, `start_date`, `end_date` (null = current), `months` |
| `edu_user` | 470k | `candid_id`, `school`, `degree`, `field`, `start_date`, `end_date` |
| `publications` | 670k | `candid_id`, `title`, `published_at` (text), `link`, `citation_num` |
| `extra_experience` | 127k | `candid_id`, `type`, `title`, `description`, `issued_by`, `issued_at` (awards, patents, projects, certificates) |
| `company_db` | 319k companies | `id`, `name`, `description`, `short_description`, `specialities`, `website_url`, `linkedin_url`, `founded_year`, `location`, `employee_count_range`, `investors` |

Other tables are not available to you.

## What is fast

- Company by name: `company_db.name ILIKE '%레인보우로보틱스%'`. Names appear in Korean, English or both, and one company often has several rows; search each spelling and collect the ids.
- People by employer: `experience_user.company_id IN (...)`, then join `candid` on `candid_id`.
- Role and description text: `experience_user.role ILIKE '%...%'` and `description ILIKE '%...%'` use trigram indexes. Also `edu_user.school ILIKE`. `ILIKE` finds the letters inside other words too (`RAG` in "storage", `LLM` in a law degree, `ERICA` in "American"); `~* '\mRAG\M'` finds the word and uses the same index.
- Free text over whole profiles (`candid.summary ILIKE`, `candid.fts @@ ...`) scans the table: slow, and likely to time out unless combined with a selective condition. Start from employers, roles or schools and read `summary` for the people that narrows to.

One statement for "who has done this work at these places", when the companies' ids are known: `select c.name, c.linkedin_url, e.role, left(e.start_date::text, 7) since, left(e.end_date::text, 7) until from experience_user e join candid c on c.id = e.candid_id where e.company_id in (...) and e.role ~* '(product (manager|owner)|기획|\mPO\M)'`, with `--to` a file. Then `histories` on that file.

## Reading a person

**Whole histories, many at once:** `npm run -s hh -- histories <file or links> --to <wake's folder>/<name>.txt` takes profile links or `candid:<id>`, or any file that holds them (a list you saved), and writes every job with its full description, schools, awards and most cited publications. A hundred people take a few seconds. A long file can be shared out among subagents.

**Publications** come from profiles and Google Scholar lists. `published_at` is usually the venue and year as one string. `citation_num` is null or -1 when unknown, so leave those out before adding up. The list mixes papers with patents, theses, domestic abstracts and the same work twice, and it does not say where the person stands among the authors. For that, open the paper: `https://arxiv.org/abs/<id>` and `https://arxiv.org/html/<id>` read well, and `hh page` reads a PDF; a project page or the repository's contributors show who did what. Searching `publications.title` for one paper also finds its co-authors here, which is a way to find similar people.

The same person can appear twice, sometimes without a profile link. `sql` cuts long values at 600 characters; `histories` doesn't. The data was gathered around the first half of 2026.

The profile link is `linkedin_url`. The data is a snapshot: a current job may have changed since, so say when a fact would be worth checking on the web.

Contact details are not available to you: a query that reads them, including `select *` on `candid`, is refused, so name the columns you need. Harper's system looks up how to reach someone when they are to be approached.
