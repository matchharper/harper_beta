import { useState, useSyncExternalStore } from "react";
import { ClipboardList } from "lucide-react";
import { useQueries } from "@tanstack/react-query";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { useCareerT } from "@/i18n/useCareerT";
import { isCareerActionChecklist, type CareerForm } from "@/lib/career/forms/schema";
import { useOptionalCareerChatPanelContext } from "../CareerChatPanelContext";
import { CareerFormReferenceProvider } from "./CareerFormReferenceProvider";
import { CareerInlineForms, fetchCareerFormEntry, formKey } from "./CareerInlineForms";
import { openedForForm, useCareerFormEntries, useCareerFormPanel, useCareerFormTitle } from "./CareerFormPanel";
import { PreviewUI } from "./elements/DocumentPreviewCards";

// Which form revisions the person has opened on this device, for the unread dot. Kept across visits.
const SEEN_STORAGE_KEY = "harper-career-forms-seen";
const SEEN_CHANGED_EVENT = "harper:career-forms-seen";
const SEEN_LIMIT = 500;

const seenKey = (userId: string | undefined, form: CareerForm) => `${userId ?? ""}:${form.formId}:${form.revision}`;

function readSeen(): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(SEEN_STORAGE_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function subscribeSeen(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(SEEN_CHANGED_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(SEEN_CHANGED_EVENT, callback);
  };
}

function markSeen(keys: string[]) {
  if (!keys.length) return;
  const next = [...new Set([...readSeen(), ...keys])].slice(-SEEN_LIMIT);
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(next));
  } catch {
    return;
  }
  window.dispatchEvent(new Event(SEEN_CHANGED_EVENT));
}

function useSeenForms() {
  const text = useSyncExternalStore(
    subscribeSeen,
    () => {
      try {
        return window.localStorage.getItem(SEEN_STORAGE_KEY) ?? "";
      } catch {
        return "";
      }
    },
    () => null
  );
  // Before the browser is read (server render), every form counts as seen, so no dot flashes in.
  return text === null ? null : new Set(readSeen());
}

/**
 * Forms in the chat: a button like a document's. On desktop it opens the form beside the chat, where a message sent
 * while it is open says which form they are looking at; on mobile it opens in a bottom sheet (CareerFormPanel). A
 * checklist of things to do stays in the chat as it is. Outside the workspace (previews) the form shows inline.
 */
export function CareerChatForms({ formIds, grouped = false }: { formIds: number[]; grouped?: boolean }) {
  const isMobile = useIsMobile();
  const panel = useCareerFormPanel();
  if (panel) return <CareerFormButton formIds={formIds} grouped={grouped} panel={panel} beside={!isMobile} />;
  return isMobile
    ? <CareerMobileFormButton formIds={formIds} grouped={grouped} />
    : <CareerInlineForms formIds={formIds} grouped={grouped} />;
}

function CareerFormButton({ formIds, grouped, panel, beside }: {
  formIds: number[];
  grouped: boolean;
  panel: NonNullable<ReturnType<typeof useCareerFormPanel>>;
  /** Desktop: the form opens beside the chat, and the button says so while it is open there. */
  beside: boolean;
}) {
  const t = useCareerT();
  const seen = useSeenForms();
  const { forms, loading, failed, userId } = useCareerFormEntries(formIds);
  const waiting = forms.filter(form => form.state === "open");
  const title = useCareerFormTitle(forms, formIds.length);
  // The inline view also says why a form could not be read and offers to load it again.
  if (failed) return <CareerInlineForms formIds={formIds} grouped={grouped} />;
  if (!loading && forms.length === 0) return null;
  if (forms.length > 0 && forms.every(isCareerActionChecklist)) return <CareerInlineForms formIds={formIds} grouped={grouped} />;
  const shown = beside && panel.opened?.formIds.join(",") === formIds.join(",");
  const description = loading
    ? t("career.forms.loading", "질문을 불러오는 중이에요.")
    : shown
      ? t("career.forms.panel.shown", "옆에 열려 있어요")
      : waiting.length
        ? t("career.forms.sheet.waiting", "답을 기다려요")
        : forms.some(form => form.state === "answered")
          ? t("career.forms.sheet.answered", "답했어요")
          : t("career.forms.closed", "종료된 질문이에요.");
  const unread = Boolean(seen && waiting.some(form => !seen.has(seenKey(userId, form))));
  return (
    <PreviewUI
      icon={<ClipboardList className="h-5 w-5 text-neutral-primary/40" />}
      title={title}
      selected={shown}
      titleAdornment={unread ? (
        <span className="size-2 shrink-0 rounded-full bg-action">
          <span className="sr-only">{t("career.forms.sheet.unread", "아직 열어 보지 않음")}</span>
        </span>
      ) : null}
      description={description}
      disabled={loading}
      onClick={() => {
        if (shown) return panel.close();
        const keys = waiting.map(form => seenKey(userId, form));
        markSeen(keys);
        panel.open({ formIds, grouped, openedFor: keys });
      }}
    />
  );
}

