import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerHarperWorking } from "@/hooks/career/useCareerHarperWorking";
import { CareerDotsAvatar } from "./CareerDotsAvatar";

/**
 * The top of theme B's chat, as muse.ai shows who you are talking to: a round avatar in the middle of the top
 * edge with the name on a small tag under it. Pressing it opens Harper's own panel beside the chat (what is
 * scheduled, what it did, what it wrote up), and pressing it again puts the panel away.
 */
export function CareerDotsChatHeader({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  const t = useCareerT();
  // A reply the server runs leaves the chat's own pending flags off, so the face reads the wider signal.
  const working = useCareerHarperWorking();
  return (
    <div className="career-dots-chat-head">
      <BareButton
        type="button"
        className="career-dots-chat-identity"
        aria-pressed={open}
        aria-label={t("career.dots.harper.open", "Harper가 하는 일 보기")}
        onClick={onToggle}
      >
        <span className="career-dots-chat-avatar" aria-hidden>
          <CareerDotsAvatar state={working ? "thinking" : "idle"} size={48} faceSize={34} />
        </span>
        <span className="career-dots-chat-name">Harper</span>
      </BareButton>
    </div>
  );
}
