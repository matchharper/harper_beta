// career-i18n-skip-file: Internal developer controls.
"use client";

import { useState, type ReactNode } from "react";
import { useCareerDotsRootSkin } from "./dots/CareerDotsSkin";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { HarperBall } from "@/components/career/face/HarperBall";
import { HARPER_FACE_STATES, HarperFace, type HarperFaceState } from "@/components/career/face/HarperFace";
import { MuteButton } from "@/components/ui/button";
import { DOTS_CHAT_IDENTITY_CLASS, DotsChatIdentity } from "@/components/career/dots/CareerDotsChatHeader";
import { DOTS_HARPER_AVATAR_CLASS } from "@/components/career/dots/harper/HarperHeader";

const STATE_LABELS: Record<HarperFaceState, string> = {
  idle: "평소",
  listening: "듣는 중",
  thinking: "생각 중",
  talking: "말하는 중",
  reading: "읽는 중",
  browsing: "작업 중",
  calling: "통화 중",
  scheduled: "쉬는 중",
  done: "완료",
  stuck: "막힘",
};

/** The chat's avatar and the panel's, at the sizes theme B shows them, with either face inside. */
function InPlace({ label, chat, panel }: { label: string; chat: ReactNode; panel: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-4">
      <div className="text-[13px] font-medium text-neutral-primary">{label}</div>
      <div className="flex items-center justify-center gap-8">
        <div className={DOTS_CHAT_IDENTITY_CLASS}>
          <DotsChatIdentity avatar={chat} />
        </div>
        <span className={DOTS_HARPER_AVATAR_CLASS}>{panel}</span>
      </div>
    </div>
  );
}

/** Harper's face as a ball, next to the flat one it would replace. */
export default function CareerHarperBallDevModal({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<HarperFaceState>("idle");
  const [followCursor, setFollowCursor] = useState(true);
  const [turns, setTurns] = useState(0);
  // The preview below is drawn in theme B's tokens, which hang on the document.
  useCareerDotsRootSkin(true);
  return (
    <TalentCareerModal open onClose={onClose} title="구체 아바타" panelClassName="max-w-[640px]">
      <div data-career-i18n-skip="true" className="space-y-6">
        <div className="relative flex h-[320px] items-center justify-center overflow-hidden rounded-2xl bg-[#f3f4f5]">
          <div
            aria-hidden
            className="absolute top-1/2 left-1/2 h-6 w-40 -translate-x-1/2 translate-y-[104px] rounded-[100%] bg-neutral-1000/15 blur-md"
          />
          <HarperBall
            state={state}
            size={208}
            followCursor={followCursor}
            grabbable
            turns={turns}
            label="Harper. 끌어서 돌리기"
            className="relative"
          />
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {HARPER_FACE_STATES.map((item) => (
            <MuteButton
              key={item}
              size="sm"
              aria-pressed={state === item}
              variant={state === item ? "dark" : "default"}
              onClick={() => setState(item)}
            >
              {STATE_LABELS[item]}
            </MuteButton>
          ))}
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <MuteButton size="sm" onClick={() => setTurns((count) => count + 1)}>
            한 바퀴 돌기
          </MuteButton>
          <MuteButton
            size="sm"
            aria-pressed={followCursor}
            variant={followCursor ? "dark" : "default"}
            onClick={() => setFollowCursor((on) => !on)}
          >
            커서 보기
          </MuteButton>
        </div>
        <div data-career-skin="dots" className="flex flex-wrap gap-6 rounded-2xl bg-[#fcfcfc] px-4 py-6">
          <InPlace
            label="지금"
            chat={<HarperFace state={state} size={34} compact />}
            panel={<HarperFace state={state} size={60} />}
          />
          <InPlace
            label="구체"
            chat={<HarperBall state={state} size={48} turns={turns} />}
            panel={<HarperBall state={state} size={96} turns={turns} />}
          />
        </div>
      </div>
    </TalentCareerModal>
  );
}
