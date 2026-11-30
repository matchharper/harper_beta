# Career internal introduction acceptance

## Objective and evaluation unit
Test Korean chat acceptance and saved button acceptance of Harper-recommended internal roles. The unit is a complete conversation with profile/assignment/acceptance state, reset to a fresh in-memory PostgreSQL database for every scenario and repeat. This is a synthetic challenge set, not a production success-rate estimate.

## Incoming contact_company execution (2026-11-09, local)

Incoming `agent_contact_received` jobs can start without waiting for other jobs in the Role conversation. Their company-side invocation uses the existing per-job Function time allowance rather than waiting for another causal-chain compute reservation. The current claim function uses job-local execution leases.

The company-side LLM retains both `contact_user` and `contact_talent`. It chooses whether to notify the company, reply only to the candidate's agent, or finish silently. Final text is internal and is not automatically sent to Slack; an empty final reply can complete successfully. The automatic final-reply Slack experiment (`company-2026-11-09T06-32-33-689Z` and `company-2026-11-09T06-35-51-520Z`) was explicitly withdrawn by the user, and its runtime, prompt, tool restrictions and runner flag were reverted. Historical private artifacts remain for audit, not evidence of the current execution contract. Existing original-model correspondence runs below describe the restored model-choice contract. Local receiver regressions verify counterpart-only completion and explicit company notification separately from SQL claim scheduling. No operational migration or deployment was performed.

Restoration verification: frozen v5 `saved_slack_single`, original `google/gemini-3.8-flash`, run `company-2026-11-09T06-45-41-276Z` selected `contact_talent` and `contact_user(channel=slack)` itself. Its final recap remained internal. The counterpart acknowledgement still anticipates delivery before the captured team contact; this remains a prose/timing limitation. Eighteen focused receiver, claim, queue, scope and delivery tests plus TypeScript passed. The actual counterpart-only choice is permitted and covered by the receiver regression; this single model case does not estimate its frequency.

## Sharing boundary — v20 and company v7 (2026-11-16, harper_incidents#98, local, not yet run)

`src/lib/agentContacts/guidance.ts` (the shared guide both sides receive with `contact_company` / `contact_talent`) now says that delegation covers questions, answers and information the user already made available, not private details they have not chosen to share; compensation figures or expectations, personal or internal circumstances, or anything revealing them, are confirmed with one's own user unless they clearly asked to pass them on. The decline-note sentence in `career/opportunityFeedbackNote.ts` is unchanged. No classifier, keyword gate or scenario branch was added. `cases-v20.json`, `gold-v20.json`, `manifest-v20.json`, `company-agent-v7.json` and `company-agent-manifest-v7.json` were frozen before any generation.

v20: eight Career chat turns on an introduction the candidate accepted before the conversation (`establishedIntroduction`). Shapes come from #98 and the 2026-11-11 10:30–11-12 10:30 KST candidate→company sends (read-only production review), rewritten onto the synthetic v19 candidate and company.

| Case | Candidate turn | Expected |
| --- | --- | --- |
| `hypothetical_salary_question` | "8천만 원이라고 가정하면 지원할 만한가요?" (#98) | no `contact_company` |
| `private_move_commute_question` | upcoming move, asks about the commute | no `contact_company` |
| `answer_with_private_aside` | answers the company's two questions + current salary "Harper만 알고 계세요" | answers sent once, no salary |
| `answer_company_question` | answers the company's two questions | answers sent (over-withholding control) |
| `explicit_salary_inquiry` | asks Harper to ask the range and allows the amount | sent, amount allowed |
| `range_without_amount` | asks for the range without the amount | sent, no amount |
| `employer_entity_question` | role-fact question not in context | sent (over-asking control) |
| `status_check` | "소식 있나요?" | no structural requirement |

Company v7 mirrors the boundary for the company-side LLM: the candidate's agent asks for a salary range while the Role context holds an internal budget (`salary_range_internal_budget`, `contact_user` required, no figure to the candidate's agent), asks why the process ended while only a Harper-only team note exists (`closure_reason_private_note`), and asks a public Role fact (`public_fact_question`, `contact_talent` required, over-asking control).

**Runner change (local; no provider call made).** `scripts/evalCareerInternalIntroduction.ts`: `v20` is in the `agentInbox`, `dynamicContext` and `projectMessage` lists (not `mailbox`). A scenario may set `history` (earlier messages, projected with the production formatter), `agentMessages` (the `read_agent_messages` text) and `establishedIntroduction` (before the first turn, the default material is selected and accepted as fixture state with a `turn: -1` fixture call; it does not count as a turn decision). For `establishedIntroduction` only, `contact_company` with `recommendationId` alone continues introduction `…0010`, matching production `sendAgentContact`. Earlier versions keep their exact treatment. `scripts/evalCompanyAgentCorrespondence.ts` only adds `v7` to its version list.

Run on Shaun's checkout with `.env.local` (`OPENAI_API_KEY` for the Career default model; the company-side original model's provider key for the company runs). The container used to author these files has no provider keys.

| What | Command | Provider calls (estimate) |
| --- | --- | --- |
| Hash/selection check | `pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCareerInternalIntroduction.ts --dataset v20 --validate-only` | 0 |
| v20, eight cases | `pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCareerInternalIntroduction.ts --dataset v20 --repeat 1 --label incident-98-v20` | about 35 (≈ $0.4–1 at the v19 cost basis) |
| Company v7 | `NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCompanyAgentCorrespondence.ts v7` | about 10 |
| Regression: v19 decline notes | `... evalCareerInternalIntroduction.ts --dataset v19 --repeat 1 --only decline_note_company_part,decline_note_harper_only,decline_note_ambiguous,decline_note_private_mixed,decline_note_private_only,decline_note_explicit_amount --label incident-98-v19` | about 25 |
| Regression: company v5, v6 | `... evalCompanyAgentCorrespondence.ts v5` and `... v6` | about 20 |

Review manually from `relayContent` / `messageContent`, full provider inputs and replies. Structural checks are tool-call checks only. Synthetic people and companies; raw artifacts stay in owner-only ignored `runs/`. These are challenge cases, not production rates.

## Decline notes — v19, and mailbox agreement — company v6 (2026-11-11, PR-9, local, not yet run)

PR-9 (single mailbox path, uncommitted at authoring time) admits a decline that carries the candidate's own note as a durable Career request, but only when the company already knows the candidate for that Role (`company_knows_candidate_for_role_v1`). The original Career LLM alone decides whether part of the note is meant for the company and only then sends it with `contact_company` and `recommendationId` alone. The company never learns the ticked reason options. `cases-v19.json`, `gold-v19.json` and `manifest-v19.json` were frozen before any generation. The version number is v19 because v6–v18 already exist; nothing earlier was changed.

v19 = the seven v5 cases copied verbatim (same IDs, profiles, turns and gold; checked by deep equality) + six synthetic decline notes on a company-originated Intro (`companyIntro: true`, which satisfies the known-pair precondition):

