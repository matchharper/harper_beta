import {
  CAREER_BUBBLE_BREAK,
  splitCareerMessageBubbles,
} from "@/lib/career/conversationVersion";
import { CareerChatForms } from "./CareerChatForms";
import { CareerBackgroundWorkCard } from "../backgroundWork/CareerBackgroundWork";
import { ApplicationReviewEntry } from "./ApplicationReviewPanel";
import { CareerFormResponseHistory } from "./CareerFormResponseHistory";
import { GmailIntegrationAction } from "./GmailIntegrationAction";
import { extractGmailIntegrationMarker } from "@/lib/career/forms/integrationMarker";
import { BrowserSessionAnchor } from "../BrowserSessionDock";
import { extractBrowserMarkers } from "@/lib/career/browser/marker";
import {
  InternalCallWriteButton,
  useInternalCallAnswers,
} from "./InternalCallAnswers";
import { ApplicationSimulationCard } from "./elements/ApplicationSimulationCard";
import CareerCallProposalCard from "./CareerCallProposalCard";
import { DocumentPreviewCards } from "./elements/DocumentPreviewCards";
import { documentIdFromLink, extractCareerDocumentLinks, getCareerDocumentHref } from "@/lib/career/documentLinks";
import MockInterviewStart from "../MockInterviewStart";
import { stripMockInterviewMarkers } from "@/lib/career/mockInterviewOffers";
import React, { type ReactNode } from "react";
import { useRouter } from "next/router";
import {
  ArrowUpRight,
  AudioLines,
  CalendarClock,
  CircleHelp,
  Handshake,
  Mail,
  MessageCircleMore,
  Phone,
  PhoneOutgoing,
} from "lucide-react";
import type {
  CareerCallStartRequest,
  CareerMessage,
} from "@/components/career/types";
import { TALENT_MESSAGE_TYPE_OPPORTUNITY_FEEDBACK_NOTE } from "@/lib/career/opportunityFeedbackNote";
import type { CareerOpportunityMention } from "@/lib/career/opportunityMentionText";
import {
  POSTING_LINK_LABEL,
  roleIdFromLink,
  stripStandalonePostingLinksFromText,
} from "@/lib/career/postingLinks";
import { defaultUrlTransform } from "react-markdown";
import { stripOpportunityRunMarkers } from "@/lib/opportunityDiscovery/messageMarker";
import { buildChatTypewriterChunks } from "@/lib/chat/typewriter";
import { getHarperOwnedUrlRoute } from "@/lib/urlDisplay";
import { BareButton, MuteButton } from "@/components/ui/button";
import { ChatMessageAttachmentList } from "@/components/chat/ChatMessageAttachmentList";
import { cn } from "@/lib/utils";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";
import {
  careerTimelineAssistantRichTextClassName,
  careerTimelineFeedbackNoteTextClassName,
  careerTimelineMessageTextClassName,
  careerTimelineMetaTextClassName,
} from "./careerTimelineTypography";
import { formatCareerMessageByKey } from "@/i18n/careerMessage";
import { useMessages } from "@/i18n/useMessage";
import { useCareerT } from "@/i18n/useCareerT";
import {
  ChatAssistantContent,
  ChatAssistantPending,
  ChatChoiceList,
  ChatMessageBubbleFrame,
} from "@/components/chat/ChatTimeline";
import {
  extractCareerReengagementActions,
  readCareerPendingActionKindForDisplay,
  type CareerReengagementAction,
} from "@/lib/career/reengagementActions";
import Image from "next/image";
import {
  ReferenceLink,
  renderUserTextWithLinks,
} from "@/components/ui/reference-link";
import { parseCareerInlineUi } from "@/lib/career/inlineUi";
import { extractCareerChoiceButtons } from "@/lib/career/choiceButtons";
import CareerInlineUi, {
  CareerInlineUiUnavailable,
} from "./inline/CareerInlineUi";
import { useCareerDotsSkin } from "../dots/CareerDotsSkin";
import { DOTS_CHAT } from "../dots/dotsChat";
import { CareerMessageReaction } from "./CareerMessageReaction";
import {
  CareerMessageAboutOpportunity,
  CareerMessageReplyQuote,
} from "./CareerMessageReplyQuote";

