import Image from "next/image";
import { useRouter } from "next/router";
import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusSign } from "@/components/animate-ui/icons/hugeicons/plus-sign";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { showToast } from "@/components/toast/toast";
import {
  ActionDropdown,
  ActionDropdownItem,
  ActionDropdownSeparator,
} from "@/components/ui/action-dropdown";
import { BareButton, MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import {
  getCareerDocumentFormat,
  type CareerDocumentFormat,
} from "@/lib/career/documentFormat";
import { openDocumentFile } from "@/lib/career/openDocumentFile";
import { CAREER_PROFILE_LINK_SOURCES } from "@/lib/career/profileSources";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import { MAX_TALENT_DOCUMENT_FILE_SIZE_BYTES } from "@/lib/talentOnboarding/documentUploadLimits";
import { cn } from "@/lib/utils";
import { useCareerComposerReply } from "../CareerComposerReplyContext";
import { useCareerProfileContext } from "../CareerSidebarContext";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import { getCareerLinkLabels } from "../constants";
import type { CareerTalentDocument } from "../types";
import { DotsPillTabs, DotsButton } from "./CareerDotsControls";
import { useCareerDotsPanelChrome } from "./CareerDotsPanelChrome";
import { ArrowDown01 } from "@/components/animate-ui/icons/hugeicons/arrow-down-01";
import { Delete02 } from "@/components/animate-ui/icons/hugeicons/delete-02";
import { EyeOff } from "@/components/animate-ui/icons/hugeicons/eye-off";
import { File01 } from "@/components/animate-ui/icons/hugeicons/file-01";
import { FileEmpty01 } from "@/components/animate-ui/icons/hugeicons/file-empty-01";
import { FilePlus } from "@/components/animate-ui/icons/hugeicons/file-plus";
import { Globe02 } from "@/components/animate-ui/icons/hugeicons/globe-02";
import { Image01 } from "@/components/animate-ui/icons/hugeicons/image-01";
import { Link01 } from "@/components/animate-ui/icons/hugeicons/link-01";
import { Loading03 } from "@/components/animate-ui/icons/hugeicons/loading-03";
import { MessageCircleMore } from "@/components/animate-ui/icons/hugeicons/message-circle-more";
import { Notebook } from "@/components/animate-ui/icons/hugeicons/notebook";
import { PencilEdit02 } from "@/components/animate-ui/icons/hugeicons/pencil-edit-02";
import { PhoneCall } from "@/components/animate-ui/icons/hugeicons/phone-call";
import { PresentationBarChart01 } from "@/components/animate-ui/icons/hugeicons/presentation-bar-chart-01";
import { Refresh } from "@/components/animate-ui/icons/hugeicons/refresh";
import { Star } from "@/components/animate-ui/icons/hugeicons/star";
import { Upload04 } from "@/components/animate-ui/icons/hugeicons/upload-04";
import { View } from "@/components/animate-ui/icons/hugeicons/view";
import { DotsIcon, type DotsIconSource } from "./DotsIcon";
import {
  LIBRARY,
  LIBRARY_CARD,
  LIBRARY_TONE,
  LibraryCard,
  LibraryGlyph,
  LibraryItems,
  LibraryMenuTrigger,
  LibraryPage,
  LibraryTextPreview,
  libraryDate,
  useLibraryControls,
  type LibraryTone,
} from "./DotsLibrary";

/**
 * 자료: everything Harper reads about the person in one library. Pill tabs pick the kind; files, call notes and
 * links share one grid, and connected accounts sit under it. The page, its tools and the cards are DotsLibrary's.
 * CareerResumeLinksSettingsSection holds the data, the actions and their dialogs.
 */

const RESUME_ACCEPT = ".pdf,.docx,.txt,.md";

type Kind = "all" | "resume" | "document" | "call_note" | "link" | "service";
const KINDS: readonly Kind[] = [
  "all",
  "resume",
  "document",
  "call_note",
  "link",
  "service",
];

type ResumeCompanyRequest = {
  companyName: string;
  requestId: string;
  roleName: string;
  token: string;
};

type LibraryItem =
  | {
      type: "document";
      key: string;
      name: string;
      kind: "resume" | "document" | "call_note";
      document: CareerTalentDocument;
      time: number;
    }
  | {
      type: "legacy_resume";
      key: string;
      name: string;
      kind: "resume";
      time: number;
    }
  | { type: "link"; key: string; name: string; index: number; url: string }
  | { type: "empty_link"; key: string; name: string; index: number };

const documentKind = (document: CareerTalentDocument) =>
  document.kind === "resume" || document.kind === "call_note"
    ? document.kind
    : "document";

const isGmailCareerHistory = (document: CareerTalentDocument) =>
  document.originType === "gmail_career_history" &&
  document.originId === "singleton";

/** Bodies kept as text, with no file: Harper's resumes and documents, and Markdown. They open in the document view. */
const opensAsText = (document: CareerTalentDocument) =>
  document.originType === "harper_generated_resume" ||
  document.originType === "harper_authored_document" ||
  document.contentType === "text/markdown";

const canOpenDocument = (document: CareerTalentDocument) =>
  opensAsText(document) ||
  document.kind === "call_note" ||
  isGmailCareerHistory(document) ||
  Boolean(document.storagePath || document.downloadUrl);

const linkHost = (value: string) => {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return value;
  }
};

