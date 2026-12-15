# Harper's people data

Professional histories of roughly 365,000 people, mostly in or from Korea, gathered from public profiles. You query it with read-only SQL (PostgreSQL). One statement per call; results are cut at 60 rows, so aggregate or narrow instead of paging through.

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
- Role and description text: `experience_user.role ILIKE '%...%'` and `description ILIKE '%...%'` use trigram indexes. Also `edu_user.school ILIKE`.
- Free text over whole profiles (`candid.summary ILIKE`, `candid.fts @@ ...`) scans the table: slow, and likely to time out unless combined with a selective condition. Start from employers, roles or schools and read `summary` for the people that narrows to.

## Reading a person

`summary` and the list of their jobs with dates tell you most of what a profile says. The profile link is `linkedin_url`. The data is a snapshot: a current job may have changed since, so say when a fact would be worth checking on the web.

Contact details are not available to you: a query that reads them, including `select *` on `candid`, is refused, so name the columns you need. Harper's system looks up how to reach someone when they are to be approached.
