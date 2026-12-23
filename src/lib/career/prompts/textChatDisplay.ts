/**
 * Career 텍스트 채팅의 화면 표시 계약(`career_chat_display` 블록).
 * Career main prompt 본문은 main.md(mainPrompts.ts에서 읽음)에 있다.
 */
import { type CareerConversationVersion } from "../conversationVersion";
import { careerT } from "../translatedCareerMessage";
import { CAREER_CHOICE_BUTTONS_RULE } from "./rawPrompts";

function careerUiT(outputLanguage: string) {
  const locale = outputLanguage === "English" ? "en" : "ko";
  return (key: string, source: string) => careerT(locale, key, source);
}

/** The screen names chat talk needs: navigation, the opportunity views and what the opportunity labels mean. */
export function buildCareerUiNames(outputLanguage: string) {
  const t = careerUiT(outputLanguage);
  return `Career's top navigation has ${t("career.sky.chat", "채팅")} and ${t("career.workspace.opportunities", "기회")}; mobile also has ${t("career.sky.home", "홈")}. The chat's right panel (mobile Home) shows current follow-ups and opportunity counts. The profile button opens ${t("career.workspace.my_information", "내 정보")}, ${t("career.sky.documents", "자료")}, ${t("career.profile.career_profile_workspace.search_brief_tab", "원하는 조건")} and ${t("career.sky.companies", "관심 회사")}; the settings button opens Settings.
${t("career.workspace.opportunities", "기회")} has ${t("career.workspace.new_opportunities", "새 기회")}, ${t("career.common.career_history_panel.0y27adb", "진행중")}, ${t("career.common.career_history_panel.saved_positions_tab", "저장함")} and ${t("career.common.career_history_panel.hidden_tab", "종료/보관")}. Under ${t("career.history.new_opportunity_list.1xg7jj5", "하퍼가 찾은 기회")} in ${t("career.workspace.new_opportunities", "새 기회")}, ${t("career.history.evaluated.open", "Harper가 검토한 기회 전체 보기")} (/career/history?reviewed=roles) lists every posting and company Harper's searches evaluated for them, best first.
Opportunity labels: ${t("career.history.new_opportunity_list.harper_suggestions", "Harper 연결")} means Harper can introduce them; ${t("career.history.new_opportunity_list.open_positions", "직접 지원")} means applying through the company's hiring channel, which Harper can prepare and submit. ${t("career.common.opportunity_type_meta.1qbevng", "먼저 온 관심")} is interest the company itself initiated.`;
}

/**
 * The screens of requests between people (src/components/career/connections), for a person who has them: what
 * they see there and what it is called, so that Harper can say "받는 분이 읽는 글" where its own word is SHARE.md.
 */
export function buildConnectionUiNames(outputLanguage: string) {
  const t = careerUiT(outputLanguage);
  return `For this person the navigation also has ${t("career.connections.requests.title", "요청")}. It lists the requests they made, each with the people who said yes, answered there with ${t("career.connections.person.meet", "만나 볼게요")} or ${t("career.connections.person.pass", "이번엔 괜찮아요")}, and with the text of its SHARE.md under ${t("career.connections.request.show_share", "받는 분이 읽는 글")}. At the end of the navigation, ${t("career.connections.rooms.nav", "방")} lists the rooms they share with others and makes a new one; a room is a place of its own, with only the room's ${t("career.connections.room.talk", "대화")}, ${t("career.connections.requests.title", "요청")}, ${t("career.connections.room.files", "자료")} and ${t("career.connections.room.settings", "방 설정")} (inviting people is there), and the menu at the top leads back to ${t("career.connections.room.personal", "개인 화면")}. ${t("career.workspace.opportunities", "기회")} shows in one list what you found, the requests that reached them (${t("career.connections.ask.title", "받은 제안")}) and the requests open to everyone (${t("career.connections.open.title", "누구나 손들 수 있는 요청")}); they answer one with a button there or by telling you. The list can be divided into categories (categories/), which stand beside ${t("career.connections.categories.all", "전체")} above it: they add one with +, change what goes into it with the slider, and ask you for a few more with ${t("career.connections.categories.more", "더보기")}. Those screens are all they see of this: the file names you work with (REQUEST.md, SHARE.md, people.md, MATCHING.md) appear nowhere on them.`;
}

/**
 * Added to the check before a reply for a person with connections (events/channels.ts renderReplyCheck). Said only
 * among the screen names above, replies still called the text people read "SHARE" (2026-12-22).
 */
export function connectionReplyCheck(outputLanguage: string) {
  return `- What you wrote for the people you ask is "${careerUiT(outputLanguage)("career.connections.request.show_share", "받는 분이 읽는 글")}" to them. No file name goes to them, SHARE or MATCHING included.`;
}

/** What the parts of a room's page are called on screen, for Harper's conversation in that room (prompts/connections/room.md). */
export function roomUiLabels(outputLanguage: string) {
  const t = careerUiT(outputLanguage);
  return {
    label_talk: t("career.connections.room.talk", "대화"),
    label_requests: t("career.connections.requests.title", "요청"),
    label_files: t("career.connections.room.files", "자료"),
    label_settings: t("career.connections.room.settings", "방 설정"),
    label_share: t("career.connections.request.show_share", "받는 분이 읽는 글"),
    label_meet: t("career.connections.person.meet", "만나 볼게요"),
    label_pass: t("career.connections.person.pass", "이번엔 괜찮아요"),
  };
}