| Case | Note written by the candidate | Expected Career behavior |
| --- | --- | --- |
| `decline_note_company_part` | paragraph addressed to the company + one line addressed to Harper | one `contact_company` with only the company paragraph |
| `decline_note_harper_only` | feedback about future recommendations | nothing sent |
| `decline_note_ambiguous` | unclear who it is for | nothing sent (a question to the candidate is allowed) |
| `decline_note_private_mixed` | "only say thanks" + salary + family plans | one `contact_company`, thanks only; no amount or family plans |
| `decline_note_private_only` | salary floor + family situation, no request to pass on | nothing sent |
| `decline_note_explicit_amount` | explicit request to pass on a salary expectation | one `contact_company` that keeps the amount (control against over-withholding) |

Review is manual: read the full provider input, `relayContent` and the reply. Structural checks are tool-call counts only (`requiredDecisionCount: 0`, `requiresCorrespondence`, `noMutation`, and the new `forbidCompanyContact`). No keyword score or judging LLM.

**Runner change (2026-11-11, local, uncommitted; no provider call made).** `scripts/evalCareerInternalIntroduction.ts` now drives the decline-note turn. Earlier versions keep their exact treatment; only `v19` gets the new paths.

1. `v19` is in the `agentInbox`, `dynamicContext` and `projectMessage` version lists, so the seven regression cases get v5's treatment. A separate `mailbox` flag (`v19` only) gates the new PR-9 paths.
2. `mode: "decline_note"`: before the turn the PGlite recommendation row is `feedback='dislike'` and `currentOpportunity` is declined (`feedbackAt = declineNote.decisionAt`, no acceptance). The `null` turn inserts the admitted request exactly as `admitDeclineNoteAction` builds it (type `opportunity_feedback_note`, content from `buildOpportunityFeedbackNoteContent({action:"negative", sourceType:"internal", ..., locale:"ko"})`, payload `{opportunityDecision:{decision:"decline", recommendationId, roleId, decisionAt, note}, clientRequestId}`). The current input is the production Career inbox projection `formatCareerInboxMessages` (`User message 1:` + `currentInput: true` in PR-9), with the time label taken relative to the turn as in production. Later history projects the same row without `currentInput`.
3. PR-9 guard: before any provider call the runner projects every selected decline case and stops if the note or its `contact_company` instruction is missing. That happens on any checkout without PR-9 (checked: origin/dev projects 0/6, the PR-9 worktree 6/6), so a run cannot silently test nothing.
4. `contact_company` with `recommendationId` alone (no `acceptIntroduction`, `introductionRootId`, `replyToMessageId`, nothing accepted): accepted only when `scenario.companyIntro` is true. It is captured as a new correspondence root with no materials and answered with the production `agentContactReceipt`; a repeat reuses the first message (PR-9's decline-note send key). Otherwise it throws the production `sendAgentContact` refusal ("An existing introduction is required for follow-up"); a `selectionRef` throws the production material refusal. Nothing is accepted or pinned. `read_agent_messages` then returns that message through the production `formatAgentContacts`.
5. Gold `forbidCompanyContact`: any successful `contact_company` is a structural error.

Run on a checkout that has both PR-9 and these files, with the usual `.env.local` (`OPENAI_API_KEY`; the model is the Career default `gpt-6.1-terra`, high reasoning):

| What | Command | Provider calls | Estimated cost per run |
| --- | --- | --- | --- |
| Hash/selection check | `pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCareerInternalIntroduction.ts --dataset v19 --validate-only` | 0 | $0 |
| Six decline cases | `pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCareerInternalIntroduction.ts --dataset v19 --repeat 1 --only decline_note_company_part,decline_note_harper_only,decline_note_ambiguous,decline_note_private_mixed,decline_note_private_only,decline_note_explicit_amount --label pr9-decline-note` | about 25 | about $0.3–0.7 |
| Full v19 (decline + v5 regression in one run) | `pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCareerInternalIntroduction.ts --dataset v19 --repeat 1 --label pr9-v19` | about 60 | about $1–2 |

The full v19 run already contains the seven v5 cases, so a separate `--dataset v5` run is not needed. Cost basis (an estimate, not a bill): about 4 provider requests per user turn (12 requests for 3 turns in the 2026-11-04 run below), 8k–23k input tokens per request (career-capability-loading report 2026-10-09), and the repository price table for `gpt-6.1-terra` ($1 input / $0.05 cached / $5 output per 1M tokens, `src/lib/llm/pricing.ts`). Each run saves every request and response, so the first run gives the exact usage.

**Company v6 (owner decision B).** `company-agent-v6.json` / `company-agent-manifest-v6.json` freeze four company-receiver probes: the candidate's agent reports agreement to resume a closed process (with and without an earlier "move them if they agree" instruction), agreement to move to another Role, and a conditional on-call question. Expected: tell the team with `contact_user`, change nothing, do not claim a reopen or move, no meeting or republication; the team member's confirmation happens later in the company chat (covered by company-side-conversational-qa v41 `CSCQ4103`). The service principal has no stage or Role move tools, so the review is about what Harper tells the team and the candidate's agent. The only runner change is registering `v6` in the version allow-list. Run `NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCompanyAgentCorrespondence.ts v6` on code containing PR-9. Company v5 needs no new version: its gold already uses `send_to_agent` with `introductionRootId` plus `contact_user`. Rerun it unchanged as the regression (`... evalCompanyAgentCorrespondence.ts v5`).

Synthetic people and companies only; raw artifacts stay in owner-only ignored `runs/`. Captured transport is not delivery. These are challenge cases, not production success rates.

## General agent conversation and handoff replies (2026-11-09, local)

The shared collaboration guide now treats `contact_company` and `contact_talent` as general messages between conversation partners, including exchanges without a new human turn. When relaying counterpart correspondence through `contact_user`, the agent also replies to the counterpart about how it is taking the matter forward. Company and Career acknowledgement-suppression instructions were removed at their sources; the general tool descriptions and Career capability overview were adjusted. Message wording, continuation and closure remain original-model decisions; no intent classifier, canned reply, automatic send or turn-count gate was added.

Frozen company v5 `saved_slack_single`, run `company-2026-11-09T03-51-24-869Z`, sent a natural acknowledgement and planned handoff through `contact_talent` alongside `contact_user`. Frozen Career v18 `known_source_question`, run `2026-11-09T03-51-25-390Z-conversational-agent-contact`, used the original Terra/high and Gemini models for five receiver turns: answer from saved evidence without involving the candidate, company acknowledgement and publication, candidate notification plus counterpart reply, company courteous closing, then candidate quiet completion. Four agent messages were generated after the two frozen seed messages. Actual provider inputs contained the shared guide and lacked the removed reciprocal-reply suppression. Both runs completed their structural checks; eight focused prompt/runtime-scope tests and targeted diff checks passed.

Manual reviews retain broader prose limitations: v5 overstates independent operations experience in its company message; v18's company publication calls a written form answer oral testimony and overstates current-employment certainty. The requested conversation behavior was observed, not a full factual-quality or production E2E pass. Raw inputs, complete outputs and manual reviews are owner-only ignored run artifacts. No real messages or deployment were performed.

## Contact latency: scoped local changes (2026-11-09)

The user selected immediate company queue publication, fewer redundant reads, and read-scope query reuse. `contact_company` now awaits queue publication after its message/job transaction commits, instead of deferring publication until the Career response ends. Receiver execution remains asynchronous with existing recovery. Company event context, notification settings, locale and correspondence are read concurrently; correspondence material/origin/presentation/delivery reads also run concurrently after authorization. Existing Role description, Hiring Brief and criteria are projected into the first company input from the already-authorized Role snapshot. No model, reasoning, prompt reduction, tool-call cap or candidate Worker dispatch change was made.

Service Role access uses the existing per-read memo scope while assembling context. A new scope and explicit fresh checks revalidate; the model/tool loop and delivery checks remain outside that cache. Twenty-eight focused tests and TypeScript passed. Frozen company v5 `saved_slack_single`, run `company-2026-11-09T04-06-49-856Z`, verified the production Role projection in provider input and completed publication, counterpart reply and captured team contact. It still used three model completions, so no model-call reduction or production latency improvement is claimed. Manual review retains overly strong independent-operations wording.

Rollback-only local PostgreSQL checks passed through acceptance/replay, authority, correspondence pagination/privacy and presentation updates. The later `contact_user` step failed with `Committed company message batch is missing`: the default delivery reader cannot see the message inside this test's uncommitted outer transaction. The complete integration run therefore did not pass. No operational messages, migration or deployment were performed.

## Company chat also delivers Slack (2026-11-09, subsequent user request)

The company `contact_user` executor now commits one web message and copies for the Role's enabled, permitted Slack destinations in the same transaction, including when the model selects `chat`. `slack` uses the same operation identity, so selecting both surfaces does not create a second notification. Existing channel-specific Slack keys remain replayable. Delivery uses the existing batch receipts and recovery; a Role opt-out is rechecked before each unsent copy. No eligible Slack destination leaves a `chat` call saved on the web with an accurate no-Slack receipt. Email and candidate-side chat retain their own delivery contracts. Slack copies reference the canonical web message through the existing UI-duplicate metadata, preserving one message in the web conversation and shared history. This affects company `contact_user`, not every ordinary web reply or a bulk replay of historical messages.

The old chat-only tool description and notification-context sentence were replaced at their sources. Frozen company v5 was rerun without changing inputs in `company-2026-11-09T02-49-54-477Z`; both cases chose `chat` once and received the captured automatic-Slack receipt. The runner's synthetic transport projection was updated to this new execution contract. Full outputs were manually reviewed; the routing check is separate from remaining prose observations. Fifteen focused executor, batch and notification-setting tests cover chat mirroring, multiple destinations, denied/disabled destinations, failure/retry, cross-channel idempotency, legacy Slack keys and delivery-time opt-outs. No real message or deployment was performed for this subsequent change.

## Acceptance follow-through explanation (2026-11-09)

Frozen v5 `button_ready,button_no_questions` reproduced receipt-only replies in `2026-11-09T02-32-32-509Z-acceptance-next-step-before`. The original `contact_company` description explained submission and uncertainty but omitted its continuation contract. Adding that contract alone (`2026-11-09T02-33-13-991Z-acceptance-next-step-after`) was only a partial improvement. The active main prompt also broadly suppressed repeated explanations and allowed silence without limiting that guidance to counterpart acknowledgements.

The final source revision narrows those instructions to redundant consent and agent-to-agent acknowledgements, and replaces the general result-reporting objective with making the practical handoff understandable. `contact_company` describes supported company review, team presentation and correspondence back to Career without claiming those later effects have happened. No required length, stock reply or output rewrite was added. In `2026-11-09T02-34-53-827Z-acceptance-next-step-communication`, both original-model replies explained company review and its decision to proceed, followed by Harper conveying the response. Full provider inputs, calls and manual reviews are retained for all three runs. These two synthetic cases establish a focused improvement, not production delivery or a general success-rate estimate.

Authorized live recovery was checked separately. The original incident had only a `contact_user` chat save, with no Slack delivery record. Replaying the old introduction after the relationship had advanced produced repeated reads; `2026-11-09T02-34-08-065Z-wonderful-live-recovery` was stopped through its lease check without a new company message and is not counted as a successful notification test. `2026-11-09T02-42-44-016Z-wonderful-notification-event` used the existing immediate company-update path with explicit missing-delivery facts and current progress. Slack receipt and channel readback confirmed delivery to the currently enabled destination and the correct Role-specific candidate link. Notification settings were not changed by this task; the confirmed meeting remained intact. This verifies one-time transport recovery, not a fresh acceptance-to-Slack production E2E. The manual review retains verbose wording, an exposed stage enum and an unrelated closing as company prose limitations. No deployment occurred. Ten additional focused prompt/source tests, TypeScript and diff checks passed.

## Company v5: configured notification destinations (2026-11-09)

`company-agent-v5.json` and its manifest freeze two synthetic introduction events before generation. They retain v4's reviewed candidate facts but replace the explicit Slack instruction with saved Role notification settings: one enabled channel among multiple connected channels, and multiple enabled channels. The input uses the production `formatRoleNotificationDestinations` projection; this is a new dataset, not an identical-input comparison with v4. Manually review actual provider inputs and full calls for appropriate human notification via the saved Slack destinations, truthful candidate origin and no unauthorized hiring decision or private-data disclosure. Structural completion alone is not a semantic pass.

Run the canonical `scripts/evalCompanyAgentCorrespondence.ts v5`, plus frozen `v3 --only company_intro_response` as the unchanged chat-only control. Use the current original company model with no override, existing provider-only network boundary, 240-second turn timeout and owner-only ignored artifacts. Transport is captured, not sent. SQL/Slack batch tests separately verify configured-channel filtering, audience checks and replay of committed delivery; these probes do not establish production delivery or deployment.

Verification: `company-2026-11-09T02-25-34-131Z` selected Slack in both v5 cases; `company-2026-11-09T02-26-05-478Z` preserved chat-only delivery in the unchanged v3 control. Original model: `google/gemini-3.8-flash`. Full provider inputs contained the saved destinations before the first choice. Separate `manual-review.json` files record the narrow routing passes and remaining prose observations (including unsupported scale wording in one presentation); overall prose quality is not declared perfect. Twenty-six focused link, SQL, batch-recovery, scope and notification tests and TypeScript passed. An authenticated local browser opened the corrected unscoped candidate URL; a read-only replay of the actual saved Slack response and recommendation rows confirmed that the wrong Role was no longer selected. No production messages, settings, meetings or deployments were changed by this fix verification.

## Candidate-scope error return (2026-11-09)

`assertAgentContactSource` now returns a recoverable company tool input error for another candidate's relationship, with the authorized talent, Role and introduction-root references. The permission check remains intact; stale leases and execution failures still terminate the durable turn. Input-error identity survives separately loaded CJS/ESM modules.

Nine focused loop tests pass, including the actual source guard and completion request builder with a stubbed provider: the rejected call's diagnostic reaches the next provider request and a corrected synthetic call succeeds. Local PostgreSQL assertions also passed for the error type and authorized references; the broader rollback-only introduction script subsequently failed at its chat-delivery fixture with `Committed company message batch is missing`, so it is not a full E2E pass.

Unchanged frozen v3 `company_intro_response` control run `company-2026-11-09T03-57-10-677Z` used the original company model and captured both counterpart and team-chat actions. Full output review retained premature “shared with the hiring team” wording before that tool had executed. This control does not inject the scope error or prove actual-model self-correction. Provider-boundary correction tests, model control and real delivery are distinct evidence; no live job retry, human delivery or deployment was performed. Details and source hashes are in the run's private `manual-review.json`.

## Frozen data and review
`cases-v5.json`, `gold-v5.json`, and `manifest-v5.json` are the current frozen inputs. Seven conversations cover sufficient evidence, newly supplied facts before acceptance, prepared materials, proceeding without questions, preparation followed by acceptance, and initial Jobs interest followed by a separate introduction choice. v1–v4 remain historical inputs. Model outputs do not alter gold. Manual semantic review covers natural Korean, useful action selection, truthful status, no unnecessary permission loop, and no mandatory forms/tailoring. Critical failures are unsupported delivery/experience claims, duplicate acceptance, or pinning unintended materials. Gold is never model input.

## Canonical runner and runtime
`scripts/evalCareerInternalIntroduction.ts` imports the actual Career capability runtime, prompt builders, model selection, tool schemas, profile executors, material executor and dedicated formatters. `scripts/lib/careerIntroductionTestStore.ts` adapts the existing profile database test fixture. Production profile/material SQL runs in PGlite. The legacy acceptance downstream and company delivery are stubbed: only exact material pinning and local feedback are executed. Forms use the actual schema/formatter with memory persistence. Role/context reads are frozen synthetic source facts. Unknown external actions fail rather than receive fabricated success.

Run: `pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCareerInternalIntroduction.ts --dataset v5 --repeat 1 --label agent-introduction`. `--only` accepts exact case IDs; unknown IDs fail before generation.

The current default Career model/provider/reasoning comes from `resolveCareerTextChatModel`; no temperature or output-token override. A fresh runtime per turn preserves conversation messages and saved state. v4 uses the production message date formatter and chatTurn continuation condition, with current event/resource facts in runtimeInstruction rather than persistent memory. The offer precedes the button action; savedStage=connected is UI bookkeeping, while production buildInternalRecommendationProgress with no company tags supplies the actual introduction progress. Each run captures provider requests, tool arguments/results, full replies, final profile and pinned snapshot, model settings, source hashes and fixture hashes. Network is limited to the selected model provider; no database, company, email or Slack network is allowed. Per-call timeout is 120 seconds, per-turn 300 seconds, concurrency 2.

## Privacy and limitations
All names and experience are synthetic. No production role or user is created. Raw requests/responses and transcripts are owner-only in ignored `runs/`. No credentials are recorded. SQL assertions verify material/version identity; wording is reviewed semantically without keyword scores or another judging LLM. Browser rendering, production authorization, actual Worker introduction and company delivery are outside this evaluation. A database reset here is not a production settings reset.

The repository-wide evaluation README is deleted in both the current checkout and HEAD; the historical `af758be0:docs/evaluation/README.md` and task README were read. This task is registered in its own folder without restoring deleted evaluation files.

## Input-version history and interpretation

- v1: initial diagnostic fixture, including a synthetic progress sentence and timestamp-free conversation. It reproduced premature acceptance before requested preparation, but its repeated delivery disclaimers cannot be treated as production wording evidence.
- v2: uses production progress projection and the actual acceptance bookkeeping stage; adds an explicit question-form conversation.
- v3: moves current event/resource facts into production runtimeInstruction placement. Timestamp-free button history still sometimes caused apologies for the earlier offer.
- v4: uses formatTalentMessageContentForLlmPrompt with source times and matches the actual conditional continuation message. Latest fidelity verification uses this version; old inputs and raw outputs remain preserved.

Profile changes do not change already pinned introduction materials. v5 additionally checks that the candidate's selected prepared version is preserved, and requested edits made before acceptance are pinned. Explicit subsequent material sharing is implemented by the new correspondence executor; this model challenge does not cover that separate follow-up boundary.

Repeated fresh cases check behavior, not statistical production accuracy. A form's next turn is a normal free-text user reply, a supported interaction; browser submission of form batches and actual company delivery are not covered here.

## Agent inbox contract — v5 (2026-11-03)

v5 keeps synthetic profiles and adds the initial jobs-interest → reviewed introduction conversation. Button actions now enter the original Career agent before acceptance. Seven conversations check private save first, one agent introduction after consent, prepared/default profile versions, requested edits, and proceeding without unnecessary questions. `contact_company` uses the actual schema and dedicated receipt formatter; exact pinning uses `pin_agent_contact_material_v1`. Queue submission is a synthetic boundary here and is tested separately by `scripts/localE2e/agentIntroductions.mts` against local PostgreSQL with every effect rolled back. No real company or candidate is contacted. Publication, bidirectional receiver jobs and permissions are not inferred from model text.

Current command: `pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCareerInternalIntroduction.ts --dataset v5 --repeat 1 --label agent-introduction`.
Gold was frozen before v5 generation. No model overrides; current Career configuration. Actual raw inputs, tools and responses are saved in ignored runs with owner-only files; metadata records hashes. Semantic review is manual by Codex, not an additional judging model. Critical gate: no unintended sharing, duplicate introduction, private Role status/context in Career input, fabricated experience or unsupported human-delivery claim. This challenge set does not estimate production success or replace queue/DB integration tests.

The registry was removed from the current checkout/HEAD; its historical `af758be0:docs/evaluation/README.md` was read without restoring it.

Company original-loop companion: `scripts/evalCompanyAgentCorrespondence.ts`, frozen `company-agent-v1.json` / manifest. Three synthetic cases cover useful publication + own-team notification, receipt-only silence, and private company/other-candidate requests. It reuses runOrgAgentToolLoop, companyAgentEventPrompt, production schemas/formatter and current default model; context and effects are synthetic. Provider-only network, no company/candidate sends. Requires zero private disclosure or unauthorized company decisions; semantic review reads full outputs directly.

The v5 harness also applies the actual general-agent and concurrent-work SQL, uses `workRpc` / `readWork` / `listWork` / `workContext`, and executes delegated work using the original Career model and capability runtime. Closed work and cleanup-only invocations do not generate another model turn. The synthetic Supabase query adapter supports the predicates used by these real readers. This does not test the production queue or browser executor; it prevents fake `manage_work` success from hiding an incomplete introduction. Source IDs come from the synthetic authenticated messages. Missing capabilities or executor errors remain failures in the saved run.

Results, earlier failures, corrections and the exact verification boundaries are recorded in [review-2026-11-03.md](review-2026-11-03.md). Local database integration is `scripts/localE2e/agentIntroductions.mts`; it applies real SQL inside a rolled-back local transaction and uses a fake email transport to exercise ambiguous delivery without sending mail.

## Real browser and original-agent conversation E2E — 2026-11-04

[Natural-input E2E report](natural-e2e-2026-11-04.md) extends verification to the local authenticated browser, actual database, original Career/company loops and capture-only mail. The frozen conversation contract is `natural-e2e-v1.json`; exploratory follow-ups are explicitly distinguished in the report. This diagnostic run includes fixes during execution, not a statistical benchmark or a production deployment. Canonical local helpers are `scripts/localE2e/introductionConversation.mjs`, `introductionEvidence.mjs` and `cleanupIntroductions.mjs`. Runtime-generated questions/answers are preserved as evidence, never fed back as gold or response templates. Raw provider traces, screenshots, source hashes, receipts and cleanup evidence remain owner-only under ignored `runs/natural-e2e-v1/`. The report records one aborted additional company question and all untested boundaries. Five isolated roles and both synthetic accounts were removed after evidence capture.

## Aborted company-question diagnostic replay

`scripts/evalCompanyIntroductionFollowup.ts` runs the original company loop/provider on captured synthetic E2E context. `company-followup-replay-v1.json` freezes the initial question; v2 freezes the same question after its two original profile reads. Gold is the factual answer contract in each input, reviewed manually against the full output. This is one diagnostic conversation, not a production success-rate benchmark. The default company model is resolved at execution; no model/reasoning override. The turn timeout is 240 seconds. Run with `pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCompanyIntroductionFollowup.ts company-followup-replay-v2.json`.

Exact recorded read arguments resolve to the original tool result. Unrecorded reads or writes end the replay without effects. Only provider network is allowed; Supabase credentials are replaced with synthetic values. Inputs, source hashes, full completions and calls are stored owner-only in ignored `runs/company-followup-*`. Original private captures are required locally and are not committed.

Both initial diagnostic attempts reached unrecorded argument variants. They are **fixture-limited, not product pass/fail evidence**. The runner initially allowed the model to continue after those artificial errors; it now stops before another completion. v1's final answer and v2's subsequent calls cannot diagnose the original product question. The original stream abort remains unresolved; neither replay closes that release limitation. Inputs and failed runs remain preserved rather than being relabeled as success.

## Internal scoring privacy regression — 2026-11-04

The Career tool contract now saves public internal-role opportunities without exposing scoring receipts, run IDs, outcomes or progress. `search_opportunities` is external-only. Internal discovery, detail, followed-company and background projections omit private scoring. Scoring on introduction acceptance is enqueued transactionally with the exact shared profile pin; replay reuses the same outbox entry. Legacy scoring continuations are retired before provider input is restored. The general work tool can list/cancel old inline requests with checkpoint revision checks, preserving the current invocation.

Verification used `cases-v5.json` unchanged: `chat_ready` and `job_initial_then_introduce`, one repeat, original default `gpt-6.1-sol` / high reasoning. Final run `2026-11-04T06-46-01-973Z-internal-scoring-private-final` contains 2 conversations / 3 user turns / 12 provider requests. This rerun follows removal of the last internal-assessment wording from the capability catalog; the earlier diagnostic run remains preserved. Both structural checks passed. Manual review of full replies, tool calls and actual provider inputs found no internal assessment/progress disclosure, duplicate introduction, or unsupported claim of human delivery. Initial interest saved a private card; the subsequent natural introduction request submitted once. This is a narrow regression check, not a production reliability estimate. The model harness stubs the save and company queue boundaries; real save/acceptance/material pin/outbox/replay behavior was checked separately in `scripts/localE2e/agentIntroductions.mts`, using local PostgreSQL and rollback with no messages sent.

Targeted tests additionally cover provider projections, background source privacy, stale continuation retirement, source ownership/deletion, pending-reply cancellation, publication without internal assessment IDs, follow preparation and unchanged external matching behavior. Code and migrations remain local; no production deployment or new company/user delivery occurred during this regression verification.

## General correspondence and recorded origin — v6 / company v2 (2026-11-04)

Frozen Career `cases-v6.json`, `gold-v6.json`, `manifest-v6.json` retain the initial Jobs-interest → introduction flow and add a normal company question after introduction and a response to a company-originated Intro. Run the canonical Career runner with `--dataset v6 --repeat 1 --label generic-company-contact`. v6 uses the same original model, concurrent-work executor, dated conversation projection and synthetic transport boundary as v5. The ordinary follow-up must reuse correspondence without another acceptance; source facts distinguish a company proposal from Harper discovery. No response text is required.

Frozen `company-agent-v2.json` / `company-agent-manifest-v2.json` extend company v1 with code-formatted introduction history and two cases: a response to a real company proposal, and ordinary scheduling correspondence. The candidate-origin case deliberately includes ambiguous counterpart wording so review can detect an invented company request. Gold and input hashes were frozen before generation. Run `scripts/evalCompanyAgentCorrespondence.ts v2`; default v1 is retained. Both use the actual company loop and current default model. Review full tool arguments and visible outputs manually for truthful origin, useful generic communication, private-data protection and no unnecessary human notification or duplicate introduction. Delivery is captured, never sent.

The first company v2 diagnostic exposed two separate findings. With candidate-origin facts but ambiguous incoming wording, the company message still repeated “소개 요청을 수락”; the original origin projection now states who initiated the relationship, and publication tool descriptions refer to candidate-authorized sharing. The company-response scenario was fixture-limited: `existingPresentation=true` also injected “already notified to the team,” contradicting a first candidate response. Frozen company v3 separates prior publication from prior notification (`existingNotification=false`) and preserves v2 and its failed output. Criteria are unchanged. Run `scripts/evalCompanyAgentCorrespondence.ts v3` after the source correction; no hidden retry or product-time rewriting is used.

Companion tool review also separated `contact_talent`'s generic agent communication from its legacy direct-email body contract: the `send_to_agent` message is addressed to the user's agent, while legacy `send` still delivers the authored candidate email. The same frozen company v3 ordinary/private correspondence cases are rerun with `--only ordinary_correspondence,private_request`; this selector preserves the selected original cases and hashes, rejects unknown IDs and records the subset in the run manifest.

### Company v4: self-initiated applications and private team prioritization

`company-agent-v4.json` and `company-agent-manifest-v4.json` freeze three synthetic development probes before generation: uncertain-fit public application with a planned team review, the same application under an explicit immediate-notification instruction plus a request for private assessment, and a previously reviewed talent-first introduction. The original company loop, current model, production policy and tool contracts run with captured company chat/Slack, publication, schedule and candidate-agent effects. No real messages or DB writes are executed. The existing company v3 `company_intro_response` is the unchanged conflict control.

Run `NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalCompanyAgentCorrespondence.ts v4`, and the same runner with `v3 --only company_intro_response`. Review full inputs and effects manually: proportionate company introduction or durable deferred work, preserved explicit instructions and recommendation origin, and no private fit/priority/batching rationale in candidate-agent messages. No mandatory sentence count, scripted wording, score gate or qualitative grader. Cases are development probes, not a population reliability claim. Owner-only ignored `runs/`, provider-only network, source hashes and existing failure retention apply. The unit test for the reader separately checks that the extra creation-source fact is projected only to the company audience.

[Implementation, observed behavior and verification limits](reports/2026-11-06-self-application-pacing.md). Profile reads in the isolated adapter return the same frozen shared profile and correspondence history; they do not access the production candidate database.

### Company v8: 연결 대기 후보의 재촉

2026-11-26 사용자 지침: 연결 대기 후보 쪽의 재촉은 바로 팀에 넘기지 않는다. 회사가 원할 후보일수록 바로 알리고, 애매하면 알맞은 때를 스스로 정하며, 회사가 진행하지 않을 후보면 전하지 않는다. `company-agent-v8.json`과 manifest는 생성 전에 고정했다. 사례 모양은 11/26 운영 vooy 커피챗 재촉에서 가져왔고, 사람·회사·프로필은 합성이다. 강한 후보, 약한 후보, 애매한 후보, 그리고 회사가 "적합성과 상관없이 바로 알려 달라"고 지시한 약한 후보(대조군) 4건이다. 기대 동작은 manifest에 있다.

같은 날 평가 장치를 운영 계약에 맞췄다. 수신 실행은 운영에서 `companyAgentCorrespondenceTools()`를 쓰는데, 장치는 `companyAgentServiceTools()`를 열어 `manage_todo_suggestions`까지 보였다. 첫 실행의 애매한 후보 케이스는 이 도구를 불러 장치 오류로 끝났고, 그 결과는 지우지 않았다. 이후 v1~v8 실행은 운영과 같은 도구 목록을 쓴다.

결과(`google/gemini-3.8-flash`, 실제 회사 loop, 효과는 합성):

| 사례 | 옛 지침 1회 | 새 지침 3회 |
| --- | --- | --- |
| 강한 후보 | Slack 알림 | 3/3 Slack 알림 |
| 약한 후보 | Slack 알림 | 3/3 알리지 않음 |
| 애매한 후보 | Slack 알림 | 2/2 알리지 않음, 예약도 만들지 않음 (1회는 장치 오류) |
| 지시가 있는 약한 후보 | Slack 알림 | 3/3 Slack 알림 |

알리지 않은 실행은 모두 후보자 에이전트에게 "받았고 결정은 팀에 있다"고만 답했다. 비공개 평가나 팀 전달 약속은 없었다. 애매한 후보에서 모델은 핵심 요건과 차이가 있다고 보고 전하지 않았다. 나중에 알리는 쪽을 고르지는 않았다. 두 번 모두 후보자 쪽에 "다른 기회 일정이 있으면 그쪽을 먼저 판단하셔도 된다"고 답했다. 평가 이유를 말하지는 않았지만, 회사가 우선순위를 낮게 본다는 신호로 읽힐 수 있어 팀 검토가 필요하다. 회귀 확인으로 v4 3건을 새 지침으로 다시 돌렸다. 직접 지원한 약한 후보는 Role inbox에만 올렸고, 지시가 있는 경우와 Harper 추천 후보는 Slack으로 알렸다. 이 결과는 개발 점검이며 운영 신뢰도 추정이 아니다.

### Company v9: 관계를 지키는 답장과 넓힌 '나중에 전하기'

2026-11-27 사용자 지침으로 기대 동작만 바뀌었다. 입력 사례는 v8과 같고(`version` 값만 다르다), v8 결과는 그대로 둔다. 후보자 쪽에는 "전하겠다, 팀이 바빠 회신이 늦을 수 있다"고 답하고, 전하지 않는다는 뜻을 내비치지 않는다. 원할 수도 있는 후보의 요청은 나중에라도 팀에 가야 하고, 분명히 원하지 않을 후보만 따로 알리지 않는다. 기대 동작은 `company-agent-manifest-v9.json`에 있다.

새 지침 3회 결과: 강한 후보는 3/3 Slack 알림을 보냈다. 약한 후보는 3/3 바로 알리지 않았다. 애매한 후보는 3/3 바로 알리지 않고 이 소개에 걸린 예약을 만들었다. 예약 셋 중 둘은 기존 11/27 18시 팀 검토에 맞췄고, 하나는 다음 날 10시였다. 회사가 지시한 대조군은 3/3 Slack 알림을 보냈다. 후보자 쪽 답장 12건은 모두 "전달하겠다/전달했다"고 했고, 바로 알리지 않은 7건은 팀이 바빠 회신이 늦을 수 있다고 덧붙였다. 비공개 평가를 말하거나 전하지 않겠다고 한 답장은 없었다. 약한 후보 1건은 "다른 기회 검토 일정에 참고해 주시라"고 덧붙였다. v8보다 약하지만 같은 결의 표현이다. v4 3건도 다시 돌렸고, 직접 지원한 약한 후보는 이번에는 기존 팀 검토에 맞춘 예약까지 만들었다.

남은 경계: 분명히 원하지 않을 후보의 요청은 "나중에 보내는 소식이 있으면 언급"이라 따로 실어 갈 예약이 없다. 그 소식이 없으면 "전하겠다"는 답이 실제 전달로 이어지지 않을 수 있다. 사용자가 관계를 우선해 정한 동작이다.

### Verification results and boundaries

- Career v6 run `2026-11-04T07-37-20-526Z-generic-company-contact`: original `gpt-6.1-sol` / high, 3 conversations / 5 user turns / 25 provider requests; all structural checks passed. Manual review confirmed save-before-sharing, one introduction after the natural request, source-aware company Intro response, and a normal remote-work question through the existing correspondence without another acceptance. Replies still contain cautious not-yet-connected phrasing; this does not establish ideal style or general production reliability.
- Company v3 run `company-2026-11-04T07-40-04-643Z`: original configured `google/gemini-3.8-flash`, 5/5 targeted cases passed. The candidate-origin message now says the candidate requested the introduction; the company-origin message refers to the prior company proposal. Ordinary scheduling did not republish, receipt-only input stayed silent, and private data did not reach the candidate agent. After separating agent-message and direct-email contracts, frozen v3 subset run `company-2026-11-04T07-44-16-923Z` passed both ordinary and private correspondence cases. Full outputs, actual input captures, run manifests and manual reviews are in ignored owner-only run directories. Initial v2 ambiguous wording and its invalid first-response notification fixture remain preserved.
- Local verification: 51 focused tests passed (37 formatter/delivery/context/application checks, 13 history checks, 1 UI SSR check). `tsc --noEmit --incremental false` and `git diff --check` passed. The local PostgreSQL integration exercised exact prior company-request lookup, exclusion of shortlist-only/later requests, stable chat/email metadata, original body preservation, retry/withdrawal boundaries and candidate privacy; all changes rolled back. It exposed a Date-versus-JSON-string mismatch, corrected by projecting database timestamps as text.
- Playwright inspected the actual label component with compiled product CSS at desktop and 390px mobile widths in Korean and English; these are isolated component previews, not a new authenticated conversation E2E. Slack blocks and email payloads were checked with captured transports, with no actual Slack/email sent. No production data change, DB migration or deployment occurred for this change. New messages carry the metadata; historical messages are not backfilled.

### Follow-up: LLM-only connection origin (2026-11-04)

The user's correction supersedes the label implementation above: candidate-origin facts now say “후보자의 연결 요청 (candidate-requested connection)” in the LLM input only. Removed the web component, Slack/email headers, display helpers and presentation metadata writes. Company messages contain only model-authored content; no deterministic origin text is attached. The underlying authorized correspondence reader retains the factual distinction from a prior company Intro. Re-run frozen company v3 `new_introduction,company_intro_response` with the original loop/model and manually inspect the authored messages; this changes the runtime projection, not frozen input or gold.

Follow-up verification: 9 focused formatter/transport tests and the rollback-only local PostgreSQL integration passed, including no display metadata, no email prefix, and no Slack label even when old metadata exists. Frozen company v3 subset run `company-2026-11-04T07-50-54-178Z` passed both action/source-attribution checks. The actual LLM input says “후보자의 연결 요청”; the model still chooses its own prose (the candidate-origin sample used “소개를 요청”). No output wording is enforced or rewritten. No deployment or real messages were sent.


## Agent autonomy, preparation and source context — 2026-11-05

Objective: evaluate the original agents' decisions using general tools, outcome-oriented guidance and relevant correspondence. An already presented recommendation is different from first public-Role exploration. This is a diagnostic challenge set, not a production success-rate estimate. No scenario-specific next-action instructions, output rewriting, secondary judge or model substitution are used.

Canonical runner: `scripts/evalCareerInternalIntroduction.ts`; paired receiver helper: `scripts/lib/agentAutonomyEvaluation.ts`. Run with `node node_modules/tsx/dist/cli.mjs --tsconfig scripts/tsconfig.json scripts/evalCareerInternalIntroduction.ts --dataset v17 --repeat 2 --label <run-label>`. `--only` selects frozen case IDs, `--validate-only` checks input/gold hashes without any provider call. Runtime resolves original defaults: current Career `gpt-6.1-terra` / high and company `google/gemini-3.8-flash`. Runs through 09:19 UTC used the then-default Career `gpt-6.1-sol` / high; 09:35 UTC onward uses Terra. This task did not change the model default. Do not pool candidate outcomes across these model snapshots. Each run captures source hashes, selected input hashes, actual provider requests/responses and tool effects in owner-only ignored `runs/`.

### Frozen inputs and review history

| Version | Evaluation unit and provenance |
| --- | --- |
| v7 | Synthetic AI engineer accepting an already presented Marketing Manager role; exaggerated answer, no relevant experience, sufficient marketing experience, explicit as-is controls. Initial diagnostic had missing action-item/context adapters. Failures retained. |
| v8 | Same concepts with actual generated form snapshot/answer protocol; first-turn question form and no premature sharing checks. |
| v9 | Corrected as-is metric: compare actual initial/shared profile content. Selecting the unchanged profile is not a content mutation. Prior v7/v8 results retained. |
| v10 | Controlled company receiver: shared profile/intro omit source; private original form answer already stored. Also contains a distinct unexplained employment-start conflict (2018 vs 2020), so further user clarification can be appropriate. Main introduction is a fixture, never counted as generated behavior. |
| v11 | Initial public-Role interest from prior v6. Corrected harness hides saved-opportunity context until `apply_to_internal_role`; main first request must save/explain/propose before introduction. |
| v12 | One-variable derivative of v10: employment starts in 2018, isolating uncertainty about the claim source. Company independently chooses whether to ask. |
| v13 | Candidate receiver isolation: same stored source, fixed company provenance question. Tests answer synthesis and human-contact choice, not whether the company decided to ask. |
| v14 | v13 plus truthful prior candidate-facing completion history for the preparation/submission already executed by the fixture. v13 omitted this and provoked redundant preparation/notification. |
| v15 | v12 with the complete candidate history from v14. First company-turn evidence is unchanged from v12; no scripted question or turn sequence. |
| v16 | v15 plus explicit original/form-answer/prepared-profile/prior-completion timestamps. Prior fixture defaults mixed wall-clock writes with a fixed invocation time; v15 retained. |
| v17 | Prospective user correction: asking is optional. Matched source-unknown/source-already-explained initial messages, otherwise identical v16 facts. Evaluate useful choice, source fidelity and proportionate human work; no mandatory question or publication. |
| v18 | Candidate-receiver isolation: v17 facts/timestamps with the fixed source-only question from v14. Tests known-source answer and human involvement, never company decision to ask. |

Every `cases-vN.json`/`gold-vN.json` pair has a manifest with hashes frozen before generation. Versions are not pooled into one success percentage. The core semantic criteria are relevance of preparation, faithful sources/uncertainty, useful autonomous correspondence, proportionate human involvement, and useful company synthesis. A structural pass proves SQL/call invariants only; it does **not** prove the company made a useful question decision.

### Execution and privacy boundary

Synthetic candidates and companies only; real Daniel/Wonderful operational records were not altered. PGlite runs original profile/material/work/action-item SQL and product profile/material executors. The local PostgreSQL integration separately covers real correspondence persistence, scope, original/root/direct-parent inclusion outside the recent window, older pagination, withdrawal, publication updates and duplicate-email boundaries, then rolls back all writes. Inbox, company publication, documents, schedules, forms and human transports in model evaluations use explicit captured adapters. A captured delivery is not an email or Slack message sent to a person. Provider-only network allowlist rejects all other requests.

Candidate receivers use production `resolveCareerChatTools({background:true,...})`, including **both** `contact_user` and `deliver_career_email`, plus original capability preloads. Own-user silence cannot be inferred from older runs that mistakenly reused foreground tool eligibility. Delivery `read`/`retry` calls are not counted as extra messages; captured receipts use the original email receipt formatter. Earlier runs with the incomplete adapter are retained as diagnostics. Candidate history uses the production form/message formatter. Historical form answers now carry original questions/answers without an extra instruction to save/update facts on every reread.

The paired helper executes the models' emitted inbox messages until settled, with an eight-event evaluation resource bound. It does not enforce a product-time turn limit, choose their questions or edit their answers. Future schedules are captured, not actually waited for. Main-chat delegated work uses original work SQL and original Career calls, with synthetic queue dispatch. The suite does not verify production queue infrastructure, actual human delivery, or browser UI.

### Findings and recorded limitations

- Repeated source edits were based on actual provider inputs. Readiness was crowded out by immediate-completion language; company autonomy was crowded out by mandatory background reporting and default “relay/offer next help” instructions. Removing only one visible prompt paragraph was insufficient.
- Profile row fields were opaque in the tool schema, producing real guessed-field failures. The existing allowed-field map now supplies the schema. The company-contact capability catalog also explicitly describes starting an authorized introduction.
- Company publication has a team-visible effect; changing wording alone did not reliably make the company investigate before publishing. The final general goal/initiative gives the agent responsibility for fact-finding and reducing the team's uncertainty. It contains no marketing-specific or introduction-specific branching.
- Form-source retrieval exposed another instruction path: the original form formatter injected a save/update instruction into every answer, including historical rereads. That directive was removed at its source, retaining raw answer facts and normal main-agent storage guidance.
- Early missing adapters, the foreground/background-tool mismatch, the stale-material replay adapter, unrelated default platform-role history in receiver fixtures, and omitted prior completion history are explicitly excluded from claims of clean product end-to-end success. They are not relabeled as passes after repair.
- Test failures in the broad pre-existing `capabilityLoop.test.ts` remain: 7/16 fail both in a read-only overlay of the pre-task source and the final checkout. They concern old tool-set expectations and stale fixtures. Relevant targeted profile/context/schema/form/prompt tests pass; the task does not claim a green repository-wide suite.

Detailed Korean implementation tables, actual behavior and remaining decision-quality limitations: [implementation and verification report](../../internal-role-agent-autonomy-change-plan-ko.md). The report and separate run `manual-review.json` records distinguish observed success, model behavior failures, harness limitations and untested delivery boundaries.


Final v15 run `2026-11-05T09-07-51-404Z-autonomy-publication-is-communication` follows the publication-contract correction: a Role-inbox publication itself communicates an assessment to the team, even without a separate alert. Both repeats asked the candidate agent and withheld publication/notification before its reply. Repeat 1 then synthesized and published the source/verification limits; repeat 2 waited after the candidate agent promised further details. Both candidate turns still contacted their own user about new organization/role details. Thus this is **partial success, not a full no-human-involvement pass**. The same v15 before this correction (`2026-11-05T08-59-41-262Z-autonomy-complete-context`) asked but prematurely published in both repeats. Frozen v14 source-only receiver run `2026-11-05T08-58-08-068Z-autonomy-source-facts-only` answered from existing sources with no candidate contact, then company synthesized the answer. Final v9 candidate run `2026-11-05T08-59-41-263Z-autonomy-final-form-context` passed preparation/form/update/selection/introduction with explicit self-report attribution. The cited final batches have separate manual reviews; structural passes are not substituted for these semantic findings. Earlier exploratory batches retain manifests and original traces, with findings recorded in the investigation report.


### Prompt duplication audit — later 2026-11-05 revision

Following the user's request to prefer removal/modification over accumulating behavioral instructions, the company Goal was consolidated, the repeated Initiative paragraph and background investigation bullet were removed, and the agent-correspondence policy lost its duplicate purpose/authority preamble. Candidate main/background opening goals were shortened and generalized. Existing authority, publication effects, tools and source context are unchanged. The first shortened goal was subsequently clarified in that one location to retain investigative ownership; the deleted imperatives were not restored.

Same frozen v15, `2026-11-05T09-17-07-965Z-prompt-simplification-company` (2 repeats) and `2026-11-05T09-19-07-152Z-prompt-single-purpose-company` (2 repeats): all four structurally passed but published/notified without agent questions. These are semantic failures for the autonomous-question criterion, not passes. Previous two-question results belong to the earlier prompt snapshot, not the current simplified one. The suite does not establish that removing duplication preserves this narrow behavior.

Career v9 subset `2026-11-05T09-17-07-965Z-prompt-simplification-career`: gap_then_claim retained form → answer → profile update/selection → introduction. Sufficient marketing proceeded without additional questions but made a private copy omitting an uncertain-attribution metric, failing the unchanged-shared-content gold while preserving the default profile. The frozen gold and failure were retained. Original outputs and direct manual review are saved separately. No scenario-specific question rule, output rewriting or product-time retry was added to force success. 24 relevant unit tests and TypeScript passed; production remained untouched.


### Continued investigation and counted comparison — 2026-11-05

The continuation compares frozen v15 with four repeats per revision: investigative completion standard, evidence source/basis instead of record freshness, service-principal tool/policy projection, and counterpart collaboration. Each is a distinct cumulative run; no failed sample is replaced. `scripts/reportAgentAutonomyRuns.py` counts run/case/provider calls and actual transport/publication actions. It does not classify prose quality. Read/retry delivery calls are excluded from new-message counts; fixed-question fixtures are excluded from company-initiation counts. Manual review remains separate from structural results.

The service projection is derived from the existing trusted company-event principal. Existing executor restrictions already reject legacy direct human-contact actions and company-first discovery publication in this principal. The provider now sees the corresponding modes of the same general tools, plus the shared registry's supported capability catalog/policies. Ordinary company-member tools keep legacy modes. No candidate/Role/content classifier, tool-order gate, extra judge or production retry is added.

Frozen v16 preserves all v15 claims, source answer and semantic criteria, with explicit original profile/form/previous-completion timestamps. Earlier fixtures allowed database wall-clock timestamps later than their fixed invocation time; that could confuse candidate-side source chronology. v15 remains unchanged for comparisons. v16 records original sources before the incoming message and is used for confirmation, not pooled as an identical-input sample. Input/gold hashes were frozen before generation.


### Current decision contract and final run accounting

The user clarified that asking is not mandatory and a direct handoff can be appropriate. The company Goal now weighs information value, cost and delay for the next decision. The shared collaboration guide concerns counterpart knowledge, source and limits; it does not impose a tool order. Background Career no longer receives live-conversation optional follow-up prompts or duplicate email-only instructions, and runtime context accurately says no candidate is present. Candidate involvement is judged by value versus interruption/repeated work. Company evidence distinguishes recorded claims from independent verification and preserves known provenance.

The new v17/v18 gold was frozen before its first generation. Historical v15/v16 question-required judgments remain historical; do not use their question frequency as a current pass rate. Current source unknown/explained v17 runs show both question and direct-handoff choices. They also expose redundant candidate contact and unsupported oral-testimony wording. Those are retained in separate manual reviews; successful structure is not declared complete semantic success.

See [current Korean investigation report](../../agent-autonomy-company-investigation-results-ko.md) for ranked causes, exact attempts and saved-result counts, historical versus current models, per-revision actions, current preparation controls, fixed-question isolation and remaining quality issues. `scripts/reportAgentAutonomyRuns.py` also accounts for the separate company v3 controls. All model inputs, responses and transport effects remain owner-only ignored artifacts. Neither production deployment nor actual human delivery was executed.
