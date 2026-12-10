import { Info } from "lucide-react";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import type { AdminCareerSignupFormFunnel } from "@/lib/adminCareerAnalytics/types";

const SECTION_TOOLTIP =
  "12/10부터 가입한 사람은 새 가입 화면(/career/join, /jobs 공고 카드)의 단계(이름 → 이력서·LinkedIn)로, 그 전에 가입한 사람은 옛 5단계 양식의 단계로 셉니다. 두 그룹을 한 줄로 이으면 Signup 다음 이탈이 부풀어 보여서, 두 그룹이 함께 있을 때는 위 깔때기가 Signup에서 Onboarding complete로 바로 가고 가입 단계는 여기서 그룹마다 따로 봅니다. '가입 대비'는 그 그룹의 가입자 수 대비, prev는 바로 위 단계 대비입니다.";

const formatRate = (value: number | null) =>
  value === null ? "-" : `${Math.round(value * 1000) / 10}%`;

const labelButtonClassName =
  "inline-flex cursor-help items-center gap-1 bg-transparent p-0 text-left text-[12px] font-medium text-neutral-primary";

type AdminCareerSignupFormFunnelsProps = {
  forms: AdminCareerSignupFormFunnel[];
  /** The row grid, to line up with the funnel above it. */
  rowClassName?: string;
};

/**
 * The sign-up form steps per group of sign-ups (from 12/10 / before it), each on that group's own sign-ups. Shown
 * under a funnel whose selection holds both groups; nothing otherwise.
 */
export default function AdminCareerSignupFormFunnels({
  forms,
  rowClassName = "grid gap-2 md:grid-cols-[180px_1fr_130px] md:items-center",
}: AdminCareerSignupFormFunnelsProps) {
  if (forms.length === 0) return null;

  return (
    <div className="space-y-4 border-t border-stroke pt-3">
      <Tooltips text={SECTION_TOOLTIP} side="right">
        <BareButton type="button" className={labelButtonClassName}>
          가입 단계 · 가입 시기별
          <Info className="h-3 w-3 text-neutral-primary/40" aria-hidden />
        </BareButton>
      </Tooltips>

      {forms.map((form) => (
        <div key={form.key} className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <Tooltips text={form.tooltip} side="right">
              <BareButton type="button" className={labelButtonClassName}>
                {form.label}
                <Info className="h-3 w-3 text-neutral-primary/40" aria-hidden />
              </BareButton>
            </Tooltips>
            <div className="text-[11px] text-neutral-primary/45">{form.detail}</div>
          </div>

          {form.steps.map((step) => {
            const percent = Math.min((step.rateFromSignup ?? 0) * 100, 100);
            const width = `${Math.max(percent, step.count > 0 ? 4 : 0)}%`;

            return (
              <div key={step.key} className={rowClassName}>
                <div>
                  <Tooltips text={step.tooltip} side="right">
                    <BareButton type="button" className={labelButtonClassName}>
                      {step.label}
                      <Info className="h-3 w-3 text-neutral-primary/40" aria-hidden />
                    </BareButton>
                  </Tooltips>
                  <div className="mt-0.5 text-[11px] text-neutral-primary/40">{step.detail}</div>
                </div>
                <div className="h-6 border border-stroke bg-surface-inverse/[0.03]">
                  <div className="h-full bg-surface-inverse" style={{ width }} aria-hidden="true" />
                </div>
                <div className="flex items-center justify-between gap-2 md:block md:text-right">
                  <div className="text-[14px] font-semibold leading-5 text-neutral-primary">
                    {step.count.toLocaleString("ko-KR")}
                  </div>
                  <div className="text-[11px] leading-4 text-neutral-primary/45">
                    가입 대비 {formatRate(step.rateFromSignup)} · prev {formatRate(step.rateFromPrevious)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
