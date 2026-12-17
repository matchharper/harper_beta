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
import RichText from "@/components/ui/rich-text";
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
import { CareerProfileSourceCardRows } from "../settings/CareerProfileSourceCard";
import type { CareerTalentDocument } from "../types";
import { DotsPillTabs, DotsSearchField, DotsButton } from "./CareerDotsControls";
import {
  CareerPanelActions,
  useCareerDotsPanelChrome,
} from "./CareerDotsPanelChrome";
import { dotsRise } from "./motion";
import { List } from "@/components/animate-ui/icons/hugeicons/list";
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
import { MoreHorizontal } from "@/components/animate-ui/icons/hugeicons/more-horizontal";
import { Notebook } from "@/components/animate-ui/icons/hugeicons/notebook";
import { PencilEdit02 } from "@/components/animate-ui/icons/hugeicons/pencil-edit-02";
import { PhoneCall } from "@/components/animate-ui/icons/hugeicons/phone-call";
import { PresentationBarChart01 } from "@/components/animate-ui/icons/hugeicons/presentation-bar-chart-01";
import { Refresh } from "@/components/animate-ui/icons/hugeicons/refresh";
import { Star } from "@/components/animate-ui/icons/hugeicons/star";
import { Upload04 } from "@/components/animate-ui/icons/hugeicons/upload-04";
import { View } from "@/components/animate-ui/icons/hugeicons/view";
import { DotsIcon, type DotsIconSource } from "./DotsIcon";
import { dotsIconButton } from "./dotsStyles";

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

const FORMAT_ICONS: Record<CareerDocumentFormat, DotsIconSource> = {
  document: File01,
  image: Image01,
  pdf: File01,
  presentation: PresentationBarChart01,
  spreadsheet: File01,
  unknown: FileEmpty01,
};

/**
 * The look of 자료, all here. LIBRARY is the page (header, tools, tabs, grid, list, connected accounts); CARD is one
 * item, in the grid (a card) and in the list (a row); TONE colours a file by its kind. Change a value here and every
 * card and row follows.
 *
 * Corners follow the radius scale (design-tokens.css): lg 12px · xl 16px · 2xl 20px.
 * `@max-[560px]:` reads the library's own width (it is a container), so a narrow panel lays out as a phone does;
 * `max-md:` is a phone screen. The `data-library-*` attributes only name the parts for tests.
 */
const LIBRARY = {
  page: "@container mx-auto max-w-[1040px] pb-24",
  head: "flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 max-md:justify-end",
  // On a phone the bar above names the page, so the title is left to screen readers.
  title: "mr-auto text-base font-dots-medium text-dots-ink max-md:sr-only",
  tools: "flex items-center gap-1",
  // In the page's own header: a narrow page puts the tools on a row of their own; a phone keeps them beside 추가.
  toolsInHead: "md:@max-[560px]:order-2 md:@max-[560px]:flex-[1_1_100%] max-md:min-w-0 max-md:flex-[1_1_0]",
  // In the panel bar beside the page's name: search gives way first when the bar is narrow.
  toolsInBar: "min-w-0 flex-[0_1_auto]",
  search: "ml-1 w-[200px] min-w-0 @max-[560px]:order-first @max-[560px]:mr-1 @max-[560px]:ml-0 @max-[560px]:w-auto @max-[560px]:flex-1",
  searchInBar: "w-auto flex-[0_1_200px]",
  kinds: "mt-4",
  request: "mt-4 grid gap-1 rounded-xl bg-dots-fill px-4 py-3.5 text-sm leading-5 text-dots-ink",
  requestTitle: "font-dots-medium",
  requestNote: "text-[13px] text-dots-secondary",
  requestButton: "mt-2 justify-self-start",
  // An item's 6px padding is the room its hover wash needs: the grid pulls it out so the cards line up with the page's
  // edges, and the cards still sit 16px apart (12px on a narrow page).
  grid: "-mx-1.5 mt-3.5 grid grid-cols-[repeat(auto-fill,minmax(min(100%,184px),1fr))] gap-1 @max-[560px]:grid-cols-2 @max-[560px]:gap-0",
  list: "mt-3",
  empty: "mt-6 text-sm text-dots-secondary",
  services: "mt-5",
  servicesTitle: "mb-3 text-[13px] font-dots-medium text-dots-tertiary",
  servicesGrid: "grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-3",
} as const;