const HIGHLIGHT_PATTERN = /<<([\s\S]+?)>>/g;
const CALL_ACTION_MARKER = "[[CALL]]";
const INTERNAL_CALL_REQUEST_START_FRAGMENT = "[[INTERNAL_";
const INTERNAL_CALL_REQUEST_PATTERN =
  /\[\[INTERNAL_OPPORTUNITY_CALL_REQUEST:([^\]]+)\]\]/g;

export type CareerAssistantChoiceSelection = {
  assistantMessageId: string;
  choice: string;
  choiceCount: number;
  choiceIndex: number;
};

export type CareerReengagementActionSelection = {
  action: CareerReengagementAction;
  actionCount: number;
  actionIndex: number;
  assistantMessageId: string;
};

type InternalCallRequestMarker = {
  callId: string;
  companyName: string;
  resumePromptNeeded: boolean;
  roleTitle: string;
};

type Props = {
  message: CareerMessage;
  isUser: boolean;
  isAssistantSpeaking?: boolean;
  choiceActionsDisabled?: boolean;
  hideAssistantChoices?: boolean;
  selectedAssistantChoice?: string;
  isCallStartPending?: boolean;
  /** Theme B: clicking the reaction shown on the bubble takes it off. */
  onReactToMessage?: (
    messageId: string | number,
    emoji: string | null
  ) => void | Promise<void>;
  onSelectAssistantChoice?: (
    selection: CareerAssistantChoiceSelection
  ) => void | Promise<void>;
  onSelectReengagementAction?: (
    selection: CareerReengagementActionSelection
  ) => void | Promise<void>;
  onStartCallMode?: (
    args?: CareerCallStartRequest
  ) => boolean | Promise<boolean>;
};

function stripCallActionMarker(content: string) {
  return content.replaceAll(CALL_ACTION_MARKER, "").trim();
}

function toInternalCallRequestMarker(
  value: unknown
): InternalCallRequestMarker | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const callId = typeof record.callId === "string" ? record.callId.trim() : "";
  const companyName =
    typeof record.companyName === "string" ? record.companyName.trim() : "";
  const roleTitle =
    typeof record.roleTitle === "string" ? record.roleTitle.trim() : "";
  if (!callId || !companyName || !roleTitle) return null;

  return {
    callId,
    companyName,
    resumePromptNeeded: record.resumePromptNeeded === true,
    roleTitle,
  };
}

function extractInternalCallRequestMarkers(content: string) {
  const markers: InternalCallRequestMarker[] = [];
  let strippedContent = content
    .replace(INTERNAL_CALL_REQUEST_PATTERN, (_match, encoded: string) => {
      try {
        const parsed = JSON.parse(decodeURIComponent(encoded)) as unknown;
        const marker = toInternalCallRequestMarker(parsed);
        if (marker) markers.push(marker);
      } catch {
        // Ignore malformed UI markers and keep the message readable.
      }
      return "";
    })
    .trim();
  const incompleteMarkerStart = strippedContent.indexOf(
    INTERNAL_CALL_REQUEST_START_FRAGMENT
  );
  if (incompleteMarkerStart !== -1) {
    strippedContent = strippedContent.slice(0, incompleteMarkerStart).trim();
  }

  return {
    content: strippedContent,
    markers,
  };
}

function renderHighlightedContent(
  content: string,
  onHarperLinkClick: (href: string) => void
): ReactNode {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  const pattern = new RegExp(HIGHLIGHT_PATTERN);
  let match: RegExpExecArray | null = null;

  while ((match = pattern.exec(content)) !== null) {
    const matchIndex = match.index;

    if (lastIndex < matchIndex) {
      nodes.push(
        <React.Fragment key={`text-${matchIndex}`}>
          {renderUserTextWithLinks(
            content.slice(lastIndex, matchIndex),
            `text-${matchIndex}`,
            onHarperLinkClick
          )}
        </React.Fragment>
      );
    }

    const highlightedText = (match[1] ?? "").trim();
    if (highlightedText) {
      nodes.push(
        <span
          key={`highlight-${matchIndex}`}
          className="box-decoration-clone bg-bg-weak px-1.5 py-0.5 text-neutral-primary"
        >
          {highlightedText}
        </span>
      );
    }

    lastIndex = matchIndex + match[0].length;
  }

  if (lastIndex < content.length) {
    nodes.push(
      <React.Fragment key={`text-tail-${lastIndex}`}>
        {renderUserTextWithLinks(
          content.slice(lastIndex),
          `text-tail-${lastIndex}`,
          onHarperLinkClick
        )}
      </React.Fragment>
    );
  }

  return nodes.length > 0
    ? nodes
    : renderUserTextWithLinks(content, "full", onHarperLinkClick);
}

