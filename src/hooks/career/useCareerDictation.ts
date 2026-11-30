"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Browser speech recognition, as the earlier Career voice mode used it. */
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

const getSpeechRecognitionCtor = () => {
  if (typeof window === "undefined") return null;
  return ((window as any).SpeechRecognition ||
    (window as any).webkitSpeechRecognition) as (new () => SpeechRecognitionLike) | null;
};

const notAllowedVoiceErrors = new Set(["not-allowed", "service-not-allowed"]);
const subscribeNothing = () => () => undefined;

/** False on the server and in browsers without speech recognition. */
export function useDictationSupported() {
  return useSyncExternalStore(
    subscribeNothing,
    () => Boolean(getSpeechRecognitionCtor()),
    () => false
  );
}

export type CareerDictationState = "idle" | "listening" | "finishing";
export type CareerDictationError = "not-allowed" | "unsupported" | "failed";

const joinDictation = (base: string, spoken: string) => {
  if (!spoken) return base;
  if (!base) return spoken;
  return /\s$/u.test(base) ? `${base}${spoken}` : `${base} ${spoken}`;
};

/**
 * Speech into the composer: what is said is written after the text that was
 * already there, live, and stays there as ordinary draft text.
 */
export function useCareerDictation(args: {
  lang: string;
  onText: (value: string) => void;
  onError: (error: CareerDictationError) => void;
}) {
  const [state, setState] = useState<CareerDictationState>("idle");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseRef = useRef("");
  const callbacksRef = useRef(args);
  useEffect(() => {
    callbacksRef.current = args;
  });

  const start = useCallback((base: string) => {
    if (recognitionRef.current) return false;
    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) {
      callbacksRef.current.onError("unsupported");
      return false;
    }

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = callbacksRef.current.lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    baseRef.current = base;
    let finalText = "";

    recognition.onresult = (event: any) => {
      let interimText = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const current = event.results[index];
        const transcript = String(current?.[0]?.transcript ?? "").trim();
        if (!transcript) continue;
        if (current.isFinal) finalText = `${finalText} ${transcript}`.trim();
        else interimText = `${interimText} ${transcript}`.trim();
      }
      const spoken = [finalText, interimText].filter(Boolean).join(" ").trim();
      callbacksRef.current.onText(joinDictation(baseRef.current, spoken));
    };
    recognition.onerror = (event: any) => {
      const code = String(event?.error ?? "");
      // Silence and our own cancel end the session without an error to show.
      if (code === "no-speech" || code === "aborted") return;
      callbacksRef.current.onError(notAllowedVoiceErrors.has(code) ? "not-allowed" : "failed");
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      setState("idle");
    };

    try {
      recognition.start();
    } catch {
      callbacksRef.current.onError("failed");
      return false;
    }
    recognitionRef.current = recognition;
    setState("listening");
    return true;
  }, []);

  /** Keep what was said; the last words arrive before the session ends. */
  const finish = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) return;
    setState("finishing");
    recognition.stop();
  }, []);

  /** Stop listening now; what was already written stays in the draft. */
  const stop = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) return;
    recognition.onresult = null;
    recognitionRef.current = null;
    recognition.abort();
    setState("idle");
  }, []);

  useEffect(() => () => recognitionRef.current?.abort(), []);

  return { state, start, finish, stop };
}
