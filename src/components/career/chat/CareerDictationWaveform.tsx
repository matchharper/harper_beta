"use client";

import { useEffect, useRef, useState } from "react";
import { useMicRecorder } from "@/hooks/useMicRecorder";
import { cn } from "@/lib/utils";

const SAMPLE_MS = 70;

/** Recent microphone levels as bars that scroll in from the right, with the
 * time spoken so far. Without microphone access the bars rest at a low hum. */
export default function CareerDictationWaveform({
  bars = 28,
  className,
}: {
  bars?: number;
  className?: string;
}) {
  const { micLevel, startMicRecording, stopMicCompletely } = useMicRecorder();
  const levelRef = useRef(0);
  const [levels, setLevels] = useState<number[]>(() => Array(bars).fill(0));
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    levelRef.current = micLevel;
  }, [micLevel]);

  useEffect(() => {
    void startMicRecording().catch(() => undefined);
    return () => stopMicCompletely();
  }, [startMicRecording, stopMicCompletely]);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      // A gentle curve keeps quiet speech visible without loud speech pinning every bar.
      const next = Math.sqrt(Math.min(1, Math.max(0, levelRef.current)));
      setLevels((current) => [...current.slice(1), next]);
      setElapsedMs(Date.now() - startedAt);
    }, SAMPLE_MS);
    return () => window.clearInterval(timer);
  }, []);

  const seconds = Math.floor(elapsedMs / 1000);
  const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <div
      aria-hidden="true"
      className={cn("flex min-w-0 items-center gap-2.5", className)}
    >
      <div className="relative flex h-6 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden [mask-image:linear-gradient(to_right,transparent,#000_28%)]">
        {levels.map((level, index) => (
          <span
            key={index}
            className="w-[3px] shrink-0 rounded-full bg-neutral-primary transition-[height] duration-75 ease-out motion-reduce:transition-none"
            style={{ height: `${Math.max(3, Math.round(level * 22))}px` }}
          />
        ))}
      </div>
      <span className="shrink-0 text-xs tabular-nums text-neutral-muted">
        {elapsed}
      </span>
    </div>
  );
}