const CARD = {
  // One item, in the grid or the list. A button laid over the whole item opens it; what sits over that button lets
  // the pointer through (pointer-events-none) except ⋯, so the item opens wherever it is clicked.
  open: cn(
    "absolute inset-0 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--career-focus)]",
    // `!`: theme A's shared rule for every button (career-floating-sky.css) sets transition outside Tailwind's layer.
    "!transition-[background-color] !duration-(--career-dots-base) !ease-dots"
  ),
  // ⋯'s place is kept even where there is no ⋯, so names and dates line up across items.
  menuSlot: "pointer-events-auto relative min-w-8 flex-none",
  // The grid: a bordered card (the date and state on a line, a hairline, then the preview), the name and ⋯ under it.
  // Hover washes the whole item, the name included.
  item: "group/item relative min-w-0 rounded-2xl p-1.5",
  itemOpen: "rounded-2xl group-hover/item:bg-dots-wash/60",
  card: cn(
    "pointer-events-none relative overflow-hidden rounded-xl border border-dots-border bg-white",
    "transition-[border-color] duration-(--career-dots-base) ease-dots group-hover/item:border-dots-border-heavy"
  ),
  // A place to add something (a missing resume or link): a dashed outline.
  dashed: "border-dashed border-dots-border-heavy",
  top: "flex h-9 items-center justify-between gap-2 border-b border-dots-border px-3 text-xs whitespace-nowrap text-dots-tertiary",
  topDate: "min-w-0 truncate",
  body: "relative grid h-[136px] place-items-center px-3.5 py-3 @max-[560px]:h-28",
  // `relative`: over the open button and its wash.
  foot: "pointer-events-none relative mt-1 flex items-start pl-1.5",
  // Two lines at most. The top padding puts the first line's middle at ⋯'s (32px); none at the bottom, where a
  // padding would show the clipped third line.
  gridName: "line-clamp-2 min-w-0 flex-1 pt-1.5 text-sm font-dots-medium [word-break:keep-all] break-words text-dots-ink",
  // A body Harper keeps as text shows its own first lines: the document page drawn at half size.
  page: "pointer-events-none absolute inset-0 overflow-hidden px-3.5 pt-3 text-left",
  pageScale: "block w-[200%] origin-top-left scale-50",
  // The list: a 52px row with a hairline under it, washed on hover.
  row: "group/item relative border-b border-dots-border",
  rowOpen: "rounded-lg group-hover/item:bg-dots-fill",
  rowBody: "pointer-events-none relative flex min-h-[52px] items-center gap-2.5 pr-1 pl-2",
  name: "min-w-0 flex-1 truncate text-sm font-dots-medium text-dots-ink",
  icon: "size-4 flex-none",
  badge: "h-5 flex-none rounded-full bg-dots-fill px-2 text-xs leading-5 font-dots-medium text-dots-secondary",
  badgeHighlight: "bg-dots-ink text-white",
  rowKind: "w-24 flex-none text-[13px] whitespace-nowrap text-dots-tertiary @max-[560px]:hidden",
  rowMeta: cn(
    "flex w-[196px] flex-none items-center justify-end gap-2 overflow-hidden text-[13px] whitespace-nowrap text-dots-tertiary",
    "@max-[560px]:w-auto @max-[560px]:max-w-1/2"
  ),
  menu: cn(
    "grid size-8 place-items-center rounded-[10px] text-dots-secondary",
    "!transition-[background-color] !duration-(--career-dots-base) !ease-dots",
    "hover:bg-dots-fill data-[state=open]:bg-dots-fill [&>svg]:size-4"
  ),
  // The large mark in the preview: the kind's icon and its extension.
  glyph: "grid justify-items-center gap-0.5 [&>svg]:size-11",
  glyphLabel: "text-[13px] font-dots-medium tracking-[0.02em]",
  // A card that asks for something: an icon and one line.
  ask: "grid max-w-[180px] justify-items-center gap-2 text-center text-[13px] leading-[18px] [word-break:keep-all] text-dots-tertiary [&>svg]:size-6",
  link: "grid max-w-full min-w-0 justify-items-center gap-2 self-start text-center",
  linkLogo: "grid size-14 place-items-center rounded-lg bg-dots-fill text-dots-secondary [&>img]:size-7 [&>svg]:size-7",
  linkHost: "max-w-full truncate text-[13px] font-dots-medium text-dots-ink",
  linkPath: "-mt-1.5 max-w-full truncate text-xs text-dots-tertiary",
} as const;

