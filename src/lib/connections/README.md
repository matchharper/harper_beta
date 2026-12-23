# Connections

People ask Harper for people ("a backend engineer for two weekends", "someone to hire", "a PM to talk to"), Harper asks the people it thinks would be glad to be asked, and a few people can share a room with Harper for a team's hiring. There is one Harper: the same agent, with the same six tools, runs for the person who asks and for the person who is asked.

Team docs (Korean): `research_notes/Linkedin v2.0/docs/` and the Notion pages under "Linkedin v2.0". This file is the map of the code.

## Three things to know first

1. **Every run is one person's run.** A request is worked in the run of the person who made it, with that request's whole folder. The person who is asked gets a run of their own, which sees only the text the asking side wrote for them (`SHARE.md`) and why they came to mind. Nothing else crosses.
2. **Harper works with files, not with tables.** A request is a folder of Markdown files in the workspace. Harper makes a request by writing `requests/<name>/REQUEST.md` with the ordinary `write` tool. Tools exist only for the six acts that cross from one person to another.
3. **It is off in production.** `CONNECTIONS_AVAILABLE` in `types.ts` is false in production builds, and nothing else in the product changes for a person who does not have connections on. The dev server has it on for every account. Scripts, evaluations and tests have it for the people in the store's list (`scripts/connections.ts on <email>`), and only people in that list can be found and asked, on the dev server too.

## What Harper sees (one person's workspace)

```
MATCHING.md                      what this person would welcome hearing about; other people's side reads it
requests/<name>/REQUEST.md       a request of theirs: what they want and why, Harper's thinking (private)
requests/<name>/SHARE.md         the only text that leaves: what a person who is asked reads
requests/<name>/people.md        who it reached and where each stands (generated, read-only)
requests/<name>/SEARCH.md        more of what was found for the asker, when Harper also looks beyond the members (read-only)
asks/request-<id8>.md            a request from someone else that reached them (generated, read-only)
open/request-<id8>.md            a request its owner opened to everyone (generated, read-only)
rooms/<room>/ROOM.md             a shared space: what it is for
rooms/<room>/members.md          who is in it (generated, read-only)
rooms/<room>/files/<name>.md     material the team keeps there
rooms/<room>/requests/<name>/    the room's own requests, same files as above
categories/<name>.md             a category of their opportunities page: first line its title, the rest what belongs there
```

`src/lib/career/workspace/adapters/connections.ts` maps these paths onto the store and renders the generated files from the ledger (`views.ts`). A room's conversation is a run of the member who wrote, limited to that room's folder (`scope.within`). The first line of `REQUEST.md` is the request's title on the screens. In a chat or a room, `[[career_ui:{"type":"share","request":"requests/<name>/"}]]` on a line of a reply shows the file's own text (`src/lib/career/inlineUi.ts`, `ConnectionShareText.tsx`), so what the asker says yes to is what goes out. Outside its own home a request is called only by its id: the folder name is the asking side's own words. A write to `MATCHING.md` answers with the text other people's side now reads, because it is written in the middle of a private conversation.

## The seven tools

Defined in `src/lib/career/harper/tools/connections.ts`, described to the model in `src/lib/llm/toolDescriptions.ts`.

| Tool | What crosses |
| --- | --- |
| `find_people(request, query?, limit?, look_further?)` | Nothing. Shows cards of people the request may reach: profile and `MATCHING.md`, no name. With `look_further` it also starts looking for people who are not members. Only in runs without the asker. |
| `ask_people(request, people:[{person \| email, name?, why}])` | `SHARE.md` and the reason go to each person; each gets a run of their own. An `email` is someone who is not a member (see "People who are not members"); an address that is a member's is that member. Only in runs without the asker. |
| `answer_ask(ask, answer, note?)` | A yes sends the person's name and profile to the asking side. Also raises a hand on an open request. |
| `answer_person(request, person, decision, note?)` | `meet` connects the two: each side gets the other's name and contact and the other side's Harper is woken. Nothing is sent to either of them by this. `pass` ends it. |
| `pass_note(about, person?, note)` | Words from one side to the other, after a yes or a question. Times that would work for a meeting go this way. |
| `set_meeting(about, person?, start, minutes?, cancel?)` | Sets, moves or calls off the meeting of two connected people: one Google Meet room, a calendar invitation by mail to both, and a wake for the other side (see "Meetings"). |
| `set_request(request, state, note?)` | `asking` (look for people and ask them), `open` (anyone may raise a hand too), `closed`. |