const linkPath = (value: string) => {
  try {
    const url = new URL(value);
    const path = `${url.pathname}${url.search}`.replace(/\/$/, "");
    return path && path !== "/" ? path : null;
  } catch {
    return null;
  }
};

const extensionOf = (fileName: string) => {
  const index = fileName.lastIndexOf(".");
  const extension = index > 0 ? fileName.slice(index + 1) : "";
  return extension && extension.length <= 4 ? extension.toUpperCase() : null;
};

const FORMAT_ICONS: Record<CareerDocumentFormat, DotsIconSource> = {
  document: File01,
  image: Image01,
  pdf: File01,
  presentation: PresentationBarChart01,
  spreadsheet: File01,
  unknown: FileEmpty01,
};

/** The glyph and its tone: a PDF reads red and a document blue, as in Dots; a call note is ink. */
function documentGlyph(document: CareerTalentDocument) {
  if (document.kind === "call_note") {
    return { Icon: PhoneCall, tone: "ink" as const, label: null };
  }
  if (opensAsText(document)) {
    return {
      Icon: Notebook,
      tone: "document" as const,
      label: extensionOf(document.fileName),
    };
  }
  const format = getCareerDocumentFormat(document.fileName);
  return {
    Icon: FORMAT_ICONS[format],
    tone: format as LibraryTone,
    label: extensionOf(document.fileName),
  };
}

function useResumeCompanyRequest() {
  const router = useRouter();
  const rawToken = router.query.resumeRequest;
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  const queryKey = ["career-resume-company-request", token] as const;
  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const payload = await fetchWithInternalAuth<{
        request: ResumeCompanyRequest | null;
      }>(
        token
          ? `/api/talent/company-requests/active?token=${encodeURIComponent(token)}`
          : "/api/talent/company-requests/active"
      );
      return payload.request?.requestId ? payload.request : null;
    },
    retry: false,
    staleTime: 60_000,
  });
  return { request: query.data ?? null, queryKey };
}

export type CareerDotsLibraryProps = {
  connections: ReactNode;
  hasUnsavedLinkChanges: boolean;
  onAddDocument: (initialKind: "resume" | "document") => void;
  onDeleteDocument: (documentId: string) => void;
  onEditDocument: (document: CareerTalentDocument) => void;
  onLinkedinRefresh: () => void;
  onOpenCallNote: (document: CareerTalentDocument) => void;
  onOpenDocument: (document: CareerTalentDocument) => void;
  onRenameDocument: (document: CareerTalentDocument) => void;
  onResumeReadFailure: () => void;
  onSaveLinks: () => Promise<boolean>;
  onUploadComplete: (requestCompleted: boolean) => void;
};