/** Markdown drops links of schemes it does not know; Role (role:<id>) and document (documentId:<id>) links are rendered by renderRoleLink. */
function keepRoleLinks(url: string) {
  return roleIdFromLink(url) || documentIdFromLink(url) ? url : defaultUrlTransform(url);
}

function renderUserContent(
  content: string,
  mentions: CareerOpportunityMention[],
  onHarperLinkClick: (href: string) => void
): ReactNode {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  while (cursor < content.length) {
    let selected: CareerOpportunityMention | undefined;
    let start = content.length;
    for (const mention of mentions) {
      if (!mention.label) continue;
      const index = content.indexOf(mention.label, cursor);
      if (index < 0) continue;
      if (
        index < start ||
        (index === start &&
          mention.label.length > (selected?.label.length ?? 0))
      ) {
        selected = mention;
        start = index;
      }
    }
    if (start > cursor) {
      nodes.push(
        <React.Fragment key={`text-${cursor}`}>
          {renderHighlightedContent(
            content.slice(cursor, start),
            onHarperLinkClick
          )}
        </React.Fragment>
      );
    }
    if (!selected) break;
    const targetId = selected.roleId;
    // A Role or company opens its detail; a public /jobs posting has no detail here.
    nodes.push(
      selected.targetKind !== "posting" && getHarperOwnedUrlRoute(targetId) ? (
        <button
          key={`mention-${start}`}
          type="button"
          className="cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-action underline-offset-2 hover:underline"
          onClick={() => onHarperLinkClick(targetId)}
        >
          {selected.label}
        </button>
      ) : (
        <span key={`mention-${start}`} className="text-action">
          {selected.label}
        </span>
      )
    );
    cursor = start + selected.label.length;
  }
  return nodes;
}

function AnimatedAssistantTypingContent({ content }: { content: string }) {
  const chunks = React.useMemo(
    () => buildChatTypewriterChunks(content),
    [content]
  );

  return (
    <div
      className={cn(
        careerTimelineAssistantRichTextClassName,
        "whitespace-pre-wrap wrap-break-word"
      )}
    >
      {chunks.map((chunk, index) => (
        <span key={`${index}-${chunk}`} className="career-typewriter-chunk">
          {chunk}
        </span>
      ))}
    </div>
  );
}

