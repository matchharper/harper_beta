/**
 * Events: what woke Harper, rendered as facts (docs/harper-redesign/implementation-plan-ko.md B4).
 * - `renderChannelRules`: the fixed `event_channel` block for web chat, email, voice or a background run.
 * - `renderReplyCheck`: the `reply_check` block, with the event after the message that began the turn.
 * - `renderEvent`: the `event` block (`What woke you:`, `Facts:`, `References:`, `Now:` last).
 * - builders: one per kind of wake-up; each returns a `HarperEvent` whose `scenario` is a redesign.json key.
 */
export { renderEvent, formatEventTime, formatEventTimeAgo } from "./render";
export { renderChannelRules, renderReplyCheck, HARPER_NO_REPLY_MARKER, type ChannelRuleOptions } from "./channels";
export {
  HARPER_EVENT_SCENARIOS,
  type HarperEventScenario,
  buildChatMessageEvent,
  buildButtonEvent,
  buildFormAnswerEvent,
  buildOpportunityFeedbackEvent,
  buildSessionReturnEvent,
  buildFirstContactEvent,
  buildCallEndedEvent,
  buildVoiceTurnEvent,
  buildEmailReplyEvent,
  buildBackgroundRunEvent,
  buildDelegatedTaskEvent,
  buildDelegatedResultEvent,
  buildOnboardingDeferredEvent,
  isDefaultPeriodicInstruction,
  type ChatMessageEventInput,
  type ButtonEventInput,
  type FormAnswerEventInput,
  type OpportunityFeedbackEventInput,
  type SessionReturnEventInput,
  type FirstContactEventInput,
  type VoiceCallContext,
  type VoiceTurnEventInput,
  type CallEndedEventInput,
  type EmailReplyEventInput,
  type BackgroundRunEventExtra,
  type DelegatedTaskEventInput,
  type DelegatedResultEventInput,
  type OnboardingDeferredEventInput,
} from "./builders";