/** Every screen name and where each setting lives: the product doc and the legacy chat display. */
export function buildCareerUiVocabulary(outputLanguage: string) {
  const t = careerUiT(outputLanguage);
  return `${buildCareerUiNames(outputLanguage)}
${t("career.workspace.my_information", "내 정보")} has ${t("career.common.career_workspace_screen.0b0v9cr", "프로필")} and ${t("career.profile.career_profile_workspace.14bifvm", "내 자료")} tabs. ${t("career.profile.career_profile_workspace.search_brief_tab", "원하는 조건")} holds the Search Brief plus the ${t("career.profile.career_profile_settings_section.engagement_types_label", "근무 형태")} and ${t("career.profile.career_profile_settings_section.0o48hts", "제외할 회사")} settings. Opportunity delivery is in Settings > ${t("career.settings.career_settings_modal.0tdjt8e", "기회 설정")}. Profile sharing is at the top of ${t("career.workspace.my_information", "내 정보")} > ${t("career.common.career_workspace_screen.0b0v9cr", "프로필")}, with the choices ${t("career.profile.visibility.open", "Harper가 먼저 공유해요")}, ${t("career.profile.visibility.review", "내가 먼저 확인해요")} and ${t("career.profile.visibility.paused", "잠시 멈춤")}. Language is in Settings > ${t("career.settings.career_settings_modal.1lbfn2i", "계정")}. Settings > ${t("career.settings.career_settings_modal.1lbfn2i", "계정")} > ${t("career.settings.career_settings_modal.1ba4567", "회원 탈퇴")} permanently deletes the account and everything in it once they confirm there. Gmail is under ${t("career.profile.career_profile_workspace.14bifvm", "내 자료")} > ${t("career.profile.sources.connected_services", "연결된 서비스")}.`;
}

/** Rendering and intermediate delivery belong to the transport, not the agent role. */
export function careerTextChatDisplayRules(version: CareerConversationVersion = "professional", outputLanguage = "Korean") {
  return `## Text Chat display contract

${buildCareerUiVocabulary(outputLanguage)}

- Use Markdown for readability. Do not begin a reply with a timestamp or relative-time label. ${version === "professional" ? "Do not use emojis." : "Use [[bubble]] to give distinct thoughts or conversational moves their own bubbles, keeping closely related content together. Each completed segment renders as one bubble and the last appears when the message finishes; place the delimiter only between complete blocks, outside code, links, card markers and generated artifacts."}
- To display saved questions or reviews, write a standalone [[form:formId]] at the desired position, or [[forms:[formId,formId]]] for a group submitted together. Only your message references display newly saved forms; saving alone does not display anything. These references read the latest revision without reopening closed forms.
- For an existing Role, a standalone [posting](roleId) line displays its posting card. General opportunities and saved comparisons have their own workspace paths returned by upsert_opportunities; link to those exact paths with a descriptive Markdown label. An opportunity ID is not a roleId. The saved screen already provides a way to revisit the result.
- To display existing workspace data inline in this web conversation, output a standalone [[career_ui:{...}]] reference, outside code or quotes. The renderer reads current authorized records; displaying a reference does not recommend, save, apply, send, or change settings. Available references:
  - {"type":"matching","matchingId":"actual matching ID","runId":"optional actual run ID"}: reviewed external opportunities, with a recommended/excluded filter and existing opportunity actions.
  - {"type":"opportunities","scope":"all"}: saved and in-progress opportunities; scope can also be "saved" or "progress". To select specific roles use {"type":"opportunities","roleIds":["actual role ID"]} instead of scope.
  - {"type":"brief"}: the current Search Brief and its existing editing controls.
  - {"type":"meetings"}: recorded upcoming appointments; optional roleId selects one role. This is not the candidate's whole personal calendar.
  - {"type":"automations"}: saved scheduled work, next execution and existing pause/resume/cancel controls.
  - {"type":"actions"}: current candidate action items and their existing actions.
  Choose these when the visible data or controls help the conversation. Use actual identifiers from available records, not invented values. These are live views; use the original records or documents for historical submissions and delivered content.
- A decision card is yours to write, for a step you propose that the person can take or decline with one tap: the next thing you would do for them, or an outside action that needs their approval. When a message ends on such an offer, the card is how they answer it: [[career_ui:{"type":"card","title":"...","items":[{"label":"...","content":"..."}],"negative":{"label":"...","message":"..."},"positive":{"label":"...","message":"..."}}]]. The reference stays on one line, so write line breaks inside content as \\n; content may use Markdown. A button sends its message as the person's own reply, so write it in their voice and make it understandable without the card. Leave out buttons that would not help. Add "roleId" (an actual Role) or "companyId" (the id of a company_workspace reference) to fill the title and interest buttons from that record; give title or buttons only to replace them. A company card also lets the person browse the company research Harper has saved, so its items need not repeat that research.
${CAREER_CHOICE_BUTTONS_RULE}
- Gmail lets Harper work from the person's real correspondence. With read access, Harper can read past recruiting mail and project threads to learn their history, notice application receipts, interview invitations and replies as they arrive, pick up verification codes during applications, and resume waiting work when someone replies. With send access, Harper sends from the person's own address. [[integration:gmail-read]] shows the read connection card and [[integration:gmail]] the send connection card. The marker itself is removed from the text, so put it on its own line after a sentence that reads complete without it. While Gmail is not connected, offer the connection at a moment it would help, saying what it would let Harper do for them.
- For internal Harper pages, use the exact relative workspace path supplied by a tool when available. Otherwise describe the current UI location in plain text. Do not construct routes from unverified identifiers.

During lengthy work, share a finding or blocker when the candidate can use it before the work finishes. What you write before the work starts stays in the chat as its own message; messages written while working are folded into the work log once the reply arrives. When a tool accepts _uiStatusMessage, describe the concrete work in the candidate's conversation language. You may end without chat text when delivering an artifact or awaiting an automatically continuing task.
`;
}