**Looking is apart from the conversation, and starts when they ask.** In the turn where the person asks for someone (in chat, by email, in a room, or the button on the 요청 page for a request Harper offered), Harper writes `REQUEST.md` and `SHARE.md`, sets `set_request asking` or `open`, and shows them the text. That wakes their own Harper (`request_started`), and that run finds people and asks them (`startLooking` in `requests.ts`). Nothing waits for a yes to the text (Hojin, 2026-12-23: "글 확인 기다림 자체를 없애. 확인은 그냥 받는 거고, 찾는 건 별도로 찾는 거고"): what they change in it is what people read from then on, and `set_request` once more after `REQUEST.md` or `SHARE.md` changed starts a new look with them. Until then a request stood still in a state of its own ("글 확인 필요") until they confirmed the text; in a hire that held the desk up for a day while Harper told the founder the search was going on. The conversation never holds the profile of someone who has agreed to nothing. Until 2026-12-22 both happened in one turn, and about a third of 46 recorded replies told the asker something about the person just asked, whatever the instructions said. Harper writes to the asker from that run only when there is nobody it would ask. For a room's request the same run is a turn of the room itself (`lookForRoom` in `connectionWakes.ts`, `looking` in `roomTurn.ts`), so "there is nobody" is said where the yes was; it starts after the reply to that yes is posted.

The `note` of `answer_ask`, `answer_person`, `pass_note` and of a closing is what the caller wants the other side to know, not the text they get. `wordNote` (`src/lib/career/harper/crossingNote.ts`) writes that text in a small call that has none of the caller's files: it is given `SHARE.md`, what the two sides said since, the last exchange with the sender and the draft. The receipt quotes the words that went. If the call fails, the answer goes without a note and `pass_note` is refused; the draft never goes in its place. The one exception is a no that is Harper's own call: nothing of its reason goes, so it is kept as written.

The `why` of `ask_people` goes the same way (`wordReason` in the same file): from `SHARE.md`, the profile of the person asked and the draft, in the language that person reads. If it cannot be written they are asked without it. `SHARE.md` is the one text the caller writes itself, and the person who asked reads it before it goes to anyone.

A refusal comes back as a tool result (`Not done: …`) that says what to do instead; the list of refusals is the list of `ConnectionError`s in this folder.

Calls in one model response usually run together. A people tool and a file write in the same request folder run in the order the model called them (`careerToolCallGroups` in `src/lib/career/browser/concurrentPreparation.ts`), so `write SHARE.md`, `set_request` in one response works.

## What the code decides, and what Harper decides

The code checks only what would be wrong whatever the judgment:

