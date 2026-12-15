import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { BareButton } from "@/components/ui/button";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { careerLines } from "@/lib/shareLinks/shared";
import { cn } from "@/lib/utils";
import { useOptionalCareerProfileContext } from "../CareerSidebarContext";

/**
 * Under 'Harper 후보 요약 링크 넣기': what the company will open, drawn from the profile the page is written from
 * (/c/<token>, lib/shareLinks). The name, headline and recent career are theirs as they stand; why they fit the
 * posting is written when the link is made, so the preview says that instead of guessing it. Nothing is sent or
 * created by opening it.
 */
export function CareerShareLinkPreview() {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  const profile = useOptionalCareerProfileContext()?.talentProfile;
  const [open, setOpen] = useState(false);
  if (!profile?.talentUser) return null;
  const user = profile.talentUser;
  const name = user.name?.trim() || "";
  const subtitle = [user.headline?.trim(), (user.location || user.current_location)?.trim()].filter(Boolean).join(" · ");
  const career = careerLines(
    profile.talentExperiences.map((item) => ({
      role: item.role,
      company: item.company_name,
      start: item.start_date,
      end: item.end_date,
    })),
    "ko"
  );

  return (
    <div className="career-share-preview" data-open={open ? "" : undefined}>
      <BareButton
        type="button"
        aria-expanded={open}
        className="career-share-preview-toggle"
        onClick={() => {
          logCareerEvent("click_form_share_link_preview", { open: !open });
          setOpen(!open);
        }}
      >
        {t("career.forms.share_link_preview.toggle", "회사가 보는 화면 미리보기")}
        <ChevronDown aria-hidden className={cn("size-4 transition-transform", open && "rotate-180")} />
      </BareButton>
      {open ? (
        <div className="career-share-preview-page" data-career-i18n-skip="true">
          <p className="career-share-preview-intro">
            {t("career.forms.share_link_preview.intro", "‘공고 제목’에 지원한 {name}님을 소개할게요.", {
              values: { name },
            })}
          </p>
          <p className="career-share-preview-name">{name}</p>
          {subtitle ? <p className="career-share-preview-sub">{subtitle}</p> : null}
          <div className="career-share-preview-block">
            <p className="career-share-preview-label">
              {t("career.forms.share_link_preview.fit", "이 공고에 맞는 이유")}
            </p>
            <p className="career-share-preview-pending">
              {t("career.forms.share_link_preview.fit_pending", "지원할 때 Harper가 이 공고와 내 경력을 보고 작성해요.")}
            </p>
          </div>
          {career.length ? (
            <div className="career-share-preview-block">
              <p className="career-share-preview-label">
                {t("career.forms.share_link_preview.career", "최근 경력")}
              </p>
              <ul>
                {career.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
