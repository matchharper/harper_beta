import {
  ChevronDown,
  Ellipsis,
  Eye,
  EyeOff,
  File,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FileType2,
  FileUp,
  Globe2,
  Link2,
  Loader2,
  MessageCircleMore,
  NotebookText,
  Pencil,
  PhoneCall,
  Plus,
  Presentation,
  RefreshCw,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { motion } from "motion/react";
import Image from "next/image";
import { useRouter } from "next/router";
import {
  forwardRef,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpDown } from "@/components/animate-ui/icons/hugeicons/arrow-up-down";
import { LayoutDashboard } from "@/components/animate-ui/icons/hugeicons/layout-dashboard";
import { List } from "@/components/animate-ui/icons/hugeicons/list";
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
import { useMessages, type Locale } from "@/i18n/useMessage";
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
import { DotsPillTabs, DotsSearchField } from "./CareerDotsControls";
import {
  CareerPanelActions,
  useCareerDotsPanelChrome,
} from "./CareerDotsPanelChrome";
import { dotsRise } from "./motion";

/**
 * Theme B's 자료: everything Harper reads about the person in one Dots-style library. Pill tabs pick the kind, and
 * every item is a card with its type icon, its name and a large preview. Files, call notes and links share one
 * grid; connected accounts sit under it. Sort, the grid/list toggle, search and 추가 are the page's tools: in the
 * desktop panel they sit in the panel bar beside the page title, elsewhere in the library's own header.
 * Same data and actions as theme A's sections (CareerResumeLinksSettingsSection owns the dialogs for both).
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
type View = "grid" | "list";
type Sort = "recent" | "name";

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

// The year only when it is not this year, so the date fits beside a badge on a card.
const shortDate = (time: number, locale: Locale) => {
  if (!Number.isFinite(time) || time <= 0) return null;
  const date = new Date(time);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
    ...(sameYear ? {} : { year: "numeric" as const }),
    month: "short",
    day: "numeric",
  }).format(date);
};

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

const FORMAT_ICONS: Record<CareerDocumentFormat, LucideIcon> = {
  document: FileText,
  image: FileImage,
  pdf: FileType2,
  presentation: Presentation,
  spreadsheet: FileSpreadsheet,
  unknown: File,
};

/** The glyph and its tone: a PDF reads red and a document blue, as in Dots; a call note is ink. */
function documentGlyph(document: CareerTalentDocument) {
  if (document.kind === "call_note") {
    return { Icon: PhoneCall, tone: "ink" as const, label: null };
  }
  if (opensAsText(document)) {
    return {
      Icon: NotebookText,
      tone: "document" as const,
      label: extensionOf(document.fileName),
    };
  }
  const format = getCareerDocumentFormat(document.fileName);
  return {
    Icon: FORMAT_ICONS[format],
    tone: format,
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

  const [view, setView] = useState<View>("grid");
  const [sort, setSort] = useState<Sort>("recent");
  // 질문하기 on a document: the next message is about it, with the composer ready to type in.
  const { setReplyTarget } = useCareerComposerReply();
  const navigation = useCareerWorkspaceNavigation();
  const askAbout = (document: CareerTalentDocument, title: string) => {
    logCareerEvent("click_document_ask", { documentId: document.id, kind: document.kind });
    setReplyTarget({ kind: "document", documentId: document.id, title });
    navigation?.openChat();
  };
  const [search, setSearch] = useState("");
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

  const query = search.trim().toLowerCase();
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
  const sortLabel = t("career.dots.library.sort", "정렬");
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
            <span className="career-dots-file-empty">
              <Plus aria-hidden />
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
            <span className="career-dots-file-link">
              <span className="career-dots-file-link-logo">
                <LinkSourceIcon index={item.index} large />
              </span>
              <span className="career-dots-file-link-host">
                {linkHost(item.url)}
              </span>
              {path ? (
                <span className="career-dots-file-link-path">{path}</span>
              ) : null}
            </span>
          }
          menu={
            <ActionDropdown
              align="end"
              trigger={
                <CardMenuTrigger
                  label={t("career.dots.library.link_menu", "링크 메뉴")}
                />
              }
            >
              <ActionDropdownItem onSelect={() => openLinkEditor(item.index)}>
                <Pencil className="h-4 w-4" />
                {t("career.dots.library.edit_link", "링크 수정")}
              </ActionDropdownItem>
              <ActionDropdownItem
                onSelect={() =>
                  window.open(item.url, "_blank", "noopener,noreferrer")
                }
              >
                <Globe2 className="h-4 w-4" />
                {t("career.dots.library.open_link", "새 탭에서 열기")}
              </ActionDropdownItem>
              {item.index === 0 ? (
                <ActionDropdownItem onSelect={onLinkedinRefresh}>
                  <RefreshCw className="h-4 w-4" />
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
          icon={<FileText aria-hidden className="career-dots-file-icon" />}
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
          preview={<Glyph Icon={FileText} tone="document" label={null} />}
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
          <glyph.Icon
            aria-hidden
            className="career-dots-file-icon"
            data-tone={glyph.tone}
          />
        }
        name={item.name}
        kindLabel={kindItems.find((entry) => entry.value === item.kind)?.label}
        meta={shortDate(item.time, locale)}
        badge={badge}
        highlight={document.isPrimary}
        ariaLabel={item.name}
        onOpen={
          canOpenDocument(document) ? () => openDocument(document) : undefined
        }
        preview={
          <Glyph Icon={glyph.Icon} tone={glyph.tone} label={glyph.label} />
        }
        menu={
          <ActionDropdown
            align="end"
            trigger={
              <CardMenuTrigger
                disabled={profileSavePending}
                label={t("career.profile.documents.actions", "문서 메뉴")}
              />
            }
          >
            <ActionDropdownItem onSelect={() => askAbout(document, item.name)}>
              <MessageCircleMore className="h-4 w-4" />
              {t("career.history.job_actions.ask", "질문하기")}
            </ActionDropdownItem>
            {document.kind === "call_note" ? (
              <ActionDropdownItem onSelect={() => onOpenCallNote(document)}>
                <Eye className="h-4 w-4" />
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
                <Star className="h-4 w-4" />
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
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
                {document.isPublic
                  ? t("career.profile.documents.make_private", "비공개로 전환")
                  : t("career.profile.documents.make_public", "공개하기")}
              </ActionDropdownItem>
            ) : null}
            {document.kind !== "call_note" ? (
              <ActionDropdownItem onSelect={() => onRenameDocument(document)}>
                <Pencil className="h-4 w-4" />
                {t("career.profile.documents.rename", "이름 수정")}
              </ActionDropdownItem>
            ) : null}
            <ActionDropdownSeparator />
            <ActionDropdownItem
              tone="danger"
              onSelect={() => onDeleteDocument(document.id)}
            >
              <Trash2 className="h-4 w-4" />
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
          <Loader2 aria-hidden className="career-dots-file-icon animate-spin" />
        }
        name={resumeFile?.name ?? ""}
        meta={t("career.dots.library.uploading", "올리는 중")}
        preview={<Glyph Icon={FileUp} tone="unknown" label={null} />}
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
        icon={<FileUp aria-hidden className="career-dots-file-icon" />}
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
          <span className="career-dots-file-empty">
            <FileUp aria-hidden />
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

  const viewLabel = t("career.dots.library.view", "보기");
  const viewGridLabel = t("career.dots.library.view_grid", "카드로 보기");
  const viewListLabel = t("career.dots.library.view_list", "목록으로 보기");
  const tools = (
    <>
      <div className="career-dots-library-tools">
        <ActionDropdown
          align="end"
          trigger={
            <BareButton
              type="button"
              aria-label={sortLabel}
              className="career-dots-icon-button"
            >
              <ArrowUpDown size={20} animateOnHover />
            </BareButton>
          }
        >
          <ActionDropdownItem
            selected={sort === "recent"}
            onSelect={() => setSort("recent")}
          >
            {t("career.dots.library.sort_recent", "최근 순")}
          </ActionDropdownItem>
          <ActionDropdownItem
            selected={sort === "name"}
            onSelect={() => setSort("name")}
          >
            {t("career.dots.library.sort_name", "이름 순")}
          </ActionDropdownItem>
        </ActionDropdown>
        <ActionDropdown
          align="end"
          trigger={
            <BareButton
              type="button"
              aria-label={viewLabel}
              className="career-dots-icon-button"
            >
              {view === "grid" ? (
                <LayoutDashboard size={20} />
              ) : (
                <List size={20} />
              )}
            </BareButton>
          }
        >
          <ActionDropdownItem
            selected={view === "grid"}
            onSelect={() => setView("grid")}
          >
            <LayoutDashboard size={16} />
            {viewGridLabel}
          </ActionDropdownItem>
          <ActionDropdownItem
            selected={view === "list"}
            onSelect={() => setView("list")}
          >
            <List size={16} />
            {viewListLabel}
          </ActionDropdownItem>
        </ActionDropdown>
        <DotsSearchField
          compact
          className="career-dots-library-search"
          value={search}
          onChange={setSearch}
          placeholder={t("career.dots.library.search", "자료 검색")}
          label={t("career.dots.library.search", "자료 검색")}
          clearLabel={t("career.dots.library.search_clear", "검색어 지우기")}
        />
      </div>
      <ActionDropdown
        align="end"
        trigger={
          <BareButton
            type="button"
            className="career-dots-button"
            data-variant="primary"
            disabled={profileSavePending}
          >
            <PlusSign size={18} animateOnHover />
            {addLabel}
            <ChevronDown aria-hidden data-trailing="" />
          </BareButton>
        }
      >
        <ActionDropdownItem onSelect={pickResume}>
          <FileUp className="h-4 w-4" />
          {hasSavedResume
            ? t("career.common.career.0j3w14l", "대표 이력서 바꾸기")
            : t("career.dots.library.upload_resume", "이력서 올리기")}
        </ActionDropdownItem>
        <ActionDropdownItem onSelect={() => onAddDocument("document")}>
          <FilePlus2 className="h-4 w-4" />
          {t("career.dots.library.upload_document", "다른 문서 올리기")}
        </ActionDropdownItem>
        <ActionDropdownItem onSelect={addLink}>
          <Link2 className="h-4 w-4" />
          {t("career.chat.career_timeline_section.1gvzqes", "링크 추가")}
        </ActionDropdownItem>
      </ActionDropdown>
    </>
  );

  return (
    <div className="career-dots-library">
      {inPanel ? (
        // The panel bar already names the page; the tools join it there.
        <CareerPanelActions>{tools}</CareerPanelActions>
      ) : (
        <header className="career-dots-library-head">
          <h1>{title}</h1>
          {tools}
        </header>
      )}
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
        className="career-dots-library-kinds"
      />

      {companyRequest.request ? (
        <div className="career-dots-library-request">
          <p>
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
          <span>
            {t(
              "career.profile.resume_request.banner_description",
              "아래에서 업로드하면 이 요청과 연결해 해당 회사에만 전달됩니다. 업로드하지 않거나 답하지 않으셔도 됩니다."
            )}
          </span>
          <BareButton
            type="button"
            className="career-dots-button"
            data-variant="primary"
            disabled={profileSavePending}
            onClick={pickResume}
          >
            {t(
              "career.profile.resume_request.upload_cta",
              "업로드하고 {companyName}에 전달",
              { values: { companyName: companyRequest.request.companyName } }
            )}
          </BareButton>
        </div>
      ) : null}

      {cards.length > 0 ? (
        <div
          className={
            view === "grid"
              ? "career-dots-library-grid"
              : "career-dots-library-list"
          }
        >
          {cards}
        </div>
      ) : kind !== "service" ? (
        <p className="career-dots-library-empty" role="status">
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
      <section className="career-dots-library-services" hidden={!showServices}>
        {kind === "all" ? (
          <h2>{t("career.dots.library.kind.service", "연동")}</h2>
        ) : null}
        <div className="career-dots-library-services-grid">{connections}</div>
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
    </div>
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
        large ? "size-10" : "career-dots-file-icon",
        "object-contain",
        muted && "opacity-40 grayscale"
      )}
    />
  ) : (
    <Globe2
      aria-hidden
      className={cn(
        large ? "size-10" : "career-dots-file-icon",
        muted && "opacity-40"
      )}
      strokeWidth={large ? 1.25 : 1.75}
    />
  );
}

function Glyph({
  Icon,
  tone,
  label,
}: {
  Icon: LucideIcon;
  tone: string;
  label: string | null;
}) {
  return (
    <span className="career-dots-file-glyph" data-tone={tone}>
      <Icon aria-hidden strokeWidth={1.5} />
      {label ? <span>{label}</span> : null}
    </span>
  );
}

/** The ⋯ button on a card; a dropdown trigger, so it takes the trigger's ref and props. */
const CardMenuTrigger = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(function CardMenuTrigger({ label, ...props }, ref) {
  return (
    <BareButton
      ref={ref}
      type="button"
      aria-label={label}
      className="career-dots-file-menu"
      {...props}
    >
      <Ellipsis aria-hidden />
    </BareButton>
  );
});

/**
 * One item of the library. In the grid: its icon and name over a large preview, the date and state at the bottom; in
 * the list: one row. The whole card opens the item; the menu sits on top of it.
 */
function LibraryCard({
  view,
  icon,
  name,
  kindLabel,
  meta,
  badge,
  preview,
  menu,
  onOpen,
  ariaLabel,
  dashed = false,
  highlight = false,
}: {
  view: View;
  icon: ReactNode;
  name: string;
  kindLabel?: string;
  meta?: string | null;
  badge?: string | null;
  preview: ReactNode;
  menu?: ReactNode;
  onOpen?: () => void;
  ariaLabel?: string;
  dashed?: boolean;
  highlight?: boolean;
}) {
  const body =
    view === "grid" ? (
      <>
        <span className="career-dots-file-head">
          {icon}
          <span className="career-dots-file-name">{name}</span>
        </span>
        <span className="career-dots-file-preview">
          {preview}
          {meta || badge ? (
            <span className="career-dots-file-foot">
              <span>{meta}</span>
              {badge ? (
                <span
                  className="career-dots-file-badge"
                  data-highlight={highlight || undefined}
                >
                  {badge}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
      </>
    ) : (
      <>
        {icon}
        <span className="career-dots-file-name">{name}</span>
        <span className="career-dots-file-row-kind">{kindLabel}</span>
        <span className="career-dots-file-row-meta">
          {badge ? (
            <span
              className="career-dots-file-badge"
              data-highlight={highlight || undefined}
            >
              {badge}
            </span>
          ) : null}
          {meta}
        </span>
      </>
    );
  return (
    <motion.article
      className={view === "grid" ? "career-dots-file" : "career-dots-file-row"}
      data-dashed={dashed || undefined}
      variants={dotsRise}
      initial="initial"
      animate="animate"
    >
      {onOpen ? (
        <BareButton
          type="button"
          aria-label={ariaLabel}
          className="career-dots-file-open"
          onClick={onOpen}
        >
          {body}
        </BareButton>
      ) : (
        <div className="career-dots-file-open">{body}</div>
      )}
      {menu ? <div className="career-dots-file-menu-slot">{menu}</div> : null}
    </motion.article>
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
            <RefreshCw className="h-3.5 w-3.5" />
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
            {pending && removing ? null : <Trash2 className="h-3.5 w-3.5" />}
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
          {pending && !removing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {t("career.profile.context.save", "저장")}
        </MuteButton>
      </div>
    </form>
  );
}
