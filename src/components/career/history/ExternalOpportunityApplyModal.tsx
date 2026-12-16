import { useRef, useState } from "react";
import { ArrowUpRight, Loader2 } from "lucide-react";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { MuteButton } from "@/components/ui/button";
import { CompanyLogo } from "@/components/career/watchlist/CompanyLogo";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerDotsSkin } from "@/components/career/dots/CareerDotsSkin";
import { getDisplayableCompanyLogoUrl } from "@/lib/imageUrl";
import type { CareerHistoryOpportunity } from "../types";
import ApplyWithHarperButton from "./ApplyWithHarperButton";
import {
  getExternalOpportunityApplyLabel,
  getHiringPostContactText,
  isHiringPostOpportunity,
} from "./hiringPost";

type Props = {
  item: CareerHistoryOpportunity;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  /** `via`: which choice saved it, when the caller wants to know. */
  onSave: (
    stage: "saved" | "applied",
    via?: "harper" | "direct"
  ) => boolean | void | Promise<boolean | void>;
  onApplied: () => void;
  onOpenLink: (url: string) => void;
  onOpenChat: () => void;
};

/**
 * What 지원하기 on an external posting opens, in both themes: the posting's page, Harper applying, or saying the
 * person applied themselves. Theme B draws the same dialog in its own tokens.
 */
export default function ExternalOpportunityApplyModal(props: Props) {
  return <FloatingSkyApplyModal {...props} />;
}

function FloatingSkyApplyModal({
  item,
  pending,
  error,
  onClose,
  onSave,
  onApplied,
  onOpenLink,
  onOpenChat,
}: Props) {
  const t = useCareerT();
  const dots = useCareerDotsSkin();
  const applyingRef = useRef(false);
  const [applying, setApplying] = useState(false);
  const busy = pending || applying;
  const hiringPost = isHiringPostOpportunity(item) ? item.hiringPost : null;
  // A hiring post leads to contacting its poster, not to a form. A company
  // opportunity does not open this modal: its action goes straight to Harper.
  const reachOut = Boolean(hiringPost);
  const applyLink =
    hiringPost?.contactMethod === "apply_link" ? hiringPost.applyUrl : null;
  const postUrl = applyLink ?? item.externalJdUrl ?? item.href;

  const apply = async (
    action: () => boolean | void | Promise<boolean | void>
  ) => {
    if (busy || applyingRef.current) return false;
    applyingRef.current = true;
    setApplying(true);
    try {
      return (await action()) === true;
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  };

  return (
    <TalentCareerModal
      open
      mobileBottomSheet
      panelClassName="max-w-[440px]"
      onClose={() => {
        if (!busy) onClose();
      }}
      closeOnBackdrop={!busy}
      showCloseButton={!busy}
      title={getExternalOpportunityApplyLabel(item, t)}
      description={
        hiringPost
          ? t(
              "career.history.hiring_post.description",
              "채용 공고가 아니라 회사 사람이 올린 글이에요. 글에서 안내한 방법으로 연락하면 돼요."
            )
          : t(
              "career.history.external_application.description",
              "Harper가 지원을 도와드려요."
            )
      }
      bodyClassName="px-4 sm:px-5"
      footer={
        reachOut ? (
          <div className="flex w-full flex-col gap-2">
            {postUrl ? (
              <MuteButton
                className="w-full"
                size="lg"
                disabled={busy}
                onClick={() => onOpenLink(postUrl)}
              >
                {applyLink
                  ? t(
                      "career.history.hiring_post.open_apply_link",
                      "지원 링크 열기"
                    )
                  : t("career.history.hiring_post.open_post", "글 열기")}
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </MuteButton>
            ) : null}
            <ApplyWithHarperButton
              item={item}
              className="w-full"
              size="lg"
              pending={busy}
              save={() => onSave("saved")}
              onOpenChat={() => {
                onClose();
                onOpenChat();
              }}
              requestText={(opportunity) =>
                t(
                  "career.history.hiring_post.harper_request",
                  "{opportunity} 채용 글 작성자에게 연락하고 싶어. 보낼 메시지를 같이 준비해줘.",
                  { values: { opportunity } }
                )
              }
            >
              {t(
                "career.history.hiring_post.with_harper",
                "Harper와 연락 준비하기"
              )}
            </ApplyWithHarperButton>
            <MuteButton
              className="w-full"
              size="lg"
              variant="transparent"
              disabled={pending}
              pending={applying}
              onClick={() =>
                void apply(async () => {
                  if ((await onSave("applied")) !== true) return false;
                  onClose();
                  onApplied();
                  return true;
                })
              }
            >
              {t("career.history.hiring_post.sent", "직접 연락했어요")}
            </MuteButton>
          </div>
        ) : (
          <div className="flex w-full flex-col gap-2">
            {/* Opening the page is not applying: 지원함 is the candidate's '직접 지원했어요' or Harper's confirmed run. */}
            {postUrl ? (
              <MuteButton
                className="w-full"
                size="lg"
                disabled={busy}
                onClick={() => onOpenLink(postUrl)}
              >
                {t("career.history.external_application.open", "채용 페이지 열기")}
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </MuteButton>
            ) : null}
            <ApplyWithHarperButton
              item={item}
              className="w-full"
              size="lg"
              pending={busy}
              save={() => onSave("saved")}
              onOpenChat={() => {
                onClose();
                onOpenChat();
              }}
            >
              {t(
                "career.history.external_application.with_harper",
                "Harper와 지원하기"
              )}
            </ApplyWithHarperButton>
            {/* Theme B has no '직접 지원했어요' here (사용자 12/15). */}
            {dots ? null : (
              <MuteButton
                className="w-full"
                size="lg"
                variant="transparent"
                disabled={pending}
                pending={applying}
                onClick={() =>
                  void apply(async () => {
                    if ((await onSave("applied")) !== true) return false;
                    onClose();
                    onApplied();
                    return true;
                  })
                }
              >
                {t("career.history.external_application.applied_myself", "직접 지원했어요")}
              </MuteButton>
            )}
          </div>
        )
      }
    >
      <div className="flex items-center gap-2 text-sm flex-col bg-bg-weak p-4 rounded-control">
        <CompanyLogo
          logoUrl={getDisplayableCompanyLogoUrl(item.companyLogoUrl)}
          name={item.companyName}
          size="xl"
        />
        <p className="min-w-0 break-words text-base mt-1">{item.companyName}</p>
        {item.title !== item.companyName ? (
          <p className="min-w-0 break-words">{item.title}</p>
        ) : null}
      </div>
      {hiringPost ? (
        <div className="mt-3 space-y-1 text-sm">
          {hiringPost.posterName ? (
            <p className="text-neutral-muted">
              {t("career.history.hiring_post.poster", "올린 사람: {name}", {
                values: {
                  name: [hiringPost.posterName, hiringPost.posterTitle]
                    .filter(Boolean)
                    .join(" · "),
                },
              })}
            </p>
          ) : null}
          <p>{getHiringPostContactText(item, t)}</p>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-critical">
          {error}
        </p>
      ) : null}
    </TalentCareerModal>
  );
}