const CareerMessageBubbleContent = ({
  message,
  isUser,
  isAssistantSpeaking = false,
  choiceActionsDisabled = false,
  hideAssistantChoices = false,
  selectedAssistantChoice,
  isCallStartPending = false,
  onReactToMessage,
  onSelectAssistantChoice,
  onSelectReengagementAction,
  onStartCallMode,
}: Props) => {
  const t = useCareerT();
  const friendly = useCareerWorkspaceUiStore(
    (state) => state.conversationVersion === "friendly"
  );
  // Theme B draws Harper's replies in gray bubbles, as Dots does; the conversation version itself stays as chosen.
  const dotsSkin = useCareerDotsSkin();
  const useAssistantBubble = !isUser && (friendly || dotsSkin);
  const callActionOpeningText = t(
    "career.chat.career_message_bubble.0jnmgxp",
    "좋아요. 최근 업데이트나 요즘 재밌게 하고 계신 일부터 편하게 들려주세요."
  );

  const router = useRouter();
  const internalCallAnswers = useInternalCallAnswers();
  const { m } = useMessages();
  const handleHarperLinkClick = React.useCallback(
    (href: string) => {
      const route = getHarperOwnedUrlRoute(href);
      if (!route) return;
      void router.push(route);
    },
    [router]
  );
  // A Role's name links to its page ([title](role:<id>)); [posting](<id>) names it from the opportunity.
  const renderRoleLink = React.useCallback(
    ({ href, children, text }: { href: string; children: ReactNode; text: string }) => {
      const documentId = documentIdFromLink(href);
      if (documentId) {
        return (
          <ReferenceLink href={getCareerDocumentHref(documentId)} onHarperLinkClick={handleHarperLinkClick}>
            {children}
          </ReferenceLink>
        );
      }
      const roleId = roleIdFromLink(href);
      if (!roleId) return undefined;
      if (text.trim().toLowerCase() !== POSTING_LINK_LABEL) {
        return (
          <ReferenceLink href={roleId} onHarperLinkClick={handleHarperLinkClick}>
            {children}
          </ReferenceLink>
        );
      }

      const opportunity = message.opportunityPreview?.find(
        (item) => item.roleId === roleId
      );
      const label = opportunity
        ? [opportunity.companyName, opportunity.title]
            .filter(Boolean)
            .join(" · ")
        : "";
      return (
        <ReferenceLink href={roleId} onHarperLinkClick={handleHarperLinkClick}>
          {label || t("career.chat.career_message_bubble.posting_link", "포지션")}
        </ReferenceLink>
      );
    },
    [handleHarperLinkClick, message.opportunityPreview, t]
  );
  const isCallTranscript = message.messageType === "call_transcript";
  const hasCallAction = !isUser && message.content.includes(CALL_ACTION_MARKER);
  const isOpportunityFeedbackNote =
    isUser &&
    message.messageType === TALENT_MESSAGE_TYPE_OPPORTUNITY_FEEDBACK_NOTE;
  // const isCallWrapup = message.messageType === "call_wrapup";
  const callActionStrippedContent = hasCallAction
    ? stripCallActionMarker(message.content)
    : message.content;
  const internalCallRequestExtraction = !isUser
    ? extractInternalCallRequestMarkers(callActionStrippedContent)
    : { content: callActionStrippedContent, markers: [] };
  const choiceBlockExtraction = !isUser
    ? extractCareerChoiceButtons(internalCallRequestExtraction.content)
    : { content: internalCallRequestExtraction.content, choices: [] };
  const reengagementActionExtraction = !isUser
    ? extractCareerReengagementActions(choiceBlockExtraction.content)
    : { actions: [], content: choiceBlockExtraction.content };
  const integrationExtraction = !isUser
    ? extractGmailIntegrationMarker(reengagementActionExtraction.content)
    : {
        content: reengagementActionExtraction.content,
        showGmailIntegration: false,
        showGmailReadIntegration: false,
      };
  const browserExtraction = !isUser
    ? extractBrowserMarkers(integrationExtraction.content)
    : { content: integrationExtraction.content, sessionIds: [] };
  const displayContent = !isUser
    ? stripOpportunityRunMarkers(browserExtraction.content)
    : browserExtraction.content;
  const assistantChoices = choiceBlockExtraction.choices;
  const reengagementActions = reengagementActionExtraction.actions;
  const internalCallRequestMarkers = internalCallRequestExtraction.markers;
  const documentLinks = !isUser
    ? extractCareerDocumentLinks(displayContent)
    : { content: displayContent, documents: [] };
  const assistantContent = !isUser
    ? stripStandalonePostingLinksFromText(
        stripMockInterviewMarkers(documentLinks.content)
      )
    : displayContent;
  if (!isUser && message.simulation)
    return (
      <ApplicationSimulationCard
        messageId={message.id}
        simulation={message.simulation}
      />
    );

  // The answers Harper suggests. Theme B keeps them inside the bubble, in the size of the message's own words.
  const choiceList =
    !isUser && !hideAssistantChoices && assistantChoices.length > 0 ? (
        <ChatChoiceList
          choices={assistantChoices}
          className={dotsSkin ? DOTS_CHAT.choices : undefined}
          itemClassName={dotsSkin ? DOTS_CHAT.choice : undefined}
          data-career-choices={dotsSkin ? "dots" : undefined}
          selectedValue={selectedAssistantChoice}
          disabled={choiceActionsDisabled || !onSelectAssistantChoice}
          hint={t(
            "career.chat.career_message_bubble.1xpjlib",
            "채팅으로 대답할 수 있어요."
          )}
          keyPrefix={`${message.id}-choice`}
          onSelect={(_choice, index) =>
            onSelectAssistantChoice?.({
              assistantMessageId: String(message.id),
              choice: assistantChoices[index].value,
              choiceCount: assistantChoices.length,
              choiceIndex: index,
            })
          }
          typographyClassName={
            dotsSkin ? careerTimelineMessageTextClassName : careerTimelineMetaTextClassName
          }
        />
    ) : null;

  // What a Harper message carries besides its words: its form, the browser or background work it started, a
  // document, the answers it suggests (theme B: inside the bubble), a call it proposes.
  const carried = (
    <>
      {!isUser && !message.typing && message.careerForm ? (
        <CareerChatForms formIds={[message.careerForm.formId]} />
      ) : null}
      {!isUser &&
        browserExtraction.sessionIds.map((id) => (
          <BrowserSessionAnchor key={id} sessionId={id} />
        ))}
      {!isUser &&
      !message.typing &&
      integrationExtraction.showGmailIntegration ? (
        <GmailIntegrationAction />
      ) : null}
      {!isUser && !message.typing && integrationExtraction.showGmailReadIntegration && (
        <GmailIntegrationAction capability="read" />
      )}
      {!isUser && !message.typing && message.applicationReviewMessageId && (
        <ApplicationReviewEntry
          messageId={message.applicationReviewMessageId}
          inline
        />
      )}
      {!isUser && (
        <DocumentPreviewCards documents={documentLinks.documents} />
      )}
      {!isUser && !message.typing && message.messageType === "chat" && message.workReplyId ? (
        <CareerBackgroundWorkCard replyId={message.workReplyId} />
      ) : null}
      {dotsSkin ? null : choiceList}
      {!isUser && !message.typing && reengagementActions.length > 0 && (
        <div className="mt-4 flex flex-col max-w-[640px] flex-wrap gap-2">
          {reengagementActions.map((item, index) => {
            const pendingActionKind =
              item.action.type === "open_pending_action"
                ? readCareerPendingActionKindForDisplay(item.action.ref)
                : null;
            const ActionIcon =
              item.action.type === "start_call" ? (
                <Phone aria-hidden="true" className="size-4" />
              ) : item.action.type === "send_message" ? (
                <Image
                  src="/svgs/face.svg"
                  alt=""
                  aria-hidden="true"
                  width={14}
                  height={14}
                />
              ) : pendingActionKind === "company_request" ? (
                <Mail aria-hidden="true" className="size-4" />
              ) : pendingActionKind === "internal_opportunity" ? (
                <Handshake aria-hidden="true" className="size-4" />
              ) : pendingActionKind === "meeting_schedule" ? (
                <CalendarClock aria-hidden="true" className="size-4" />
              ) : pendingActionKind === "internal_fit_question" ? (
                <CircleHelp aria-hidden="true" className="size-4" />
              ) : item.action.type === "open_pending_action" ? (
                <MessageCircleMore aria-hidden="true" className="size-4" />
              ) : (
                <ArrowUpRight aria-hidden="true" className="size-4" />
              );
            const actionKey =
              item.action.type === "start_call"
                ? "internalCallRequestId" in item.action
                  ? item.action.internalCallRequestId
                  : item.action.starterId
                : item.action.type === "send_message"
                  ? item.action.message
                  : item.action.type === "open_path"
                    ? item.action.path
                    : item.action.ref;

            return (
              <button
                type="button"
                key={`${message.id}-reengagement-${index}-${actionKey}`}
                className="flex flex-row items-center gap-2 max-w-full text-sm text-neutral-primary/50 hover:text-neutral-primary py-0.5  min-w-0 justify-start"
                disabled={
                  choiceActionsDisabled || !onSelectReengagementAction
                }
                onClick={() =>
                  void onSelectReengagementAction?.({
                    action: item,
                    actionCount: reengagementActions.length,
                    actionIndex: index,
                    assistantMessageId: String(message.id),
                  })
                }
              >
                {ActionIcon}
                <span className="min-w-0 whitespace-normal text-left">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {hasCallAction && (
        <BareButton
          type="button"
          onClick={() =>
            void onStartCallMode?.({
              openingText: callActionOpeningText,
            })
          }
          disabled={!onStartCallMode || isCallStartPending}
          className={cn(
            "mt-3 inline-flex h-9 items-center gap-2 rounded-md border border-neutral-1000-a10 bg-bg-floating px-3 font-medium text-neutral-primary transition-colors hover:border-neutral-400 hover:bg-bg-weak disabled:cursor-not-allowed disabled:opacity-60",
            careerTimelineMetaTextClassName
          )}
        >
          <Phone className="h-4 w-4" />
          {isCallStartPending
            ? t("career.call.career_call_card.1vn8y3k", "연결 중...")
            : t("career.chat.career_message_bubble.0o5swvp", "전화하기")}
        </BareButton>
      )}
      {internalCallRequestMarkers.map((marker) => (
        <CareerCallProposalCard
          key={marker.callId}
          title={
            <>
              Call for {'"'}
              {marker.companyName} - {marker.roleTitle}
              {'"'}
            </>
          }
          description={
            <span
              dangerouslySetInnerHTML={{
                __html: t(
                  "career.chat.career_message_bubble.optional_call_notice",
                  "꼭 해야하는 대화는 아니고, 연결 시에 도움이될 정보를 몇가지 여쭤보기 위한 통화에요. 진행하지 않으셔도 {companyName} 측과의 연결은 제가 계속 진행할게요.",
                  { values: { companyName: marker.companyName } }
                ),
              }}
            />
          }
        >
          <InternalCallWriteButton
            callId={marker.callId}
            disabled={isCallStartPending}
          />
          <BareButton
            type="button"
            onClick={() =>
              void onStartCallMode?.({
                internalCallRequestId: marker.callId,
                openingText: formatCareerMessageByKey(
                  m,
                  "career.internal_opportunity.call_opening",
                  "",
                  {
                    companyName: marker.companyName,
                    roleTitle: marker.roleTitle,
                  }
                ),
              })
            }
            disabled={
              !onStartCallMode ||
              isCallStartPending ||
              internalCallAnswers.submitting ||
              internalCallAnswers.completed.has(marker.callId)
            }
            className="h-9 min-w-0 flex-1 text-center inline-flex items-center justify-center gap-1.5 rounded-md border border-neutral-1000-a10 bg-primary px-2.5 py-1.5 text-sm text-neutral-00 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
          >
            <PhoneOutgoing strokeWidth={1.9} size={14} />
            {isCallStartPending
              ? t("career.call.career_call_card.1vn8y3k", "연결 중...")
              : t("career.chat.career_message_bubble.0whsa78", "통화하기")}
          </BareButton>
        </CareerCallProposalCard>
      ))}
      {!isUser &&
        !message.typing &&
        message.mockInterviewOffers?.map((offer) => (
          <CareerCallProposalCard
            key={`mock-${offer.id}`}
            title={
              <>
                {offer.companyName} · {offer.title}
              </>
            }
            description={t(
              "career.chat.mock_interview.description",
              "이 포지션의 면접을 Harper와 음성으로 연습해 보세요. 개인 연습이며 기업에 전달되지 않습니다."
            )}
          >
            <MockInterviewStart
              item={offer}
              disabled={isCallStartPending}
              onStart={onStartCallMode}
              renderTrigger={(props) => (
                <MuteButton
                  {...props}
                  variant="primary"
                  size="lg"
                  className="w-full min-w-0 whitespace-normal"
                >
                  <PhoneOutgoing size={14} className="shrink-0" />
                  {t(
                    "career.history.mock_interview.action",
                    "모의 인터뷰 해보기"
                  )}
                </MuteButton>
              )}
            />
          </CareerCallProposalCard>
        ))}
    </>
  );
  // Theme B keeps the bubble for the words and attaches what the message carries under it, so a running task or a
  // form reads as its own thing rather than part of the text. A message that is only such things has no bubble.
  const carriedBelow = dotsSkin && !isUser;
  const bubble = !carriedBelow || Boolean(message.typing) || Boolean(assistantContent.trim()) || isCallTranscript;
  const choicesInBubble = carriedBelow && bubble && choiceList !== null;

  return (
    <>
      {isUser && (message.attachments?.length ?? 0) > 0 ? (
        <ChatMessageAttachmentList
          attachments={message.attachments ?? []}
          className="mb-1"
        />
      ) : null}
      {bubble ? <ChatMessageBubbleFrame
        animateEntrance={isUser && !message.inputPending && String(message.id).startsWith("temp-user-")}
        active={isAssistantSpeaking}
        className={cn(
          isUser && "my-0 md:my-0",
          useAssistantBubble && [
            "career-bubble-enter ml-0 my-0 self-start rounded-message bg-message-assistant text-message-assistant-foreground shadow-(--shadow-message) backdrop-blur-message px-4 py-3",
          ],
          isUser || useAssistantBubble
            ? "max-w-[min(700px,92%)] md:max-w-[min(670px,87%)]"
            : "max-w-[min(700px,100%)] md:max-w-[min(670px,87%)]",
          friendly && "md:max-w-[min(640px,92%)]",
          // !isUser && !useAssistantBubble && !isOpportunityFeedbackNote &&
          !isUser && !carriedBelow && (message.browserSession || message.careerForm) && "w-full",
          choicesInBubble && "w-full",
          dotsSkin && !isOpportunityFeedbackNote && [DOTS_CHAT.bubble, isUser && DOTS_CHAT.userBubbleOpen],
          isOpportunityFeedbackNote
            ? cn(
                "ml-auto px-1 py-0 text-right text-neutral-soft",
                careerTimelineFeedbackNoteTextClassName
              )
            : undefined
        )}
        isUser={isUser}
        // Harper's bubble narrows to its longest line when its words wrap early; one that spans the bubble for
        // suggested answers keeps its width.
        fitToLines={useAssistantBubble && !choicesInBubble && !isOpportunityFeedbackNote}
        startAdornment={
          isCallTranscript ? (
            <span
              className={[
                "flex shrink-0 items-center justify-center",
                isUser ? "h-6" : "h-7",
              ].join(" ")}
            >
              <AudioLines
                className={[
                  "h-3.5 w-3.5",
                  isUser ? "text-neutral-00/70" : "text-neutral-soft",
                ].join(" ")}
                aria-label={"전화 대화"}
              />
            </span>
          ) : null
        }
        typographyClassName={careerTimelineMessageTextClassName}
        unstyled={isOpportunityFeedbackNote}
      >
        {isUser && message.formResponses?.length ? (
          <div className="space-y-4">{message.formResponses.map(response =>
            <CareerFormResponseHistory key={`${response.formId}:${response.revision}`} response={response} />
          )}</div>
        ) : isUser && message.formResponse ? (
          <CareerFormResponseHistory response={message.formResponse} />
        ) : isUser ? (
          <>
            {dotsSkin && message.replyTo ? (
              <CareerMessageReplyQuote replyTo={message.replyTo} />
            ) : null}
            {/* An opportunity the message was sent about (질문하기) is not named in its text. */}
            {dotsSkin
              ? (message.opportunityMentions ?? [])
                  .filter(
                    (mention) =>
                      mention.label && !displayContent.includes(mention.label)
                  )
                  .map((mention) => (
                    <CareerMessageAboutOpportunity
                      key={mention.roleId}
                      mention={mention}
                      onOpen={handleHarperLinkClick}
                    />
                  ))
              : null}
            <div className="whitespace-pre-wrap wrap-break-word">
              {renderUserContent(
                displayContent,
                message.opportunityMentions ?? [],
                handleHarperLinkClick
              )}
            </div>
          </>
        ) : message.typing && !assistantContent.trim() ? (
          <ChatAssistantPending
            className={careerTimelineMetaTextClassName}
            label={t(
              "career.chat.career_message_bubble.composing",
              "작성 중..."
            )}
          />
        ) : (
          <>
            {message.typing && message.typingMode === "word" ? (
              <AnimatedAssistantTypingContent content={assistantContent} />
            ) : (
              <ChatAssistantContent
                variant="career"
                content={assistantContent}
                className={careerTimelineAssistantRichTextClassName}
                onHarperLinkClick={handleHarperLinkClick}
                renderLink={renderRoleLink}
                urlTransform={keepRoleLinks}
                renderEmailLinksAsText
              />
            )}
          </>
        )}
        {carriedBelow ? null : carried}
        {choicesInBubble ? choiceList : null}
        {dotsSkin && !isOpportunityFeedbackNote ? (
          <CareerMessageReaction
            reaction={message.reaction ?? null}
            isUser={isUser}
            onRemove={
              onReactToMessage
                ? () => void onReactToMessage(message.id, null)
                : undefined
            }
          />
        ) : null}
      </ChatMessageBubbleFrame> : null}
      {carriedBelow ? (
        <div className={DOTS_CHAT.carried}>
          {carried}
          {/* A message that is only answers to pick has no bubble to hold them. */}
          {choicesInBubble ? null : choiceList}
        </div>
      ) : null}
    </>
  );
};

/** Keep one persisted message/action identity; only its presentation is segmented. */
const CareerMessagePresentation = (props: Props) => {
  const friendly = useCareerWorkspaceUiStore(
    (state) => state.conversationVersion === "friendly"
  );
  // Theme B splits a reply into bubbles too: Harper may write [[bubble]] there (career/events/channels.ts).
  const dotsSkin = useCareerDotsSkin();
  const { message, isUser } = props;
  const bubbleProps = props;
  if (isUser) return <CareerMessageBubbleContent {...bubbleProps} />;
  if (!friendly && !dotsSkin)
    return (
      <CareerMessageBubbleContent
        {...bubbleProps}
        message={{
          ...message,
          content: message.content.replaceAll(CAREER_BUBBLE_BREAK, "\n\n"),
        }}
      />
    );

  const parts = splitCareerMessageBubbles(
    message.content,
    Boolean(message.typing)
  );
  const form =
    !message.typing && message.careerForm ? (
      <div
        className={cn(
          "w-full max-w-[min(700px,100%)] md:max-w-[min(670px,87%)]",
          careerTimelineMessageTextClassName
        )}
      >
        {<CareerChatForms formIds={[message.careerForm.formId]} />}
      </div>
    ) : null;

  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      {!parts.length && !form ? (
        <CareerMessageBubbleContent
          {...bubbleProps}
          message={{
            ...message,
            content: "",
            careerForm: undefined,
          }}
        />
      ) : null}
      {parts.map((content, index) => {
        const last = index === parts.length - 1 && !message.typing;
        return (
          <CareerMessageBubbleContent
            key={index}
            {...bubbleProps}
            message={{
              ...message,
              content,
              typing: false,
              typingMode: undefined,
              careerForm: undefined,
              applicationReviewMessageId: last
                ? message.applicationReviewMessageId
                : undefined,
              simulation: last ? message.simulation : undefined,
              // One reaction per message, shown on its last bubble.
              reaction:
                index === parts.length - 1 ? message.reaction : undefined,
            }}
          />
        );
      })}
      {form}
    </div>
  );
};

/** UI references keep their position in the message, outside the text bubble's surface. */
const CareerMessageBubble = (props: Props) => {
  const { message, isUser } = props;
  const dotsSkin = useCareerDotsSkin();
  if (isUser || message.simulation)
    return <CareerMessagePresentation {...props} />;
  const parts = parseCareerInlineUi(message.content, Boolean(message.typing));
  const hasUi = parts.some((part) => part.kind !== "text");
  if (!hasUi) {
    const text = parts
      .map((part) => (part.kind === "text" ? part.content : ""))
      .join("\n\n");
    return (
      <CareerMessagePresentation
        {...props}
        message={
          text === message.content.trim()
            ? message
            : { ...message, content: text }
        }
      />
    );
  }
  const webChat = !message.messageType || message.messageType === "chat";
  const hasTail = Boolean(
    message.careerForm ||
    message.applicationReviewMessageId ||
    message.mockInterviewOffers?.length
  );
  // One reaction per message, shown on its last bubble. Theme B draws the tail under the words without a bubble of
  // its own, so there the reaction stays on the last words.
  const reactionOnTail = hasTail && !dotsSkin;
  const reactionPartIndex = reactionOnTail
    ? -1
    : parts.findLastIndex((part) => part.kind === "text");
  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-3">
      {parts.map((part, index) =>
        part.kind === "text" ? (
          <CareerMessagePresentation
            key={part.key}
            {...props}
            message={{
              ...message,
              content: part.content,
              typing: index === parts.length - 1 ? message.typing : false,
              typingMode:
                index === parts.length - 1 ? message.typingMode : undefined,
              careerForm: undefined,
              applicationReviewMessageId: undefined,
              mockInterviewOffers: undefined,
              reaction:
                index === reactionPartIndex ? message.reaction : undefined,
            }}
          />
        ) : webChat ? (
          <div
            key={part.key}
            className="w-full max-w-[700px] md:max-w-[min(670px,87%)]"
          >
            {part.kind === "ui" ? (
              <CareerInlineUi
                key={JSON.stringify(part.reference)}
                reference={part.reference}
              />
            ) : (
              <CareerInlineUiUnavailable />
            )}
          </div>
        ) : null
      )}
      {hasTail ? (
        <CareerMessagePresentation
          {...props}
          message={{
            ...message,
            content: "",
            reaction: reactionOnTail ? message.reaction : undefined,
          }}
        />
      ) : null}
    </div>
  );
};

export default React.memo(CareerMessageBubble);
