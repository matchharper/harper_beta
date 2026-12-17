# Harper's database

All of it is yours to read, with read-only SQL (PostgreSQL): `npm run -s hh -- sql "<statement>"` or a file holding it. One statement per call. On the screen a result is cut at 60 rows and long values at 600 characters; with `--to <wake's folder>/<name>.txt` every row goes into that file, uncut, to read or search there. A statement stops after 60 seconds, because the same database serves the product.

## People gathered from public profiles

About 365,000, mostly in or from Korea, read from LinkedIn and Google Scholar, most of them in the first half of 2026.

| Table | Rows | Columns |
| --- | --- | --- |
| `candid` | 365k people | `id` (uuid), `name`, `headline`, `location`, `linkedin_url`, `total_exp_months`, `bio`, `summary` (the whole profile as text), `links` (text[]), `is_korean`, `last_updated_at` (when the profile was last read), `is_linkedin_deprecated` (gone from LinkedIn) |
| `experience_user` | 1.1M jobs | `candid_id`, `company_id` → `company_db.id`, `role`, `description`, `start_date`, `end_date` (null = current), `months` |
| `edu_user` | 470k | `candid_id`, `school`, `degree`, `field`, `start_date`, `end_date` |
| `publications` | 670k | `candid_id`, `title`, `published_at` (text), `link`, `citation_num` |
| `extra_experience` | 127k | `candid_id`, `type` (award, certification, patent, project), `title`, `description`, `issued_by`, `issued_at` |
| `company_db` | 319k companies | `id`, `name`, `description`, `short_description`, `specialities`, `website_url`, `linkedin_url`, `linkedin_company_id`, `founded_year`, `location`, `employee_count_range`, `investors` |

## People who signed up with Harper (Career)

About 11,000 people came to Harper themselves to find their next move, and told Harper's Career side what they want. They are the same Harper you are, so what they told it is yours to use inside Harper, and what they asked to keep stays inside. Leave out `talent_users.deleted_at` not null and anyone in `talent_test_accounts`.

| Table | What it holds |
| --- | --- |
| `talent_users` | `user_id`, `name`, `headline`, `location`, `bio`, `resume_text`, `resume_links` (text[]; their LinkedIn among them for about 6 in 10), `created_at`, `last_logined_at` |
| `talent_setting` | `user_id`, `status` (active, passive, stopped: Career's own pacing of its mail, which its system changes too, for instance when mails get no reaction or onboarding was left unfinished; `talent_activity_events` says who changed it and why, and it doesn't say whether they are looking), `blocked_companies` (companies they asked not to be shown to), `engagement_types`, `career_email_unsubscribed_at` |
| `talent_experiences`, `talent_educations` | their history as they confirmed it: `talent_id`, `company_name`, `role`, `description`, `start_date`, `end_date`; `school`, `degree`, `field` |
| `talent_contexts` | what they told Harper and Harper keeps about them: `talent_id`, `collection` (brief, memory), `label`, `content`, `deleted_at` |
| `talent_notes`, `talent_documents` (`extracted_text`), `talent_insights`, `talent_extras` | notes, résumés and other documents, insights |
| `talent_messages` | every conversation with Harper, calls included, in full: `user_id`, `role` (user, assistant), `content`, `message_type`, `created_at` |
| `career_email_messages` | mail between them and Career: `talent_id`, `direction`, `mail_type`, `subject`, `body_text`, `occurred_at` |
| `talent_opportunity_recommendation`, `talent_progress` | what Career showed them and how it went; `feedback`, `feedback_reason`, `feedback_at` are their answer |
| `talent_activity_events` | what changed on their account and who changed it: `source`, `event_type`, `summary`, `created_at` |

`histories talent:<user_id>` prints one of them whole: profile, history, what Harper keeps of what they said, their answers to openings, résumé. What they said in their own words is in `talent_messages`; read it before you write to them. A LinkedIn link or `candid:<id>` of someone who also signed up prints both.

## Everything else

Openings Harper knows (`company_roles`), what companies told Harper (`company_*`) and the rest of the product's tables are there too. `select table_name from information_schema.tables where table_schema = 'public'` lists them and `information_schema.columns` their columns.

## What is fast

- Company by name: `company_db.name ILIKE '%레인보우로보틱스%'`. Names appear in Korean, English or both, and one company often has several rows; search each spelling and collect the ids.
- People by employer: `experience_user.company_id IN (...)`, then join `candid` on `candid_id`.
- Role and description text: `experience_user.role ILIKE '%...%'` and `description ILIKE '%...%'` use trigram indexes. Also `edu_user.school ILIKE`. `ILIKE` finds the letters inside other words too (`RAG` in "storage", `LLM` in a law degree, `ERICA` in "American"); `~* '\mRAG\M'` finds the word and uses the same index.
- Free text over whole profiles (`candid.summary ILIKE`, `candid.fts @@ ...`) scans the table: slow, and likely to time out unless combined with a selective condition. Start from employers, roles or schools and read `summary` for the people that narrows to.
- Career users are few enough to search whole: `talent_experiences.description ILIKE`, `talent_users.resume_text ILIKE`.

One statement for "who has done this work at these places", when the companies' ids are known: `select c.name, c.linkedin_url, e.role, left(e.start_date::text, 7) since, left(e.end_date::text, 7) until from experience_user e join candid c on c.id = e.candid_id where e.company_id in (...) and e.role ~* '(product (manager|owner)|기획|\mPO\M)'`, with `--to` a file. Then `histories` on that file.

## Reading a person

**Whole histories, many at once:** `npm run -s hh -- histories <file or links> --to <wake's folder>/<name>.txt` takes profile links, `candid:<id>` or `talent:<user_id>`, or any file that holds them (a list you saved), and writes every job with its full description, schools, awards and most cited publications, and when the profile was read. A hundred people take a few seconds. A long file can be shared out among subagents.

**Fresh from LinkedIn, kept for everyone:** `npm run -s hh -- linkedin <links | candid:<id> | file> --to <file>` reads each profile on LinkedIn now, writes it into the tables above (someone new to Harper joins them) and prints the histories. A profile read in the last 30 days is not read again; the stored one is shown with the day it can be. About $0.002 a profile. Use it when what you decide turns on where someone is now and the stored profile is old, and for anyone you found outside the data.

**People Harper doesn't have:** `npm run -s hh -- linkedin-search` lists people on LinkedIn, ten a page (`--page`), by `--company` and `--past-company` (a LinkedIn company id, which is `company_db.linkedin_company_id` and often its `id`, or the company's LinkedIn page), `--school`, `--title`, `--location`, `--name`, `--company-words`, `--school-words`. Each line says whether the person is already in the data and when they were read. About $0.001 a page.

**Publications** come from profiles and Google Scholar lists. `published_at` is usually the venue and year as one string. `citation_num` is null or -1 when unknown, so leave those out before adding up. The list mixes papers with patents, theses, domestic abstracts and the same work twice, and it does not say where the person stands among the authors. For that, open the paper: `https://arxiv.org/abs/<id>` and `https://arxiv.org/html/<id>` read well, and `hh page` reads a PDF; a project page or the repository's contributors show who did what. Searching `publications.title` for one paper also finds its co-authors here, which is a way to find similar people.

The same person can appear twice, sometimes without a profile link. Contact details (`candid.email`, `talent_users.email`, `phone_number`) are in the database too. When you approach someone the system finds the address to use (`can_reach`); an address they published themselves that it may not have goes to `open_conversation` with the page that shows it.

What you learn about a person beyond their profile goes into their file in `pool/`, for every later search. `histories` names that file above the history of everyone who has one.