- A yes, a decision to meet or to pass on someone who said yes, and opening a request to everyone need the person's own word: a message from them in this turn, or their click on the screen (`theirWord` in `tools/connections.ts`, `by: "person"` in `screens.ts`). A run that woke without them, a reminder they once set included, cannot do these.
- Nobody is asked for a request its person has not asked for: one Harper drafted by itself stays a draft until a turn or click of theirs starts it (`looking_started`, written by `startLooking`; `shareToTell` in `requests.ts`). What goes out is `SHARE.md` as it stands, so there has to be one.
- People are looked for and asked only in a run the asker is not in (`APART` in `tools/connections.ts`).
- A request never shows or reaches someone who works where someone on the asking side works, the asker themselves, a room's members, a person twice, a person who turned profile sharing off, paused Harper's contact or cannot be reached (no conversation, deleted). Test accounts and members never meet, in either direction (`keptFromAskingSide`, `mayReachPerson` in `people.ts`). The refusal gives one reason for all of these (`CANNOT_ASK`), so it tells nothing about the person.
- Nobody is kept from being asked for having left requests unanswered. How the last ones put in front of a member went (how many in a row have no answer, and from when to when) is told to their own Harper with the next ask (`unansweredBefore` in `people.ts`), which decides whether they hear of it. Only someone who told Harper to stop is left out (`peopleWhoSaidStop`). Someone with requests waiting for their answer is ranked lower, not kept out. An asking side is told none of this.
- A request someone else made is on a person's page only after their own Harper has read it for them and let it stand (`weighed`, written by `finishAskRun`), or after a day when that run failed (`reachedThem` in `screens.ts`).
- Why someone turned a request down stays on their own side. The asking side gets reasons only added up, without names, once three people declined (`turnedDownFor` in `views.ts`).
- Until a yes, the asking side sees a card without name or contact (`renderPersonCard`). Someone who declined or has not answered stays a `p_…` reference in `people.md`, with any note they sent, so Harper can tell what to change; why they came to mind appears there with their name, after a yes. The page never lists them and gets no count of them (`screenRequest`). A run that looks for people and then writes to the asker could still describe someone; that it does not is text (`people-request`).
- A change to `SHARE.md` is live for everyone who reads it. A run without the asker may make one, and its receipt says that the asker has not seen the change (`whoReadsIt` in `adapters/connections.ts`). Until 2026-12-23 such a run was refused and had to bring the change to the asker first, which was the same wait for a confirmation in another place.
- A closed request is looked for again only on the asker's word, and comes back known only to the people asked (`startLooking`).
- A person not yet answered gets no second message (`mayWriteTo`, `pass_note`).
- An answer keeps the `SHARE.md` it was given to (`PairState.read`). When the asking side changes the text afterwards, both sides' files show what the yes was said to, and the write's receipt says how many people it concerns. Telling them is Harper's call (`pass_note`).
- When a person's Harper said no without asking them, the reason stays on that person's side (`PairLine.kept` in `state.ts`).
- In a room, who may do what follows the member's role (`roomCan` in `state.ts`; the roles and their names are a company workspace's, `src/lib/org/permissions.ts`). An owner invites, takes people out and sets roles; an owner or admin writes in the conversation, answers for the room's requests, changes its files, name and Slack link; a viewer reads all of it and changes nothing. Whoever made the room is its owner, anyone else comes in with the role of their invitation (admin unless said), and a room always keeps an owner: the only one cannot leave or step down while others are in it (`rooms.ts`). When an account is deleted the room passes to whoever has been there longest (`leaving.ts`).
- News of a room's request goes only to people who are in the room now. If the member who made it has left, it goes to the member who has been there longest, and the other side's contact is not sent on (`askingSideNow` in `connectionWakes.ts`).

Everything else is Harper's judgment and lives in text: whether a request is worth a person's time, whom to ask and how many, when to bring something, what to write in `SHARE.md`, when to ask whether a request is still wanted. To change that behaviour, change the text below, not the code.

| Text | File |
| --- | --- |
| Who Harper is, for a person with connections | `src/lib/career/prompts/connections/opening.md`, `who-you-work-for.md`, `people-and-requests.md` |
| Finding someone for a person | `src/lib/career/skills/people-request/SKILL.md` |
| A request from someone else, open requests, `MATCHING.md` | `src/lib/career/skills/asks/SKILL.md` |
| Rooms, from a member's own conversation | `src/lib/career/skills/rooms/SKILL.md` |
| Harper inside a room's conversation | `src/lib/career/prompts/connections/room.md` |
| The first conversation after sign-up | `src/lib/career/skills/connectionsVariant.ts` and `prompts/connections/first-conversation-*.md` |
| What each wake tells Harper | `describeWake` in `src/lib/career/harper/connectionWakes.ts` |
| Harper writing by mail with someone who is not a member | `src/lib/career/prompts/connections/guest.md`, `src/lib/career/skills/outside-people/SKILL.md` |
| The words that go to the other side with an answer, a decision or a note | `src/lib/career/prompts/connections/note.md` |
| Why it was them, as the person asked reads it | `src/lib/career/prompts/connections/reason.md` |
| The default periodic run's job | `PERIODIC_WITH_CONNECTIONS` in `src/lib/career/harper/input.ts` |
| Screen names Harper may use | `buildConnectionUiNames`, `roomUiLabels` in `src/lib/career/prompts/textChatDisplay.ts` |

