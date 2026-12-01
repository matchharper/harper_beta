import { useEffect, useState } from "react";
import { GroupedListRow, GroupedListText } from "@/components/ui/grouped-list";
import { AppleSwitch } from "@/components/ui/switch";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { CareerSettingRow } from "./CareerSettingRow";

/**
 * One email subscription switch in Account settings: reads `{ subscribed }` from `endpoint` and posts the new value.
 * Used for Harper's group emails (CareerCrmBroadcastSetting) and the emails Harper sends on its own
 * (CareerEmailSetting); each keeps its own setting.
 */
export default function CareerEmailSubscriptionSetting({
  endpoint,
  eventName,
  grouped = false,
  saveFailed,
  title,
}: {
  endpoint: string;
  /** Logged as `click_settings_${eventName}_on|off`. */
  eventName: string;
  grouped?: boolean;
  saveFailed: string;
  title: string;
}) {
  const { fetchWithAuth } = useCareerApi();
  const logCareerEvent = useCareerLogEvent();
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetchWithAuth(endpoint);
        const payload = (await response.json().catch(() => ({}))) as {
          subscribed?: boolean;
        };
        if (
          !cancelled &&
          response.ok &&
          typeof payload.subscribed === "boolean"
        ) {
          setSubscribed(payload.subscribed);
        }
      } catch {
        // The toggle stays disabled until the setting loads.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [endpoint, fetchWithAuth]);

  const handleChange = async (next: boolean) => {
    if (pending || subscribed === null || next === subscribed) return;
    const previous = subscribed;
    setSubscribed(next);
    setPending(true);
    setError("");
    logCareerEvent(`click_settings_${eventName}_${next ? "on" : "off"}`);
    try {
      const response = await fetchWithAuth(endpoint, {
        method: "POST",
        body: JSON.stringify({ subscribed: next }),
      });
      if (!response.ok) throw new Error(saveFailed);
    } catch {
      setSubscribed(previous);
      setError(saveFailed);
    } finally {
      setPending(false);
    }
  };

  const toggle = (
    <AppleSwitch
      checked={subscribed ?? false}
      disabled={pending || subscribed === null}
      onCheckedChange={(next) => void handleChange(next)}
      aria-label={title}
    />
  );

  const desc = error ? (
    <span role="alert" className="text-critical">
      {error}
    </span>
  ) : (
    ""
  );

  if (grouped) {
    return (
      <GroupedListRow className="items-start py-4">
        <GroupedListText title={title} description={desc} />
        {toggle}
      </GroupedListRow>
    );
  }

  return (
    <CareerSettingRow
      mobileActionPlacement="trailing"
      title={title}
      desc={desc}
      action={
        <div className="flex min-h-9 items-center sm:justify-end">{toggle}</div>
      }
    />
  );
}