export default function CareerDotsLibrary({
  connections,
  hasUnsavedLinkChanges,
  onAddDocument,
  onDeleteDocument,
  onEditDocument,
  onLinkedinRefresh,
  onOpenCallNote,
  onOpenDocument,
  onRenameDocument,
  onResumeReadFailure,
  onSaveLinks,
  onUploadComplete,
}: CareerDotsLibraryProps) {
  const t = useCareerT();
  const { locale } = useMessages();
  const router = useRouter();
  const queryClient = useQueryClient();
  const inPanel = useCareerDotsPanelChrome();
  const logCareerEvent = useCareerLogEvent();
  const {
    talentDocuments,
    profileLinks,
    savedProfileLinks,
    profileSavePending,
    resumeFile,
    savedResumeDownloadUrl,
    savedResumeFileName,
    savedResumeStoragePath,
    onResumeFileChange,
    onSaveTalentProfile,
    onUpdateTalentDocument,
    onAddProfileLink,
    onProfileLinkChange,
    onRemoveProfileLink,
  } = useCareerProfileContext();
  const linkLabels = useMemo(() => getCareerLinkLabels(t), [t]);
  const customLinkLabel = t(
    "career.chat.career_timeline_section.0ong27a",
    "추가 링크"
  );
  const labelOfLink = (index: number): string =>
    linkLabels[index] ?? customLinkLabel;

  const controls = useLibraryControls();
  const { view, sort, search, query } = controls;
  // 질문하기 on a document: the next message is about it, with the composer ready to type in.
  const { setReplyTarget } = useCareerComposerReply();
  const navigation = useCareerWorkspaceNavigation();
  const askAbout = (document: CareerTalentDocument, title: string) => {
    logCareerEvent("click_document_ask", { documentId: document.id, kind: document.kind });
    setReplyTarget({ kind: "document", documentId: document.id, title });
    navigation?.openChat();
  };
  const [linkEditor, setLinkEditor] = useState<{
    index: number;
    added: boolean;
  } | null>(null);
  const resumeInputRef = useRef<HTMLInputElement>(null);
  const companyRequest = useResumeCompanyRequest();

  const requestedKind = router.query.documentCategory;
  const kind: Kind =
    requestedKind === "other"
      ? "document"
      : (KINDS.find((value) => value === requestedKind) ?? "all");
  const setKind = (next: Kind) => {
    const query = { ...router.query };
    if (next === "all") delete query.documentCategory;
    else query.documentCategory = next;
    void router.replace({ pathname: router.pathname, query }, undefined, {
      shallow: true,
      scroll: false,
    });
  };

  const hasResumeDocument = talentDocuments.some(
    (document) => document.kind === "resume"
  );
  const hasSavedResume = Boolean(
    hasResumeDocument || savedResumeFileName || savedResumeStoragePath
  );

  const items = ((): LibraryItem[] => {
    const documents: LibraryItem[] = talentDocuments.map((document) => ({
      type: "document",
      key: `document:${document.id}`,
      name:
        document.kind === "call_note" &&
        document.fileName === "Harper call note"
          ? t("career.profile.documents.call_note_title", "Harper와의 통화")
          : document.fileName,
      kind: documentKind(document),
      document,
      time: Date.parse(
        document.kind === "call_note" || isGmailCareerHistory(document)
          ? document.updatedAt || document.createdAt
          : document.createdAt
      ),
    }));
    if (hasSavedResume && !hasResumeDocument) {
      documents.push({
        type: "legacy_resume",
        key: "legacy-resume",
        name:
          savedResumeFileName ??
          t("career.common.career.0w4x7qh", "파일명 정보 없음"),
        kind: "resume",
        time: 0,
      });
    }
    const links: LibraryItem[] = profileLinks.flatMap((link, index) =>
      link.trim()
        ? [
            {
              type: "link" as const,
              key: `link:${index}`,
              name: linkLabels[index] ?? customLinkLabel,
              index,
              url: link.trim(),
            },
          ]
        : []
    );
    const byName = (left: LibraryItem, right: LibraryItem) =>
      left.name.localeCompare(right.name, locale === "ko" ? "ko" : "en");
    const timeOf = (item: LibraryItem) =>
      item.type === "document" || item.type === "legacy_resume" ? item.time : 0;
    const primaryFirst = (left: LibraryItem, right: LibraryItem) => {
      const leftPrimary = left.type === "document" && left.document.isPrimary;
      const rightPrimary =
        right.type === "document" && right.document.isPrimary;
      if (leftPrimary !== rightPrimary) return leftPrimary ? -1 : 1;
      return timeOf(right) - timeOf(left);
    };
    // Links carry no date, so "recent" keeps them after the files; by name everything mixes.
    const ordered =
      sort === "name"
        ? [...documents, ...links].sort(byName)
        : [...documents.sort(primaryFirst), ...links];
    return ordered;
  })();

  const matchesSearch = (item: LibraryItem) =>
    !query ||
    item.name.toLowerCase().includes(query) ||
    (item.type === "link" && item.url.toLowerCase().includes(query));
  const inKind = (item: LibraryItem) => {
    if (kind === "all") return true;
    if (kind === "link") return item.type === "link";
    if (item.type === "document" || item.type === "legacy_resume") {
      return item.kind === kind;
    }
    return false;
  };
  const visibleItems: LibraryItem[] = [
    ...items.filter((item) => inKind(item) && matchesSearch(item)),
    // Known sources not added yet show only under 링크, as places to add one.
    ...(kind === "link" && !query
      ? CAREER_PROFILE_LINK_SOURCES.flatMap((_, index) =>
          profileLinks[index]?.trim()
            ? []
            : [
                {
                  type: "empty_link" as const,
                  key: `empty-link:${index}`,
                  name: labelOfLink(index),
                  index,
                },
              ]
        )
      : []),
  ];
  const showServices = kind === "service" || (kind === "all" && !query);

  const uploadingResume = profileSavePending && Boolean(resumeFile);

  const handleResumeFile = async (file: File) => {
    const lowerName = file.name.toLowerCase();
    if (
      !RESUME_ACCEPT.split(",").some((extension) =>
        lowerName.endsWith(extension)
      )
    ) {
      showToast({
        message: t(
          "career.resume_dropzone.unsupported_file",
          "지원하는 이력서 파일 형식만 업로드해 주세요."
        ),
        variant: "white",
      });
      return;
    }
    if (file.size > MAX_TALENT_DOCUMENT_FILE_SIZE_BYTES) {
      showToast({
        message: t(
          "career.resume_dropzone.file_too_large",
          "이력서 파일은 최대 20MB까지 업로드할 수 있습니다."
        ),
        variant: "white",
      });
      return;
    }
    logCareerEvent("click_resume_select_file");
    onResumeFileChange(file);
    const request = companyRequest.request;
    const saved = await onSaveTalentProfile({
      applyProfileSources: false,
      links: savedProfileLinks,
      persistError: false,
      preserveLinkDrafts: true,
      resumeFile: file,
      resumeRequestToken: request?.token ?? null,
    });
    if (!saved) {
      if (!request) onResumeReadFailure();
      onResumeFileChange(null);
      return;
    }
    if (request) {
      queryClient.setQueryData(companyRequest.queryKey, null);
      const nextQuery = { ...router.query };
      delete nextQuery.resumeRequest;
      void router.replace(
        { pathname: router.pathname, query: nextQuery },
        undefined,
        {
          shallow: true,
        }
      );
    }
    onUploadComplete(Boolean(request));
  };

  const pickResume = () => resumeInputRef.current?.click();
  const handleResumeInput = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void handleResumeFile(file);
  };

  const openDocument = (document: CareerTalentDocument) => {
    if (document.kind === "call_note") {
      logCareerEvent("document_open", {
        documentId: document.id,
        source: "document_list",
      });
      onOpenCallNote(document);
    } else if (isGmailCareerHistory(document)) {
      logCareerEvent("document_open", {
        documentId: document.id,
        source: "document_list",
      });
      onEditDocument(document);
    } else if (opensAsText(document)) {
      onOpenDocument(document);
    } else if (document.storagePath || document.downloadUrl) {
      // Opening an uploaded file is not evidence of a completed download.
      logCareerEvent("document_open", {
        documentId: document.id,
        source: "document_list",
      });
      void openDocumentFile(document.id).catch(() => {
        showToast({
          message: t(
            "career.profile.documents.preview_failed",
            "문서를 불러오지 못했습니다. 삭제되었거나 접근할 수 없는 문서일 수 있습니다."
          ),
          variant: "error",
        });
      });
    }
  };

  const openLinkEditor = (index: number) =>
    setLinkEditor({ index, added: false });
  const addLink = () => {
    logCareerEvent("click_resume_links_add_link");
    const index = profileLinks.length;
    onAddProfileLink();
    setLinkEditor({ index, added: true });
  };
  const closeLinkEditor = () => {
    if (!linkEditor) return;
    // Closing without saving leaves the saved link as it was.
    if (linkEditor.added) onRemoveProfileLink(linkEditor.index);
    else
      onProfileLinkChange(
        linkEditor.index,
        savedProfileLinks[linkEditor.index] ?? ""
      );
    setLinkEditor(null);
  };

  const kindItems = [
    {
      value: "all" as const,
      label: t("career.profile.documents.filter_all", "전체"),
    },
    {
      value: "resume" as const,
      label: t("career.profile.documents.kind.resume", "이력서"),
    },
    {
      value: "document" as const,
      label: t("career.dots.library.kind.document", "문서"),
    },
    {
      value: "call_note" as const,
      label: t("career.dots.library.kind.call_note", "통화 기록"),
    },
    {
      value: "link" as const,
      label: t("career.common.career.1ominm4", "링크"),
    },
    {
      value: "service" as const,
      label: t("career.dots.library.kind.service", "연동"),
    },
  ];
  const title = t("career.sky.documents", "자료");
  const addLabel = t("career.dots.library.add", "추가");

  const renderItem = (item: LibraryItem) => {
    if (item.type === "empty_link") {
      return (
        <LibraryCard
          key={item.key}
          view={view}
          dashed
          icon={<LinkSourceIcon index={item.index} muted />}
          name={item.name}
          ariaLabel={t(
            "career.profile.sources.edit_link",
            "{label} 링크 편집",
            {
              values: { label: item.name },
            }
          )}
          onOpen={() => openLinkEditor(item.index)}
          preview={
            <span className={LIBRARY_CARD.ask}>
              <DotsIcon icon={PlusSign} variant="control" />
              {t("career.profile.sources.link_empty", "링크 추가")}
            </span>
          }
        />
      );
    }
    if (item.type === "link") {
      const path = linkPath(item.url);
      return (
        <LibraryCard
          key={item.key}
          view={view}
          icon={<LinkSourceIcon index={item.index} />}
          name={item.name}
          kindLabel={t("career.common.career.1ominm4", "링크")}
          meta={view === "list" ? linkHost(item.url) : null}
          ariaLabel={t(
            "career.profile.sources.edit_link",
            "{label} 링크 편집",
            {
              values: { label: item.name },
            }
          )}
          onOpen={() => openLinkEditor(item.index)}
          preview={
            <span className={LIBRARY_CARD.link}>
              <span className={LIBRARY_CARD.linkLogo}>
                <LinkSourceIcon index={item.index} large />
              </span>
              <span className={LIBRARY_CARD.linkHost}>
                {linkHost(item.url)}
              </span>
              {path ? (
                <span className={LIBRARY_CARD.linkPath}>{path}</span>
              ) : null}
            </span>
          }
          menu={
            <ActionDropdown
              align="end"
              trigger={
                <LibraryMenuTrigger
                  label={t("career.dots.library.link_menu", "링크 메뉴")}
                />
              }
            >
              <ActionDropdownItem onSelect={() => openLinkEditor(item.index)}>
                <DotsIcon icon={PencilEdit02} variant="inline" />
                {t("career.dots.library.edit_link", "링크 수정")}
              </ActionDropdownItem>
              <ActionDropdownItem
                onSelect={() =>
                  window.open(item.url, "_blank", "noopener,noreferrer")
                }
              >
                <DotsIcon icon={Globe02} variant="inline" />
                {t("career.dots.library.open_link", "새 탭에서 열기")}
              </ActionDropdownItem>
              {item.index === 0 ? (
                <ActionDropdownItem onSelect={onLinkedinRefresh}>
                  <DotsIcon icon={Refresh} variant="inline" />
                  {t(
                    "career.profile.resume_links.linkedin_refresh_label",
                    "링크드인 정보 새로고침"
                  )}
                </ActionDropdownItem>
              ) : null}
            </ActionDropdown>
          }
        />
      );
    }
    if (item.type === "legacy_resume") {
      return (
        <LibraryCard
          key={item.key}
          view={view}
          icon={<DotsIcon icon={File01} variant="inline" className={cn(LIBRARY_CARD.icon, LIBRARY_TONE.ink)} />}
          name={item.name}
          kindLabel={t("career.profile.documents.kind.resume", "이력서")}
          badge={t("career.profile.documents.primary_resume", "대표 이력서")}
          onOpen={
            savedResumeDownloadUrl
              ? () => {
                  logCareerEvent("click_resume_download");
                  window.open(
                    savedResumeDownloadUrl,
                    "_blank",
                    "noopener,noreferrer"
                  );
                }
              : undefined
          }
          preview={<LibraryGlyph Icon={File01} tone="document" label={null} />}
        />
      );
    }
    const { document } = item;
    const glyph = documentGlyph(document);
    const gmailHistory = isGmailCareerHistory(document);
    const badge =
      document.originType === "harper_generated_resume"
        ? document.isPublic
          ? t("career.profile.documents.public", "회사 공개")
          : t("career.profile.documents.private", "비공개")
        : document.isPrimary
          ? t("career.profile.documents.primary_resume", "대표 이력서")
          : document.kind === "document" && !gmailHistory
            ? document.isPublic
              ? t("career.profile.documents.public", "회사 공개")
              : t("career.profile.documents.private", "비공개")
            : null;
    return (
      <LibraryCard
        key={item.key}
        view={view}
        icon={
          <DotsIcon
            icon={glyph.Icon}
            variant="inline"
            className={cn(LIBRARY_CARD.icon, LIBRARY_TONE[glyph.tone])}
          />
        }
        name={item.name}
        kindLabel={kindItems.find((entry) => entry.value === item.kind)?.label}
        meta={libraryDate(item.time, locale)}
        badge={badge}
        highlight={document.isPrimary}
        onOpen={
          canOpenDocument(document) ? () => openDocument(document) : undefined
        }
        preview={
          document.previewText && opensAsText(document) ? (
            <LibraryTextPreview text={document.previewText} />
          ) : (
            <LibraryGlyph Icon={glyph.Icon} tone={glyph.tone} label={glyph.label} />
          )
        }
        menu={
          <ActionDropdown
            align="end"
            trigger={
              <LibraryMenuTrigger
                disabled={profileSavePending}
                label={t("career.profile.documents.actions", "문서 메뉴")}
              />
            }
          >
            <ActionDropdownItem onSelect={() => askAbout(document, item.name)}>
              <DotsIcon icon={MessageCircleMore} variant="inline" />
              {t("career.history.job_actions.ask", "질문하기")}
            </ActionDropdownItem>
            {document.kind === "call_note" ? (
              <ActionDropdownItem onSelect={() => onOpenCallNote(document)}>
                <DotsIcon icon={View} variant="inline" />
                {t("career.profile.documents.open_call_note", "통화 기록 열기")}
              </ActionDropdownItem>
            ) : document.kind === "resume" &&
              !document.isPrimary &&
              document.originType !== "harper_generated_resume" ? (
              <ActionDropdownItem
                onSelect={() =>
                  void onUpdateTalentDocument(document.id, { isPrimary: true })
                }
              >
                <DotsIcon icon={Star} variant="inline" />
                {t(
                  "career.profile.documents.set_primary",
                  "대표 이력서로 지정"
                )}
              </ActionDropdownItem>
            ) : (document.kind === "document" ||
                document.originType === "harper_generated_resume") &&
              !gmailHistory ? (
              <ActionDropdownItem
                onSelect={() =>
                  void onUpdateTalentDocument(document.id, {
                    isPublic: !document.isPublic,
                  })
                }
              >
                {document.isPublic ? (
                  <DotsIcon icon={EyeOff} variant="inline" />
                ) : (
                  <DotsIcon icon={View} variant="inline" />
                )}
                {document.isPublic
                  ? t("career.profile.documents.make_private", "비공개로 전환")
                  : t("career.profile.documents.make_public", "공개하기")}
              </ActionDropdownItem>
            ) : null}
            {document.kind !== "call_note" ? (
              <ActionDropdownItem onSelect={() => onRenameDocument(document)}>
                <DotsIcon icon={PencilEdit02} variant="inline" />
                {t("career.profile.documents.rename", "이름 수정")}
              </ActionDropdownItem>
            ) : null}
            <ActionDropdownSeparator />
            <ActionDropdownItem
              tone="danger"
              onSelect={() => onDeleteDocument(document.id)}
            >
              <DotsIcon icon={Delete02} variant="inline" />
              {t("career.profile.documents.delete", "문서 삭제")}
            </ActionDropdownItem>
          </ActionDropdown>
        }
      />
    );
  };

  const uploadCard =
    uploadingResume && (kind === "all" || kind === "resume") ? (
      <LibraryCard
        key="uploading"
        view={view}
        icon={
          <DotsIcon icon={Loading03} variant="inline" spin className={cn(LIBRARY_CARD.icon, LIBRARY_TONE.ink)} />
        }
        name={resumeFile?.name ?? ""}
        meta={t("career.dots.library.uploading", "올리는 중")}
        preview={<LibraryGlyph Icon={Upload04} tone="unknown" label={null} />}
      />
    ) : null;
  // With no resume yet, its place in the grid asks for one: what Harper reads about the person starts there.
  const resumeAsk =
    !hasSavedResume &&
    !uploadingResume &&
    !query &&
    (kind === "all" || kind === "resume") ? (
      <LibraryCard
        key="resume-ask"
        view={view}
        dashed
        icon={<DotsIcon icon={Upload04} variant="inline" className={cn(LIBRARY_CARD.icon, LIBRARY_TONE.ink)} />}
        name={t("career.dots.library.upload_resume", "이력서 올리기")}
        meta={
          view === "list"
            ? t(
                "career.resume_dropzone.settings_description",
                "PDF, DOCX, TXT, MD · 최대 20MB"
              )
            : null
        }
        onOpen={pickResume}
        preview={
          <span className={LIBRARY_CARD.ask}>
            <DotsIcon icon={Upload04} variant="control" />
            {t(
              "career.dots.library.resume_missing",
              "이력서가 있으면 추천과 회사 연결이 더 정확해져요"
            )}
          </span>
        }
      />
    ) : null;

  const cards = [uploadCard, resumeAsk, ...visibleItems.map(renderItem)].filter(
    Boolean
  );
  const editingLabel = linkEditor ? labelOfLink(linkEditor.index) : "";

  const add = (
    <ActionDropdown
      align="end"
      trigger={
        <DotsButton
          // As tall as the search field beside it.
          size="md"
          variant="primary"
          disabled={profileSavePending}
        >
          <DotsIcon icon={PlusSign} variant="control" animateOnHover />
          {addLabel}
          <DotsIcon icon={ArrowDown01} variant="control" data-trailing="" />
        </DotsButton>
      }
    >
      <ActionDropdownItem onSelect={pickResume}>
        <DotsIcon icon={Upload04} variant="inline" />
        {hasSavedResume
          ? t("career.common.career.0j3w14l", "대표 이력서 바꾸기")
          : t("career.dots.library.upload_resume", "이력서 올리기")}
      </ActionDropdownItem>
      <ActionDropdownItem onSelect={() => onAddDocument("document")}>
        <DotsIcon icon={FilePlus} variant="inline" />
        {t("career.dots.library.upload_document", "다른 문서 올리기")}
      </ActionDropdownItem>
      <ActionDropdownItem onSelect={addLink}>
        <DotsIcon icon={Link01} variant="inline" />
        {t("career.chat.career_timeline_section.1gvzqes", "링크 추가")}
      </ActionDropdownItem>
    </ActionDropdown>
  );

  return (
    <LibraryPage title={title} controls={controls} add={add}>
      <input
        ref={resumeInputRef}
        type="file"
        accept={RESUME_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={handleResumeInput}
      />

      <DotsPillTabs<Kind>
        label={title}
        items={kindItems}
        value={kind}
        onChange={setKind}
        className={inPanel ? undefined : LIBRARY.kinds}
      />

      {companyRequest.request ? (
        <div className={LIBRARY.request}>
          <p className={LIBRARY.requestTitle}>
            {t(
              "career.profile.resume_request.banner_title",
              "{companyName}에서 {roleName} 검토를 위해 이력서 공유를 요청했습니다.",
              {
                values: {
                  companyName: companyRequest.request.companyName,
                  roleName: companyRequest.request.roleName,
                },
              }
            )}
          </p>
          <span className={LIBRARY.requestNote}>
            {t(
              "career.profile.resume_request.banner_description",
              "아래에서 업로드하면 이 요청과 연결해 해당 회사에만 전달됩니다. 업로드하지 않거나 답하지 않으셔도 됩니다."
            )}
          </span>
          <DotsButton
            variant="primary"
            className={LIBRARY.requestButton}
            disabled={profileSavePending}
            onClick={pickResume}
          >
            {t(
              "career.profile.resume_request.upload_cta",
              "업로드하고 {companyName}에 전달",
              { values: { companyName: companyRequest.request.companyName } }
            )}
          </DotsButton>
        </div>
      ) : null}

      {cards.length > 0 ? (
        <LibraryItems view={view}>{cards}</LibraryItems>
      ) : kind !== "service" ? (
        <p className={LIBRARY.empty} role="status">
          {query
            ? t(
                "career.dots.library.search_empty",
                "‘{query}’에 맞는 자료가 없어요.",
                {
                  values: { query: search.trim() },
                }
              )
            : kind === "call_note"
              ? t(
                  "career.dots.library.call_note_empty",
                  "Harper와 통화하면 통화 기록이 여기에 남아요."
                )
              : t("career.resources.empty", "아직 표시할 자료가 없어요.")}
        </p>
      ) : null}

      {/* Mounted on every tab: a returning Google sign-in and the Gmail dialogs are handled by these cards. */}
      <section className={LIBRARY.services} hidden={!showServices}>
        {kind === "all" ? (
          <h2 className={LIBRARY.servicesTitle}>{t("career.dots.library.kind.service", "연동")}</h2>
        ) : null}
        <div className={LIBRARY.servicesGrid}>{connections}</div>
      </section>

      <TalentCareerModal
        open={linkEditor !== null}
        onClose={closeLinkEditor}
        title={editingLabel}
        mobileBottomSheet
        panelClassName="max-w-[440px]"
        bodyClassName="px-5 pb-5 pt-1"
      >
        {linkEditor ? (
          <LinkEditorForm
            index={linkEditor.index}
            label={editingLabel}
            value={profileLinks[linkEditor.index] ?? ""}
            pending={profileSavePending}
            dirty={hasUnsavedLinkChanges}
            canRemove={
              linkEditor.index >= CAREER_PROFILE_LINK_SOURCES.length &&
              !linkEditor.added
            }
            onChange={(value) => onProfileLinkChange(linkEditor.index, value)}
            onLinkedinRefresh={onLinkedinRefresh}
            onRemove={async () => {
              logCareerEvent("click_resume_links_remove_link");
              onRemoveProfileLink(linkEditor.index);
              setLinkEditor(null);
              await onSaveLinks();
            }}
            onSave={async () => {
              if (!hasUnsavedLinkChanges) {
                setLinkEditor(null);
                return;
              }
              if (await onSaveLinks()) setLinkEditor(null);
            }}
          />
        ) : null}
      </TalentCareerModal>
    </LibraryPage>
  );
}

