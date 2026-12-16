import { HarperBall } from "@/components/career/face/HarperBall";
import { HarperFace, type HarperFaceState } from "@/components/career/face/HarperFace";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";

/**
 * Harper's face inside theme B's round avatar: the flat face on the circle, or, with the dev controls' toggle on,
 * the ball that fills the circle (the circle's CSS decides its size, so it also fits the smaller one on a phone).
 */
export function CareerDotsAvatar({
  state,
  size,
  faceSize,
}: {
  state: HarperFaceState;
  /** The circle's diameter in px. */
  size: number;
  /** The flat face's width in px. */
  faceSize: number;
}) {
  const ball = useCareerWorkspaceUiStore((store) => store.ballAvatar);
  return ball ? (
    <HarperBall state={state} size={size} className="size-full" />
  ) : (
    <HarperFace state={state} size={faceSize} />
  );
}
