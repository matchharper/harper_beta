import { useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { MuteButton } from "@/components/ui/button";
import {
  GroupedList,
  GroupedListRow,
  GroupedListText,
} from "@/components/ui/grouped-list";
import { AppleSwitch } from "@/components/ui/switch";
import {
  useCareerContactSettings,
  type CareerContactChange,
} from "@/hooks/career/useCareerContactSettings";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerProfileContext } from "../CareerSidebarContext";

const CADENCE_DAYS = [1, 3, 7, 14];

/**
 * Contact controls: whether new opportunities come (Harper's periodic run, with profile sharing stopped and restarted
 * alongside it) and how often the run comes. Profile sharing and blocked companies are in My info > Profile.
 */
export default function CareerOpportunitySettingsSection() {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  const { settingsLoading, settingsSaving, onReloadTalentSettings } =
    useCareerProfileContext();
  const { query, mutation } = useCareerContactSettings();
  const contact = query.data ?? null;
  const [pauseConfirmOpen, setPauseConfirmOpen] = useState(false);
  const saveFailed = t(
    "career.settings.career_settings_modal.subscription_update_failed",
    "기회 설정을 저장하지 못했어요. 다시 시도해 주세요."
  );
  const error = mutation.isError
    ? saveFailed
    : query.isError
      ? t(
          "career.settings.career_settings_modal.contact_load_failed",
          "연락 설정을 불러오지 못했어요. 다시 시도해 주세요."
        )
      : "";
  const disabled =
    !contact || mutation.isPending || settingsLoading || settingsSaving;

  const change = async (next: CareerContactChange) => {
    try {
      await mutation.mutateAsync(next);
    } catch {
      return false;
    }
    if ("all" in next) void onReloadTalentSettings();
    logCareerEvent("confirm_settings_account_subscriptions_update");
    return true;
  };

  // On while Harper's periodic run is going, whatever paused it. Profile sharing alone does not count: it is set in
  // My info > Profile, and a run paused by Harper or the system must show as off so they can turn it back on here.
  const receiving = contact?.periodicContact.on ?? false;
  const handleAllChange = (checked: boolean) => {
    if (disabled || checked === receiving) return;
    logCareerEvent(`click_settings_harper_enabled_${checked ? "on" : "off"}`);
    mutation.reset();
    if (!checked) {
      setPauseConfirmOpen(true);
      return;
    }
    void change({ all: true });
  };
  const handleCadenceChange = (value: string) => {
    const everyDays = Number(value);
    if (disabled || everyDays === contact?.periodicContact.everyDays) return;
    logCareerEvent("click_settings_periodic_cadence");
    void change({ everyDays });
  };

  const cadenceLabel = (days: number) =>
    days === 1
      ? t("career.automation.daily", "매일")
      : days === 7
        ? t("career.automation.weekly", "매주")
        : t("career.automation.every_days", "{days}일마다", {
            values: { days },
          });
  const currentDays = contact?.periodicContact.everyDays ?? null;
  const cadenceOptions = [
    ...new Set([
      ...CADENCE_DAYS,
      ...(currentDays != null ? [currentDays] : []),
    ]),
  ]
    .sort((left, right) => left - right)
    .map((days) => ({ value: String(days), label: cadenceLabel(days) }));
  const cadenceTitle = t(
    "career.settings.career_settings_modal.periodic_cadence_title",
    "연락 주기"
  );
  const cadenceDisabled = disabled || !receiving;

  const switches = [
    {
      title: t(
        "career.settings.career_settings_modal.harper_enabled_title",
        "새 기회 받기"
      ),
      description: t(
        "career.settings.career_settings_modal.harper_enabled_description",
        "끄면 계정과 데이터는 유지하고 새 기회와 연결 소식을 멈춰요."
      ),
      checked: receiving,
      onChange: handleAllChange,
    },
  ];

  return (
    <>
      <GroupedList>
        {switches.map(({ title, description, checked, onChange }) => (
          <GroupedListRow key={title} className="items-start py-4">
            <GroupedListText title={title} description={description} />
            <AppleSwitch
              checked={checked}
              disabled={disabled}
              onCheckedChange={onChange}
              aria-label={title}
            />
          </GroupedListRow>
        ))}
        <GroupedListRow
          asChild
          className="focus-within:ring-2 focus-within:ring-focus-ring"
        >
          <label>
            <GroupedListText title={cadenceTitle} />
            <span
              aria-hidden="true"
              className="flex items-center gap-2 text-neutral-muted"
            >
              {currentDays != null ? cadenceLabel(currentDays) : ""}
              <ChevronRight className="size-4 text-neutral-soft" />
            </span>
            <select
              aria-label={cadenceTitle}
              disabled={cadenceDisabled}
              value={currentDays != null ? String(currentDays) : ""}
              onChange={(event) => handleCadenceChange(event.target.value)}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            >
              {cadenceOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </GroupedListRow>
        {error && !pauseConfirmOpen ? (
          <div className="py-4 sm:ml-auto sm:w-[360px]">
            <p className="rounded-lg border border-critical/30 bg-critical-faded px-3 py-2 text-sm text-critical">
              {error}
            </p>
          </div>
        ) : null}
      </GroupedList>
      <TalentCareerModal
        open={pauseConfirmOpen}
        onClose={() => {
          if (mutation.isPending) return;
          setPauseConfirmOpen(false);
          mutation.reset();
        }}
        closeOnBackdrop={!mutation.isPending}
        showCloseButton={!mutation.isPending}
        mobileBottomSheet
        closeButtonAriaLabel={t(
          "career.settings.career_settings_modal.pause_close_aria",
          "새 기회 수신 중지 확인 닫기"
        )}
        title={t(
          "career.settings.career_settings_modal.pause_title",
          "새 기회 받기를 멈출까요?"
        )}
        description={t(
          "career.settings.career_settings_modal.pause_description",
          "새 기회 추천과 Harper 연결 소식을 멈춰요. 계정과 프로필, 자료, 대화 기록은 유지되며 언제든 다시 켤 수 있어요."
        )}
        headerClassName="border-b-0"
        panelClassName="max-w-[420px]  "
        bodyClassName={mutation.isError ? "px-5 pt-5" : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <MuteButton
              type="button"
              size="md"
              onClick={() => {
                setPauseConfirmOpen(false);
                mutation.reset();
              }}
              disabled={mutation.isPending}
            >
              {t("career.settings.career_settings_modal.pause_cancel", "계속 받기")}
            </MuteButton>
            <MuteButton
              type="button"
              variant="dark"
              size="md"
              onClick={async () => {
                if (await change({ all: false })) setPauseConfirmOpen(false);
              }}
              disabled={mutation.isPending}
            >
              {mutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : null}
              {mutation.isPending
                ? t(
                    "career.settings.career_settings_modal.subscription_updating",
                    "변경 중"
                  )
                : t(
                    "career.settings.career_settings_modal.pause_confirm",
                    "수신 중지"
                  )}
            </MuteButton>
          </div>
        }
      >
        {mutation.isError ? (
          <p className="rounded-lg border border-critical/30 bg-critical-faded px-3 py-2 text-sm text-critical">
            {saveFailed}
          </p>
        ) : null}
      </TalentCareerModal>
    </>
  );
}
