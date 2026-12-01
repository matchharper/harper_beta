import { useCareerT } from "@/i18n/useCareerT";
import CareerEmailSubscriptionSetting from "./CareerEmailSubscriptionSetting";

/**
 * The emails Harper's career agent sends on its own (scheduled and background updates); the same setting as the
 * one-click unsubscribe in those emails. Harper's group emails have their own switch (CareerCrmBroadcastSetting).
 */
export default function CareerEmailSetting({
  grouped = false,
}: {
  grouped?: boolean;
}) {
  const t = useCareerT();
  return (
    <CareerEmailSubscriptionSetting
      endpoint="/api/talent/settings/career-email"
      eventName="career_email"
      grouped={grouped}
      title={t("career.settings.career_email.title", "Harper가 먼저 보내는 메일 받기")}
      saveFailed={t(
        "career.settings.career_email.save_failed",
        "설정을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요."
      )}
    />
  );
}