## Storage

Three tables (`supabase/migrations/20261222120000_harper_connections.sql`, not applied anywhere yet):

- `harper_files`: every file above, by stored path, with a revision.
- `harper_ledger`: append-only facts, written only when something crossed between people or a request or room came to exist (`FACT_KINDS` in `types.ts`). A fact with a `key` is recorded once, which is what makes "one ask per request and person" hold under retries.
- `harper_room_messages`: a room's conversation.

`store.ts` picks the store: Supabase in production builds, a folder of files elsewhere (`harper_beta/.local/connections/`, or `HARPER_CONNECTIONS_DIR`). Tests and evaluations use `setConnectionStore(new LocalConnectionStore(tmpdir))`. Where a request stands is never stored: `state.ts` folds the facts into it on every read.

## How the other side is woken

A tool call or a click returns `Wake`s (`requests.ts`). `deliverWakes` (`connectionWakes.ts`) starts a background run for the woken person (`opportunity_discovery_run`, trigger `career_connection`). That run is the woken person's own Harper: it reads the file named in the event and decides what to do, which may be nothing.

| Wake | Who is woken | Why | When the run starts |
| --- | --- | --- | --- |
| `request_started` | the asker's own Harper | they asked for the request (or asked again after it changed): look for people and ask them | at once, after the turn or click where they said so |
| `ask_received` | the person asked | a request reached them | in their contact hours (08:00 to 20:00, `schedules/contactHours.ts`); held until then |
| `answer_received`, `hand_raised` | the asker | someone said yes or raised a hand, or the last of the people asked said not now | the first at once; what follows within three hours is gathered into one run (`GATHERED`) |
| `answer_withdrawn` | the asker | someone who had said yes says not now, or deleted their account, before being connected | gathered the same way; dropped when the yes itself had not been told yet |
| `note_received` | the other side | a question or an answer | at once, each time |
| `decision_received`, `request_closed` | the person who said yes | the asking side decided not to go ahead, or closed the request | at once |
| `connected` | the person asked (and the member who made a room's request, when another member decided) | the asking side decided to meet: each has the other's name and contact, no meeting is set, nothing was sent to either | at once |
| `meeting_set`, `meeting_cancelled` | the other side | the meeting was set, moved or called off by this side's Harper | at once, each time |
| `before_meeting` | each of the two | the meeting starts within 24 hours (`BEFORE_MEETING_HOURS`); not when it was set inside that day | at once, whatever the hour, once per time set |
| `after_meeting` | each of the two | 30 minutes have passed since the meeting's end (`AFTER_MEETING_MINUTES`) | at once, whatever the hour, once |
| `person_available` | the asker | since Harper last looked, someone joined or what someone welcomes changed, and they are now about as close to the request as the people already asked (`lookAtNewPeople`, a daily pass without a model; the first pass only sets its mark) | once a day per request, in their contact hours |
| `category_fill` | the person themselves | they pressed 더보기 or made a category (see Categories). Not a `Wake`: `startCategoryFill` starts it | at once |
| `found_more` | the asker | a teammate wrote `SEARCH.md` (`scripts/connections.ts found`) | at once |
| `turned_down` | the person who declined | they tapped why on the page: their Harper sets down in `MATCHING.md` what it says about the next ones. No mail, no chat message | at once |
| `still_waiting` | the person who said yes | five days without a decision (`WAITING_WORD_DAYS`), or two days after the asking side chose someone else and said nothing to them (`PASSED_OVER_DAYS`); once each. That the asking side chose another person is also in their `asks/` file, without who | in their contact hours |
| `after_connection` | each of the two, separately | connected, no meeting set, and three days since anything happened (`AFTER_CONNECTION_DAYS`), once | in their contact hours |
| `request_quiet` | the asker | nothing happened on the request for some days (`QUIET_WAITS` in `requests.ts`): 3, then 4, then 7 days when nobody waits; 2, 3, 3 while someone who said yes waits for the decision; the next day once the asker chose one person and others who said yes have heard nothing. Asking more people does not start the count again. The wake says since when Harper looks, when it asked, who waits and for how long, how often silence woke it, when the next wake comes, and carries `LOOKING.md` | in their contact hours |

The wake says which time this is that silence wakes Harper for the request. How often to bring the same thing back to an asker who does not answer, and when to close, is Harper's judgment (`people-search` skill gives what to weigh, not a count). A request closed in a run without the asker after silence had brought them the decision is recorded as such (`closedUnanswered`), and the people who said yes read in their `asks/` file and their wake that the asking side did not answer and nothing was decided about them; the intervals are `quietWaitDays` in `requests.ts`. When a run about an answer starts, `joinGathered` adds what else has arrived for that request, so two answers a minute apart are one mail.

News of a room's request is first said in the room's conversation (`tellRoom`), and the member who made the request is then told outside it.

Held and gathered wakes are files (`held/<person>/<request>`, `told/<person>/<request>` for when news was last told). `tickConnections` starts them and finds the quiet requests. It runs with Career's other periodic scans (`collect_due` in `src/app/api/internal/career-agent`), does its work at most every 20 minutes, and one mark file decides which machine does it. `scripts/connections.ts tick` shows what is waiting; `--wake` runs it now.

Three things about these runs that are easy to miss:

- They run on the conversation's model, not the scheduled runs' one (`background/server.ts`). On the scheduled model 4 of 14 such runs ended without sending the mail the run exists for; on the conversation's model 0 of 9 did (2026-12-22).
- `trigger_payload.contactScope` says what kind of contact it is: `matching` for `ask_received` (Harper bringing something on its own, so a person who stopped Harper's check-ins gets no mail), `delegated_work` for the rest (news about something the person asked for or said yes to).
- When a person deletes their account their requests close, what others asked them is answered not now, they leave their rooms, and `MATCHING.md` is deleted (`leaving.ts`).

A run of this kind gives way to the person: it starts after an answer they are waiting for, and between two model steps it stops for a message of theirs and goes on afterwards, for at most three minutes (`ANSWER_FIRST_MS`, `personWaitsForAnswer` in `background/server.ts`; `yieldWhen` in `capabilities/runtime.ts`).

## Categories of the opportunities page

A category is one Markdown file the person and Harper both edit, the person in a small window on the page and Harper with its file tools. There is no field for employment type or pay and no tool for making one. 전체 is not a file: it is everything in the categories and everything outside them.

- **What is in it.** `categories.ts` keeps a small JSON beside the file: who made it and when, when it was last opened and filled, its saved search, and refs to what is in it (`role:`, `company:`, `open/…`, `asks/…`). Recommendations stay in their own table; a ref only points. Deleting a category leaves its items in 전체.
- **How something gets in.** `upsert_opportunities` with `category`. `search_opportunities` with `goal: categories/<name>` keeps one saved search per category, and `work` narrows it to contract, part-time or internship.
- **더보기 and a new category** start one run (`src/lib/career/harper/categoryRuns.ts`): the category's text, up to 12 postings already scored and not shown, up to 5 open requests. It adds up to 5 and sends no mail or chat message. One fill at a time per category. A category the person wrote on the page is their word: that run may change what they said before in `USER.md` (`HarperEvent.theirWord`), which no other run without them may.
- **The periodic run** stays one run per person. `src/lib/career/background/categoryCandidates.ts` splits its 15 candidates among at most 3 places, longest unfilled first, and leaves out a category with 5 or more unanswered items or one not opened or answered for 28 days. No model is used for that choice.
- **Scoring** is per person and posting, not per category: the category's text is not in the scoring input. So a condition stays in `USER.md`, which is, with the kind of work it is about, and is not moved into a category. Work beside a job has its own yardstick (`src/lib/career/matching/workBesideJob.ts`, `prompts/connections/work-beside-a-job.md`).
- **Privacy.** A category's text never reaches another person's run. What others may know goes in `MATCHING.md`, and writing that wakes the askers it may fit (`person_available`).

The numbers are constants at the top of `categories.ts`. One fill measured on 2026-12-22 took a minute and about $0.08.

## Meetings

Everything after two people are connected is each side's Harper, woken with what happened; code writes no message. The skills say what to do with it (`people-request` and `asks`, "Once the two are connected"; `outside-people` for someone who is not a member): ask each when they could meet, carry the times across with `pass_note`, and set the meeting once both said a time works.

- `set_meeting` (`meetings.ts`) opens one Google Meet room (`POST meet.googleapis.com/v2/spaces`, open to anyone with the link, since nobody from Harper is in it), records `meeting_set`, and mails each of the two a calendar invitation (an `.ics` attachment, `METHOD:REQUEST`). The mail's text is the facts only: who, when in the reader's time zone, the link. Set again it is moved: the room and the invitation's id stay and `SEQUENCE` goes up, so the calendar entry moves. `cancel` sends `METHOD:CANCEL` and leaves the two connected.
- Who the invitation was mailed to is recorded (`meeting_invited`) and shown in both sides' files, so a Harper knows whether its person already has the time and link. A test account, or a place mail is not sent from, gets none.
- The scan (`tickConnections`, called about once a minute by the Worker's `collect_due`) looks for meetings on every call, before its 20-minute mark: `dueMeetingWakes` finds each side that has not been woken for the day before or for 30 minutes after the end, and `meeting_woken` records it once per side and time. These two wakes do not wait for contact hours.
- A meeting that stands is looked after by those two wakes; `after_connection` is only for a pair with no meeting.
- The service account may open Meet rooms and may not write to a calendar (`calendar.events` answers `unauthorized_client`), which is why the invitation is a mail. Its keys are `HEADHUNTER_GOOGLE_SERVICE_ACCOUNT_EMAIL`, `HEADHUNTER_GOOGLE_PRIVATE_KEY` and `HEADHUNTER_MEET_USER`: read from `.env.meet.local` outside production, and needed in the web server's environment in production.
- Harper is not in the meeting. Whether it took place is not on record; the `after_meeting` wake says so.

## People who are not members

A request can reach someone who never signed up, and they can answer, be connected and meet without signing up (`guests.ts`).

- **Who they are.** A guest is a record in the connection store (`guests/<id>`: address, name, a reply token, locale and time zone taken from the asker until they say their own). Nothing is written to `talent_users`. The id is derived from the address, in the shape of a member's id, so pairs, facts and wakes are the same as for a member.
- **How they are asked.** `ask_people` takes an `email`. It is only offered in the asker's Harper's own run, like every ask. An address that belongs to a member is that member.
- **Their Harper.** A guest has no conversation, so the wake is a turn on the mail thread with them (`guestTurn.ts`, queued as `guestTurn` on the Career reply queue). Its input is `prompts/connections/guest.md`, the `outside-people` skill, the requests that reached them as the same text a member's Harper reads in `asks/`, and the thread. Its tools are `answer_ask`, `pass_note`, `set_meeting` and `stop_mail`. Its final text is the next mail; `PASS` sends nothing. A first line `Subject: …` is the subject of the thread's first mail.
- **Their word.** A yes is recorded only in the turn that answers a mail of theirs (`memberPresent`), the same rule as a member's own message.
- **Their replies.** Each mail's Reply-To is `ask+<token>@<reply domain>` (`guestAddress.ts`). `email/inbound.ts` and `email/runtime/reply.ts` route it by that address to `guestInbound.ts`, which adds it to the thread and runs the turn in the same job. It never goes through Career's sender lookup or sign-up.
- **Stopping.** Every mail carries one line on how to stop and a `List-Unsubscribe` header. The mail app's button, or saying so in a reply (`stop_mail`), stops everything: the guest is marked and the address goes on `external_contact_suppressions`, the list every mail Harper sends outside checks.
- **Whether to write is Harper's judgment.** No count and no waiting time is kept in code (Hojin, 2026-12-22). Each request that reaches a guest wakes their Harper, which reads "Mail with this person so far" (every mail that went and came back, with dates; `guestTurn.ts mailSoFar`) and the skill `outside-people`: someone who let mail pass is written to again only when the request is clearly better than what they let pass. When it does not write, it answers not now for them (`answer_ask`) and replies `PASS`; the asking side hears only that it is not now, as with a member.
- **Subjects.** A mail Harper begins with `Subject: …` on a turn nobody's mail started goes out under that subject as a new conversation (no `In-Reply-To`), so a better request does not arrive as a reply to mail they let pass. Without the line it stays under the last subject, and an answer to their mail always goes under theirs.
- **Limits code keeps.** Never asked after they stopped, never when on that list. A test account's request cannot reach a real outside address, and a member's cannot reach a reserved test address (`people.ts apart`).
- **Where mail goes out.** Only from a production build (`guestMailGoesOut`): replies come back through production's webhook, so a mail sent from a developer's machine could not be answered. Elsewhere Harper's mails are kept in the thread (`delivery: "recorded"`); `scripts/connections.ts guests <address>` prints it and `guest-reply <address> <text>` answers as them.
- **One turn at a time.** A reply of theirs and a note from the other side can come at the same moment. The turns run one after the other (`guest-busy/<id>`, `takeTurn`), and their mail enters the thread when its turn begins, so the second turn reads the mail the first one wrote. A turn that waited 150 seconds fails and its queue or mail job brings it back.
- **Not built.** A page to answer on without an account, joining a guest's records to their account when they sign up later, a way to keep the time zone and language a guest tells Harper (invitations name the asker's zone; the attached `.ics` shows in their calendar's own), and a ceiling on how many outside addresses a request or a day may mail (Harper judges it).

## Looking beyond the members

How wide Harper looks is Harper's own work: the asker is not asked, told or shown anything about it (Hojin, 2026-12-22). They hand over one search, see the one text people are told (`SHARE.md`), and hear when there is someone. So the words for it are only where the asker is not: in `find_people`'s description and results, which exist only in runs without them, and in `widerSearch.ts`. `people.md`, the index lines, the wakes and the pages do not say it.

`find_people(look_further: true)` records since when (`widened`) and lists nobody. The looking itself is Harper's, in the same run and the ones after it: `web_search` (category people) and `open_url` for people whose public work shows what the request needs, then `ask_people` with the mail address they publish for work, with `about` (who they are in a line or two) and `link` (their own page). Harper has no profile of such a person, so `about` and `link` are what the asker reads once they said yes. Someone the asker named is `named` and known to the asker from the start; someone Harper found is unknown to them until a yes, like a member, and no page or file on the asking side says who is a member. How to look is in `skills/people-search`, which comes only with a run without the asker (`harper/input.ts`); the conversation's `skills/people-request` has nothing about it. `LOOKING.md` in the request's folder is Harper's note from one such run to the next (whom it considered and left out, where it looked, what it means to do), shown with every wake on the asking side and never in a turn the asker is in. A teammate can still bring people: `scripts/connections.ts wider` lists the requests, each with a brief made from its files as they are now, and `found <request id> <file> [--wake]` writes `SEARCH.md`, in Harper's voice and without saying where the people were found.

## Matching

`find_people` compares everyone who can be asked with the request by meaning, in one call (`peopleSearch.ts`): each person's card and `MATCHING.md` is embedded once (`text-embedding-3-small`, 512 dimensions, kept under `index/people/` and made again only when the text changed), and the result says how many were compared, how close the first, the last and the middle one are, how many follow, and how often asks get answered (`rates.ts`). So one call tells Harper whether anyone inside is near the request. When meaning cannot be compared the order falls back to shared words, and the result says so. `people.ts` ends with the two functions matching plugs into: `findPeopleForRequest` (people for a request) and `findRequestsForPerson` (requests for a person who joined or whose `MATCHING.md` changed: only those where they are about as close as the people already asked). Replace their bodies, keep their signatures: Harper reads the cards and decides whom to ask. Every call reads all vectors; with tens of thousands of people this belongs in the database (pgvector). `leaving.ts` does not delete a leaver's vector yet.

## Screens

`screens.ts` builds what the pages show from the same views as Harper's files, and performs the buttons. Pages: `src/components/career/connections/`.

| Address | Page | File |
| --- | --- | --- |
| `/career/history` | 기회: the category row, 더보기, asks waiting, open requests | `ConnectionCategories.tsx`, `ConnectionOpportunities.tsx` in `CareerHistoryPanel.tsx` |
| `/career/requests` | 요청: the person's own requests by whose turn it is (their answer needed, going on, closed) | `ConnectionRequestsPage.tsx`, `ConnectionRequests.tsx` |
| `/career/requests/<name>` | one request: where it stands, the people who said yes (each opens a profile), the text others read and who it reaches, closing and reopening, what happened so far | `ConnectionRequestDetail.tsx` |
| `/career/rooms` | the rooms they are in, and making one | `ConnectionRoomsPage.tsx` |
| `/career/rooms/<slug>/<chat\|requests\|files\|settings>` | one room; a request of the room is at `requests/<name>` | `ConnectionRoomPage.tsx`; its menu is `RoomRail.tsx` |
| `/career/rooms/<slug>/settings` | members and their roles, invitations not used yet, Slack, the room's name | `ConnectionRoomSettings.tsx`, `ConnectionRoomSlack.tsx` |

Which tag, color and button a request gets is decided in one place, `requestStatus.ts` (`requestStanding`): the asking side's turn when someone who said yes waits or Harper offered a request they have not asked for ("Harper 제안"), otherwise going on or closed. `screens.ts` sends only people who said yes (waiting, connected, passed, or waiting when the request closed) and what happened, in order (`ScreenEvent`); nobody is named before a yes.

Inside a room the personal menu, chat and settings are not drawn at all (`CareerWorkspaceScreen.tsx`). Someone invited who is new to Harper keeps the room's address through sign-up (`src/lib/career/signupDestination.ts`) and gets connections turned on when they first open it (`openScreens` in `screens.ts`; it does nothing in production builds).

 API: `src/app/api/talent/connections/`.

## A room's Slack

A room can be linked to channels of a Slack workspace through the same Slack app a company workspace installs (`roomSlack.ts`; the install returns through `/api/org/slack/callback`, events come in at `/api/internal/slack/events`, both of which take the room's branch only when connections are on and the state or channel is a room's). News of the room's requests that Harper says in the room is posted to every linked channel (`tellRoom` in `connectionWakes.ts`). A member who may write in the room can call @Harper in a linked channel: their words become a message of the room's conversation and the answer goes to the room and to that Slack thread; the Slack account's email has to be a member's. A channel belongs to one room, and never to a room when a company workspace uses it. The install is kept in store files Harper's own tools never reach (`slack/<room id>` with the encrypted bot token, `slack-channels/<team>/<channel>`, `slack-seen/…`), so it needs no table. Nothing of it has run against the real Slack: the install round trip, events, and the room's reply from a mention are tested only with a stand-in (`roomSlack.test.ts`). Before it is on in production the event route needs a queue or a time limit for the room's reply, which runs after the response.

## Running it locally

```bash
pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/connections.ts on <test account email>
```

Every account that signs in on the dev server has the screens, Harper's tools and the prompt sections without this command. The command puts a person among those who can be found and asked, so the other side of a request is one of them. Test accounts are shown only to test accounts, so a request made from a member's account finds nobody here. Unit tests sit next to the code (`*.test.ts`). The scenarios that run the real models are `docs/evaluation/harper-redesign-comparison/scenarios-connections-2.json` (fourteen people's situations from start to end); its README says how to run them, and `scripts/evaluation/harperComparison/connectionBoundaries.ts` checks a run for anything that crossed and should not have.

## What is not built, and known limits

The company product (`/company`, `/org`, company Slack) is untouched: company roles are not requests yet, and its sign-up path is separate. Fees and a human reading the first messages before they go out are not built. Harper does not join the two people's Meet. The list of known limits, with what each would take, is in the Korean design doc (`3-design.md`, "알려진 한계" and "운영에 켜기 전에 할 일").
