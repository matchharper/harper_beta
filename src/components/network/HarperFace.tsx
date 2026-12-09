import Image from "next/image";
import { cn } from "@/lib/cn";

/** Harper 얼굴. 대화·요청 창에서 받는 쪽이 사람이 아니라 Harper라는 것을 보여 준다. */
export function HarperFace({
  size = 28,
  live = false,
  className,
}: {
  size?: number;
  /** 지금 받고 있다는 초록 점을 붙인다. */
  live?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative inline-flex flex-none items-center justify-center rounded-full",
        "bg-[linear-gradient(180deg,#f7f7f6_0%,#fbeee4_100%)]",
        "shadow-[inset_0_1px_0_rgb(255_255_255/0.9),0_0_0_0.5px_rgb(0_0_0/0.08),0_6px_16px_-8px_rgb(80_50_30/0.35)]",
        className
      )}
      style={{ width: size, height: size }}
    >
      <Image
        src="/svgs/face.svg"
        alt=""
        width={Math.round(size * 0.5)}
        height={Math.round(size * 0.51)}
      />
      {live ? (
        <span
          aria-hidden="true"
          className="absolute bottom-[4%] right-[4%] size-[22%] min-h-2 min-w-2 rounded-full border-2 border-white bg-[#34a06b]"
        />
      ) : null}
    </span>
  );
}