/** A file's colour by its kind: a PDF reads red and a document blue, as in Dots; a call note is ink. */
const TONE = {
  pdf: "text-critical",
  document: "text-action",
  spreadsheet: "text-positive-strong",
  presentation: "text-info-strong",
  image: "text-dots-secondary",
  unknown: "text-dots-secondary",
  ink: "text-dots-ink",
} as const;
type Tone = keyof typeof TONE;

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
    tone: format as Tone,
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
            <span className={CARD.ask}>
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
            <span className={CARD.link}>
              <span className={CARD.linkLogo}>
                <LinkSourceIcon index={item.index} large />
              </span>
              <span className={CARD.linkHost}>
                {linkHost(item.url)}
              </span>
              {path ? (
                <span className={CARD.linkPath}>{path}</span>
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
          icon={<DotsIcon icon={File01} variant="inline" className={cn(CARD.icon, TONE.ink)} />}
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
          preview={<Glyph Icon={File01} tone="document" label={null} />}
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
            className={cn(CARD.icon, TONE[glyph.tone])}
          />
        }
        name={item.name}
        kindLabel={kindItems.find((entry) => entry.value === item.kind)?.label}
        meta={shortDate(item.time, locale)}
        badge={badge}
        highlight={document.isPrimary}
        onOpen={
          canOpenDocument(document) ? () => openDocument(document) : undefined
        }
        preview={
          document.previewText && opensAsText(document) ? (
            <DocumentPage text={document.previewText} />
          ) : (
            <Glyph Icon={glyph.Icon} tone={glyph.tone} label={glyph.label} />
          )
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
          <DotsIcon icon={Loading03} variant="inline" spin className={cn(CARD.icon, TONE.ink)} />
        }
        name={resumeFile?.name ?? ""}
        meta={t("career.dots.library.uploading", "올리는 중")}
        preview={<Glyph Icon={Upload04} tone="unknown" label={null} />}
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
        icon={<DotsIcon icon={Upload04} variant="inline" className={cn(CARD.icon, TONE.ink)} />}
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
          <span className={CARD.ask}>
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

  const viewLabel = t("career.dots.library.view", "보기");
  const viewGridLabel = t("career.dots.library.view_grid", "카드로 보기");
  const viewListLabel = t("career.dots.library.view_list", "목록으로 보기");
  const tools = (
    <>
      <div
        className={cn(LIBRARY.tools, inPanel ? LIBRARY.toolsInBar : LIBRARY.toolsInHead)}
        data-library-tools=""
        data-panel-actions-grow={inPanel ? "" : undefined}
      >
        <ActionDropdown
          align="end"
          trigger={
            <BareButton
              type="button"
              aria-label={sortLabel}
              className={dotsIconButton()}
            >
              <DotsIcon icon={ArrowUpDown} variant="control" animateOnHover />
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
              className={dotsIconButton()}
            >
              {view === "grid" ? (
                <DotsIcon icon={LayoutDashboard} variant="control" />
              ) : (
                <DotsIcon icon={List} variant="control" />
              )}
            </BareButton>
          }
        >
          <ActionDropdownItem
            selected={view === "grid"}
            onSelect={() => setView("grid")}
          >
            <DotsIcon icon={LayoutDashboard} variant="inline" />
            {viewGridLabel}
          </ActionDropdownItem>
          <ActionDropdownItem
            selected={view === "list"}
            onSelect={() => setView("list")}
          >
            <DotsIcon icon={List} variant="inline" />
            {viewListLabel}
          </ActionDropdownItem>
        </ActionDropdown>
        <DotsSearchField
          compact
          className={cn(LIBRARY.search, inPanel && LIBRARY.searchInBar)}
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
          <DotsButton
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
    </>
  );

  return (
    <div className={LIBRARY.page} data-career-library="">
      {inPanel ? (
        // The panel bar already names the page; the tools join it there.
        <CareerPanelActions>{tools}</CareerPanelActions>
      ) : (
        <header className={LIBRARY.head} data-library-head="">
          <h1 className={LIBRARY.title}>{title}</h1>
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
        <div className={view === "grid" ? LIBRARY.grid : LIBRARY.list}>
          {cards}
        </div>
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
        <div className={LIBRARY.servicesGrid}>
          <CareerProfileSourceCardRows>{connections}</CareerProfileSourceCardRows>
        </div>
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
        large ? "size-10" : CARD.icon,
        "object-contain",
        muted && "opacity-40 grayscale"
      )}
    />
  ) : (
    <DotsIcon
      icon={Globe02}
      variant={large ? "display" : "control"}
      className={cn(large ? "size-10" : CARD.icon, !large && TONE.unknown, muted && "opacity-40")}
    />
  );
}

