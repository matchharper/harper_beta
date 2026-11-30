import { useEffect, useId, useRef, useState } from "react";
import { AppleSwitch } from "@/components/ui/switch";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerT } from "@/i18n/useCareerT";

export function CareerReplyEmailRow({ checked, onCheckedChange, failed = false }: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  failed?: boolean;
}) {
  const t = useCareerT();
  const id = useId();
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="min-w-0 cursor-pointer text-xs leading-4 break-keep text-neutral-muted">
          {t("career.chat.reply_email.label", "오래 걸릴 수 있어요. 완료되면 이메일로 알려드릴까요?")}
        </label>
        {/* Smaller and softer than a settings switch: this row stays in the background of the checklist. */}
        <AppleSwitch id={id} checked={checked} onCheckedChange={onCheckedChange}
          className="origin-right scale-[0.8] data-[state=checked]:opacity-75" />
      </div>
      {failed && (
        <p role="alert" className="mt-1 text-xs leading-4 text-neutral-secondary">
          {t("career.chat.reply_email.save_failed", "설정을 저장하지 못했어요. 다시 눌러 주세요.")}
        </p>
      )}
    </div>
  );
}

/** Whether to email this reply when it finishes and they do not see it. Off unless they turn it on. */
export function CareerReplyEmailToggle({ replyId }: { replyId: string }) {
  const { fetchWithAuth } = useCareerApi();
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState(false);
  const saved = useRef(false);
  const touched = useRef(false);
  const writes = useRef(Promise.resolve());
  const latest = useRef(0);

  useEffect(() => {
    let stale = false;
    void fetchWithAuth(`/api/talent/chat/reply-email?replyId=${encodeURIComponent(replyId)}`)
      .then(async (response) => {
        if (!response.ok) return;
        const { enabled } = (await response.json()) as { enabled: boolean };
        if (stale || touched.current) return;
        saved.current = enabled;
        setChecked(enabled);
      })
      .catch(() => {
        // The switch keeps its default; changing it still saves.
      });
    return () => {
      stale = true;
    };
  }, [fetchWithAuth, replyId]);

  const change = (next: boolean) => {
    touched.current = true;
    const order = ++latest.current;
    setChecked(next);
    setFailed(false);
    // One write at a time, so the last press is the one that stays.
    writes.current = writes.current.then(async () => {
      try {
        const response = await fetchWithAuth("/api/talent/chat/reply-email", {
          method: "POST",
          body: JSON.stringify({ replyId, enabled: next }),
          keepalive: true,
        });
        if (!response.ok) throw new Error(String(response.status));
        saved.current = next;
      } catch {
        if (order !== latest.current) return;
        setChecked(saved.current);
        setFailed(true);
      }
    });
  };

  return <CareerReplyEmailRow checked={checked} onCheckedChange={change} failed={failed} />;
}
