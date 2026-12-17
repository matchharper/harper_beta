import React from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { BareButton, MuteButton } from "@/components/ui/button";
import { Input as UiInput } from "@/components/ui/input";
import RichText from "@/components/ui/rich-text";
import { cn } from "@/lib/utils";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerDotsSkin } from "@/components/career/dots/CareerDotsSkin";
import { dotsText } from "@/components/career/dots/DotsText";

/** Theme B's text roles for an entry's description: its reading size, quieter than the entry's name. */
const DOTS_TIMELINE_DESCRIPTION = cn(
  "mt-2 text-dots-secondary [&_a]:relative [&_a]:z-3 [&_em]:text-dots-secondary [&_strong]:text-dots-ink",
  "[&_blockquote]:text-dots-sm-loose [&_li]:text-dots-sm-loose [&_ol]:text-dots-sm-loose [&_p]:text-dots-sm-loose",
  "[&_ul]:text-dots-sm-loose [&_code]:text-dots-xs"
);

type TimelineKind = "work" | "education" | "extra";
type SubtitleTone = "primary" | "muted";

export const TimelineBlock = ({
  title,
  subtitle,
  subtitleTone = "muted",
  secondarySubtitle,
  description,
  memo,
  meta,
  icon,
  logoUrl,
  logoAlt,
  logoText,
  isLast,
  onEdit,
}: {
  title: string;
  subtitle?: string;
  subtitleTone?: SubtitleTone;
  secondarySubtitle?: string;
  description?: string;
  memo?: string;
  meta?: string;
  icon: React.ReactNode;
  logoUrl?: string | null;
  logoAlt?: string;
  logoText?: string;
  isLast?: boolean;
  onEdit?: () => void;
}) => {
  const t = useCareerT();
  const dots = useCareerDotsSkin();
  const fallbackLogoText = (logoText ?? logoAlt ?? title)
    .trim()
    .slice(0, 1)
    .toUpperCase();

  return (
    <div
      className={cn(
        "relative grid grid-cols-[40px_minmax(0,1fr)] gap-4 py-3 first:pt-0 last:pb-0",
        onEdit && "rounded-xs hover:bg-neutral-50",
        !isLast && "pb-5"
      )}
    >
      {onEdit ? (
        <BareButton
          type="button"
          onClick={onEdit}
          aria-label={`${title} ${t("career.profile.career_talent_profile_panel.1iq5xym", "수정하기")}`}
          className="absolute inset-0 z-2 cursor-pointer rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-400"
        />
      ) : null}
      {!isLast && (
        <div className="absolute bottom-[-8px] left-[19px] top-[46px] w-px bg-linear-to-b from-neutral-1000-a10 via-neutral-1000-a05 to-transparent" />
      )}
      <div className="relative z-1 flex h-10 w-10 items-center justify-center overflow-hidden rounded-md border-2 border-bg-default bg-bg-weak text-[17px] font-semibold leading-none text-neutral-muted shadow-(--shadow-sm)">
        <span className="absolute inset-0 flex items-center justify-center">
          {fallbackLogoText || icon}
        </span>
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logoUrl}
            alt={logoAlt ?? title}
            className="relative h-full w-full object-cover"
            onError={(event) => {
              event.currentTarget.style.display = "none";
            }}
          />
        ) : null}
      </div>
      <div className="min-w-0">
        <div className={dots ? dotsText("subtitle") : "text-base font-medium leading-[1.35] text-neutral-primary"}>
          {title}
        </div>
        {subtitle && (
          <div
            className={cn(
              "mt-1 flex flex-wrap items-center",
              dots ? "text-dots-body font-dots-body" : "text-[14px] leading-5"
            )}
          >
            {subtitle ? (
              <span
                className={
                  subtitleTone === "primary"
                    ? dots ? "text-dots-ink" : "text-neutral-primary"
                    : dots ? "text-dots-secondary" : "text-neutral-muted"
                }
              >
                {subtitle}
              </span>
            ) : null}
          </div>
        )}
        {secondarySubtitle ? (
          <span
            className={cn(
              "mt-1 flex flex-wrap items-center",
              dots ? dotsText("description") : "text-sm font-normal leading-5 text-neutral-muted"
            )}
          >
            {secondarySubtitle}
          </span>
        ) : null}
        <div className="my-1 flex flex-wrap items-center gap-2">
          {meta && (
            <span className={dots ? dotsText("description") : "text-sm leading-5 text-neutral-muted font-normal"}>
              {meta}
            </span>
          )}
        </div>
        {description && (
          <RichText
            variant="career"
            content={description}
            className={dots ? DOTS_TIMELINE_DESCRIPTION : "mt-2 text-neutral-muted [&_a]:relative [&_a]:z-3 [&_blockquote]:text-[13px] [&_code]:text-[12px] [&_em]:text-neutral-muted [&_li]:text-[13px] [&_ol]:text-[13px] [&_p]:text-[13px] [&_strong]:text-neutral-primary [&_ul]:text-[13px]"}
          />
        )}
        {memo && (
          <div className="mt-3 flex items-start gap-2 rounded-md px-1 py-2">
            {/* <div>
              <Face size={28} />
            </div> */}
            <div className="min-w-0">
              <div className={dots ? dotsText("overline", "mb-1") : "mb-1 text-[12px] text-primary"}>
                {t(
                  "career.profile.career_talent_profile_panel.1d7d70h",
                  "Harper 메모"
                )}
              </div>
              <div className={cn("whitespace-pre-wrap", dots ? dotsText("note") : "text-[13px] leading-5 text-neutral-primary")}>
                {memo}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const ProfileSectionHeader = ({
  label,
  onAdd,
  addLabel,
}: {
  label: string;
  onAdd: () => void;
  addLabel: string;
}) => (
  <div className="flex items-center gap-2 px-1 pt-12">
    <span className="font-halant text-xl text-neutral-primary">{label}</span>
    <span className="h-px min-w-8 flex-1" />
    <MuteButton type="button" onClick={onAdd} aria-label={addLabel}>
      <Plus className="h-4 w-4" />
    </MuteButton>
  </div>
);

export const EmptyEditState = ({ label }: { label: string }) => (
  <div className="rounded-md border border-dashed border-neutral-1000-a10 bg-bg-floating px-4 py-4 text-sm text-neutral-muted">
    {label}
  </div>
);

const ItemRemoveButton = ({ onClick }: { onClick: () => void }) => (
  <BareButton
    type="button"
    onClick={onClick}
    className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-neutral-1000-a05 bg-bg-floating text-neutral-muted transition-colors hover:border-neutral-400 hover:bg-bg-weak hover:text-neutral-primary md:h-8 md:w-8"
    aria-label="항목 삭제"
  >
    <Trash2 className="h-4 w-4" />
  </BareButton>
);

const profileEditMobileFieldClassName =
  "rounded-control border border-stroke bg-control bg-control-image px-2.5 text-[13px] font-normal leading-5 text-neutral-primary placeholder:text-neutral-placeholder hover:bg-bg-floating focus:border-stroke-focus focus:bg-bg-floating focus:ring-2 focus:ring-focus-ring";

export const profileEditPlainInputClassName = cn(
  profileEditMobileFieldClassName,
  "h-9 py-1.5 md:h-auto md:rounded-sm md:border-neutral-1000-a05 md:px-1.5 md:py-1 md:hover:bg-bg-weak md:focus:border-neutral-1000-a10 md:focus:ring-1"
);

export const profileEditPlainTextareaClassName = cn(
  profileEditMobileFieldClassName,
  "min-h-[72px] py-1.5 md:min-h-[74px] md:rounded-md md:border-neutral-1000-a05 md:px-1.5 md:py-1.5 md:hover:bg-bg-weak md:focus:border-neutral-1000-a10 md:focus:ring-1"
);

export const TimelineEditBlock = ({
  children,
  kind = "work",
  logoUrl,
  logoAlt,
  logoText,
  isLast,
  onRemove,
  onLogoFileChange,
  logoUploadPending = false,
}: {
  children: React.ReactNode;
  kind?: TimelineKind;
  logoUrl?: string | null;
  logoAlt?: string;
  logoText?: string;
  isLast?: boolean;
  onRemove: () => void;
  onLogoFileChange?: (file: File) => void;
  logoUploadPending?: boolean;
}) => {
  const fallbackLogoText = (logoText ?? logoAlt ?? "")
    .trim()
    .slice(0, 1)
    .toUpperCase();

  return (
    <div
      className={cn(
        "relative grid grid-cols-[40px_minmax(0,1fr)] gap-4 py-3 first:pt-0 last:pb-0",
        !isLast && "pb-5"
      )}
    >
      {!isLast && (
        <div className="absolute bottom-[-8px] left-[19px] top-[46px] w-px bg-linear-to-b from-neutral-1000-a10 via-neutral-1000-a05 to-transparent" />
      )}
      <label
        className={cn(
          "relative z-1 flex h-10 w-10 items-center justify-center overflow-hidden rounded-md border-2 border-bg-default bg-bg-weak text-[17px] font-semibold leading-none text-neutral-muted",
          onLogoFileChange &&
            "cursor-pointer transition-transform hover:scale-[1.03]",
          logoUploadPending && "pointer-events-none opacity-75"
        )}
        aria-label={onLogoFileChange ? "로고 이미지 업로드" : undefined}
      >
        {onLogoFileChange ? (
          <UiInput
            unstyled
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onLogoFileChange(file);
            }}
          />
        ) : null}
        <span className="absolute inset-0 flex items-center justify-center">
          {fallbackLogoText}
        </span>
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logoUrl}
            alt={logoAlt}
            className="relative h-full w-full object-cover"
            onError={(event) => {
              event.currentTarget.style.display = "none";
            }}
          />
        ) : null}
        {onLogoFileChange ? (
          <span className="absolute bottom-[-3px] right-[-3px] z-2 flex h-5 w-5 items-center justify-center rounded-full border-2 border-bg-default bg-positive text-neutral-00">
            {logoUploadPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" strokeWidth={2.4} />
            )}
          </span>
        ) : null}
      </label>
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <ItemRemoveButton onClick={onRemove} />
        </div>
        {children}
      </div>
    </div>
  );
};
