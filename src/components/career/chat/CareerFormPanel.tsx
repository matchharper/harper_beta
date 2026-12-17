import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode, type RefObject } from "react";
import { X } from "lucide-react";
import { useQueries } from "@tanstack/react-query";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerT } from "@/i18n/useCareerT";
import type { CareerForm } from "@/lib/career/forms/schema";
import { useOptionalCareerChatPanelContext } from "../CareerChatPanelContext";
import { CareerPanelPageHost } from "../CareerPanelPage";
import { useCareerDotsSkin } from "../dots/CareerDotsSkin";
import { dotsText } from "../dots/DotsText";
import { cn } from "@/lib/utils";
import { CareerFormReferenceProvider } from "./CareerFormReferenceProvider";
import { CareerInlineForms, fetchCareerFormEntry, formKey } from "./CareerInlineForms";

/**
 * A form opened from the chat (its button, or a 할 일 card): beside the chat on desktop, in a bottom sheet on mobile.
 * While it is open beside the chat, a message the person sends says which form they are looking at (chat route
 * `viewedFormId`), the way an opportunity page does.
 */
export type CareerOpenedForm = {
  formIds: number[];
  grouped: boolean;
  /** The waiting revisions it was opened for (none: opened to look back). Once they are all answered it closes. */
  openedFor: string[];
};

type CareerFormPanelValue = {
  opened: CareerOpenedForm | null;
  open: (form: CareerOpenedForm) => void;
  close: () => void;
};

const CareerFormPanelContext = createContext<CareerFormPanelValue | null>(null);

/** `onOpen`: the screen's answer to a form being opened (it knows which page is showing; the panel does not). */
export function CareerFormPanelProvider({ children, onOpen }: {
  children: ReactNode;
  onOpen?: RefObject<((form: CareerOpenedForm) => void) | null>;
}) {
  const [opened, setOpened] = useState<CareerOpenedForm | null>(null);
  const close = useCallback(() => setOpened(null), []);
  const open = useCallback((form: CareerOpenedForm) => {
    setOpened(form);
    onOpen?.current?.(form);
  }, [onOpen]);
  const value = useMemo(() => ({ opened, open, close }), [opened, open, close]);
  return <CareerFormPanelContext.Provider value={value}>{children}</CareerFormPanelContext.Provider>;
}

export const useCareerFormPanel = () => useContext(CareerFormPanelContext);

export const careerFormSeenKey = (userId: string | undefined, form: CareerForm) => `${userId ?? ""}:${form.formId}:${form.revision}`;

/** A later revision of a form they opened (Harper changed it) is still that form: it stays open under them. */
export const openedForForm = (openedFor: readonly string[], userId: string | undefined, form: CareerForm) =>
  openedFor.some(key => key.startsWith(`${userId ?? ""}:${form.formId}:`));

/** The forms of an opened panel, read through the cache every reference of them shares. */
export function useCareerFormEntries(formIds: number[]) {
  const context = useOptionalCareerChatPanelContext();
  const conversationId = context?.conversationId ?? undefined;
  const { fetchWithAuth } = useCareerApi();
  const queries = useQueries({
    queries: formIds.map(formId => ({
      queryKey: formKey(conversationId, formId),
      enabled: Boolean(conversationId),
      queryFn: () => fetchCareerFormEntry(fetchWithAuth, conversationId!, formId),
      refetchOnWindowFocus: true,
    })),
  });
  const forms = queries.flatMap(query => (query.data && !query.data.form.hidden ? [query.data.form] : []));
  return {
    conversationId,
    userId: context?.user?.id,
    forms,
    loading: queries.some(query => query.isPending),
    failed: !conversationId || queries.some(query => query.isError),
  };
}

export function useCareerFormTitle(forms: CareerForm[], count: number) {
  const t = useCareerT();
  return forms.length === 1
    ? forms[0].title ?? t("career.forms.sheet.untitled", "질문")
    : t("career.forms.sheet.group_title", "질문 {count}개").replace("{count}", String(forms.length || count));
}

/** Closes the panel once every revision it was opened for has an answer (the reply then continues in the chat). */
function useCloseWhenAnswered(opened: CareerOpenedForm, close: () => void) {
  const { forms, loading, userId } = useCareerFormEntries(opened.formIds);
  const waiting = forms.filter(form => form.state === "open");
  const stillOpen = opened.openedFor.length === 0 || loading
    || waiting.some(form => openedForForm(opened.openedFor, userId, form));
  useEffect(() => {
    if (!stillOpen) close();
  }, [stillOpen, close]);
  return forms;
}

