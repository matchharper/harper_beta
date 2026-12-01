import { useCareerT } from "@/i18n/useCareerT";
import CareerEmailSubscriptionSetting from "./CareerEmailSubscriptionSetting";

/** Harper's group emails (/ops/crm broadcasts); recommendation emails do not depend on it. */
export default function CareerCrmBroadcastSetting({
  grouped = false,
}: {
  grouped?: boolean;
}) {
  const t = useCareerT();
  return (
    <CareerEmailSubscriptionSetting
      endpoint="/api/talent/settings/crm-broadcast"
      eventName="crm_broadcast"
      grouped={grouped}
      title={t("career.settings.crm_broadcast.title", "Harper 소식 메일 받기")}
      saveFailed={t(
        "career.settings.crm_broadcast.save_failed",
        "설정을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요."
      )}
    />
  );
}