function CareerMobileFormButton({ formIds, grouped }: { formIds: number[]; grouped: boolean }) {
  const context = useOptionalCareerChatPanelContext();
  const conversationId = context?.conversationId ?? undefined;
  const userId = context?.user?.id;
  const { fetchWithAuth } = useCareerApi();
  const t = useCareerT();
  const seen = useSeenForms();
  // The waiting revisions the sheet was opened for (none: opened to look back). Once all are answered it closes, and a
  // newer revision does not open it again on its own.
  const [openedFor, setOpenedFor] = useState<string[] | null>(null);
  const queries = useQueries({
    queries: formIds.map(formId => ({
      queryKey: formKey(conversationId, formId),
      enabled: Boolean(conversationId),
      queryFn: () => fetchCareerFormEntry(fetchWithAuth, conversationId!, formId),
      refetchOnWindowFocus: true,
    })),
  });
  const forms = queries.flatMap(query => (query.data && !query.data.form.hidden ? [query.data.form] : []));
  const loading = queries.some(query => query.isPending);
  const waiting = forms.filter(form => form.state === "open");

  const open = Boolean(openedFor && (openedFor.length === 0 || loading
    || waiting.some(form => openedForForm(openedFor, userId, form))));

  // The inline view also says why a form could not be read and offers to load it again.
  if (!conversationId || queries.some(query => query.isError)) return <CareerInlineForms formIds={formIds} grouped={grouped} />;
  if (!loading && forms.length === 0) return null;
  if (forms.length > 0 && forms.every(isCareerActionChecklist)) return <CareerInlineForms formIds={formIds} grouped={grouped} />;

  const title = forms.length === 1
    ? forms[0].title ?? t("career.forms.sheet.untitled", "질문")
    : t("career.forms.sheet.group_title", "질문 {count}개").replace("{count}", String(forms.length || formIds.length));
  const description = loading
    ? t("career.forms.loading", "질문을 불러오는 중이에요.")
    : waiting.length
      ? t("career.forms.sheet.waiting", "답을 기다려요")
      : forms.some(form => form.state === "answered")
        ? t("career.forms.sheet.answered", "답했어요")
        : t("career.forms.closed", "종료된 질문이에요.");
  const unread = Boolean(seen && waiting.some(form => !seen.has(seenKey(userId, form))));

  return (
    <>
      <PreviewUI
        icon={<ClipboardList className="h-5 w-5 text-neutral-primary/40" />}
        title={title}
        titleAdornment={unread ? (
          <span className="size-2 shrink-0 rounded-full bg-action">
            <span className="sr-only">{t("career.forms.sheet.unread", "아직 열어 보지 않음")}</span>
          </span>
        ) : null}
        description={description}
        disabled={loading}
        onClick={() => {
          const keys = waiting.map(form => seenKey(userId, form));
          markSeen(keys);
          setOpenedFor(keys);
        }}
      />
      {open ? (
        <TalentCareerModal
          open
          onClose={() => setOpenedFor(null)}
          mobileBottomSheet
          title={title}
          panelClassName="h-[calc(100dvh-env(safe-area-inset-top)-24px)]"
          // What scrolls up fades out under the title instead of being cut at the edge. The top padding is the fade's
          // height, so nothing is faded until the person scrolls.
          bodyClassName="flex-1 pt-6 [-webkit-mask-image:linear-gradient(to_bottom,transparent,black_1.5rem)] [mask-image:linear-gradient(to_bottom,transparent,black_1.5rem)]"
        >
          {/* Its own references, so the sheet neither takes the form from another reference nor counts as on screen. */}
          <CareerFormReferenceProvider>
            <CareerInlineForms formIds={formIds} grouped={grouped} sheet />
          </CareerFormReferenceProvider>
        </TalentCareerModal>
      ) : null}
    </>
  );
}
