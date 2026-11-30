// career-i18n-skip-file: Internal demo controls for one fixed account.
import React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MuteButton } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { isCareerDemoAccount, type CareerDemoAction } from "@/lib/career/demo/demoContract";

type Pending = Exclude<CareerDemoAction, "status"> | null;

export default function CareerDemoDevControls({
  user,
}: {
  user: { id: string; email?: string | null } | null;
}) {
  const { fetchWithAuth } = useCareerApi();
  const client = useQueryClient();
  const [pending, setPending] = React.useState<Pending>(null);
  const [status, setStatus] = React.useState("");
  if (process.env.NODE_ENV !== "development" || !isCareerDemoAccount(user)) return null;

  const run = async (action: Exclude<CareerDemoAction, "status">) => {
    if (pending) return;
    if (action === "reset" && !window.confirm("데모 계정을 가입 전 상태로 되돌릴까요?")) return;
    setPending(action);
    setStatus("");
    try {
      const response = await fetchWithAuth("/api/talent/dev-demo", {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "실패했어요.");
      if (action === "reset") {
        window.location.assign("/career");
        return;
      }
      if (action === "finish_application") {
        setStatus(`${result.result?.finishesInSeconds ?? 12}초 뒤 지원 준비가 끝나고 메일이 갑니다. 지금 창을 닫으세요.`);
      } else {
        setStatus(`추천 ${result.result?.opportunities ?? 0}개를 채웠어요.`);
      }
      await client.invalidateQueries();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "실패했어요.");
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="mt-4 space-y-2 rounded-xl border-2 border-action bg-bg-floating p-3">
      <Text as="div" type="eyebrow">
        데모
      </Text>
      <div className="flex flex-wrap gap-2">
        <MuteButton variant="dark" disabled={pending !== null} onClick={() => void run("skip_recommendation")}>
          {pending === "skip_recommendation" ? "추천 마무리 중…" : "추천 결과 바로 받기"}
        </MuteButton>
        <MuteButton variant="dark" disabled={pending !== null} onClick={() => void run("finish_application")}>
          {pending === "finish_application" ? "처리 중…" : "지원 준비 끝내기 · 메일 받기"}
        </MuteButton>
        <MuteButton disabled={pending !== null} onClick={() => void run("reset")}>
          {pending === "reset" ? "초기화 중… (1분)" : "데모 처음으로 리셋"}
        </MuteButton>
      </div>
      {status && (
        <Text as="div" type="caption" role="status">
          {status}
        </Text>
      )}
    </div>
  );
}
