// career-i18n-skip-file: Internal developer control.
import { useId, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { MuteButton } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export default function CareerTargetCompanyDevControl({ disabled, onRun }: {
  disabled: boolean;
  onRun: (target: string) => Promise<boolean>;
}) {
  const inputId = useId();
  const [target, setTarget] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const running = useRef(false);

  return (
    <form className="mt-4 space-y-2" onSubmit={async event => {
      event.preventDefault();
      if (disabled || running.current || !target.trim()) return;
      running.current = true;
      setPending(true);
      setError("");
      try {
        if (await onRun(target.trim())) setTarget("");
        else setError("요청을 보내지 못했어요. 채팅 상태를 확인한 뒤 다시 시도해 주세요.");
      } catch {
        setError("요청을 보내지 못했어요. 다시 시도해 주세요.");
      } finally {
        running.current = false;
        setPending(false);
      }
    }}>
      <label htmlFor={inputId} className="text-[13px] font-medium text-neutral-primary">목표 회사 · 역할</label>
      <Textarea id={inputId} value={target} onChange={event => setTarget(event.target.value)}
        placeholder="가고 싶은 회사와 원하는 일을 적어 주세요" rows={2} disabled={disabled || pending} />
      <MuteButton type="submit" disabled={disabled || pending || !target.trim()}>
        {pending ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <Search aria-hidden className="size-3.5" />}
        합류 방법 찾기
      </MuteButton>
      {error ? <p role="alert" className="text-[13px] text-critical">{error}</p> : null}
    </form>
  );
}