function LinkSourceIcon({
  index,
  muted = false,
  large = false,
}: {
  index: number;
  muted?: boolean;
  large?: boolean;
}) {
  const iconSrc = CAREER_PROFILE_LINK_SOURCES[index]?.iconSrc;
  const size = large ? 40 : 16;
  return iconSrc ? (
    <Image
      src={iconSrc}
      alt=""
      width={size}
      height={size}
      className={cn(
        large ? "size-10" : LIBRARY_CARD.icon,
        "object-contain",
        muted && "opacity-40 grayscale"
      )}
    />
  ) : (
    <DotsIcon
      icon={Globe02}
      variant={large ? "display" : "control"}
      className={cn(large ? "size-10" : LIBRARY_CARD.icon, !large && LIBRARY_TONE.unknown, muted && "opacity-40")}
    />
  );
}

function LinkEditorForm({
  index,
  label,
  value,
  pending,
  dirty,
  canRemove,
  onChange,
  onLinkedinRefresh,
  onRemove,
  onSave,
}: {
  index: number;
  label: string;
  value: string;
  pending: boolean;
  dirty: boolean;
  canRemove: boolean;
  onChange: (value: string) => void;
  onLinkedinRefresh: () => void;
  onRemove: () => Promise<void>;
  onSave: () => Promise<void>;
}) {
  const t = useCareerT();
  const [removing, setRemoving] = useState(false);
  const remove = async () => {
    setRemoving(true);
    try {
      await onRemove();
    } finally {
      setRemoving(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void onSave();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <label htmlFor={`career-dots-link-${index}`} className="sr-only">
        {label}
      </label>
      <Input
        id={`career-dots-link-${index}`}
        autoFocus
        value={value}
        disabled={pending}
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={(event) =>
          onChange(event.target.value.replace(/[\r\n]+/g, ""))
        }
        placeholder={
          CAREER_PROFILE_LINK_SOURCES[index]?.placeholder ?? "https://"
        }
        className="h-10 text-sm"
      />
      <div className="flex items-center gap-2">
        {index === 0 && value.trim() ? (
          <MuteButton
            type="button"
            size="sm"
            variant="transparent"
            onClick={onLinkedinRefresh}
            disabled={pending}
          >
            <DotsIcon icon={Refresh} variant="small" />
            {t(
              "career.profile.resume_links.linkedin_refresh_label",
              "링크드인 정보 새로고침"
            )}
          </MuteButton>
        ) : null}
        {canRemove ? (
          <MuteButton
            type="button"
            size="sm"
            variant="transparent"
            onClick={() => void remove()}
            disabled={pending}
            pending={pending && removing}
          >
            {pending && removing ? null : <DotsIcon icon={Delete02} variant="small" />}
            {t(
              "career.settings.career_resume_links_settings_section.114mcb5",
              "링크 삭제"
            )}
          </MuteButton>
        ) : null}
        <MuteButton
          type="submit"
          variant="dark"
          size="sm"
          className="ml-auto"
          disabled={pending || !dirty}
        >
          {pending && !removing ? <DotsIcon icon={Loading03} variant="inline" spin className="h-3.5 w-3.5" /> : null}
          {t("career.profile.context.save", "저장")}
        </MuteButton>
      </div>
    </form>
  );
}