/** The opened forms beside the chat (desktop right column). */
export function CareerFormPanelView() {
  const panel = useCareerFormPanel();
  if (!panel?.opened) return null;
  return <OpenedFormView key={panel.opened.formIds.join(",")} opened={panel.opened} close={panel.close} />;
}

/**
 * Theme B holds the heading at the top over a hairline, flush with the column's edges and in the panel's own colour, so
 * it does not read as a band of its own. The column's top padding (--career-dots-scroll-top) is taken back so it
 * sticks at the very top.
 */
const DOTS_FORM_HEADING = cn(
  "sticky top-[calc(var(--career-dots-scroll-top,0px)*-1)] z-3 -mx-6 mt-[calc(var(--career-dots-scroll-top,0px)*-1)] mb-4",
  "flex items-center justify-between gap-3 border-b border-dots-border bg-dots-page py-1.5 pr-3 pl-6"
);

function OpenedFormView({ opened, close }: { opened: CareerOpenedForm; close: () => void }) {
  const t = useCareerT();
  const dots = useCareerDotsSkin();
  const forms = useCloseWhenAnswered(opened, close);
  const title = useCareerFormTitle(forms, opened.formIds.length);
  // Escape closes it, as a sheet would, unless a dialog over it or a page in it (a resume) is the one being closed.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("[role='dialog']")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  return (
    <section aria-label={title} className="flex min-h-full flex-col" data-career-wide-page>
      {/* Theme A lets the heading scroll with the form, as its other pages do. Escape closes it either way. */}
      <header className={dots ? DOTS_FORM_HEADING : "career-panel-heading"}>
        <h1 className={dots ? dotsText("subtitle", "me-auto truncate") : "me-auto truncate"}>{title}</h1>
        <button
          type="button"
          onClick={close}
          aria-label={t("career.forms.panel.close", "닫기")}
          className="grid size-(--career-topbar-control-height) shrink-0 place-items-center rounded-full text-neutral-primary transition-colors hover:bg-neutral-1000-a05"
        >
          <X aria-hidden className="size-[18px]" strokeWidth={1.6} />
        </button>
      </header>
      {/* Its own references, so the panel neither takes the form from the chat's reference nor counts as on screen. */}
      <CareerFormReferenceProvider>
        <CareerInlineForms formIds={opened.formIds} grouped={opened.grouped} sheet />
      </CareerFormReferenceProvider>
    </section>
  );
}

/** The opened forms in a bottom sheet (mobile). */
export function CareerFormSheet() {
  const panel = useCareerFormPanel();
  if (!panel?.opened) return null;
  return <OpenedFormSheet key={panel.opened.formIds.join(",")} opened={panel.opened} close={panel.close} />;
}

function OpenedFormSheet({ opened, close }: { opened: CareerOpenedForm; close: () => void }) {
  const dots = useCareerDotsSkin();
  const forms = useCloseWhenAnswered(opened, close);
  const title = useCareerFormTitle(forms, opened.formIds.length);
  return (
    <TalentCareerModal
      open
      onClose={close}
      mobileBottomSheet
      title={title}
      headerClassName="pb-0"
      panelClassName="h-[calc(100dvh-env(safe-area-inset-top)-24px)]"
      // What scrolls up fades out under the title instead of being cut at the edge. The top padding is the fade's
      // height, so nothing is faded until the person scrolls.
      // Theme B: a column, so a short form's buttons sit on the sheet's bottom edge (CareerInlineForms' DOTS_FORM).
      bodyClassName={cn(
        "career-form-sheet-body flex-1 pt-6 [-webkit-mask-image:linear-gradient(to_bottom,transparent,black_1.5rem)] [mask-image:linear-gradient(to_bottom,transparent,black_1.5rem)]",
        dots && "flex flex-col"
      )}
    >
      <CareerPanelPageHost>
        <CareerFormReferenceProvider>
          <CareerInlineForms formIds={opened.formIds} grouped={opened.grouped} sheet />
        </CareerFormReferenceProvider>
      </CareerPanelPageHost>
    </TalentCareerModal>
  );
}
