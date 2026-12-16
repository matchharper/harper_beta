"use client";

import { useEffect, useRef, useState } from "react";
import { HarperFace } from "@/components/network/HarperFace";
import { holdCall } from "./holdCall";

export default function CallRoom({ roomKey }: { roomKey: string }) {
  const [speaking, setSpeaking] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => holdCall({ room: roomKey, audio: audio.current!, onSpeaking: setSpeaking }), [roomKey]);
  return (
    <main className="flex h-dvh items-center justify-center bg-[#f6f1ea]">
      <span className="rounded-full transition-shadow duration-300" style={{ boxShadow: speaking ? "0 0 0 18px rgb(226 168 120 / 0.28), 0 0 0 40px rgb(226 168 120 / 0.14)" : "none" }}>
        <HarperFace size={220} />
      </span>
      <audio ref={audio} autoPlay />
    </main>
  );
}
