import { ChevronRight } from "lucide-react";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { CareerPageBack } from "../dots/CareerDotsPanelChrome";

/** The way back from a document to 자료: in the desktop panel's bar; everywhere else the page keeps this trail. */
export function DocumentBack({ title, onBack, toParent }: { title: string; onBack: () => void; toParent?: boolean }) {
  const t = useCareerT();
  return (
    <CareerPageBack label={t("career.sky.documents", "자료")} onBack={onBack} toParent={toParent}>
      <nav className="mb-4 flex min-h-8 min-w-0 items-center gap-1 text-[13px] leading-5 md:mt-4">
        <BareButton
          onClick={onBack}
          className="shrink-0 font-medium text-neutral-muted hover:text-neutral-primary"
        >
          {t("career.profile.documents.title", "문서")}
        </BareButton>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-neutral-soft" />
        <span className="truncate font-medium text-neutral-primary" title={title}>
          {title}
        </span>
      </nav>
    </CareerPageBack>
  );
}