function Glyph({
  Icon,
  tone,
  label,
}: {
  Icon: DotsIconSource;
  tone: Tone;
  label: string | null;
}) {
  return (
    <span className={cn(CARD.glyph, TONE[tone])}>
      <DotsIcon icon={Icon} variant="display" />
      {label ? <span className={CARD.glyphLabel}>{label}</span> : null}
    </span>
  );
}

/** The first lines of a document as the document page draws them, small; links are plain words inside the card. */
function DocumentPage({ text }: { text: string }) {
  return (
    <span className={CARD.page} aria-hidden="true" data-library-page="">
      <span className={CARD.pageScale}>
        <RichText
          variant="career"
          content={text}
          renderLink={({ children }) => <span>{children}</span>}
        />
      </span>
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
      className={CARD.menu}
      {...props}
    >
      <DotsIcon icon={MoreHorizontal} variant="control" />
    </BareButton>
  );
});

/**
 * One item of the library. In the grid: a card with the date and state over a large preview, the name and ⋯ under
 * the card (the icon is the list's; the grid's preview already shows the kind). In the list: one row. The whole item
 * opens it; the menu sits on top. `ariaLabel` names the open button when it does something other than open the item.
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
  const badgeTag = badge ? (
    <span className={cn(CARD.badge, highlight && CARD.badgeHighlight)}>{badge}</span>
  ) : null;
  const menuSlot = <div className={CARD.menuSlot}>{menu}</div>;
  const grid = view === "grid";
  return (
    <motion.article
      className={grid ? CARD.item : CARD.row}
      data-library-item={view}
      variants={dotsRise}
      initial="initial"
      animate="animate"
    >
      {onOpen ? (
        <BareButton
          type="button"
          aria-label={ariaLabel ?? name}
          className={cn(CARD.open, grid ? CARD.itemOpen : CARD.rowOpen)}
          onClick={onOpen}
        />
      ) : null}
      {grid ? (
        <>
          <div className={cn(CARD.card, dashed && CARD.dashed)}>
            <div className={cn(CARD.top, dashed && CARD.dashed)}>
              <span className={CARD.topDate}>{meta ?? kindLabel}</span>
              {badgeTag}
            </div>
            <div className={CARD.body}>{preview}</div>
          </div>
          <div className={CARD.foot}>
            <span className={CARD.gridName} data-library-name="">
              {name}
            </span>
            {menuSlot}
          </div>
        </>
      ) : (
        <div className={CARD.rowBody}>
          {icon}
          <span className={CARD.name} data-library-name="">
            {name}
          </span>
          <span className={CARD.rowKind}>{kindLabel}</span>
          <span className={CARD.rowMeta}>
            {badgeTag}
            {meta}
          </span>
          {menuSlot}
        </div>
      )}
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
