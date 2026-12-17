"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * Harper's face showing what Harper is doing (docs/career-background-apply-and-resume-tailoring-design-ko.md 3.6).
 * Ported from the 2026-11-24 "Career 화면 개편 제안" rig: every value moves on a spring, so changing state never
 * cuts, and each state adds its own prop (glasses, laptop, headset, dots, zzz, sparkles, sweat).
 * All states and their poses live in this one file.
 */
export const HARPER_FACE_STATES = [
  "idle",
  "listening",
  "thinking",
  "talking",
  "reading",
  "browsing",
  "calling",
  "scheduled",
  "done",
  "stuck",
] as const;
export type HarperFaceState = (typeof HARPER_FACE_STATES)[number];

const FACE = `
<g class="f-root">
  <g class="f-dots" opacity="0" fill="currentColor"><circle cx="45" cy="-1.5" r="1.4"/><circle cx="50.5" cy="-6" r="2"/><circle cx="57" cy="-11.5" r="2.7"/></g>
  <g class="f-zzz" opacity="0" fill="currentColor" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-weight="700"><text x="44" y="0" font-size="8">z</text><text x="50" y="-6" font-size="6.5">z</text><text x="55" y="-11" font-size="5">z</text></g>
  <g class="f-spark" opacity="0" fill="currentColor"><path d="M50 -9 l1.3 3.4 3.4 1.3 -3.4 1.3 -1.3 3.4 -1.3 -3.4 -3.4 -1.3 3.4 -1.3z"/><path d="M-5 -2 l1 2.5 2.5 1 -2.5 1 -1 2.5 -1 -2.5 -2.5 -1 2.5 -1z"/><path d="M55 8 l.8 2 2 .8 -2 .8 -.8 2 -.8 -2 -2 -.8 2 -.8z"/></g>
  <g class="f-sweat" opacity="0"><path d="M47.5 1 q-2.6 3.8 0 5.4 q2.6 -1.6 0 -5.4z" fill="#8fbbe9"/></g>
  <g class="f-headset" opacity="0">
    <path class="st" d="M-3 17 C-4.5 -14 50.5 -14 49 17"/>
    <rect class="fl" x="-7.5" y="12" width="7" height="13" rx="3.5"/><rect class="fl" x="46.5" y="12" width="7" height="13" rx="3.5"/>
    <path class="st" d="M-3 24 C-2 35 5 40.5 12 41"/><circle class="fl" cx="13.6" cy="41.1" r="2.1"/>
    <g class="f-waves" opacity="0"><path class="st" d="M40 39.5 q2.6 3 0 6" stroke-width="1.5"/><path class="st" d="M43.6 37.5 q4 5 0 10" stroke-width="1.5"/></g>
  </g>
  <path class="st f-browL" d="M19 6C19 6 16.83 1 10 1C3.44 1 1 6 1 6"/>
  <path class="st f-browR" d="M45 6C45 6 42.83 1 36 1C29.44 1 27 6 27 6"/>
  <g class="f-eyes"><ellipse class="fl f-eyeL" cx="10" cy="12.67" rx="3" ry="4.5"/><ellipse class="fl f-eyeR" cx="36" cy="12.67" rx="3" ry="4.5"/></g>
  <path class="st f-happy" opacity="0" d="M6.4 14.2 Q10 8.6 13.6 14.2 M32.4 14.2 Q36 8.6 39.6 14.2"/>
  <g class="f-glasses" opacity="0">
    <circle class="st" cx="10" cy="12.7" r="7.3" stroke-width="1.7"/><circle class="st" cx="36" cy="12.7" r="7.3" stroke-width="1.7"/>
    <path class="st" d="M17.3 11.6 Q23 8.4 28.7 11.6" stroke-width="1.7"/><path class="st" d="M2.8 10.8 L-4 8.2" stroke-width="1.7"/><path class="st" d="M43.2 10.8 L50 8.2" stroke-width="1.7"/>
    <path class="st f-glint" d="M5.4 9.6 q1.6 -2.1 4 -2.4" stroke-width="1.2" opacity="0"/>
  </g>
  <path class="st f-nose" d="M21.5 10L13 29H26"/>
  <path class="st f-mouth" d="M16.4 42.4 Q27.5 47 36.1 38.8 Q27.5 47 16.4 42.4Z"/>
</g>
<g class="f-laptop" opacity="0">
  <path d="M2 34.5 h42 a3 3 0 0 1 3 3 v15.5 h-48 v-15.5 a3 3 0 0 1 3 -3z" fill="#eceef2" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
  <circle cx="23" cy="43.5" r="2.4" fill="currentColor" opacity=".35"/>
  <path d="M-5.5 54.5 H51.5" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>
</g>`;

/**
 * The rig's styles. The parts come from a fixed SVG string, so they are styled by class under .harper-face. They are
 * added to the page once, the first time a face mounts, instead of through a CSS module: the face is shared by chat
 * components that also load outside Next (tests), where a CSS module cannot be imported.
 */
const FACE_CSS = `.harper-face {
  display: block;
  overflow: visible;
  color: #574f4f;
}
.harper-face .st {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.harper-face-small .st {
  stroke-width: 3.2;
}
.harper-face .fl,
.harper-face .f-mouth {
  fill: currentColor;
}
.harper-face .f-dots circle,
.harper-face .f-zzz text,
.harper-face .f-spark path,
.harper-face .f-sweat path,
.harper-face .f-waves path,
.harper-face .f-glint {
  transform-box: fill-box;
  transform-origin: center;
}
.harper-face .f-dots circle {
  animation: harper-face-bub 1.6s ease-in-out infinite;
}
.harper-face .f-dots circle:nth-child(2) {
  animation-delay: 0.18s;
}
.harper-face .f-dots circle:nth-child(3) {
  animation-delay: 0.36s;
}
.harper-face .f-zzz text {
  opacity: 0;
  animation: harper-face-zz 3s ease-in-out infinite;
}
.harper-face .f-zzz text:nth-child(2) {
  animation-delay: 1s;
}
.harper-face .f-zzz text:nth-child(3) {
  animation-delay: 2s;
}
.harper-face .f-spark path {
  animation: harper-face-spark 1.8s ease-in-out infinite;
}
.harper-face .f-spark path:nth-child(2) {
  animation-delay: 0.5s;
}
.harper-face .f-spark path:nth-child(3) {
  animation-delay: 1s;
}
.harper-face .f-sweat path {
  animation: harper-face-sweat 2.4s cubic-bezier(0.5, 0, 0.9, 0.6) infinite;
}
.harper-face .f-waves path {
  animation: harper-face-wave 1.1s ease-out infinite;
}
.harper-face .f-waves path:nth-child(2) {
  animation-delay: 0.25s;
}
.harper-face .f-glint {
  opacity: 0;
  animation: harper-face-glint 3.4s ease-in-out infinite;
}

@keyframes harper-face-bub {
  0%, 100% { opacity: 0.2; transform: translateY(1px) scale(0.75); }
  45% { opacity: 1; transform: translateY(-1px) scale(1); }
}
@keyframes harper-face-zz {
  0% { opacity: 0; transform: translate(-2px, 5px) rotate(-12deg) scale(0.6); }
  25% { opacity: 1; }
  100% { opacity: 0; transform: translate(4px, -7px) rotate(10deg) scale(1.1); }
}
@keyframes harper-face-spark {
  0%, 100% { opacity: 0.2; transform: scale(0.4) rotate(0deg); }
  40% { opacity: 1; transform: scale(1.15) rotate(45deg); }
  70% { opacity: 0.7; transform: scale(0.9) rotate(70deg); }
}
@keyframes harper-face-sweat {
  0% { opacity: 0; transform: translateY(-3px) scale(0.6); }
  20% { opacity: 1; transform: translateY(0) scale(1); }
  75% { opacity: 1; }
  100% { opacity: 0; transform: translateY(7px) scale(0.9); }
}
@keyframes harper-face-wave {
  0% { opacity: 0; transform: translateX(-2px) scale(0.8); }
  35% { opacity: 1; }
  100% { opacity: 0; transform: translateX(2px) scale(1.1); }
}
@keyframes harper-face-glint {
  0%, 70%, 100% { opacity: 0; }
  76% { opacity: 0.9; }
  84% { opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .harper-face * {
    animation: none !important;
  }
  .harper-face .f-zzz text {
    opacity: 1;
  }
}`;

export function ensureFaceStyles() {
  if (typeof document === "undefined" || document.getElementById("harper-face-styles")) return;
  const style = document.createElement("style");
  style.id = "harper-face-styles";
  style.textContent = FACE_CSS;
  document.head.appendChild(style);
}

/** [stiffness, damping]. Lower damping on props gives a small overshoot when they land. */
const SPRINGS = {
  hx: [170, 15], hy: [170, 14], hr: [140, 15], sx: [300, 12], sy: [300, 12], ex: [560, 40], ey: [560, 40], lid: [1500, 62],
  happy: [220, 22], bLy: [260, 22], bLr: [220, 20], bRy: [260, 22], bRr: [220, 20], open: [720, 34], curve: [240, 24],
  glasses: [210, 12], laptop: [190, 13], headset: [210, 14], lj: [1300, 26], dots: [140, 22], zzz: [120, 22], spark: [180, 16],
  sweat: [140, 22], waves: [200, 24],
} as const;
export type FaceChannel = keyof typeof SPRINGS;
type Spring = { x: number; v: number; t: number; k: number; c: number };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const f2 = (v: number) => Math.round(v * 100) / 100;

const pointer = { x: 0, y: 0, t: -1e9 };
let pointerListening = false;
export function listenToPointer() {
  if (pointerListening || typeof window === "undefined") return;
  pointerListening = true;
  window.addEventListener("pointermove", (event) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.t = performance.now();
  }, { passive: true });
}

type Parts = Record<"root" | "bL" | "bR" | "eyes" | "eL" | "eR" | "happy" | "gl" | "nose" | "mouth" | "lap" | "hs" | "waves" | "dots" | "zzz" | "spark" | "sweat", SVGElement>;

/** The face at one moment, handed to whatever draws it: the flat drawing below, or the ball (HarperOrb). */
export type FacePose = {
  now: number;
  /** Seconds since the last frame. */
  dt: number;
  reduced: boolean;
  state: HarperFaceState;
  /** Where a channel is now, on its spring. */
  at: (key: FaceChannel) => number;
  /** Where a channel is heading. */
  target: (key: FaceChannel) => number;
};

/** What Harper is doing turned into motion: picks each channel's target and moves it there on its spring. */
export class FaceRig {
  private p = {} as Record<FaceChannel, Spring>;
  private state: HarperFaceState = "idle";
  private since = performance.now();
  private next = { blink: 0, sacc: 0, syll: 0, key: 0, nod: 0, glance: 0, speak: 0 };
  private saccade = { x: 0, y: 0 };
  private talkOpen = 0;
  private emphasis = 0;
  private line = 0;
  private lineStart = performance.now();
  private glanceUntil = 0;
  private blinkRelease = 0;
  private speaking = true;
  private rect: DOMRect | null = null;
  private rectAt = 0;

  constructor(private box: Element, private paint: (pose: FacePose) => void, private reduced: boolean, private followCursor: boolean) {
    const now = performance.now();
    for (const key of Object.keys(SPRINGS) as FaceChannel[]) {
      const value = key === "sx" || key === "sy" || key === "curve" ? 1 : 0;
      this.p[key] = { x: value, v: 0, t: value, k: SPRINGS[key][0], c: SPRINGS[key][1] };
    }
    this.next = { blink: now + rnd(600, 2200), sacc: 0, syll: 0, key: 0, nod: now + 800, glance: now + 2500, speak: 0 };
  }

  set(state: HarperFaceState) {
    if (state === this.state) return;
    const now = performance.now();
    this.state = state;
    this.since = now;
    this.line = 0;
    this.lineStart = now;
    this.speaking = true;
    this.next.speak = now + rnd(1500, 2400);
    if (this.reduced) return;
    this.p.sy.v -= 2.4; // anticipation squash
    this.p.sx.v += 1.8;
    if (state !== "scheduled" && state !== "done") this.blinkNow(now);
    if (state === "done") { this.p.hy.v -= 60; this.p.sy.v += 3; } // little hop
  }

  blinkNow(now: number) {
    this.p.lid.t = 1;
    this.blinkRelease = now + 85;
  }

  private gaze(now: number) {
    if (this.followCursor && now - pointer.t < 2500) {
      if (now - this.rectAt > 400) { this.rect = this.box.getBoundingClientRect(); this.rectAt = now; }
      const r = this.rect!;
      const dx = (pointer.x - (r.left + r.width / 2)) / 380;
      const dy = (pointer.y - (r.top + r.height / 2)) / 380;
      const m = Math.hypot(dx, dy);
      const f = m > 1 ? 1 / m : 1;
      return { x: clamp(dx * f * 2.7, -2.7, 2.7), y: clamp(dy * f * 2.1, -2.1, 2.1) };
    }
    if (now > this.next.sacc) {
      this.next.sacc = now + rnd(650, 2600);
      this.saccade = Math.random() < 0.35 ? { x: 0, y: 0 } : { x: rnd(-2.3, 2.3), y: rnd(-1.4, 1.1) };
    }
    return this.saccade;
  }

  private talk(now: number, T: Record<FaceChannel, number>) {
    if (now > this.next.syll) {
      const pause = Math.random() < 0.12;
      this.next.syll = now + (pause ? rnd(170, 320) : rnd(70, 150));
      this.talkOpen = pause ? 0 : rnd(0.2, 1) * (Math.random() < 0.3 ? 1 : 0.72);
      if (this.talkOpen > 0.82) this.emphasis = now + 200;
    }
    T.open = this.talkOpen;
    if (now < this.emphasis) { T.bLy -= 0.9; T.bRy -= 0.9; }
  }

  tick(now: number, dt: number) {
    const p = this.p;
    const elapsed = (now - this.since) / 1000;
    const T: Record<FaceChannel, number> = {
      hx: 0, hy: 0, hr: 0, sx: 1, sy: 1, ex: 0, ey: 0, lid: p.lid.t, happy: 0, bLy: 0, bLr: 0, bRy: 0, bRr: 0, open: 0, curve: 1,
      glasses: 0, laptop: 0, headset: 0, lj: 0, dots: 0, zzz: 0, spark: 0, sweat: 0, waves: 0,
    };
    let lidLock: number | null = null;
    let g: { x: number; y: number };
    switch (this.state) {
      case "idle":
        g = this.gaze(now); T.ex = g.x; T.ey = g.y; T.hr = g.x * 0.9; T.hx = g.x * 0.25;
        break;
      case "listening":
        g = this.gaze(now); T.ex = g.x * 0.35; T.ey = 2.2 + g.y * 0.2; T.hr = 3; T.curve = 1.12; T.bLy = T.bRy = -0.4;
        if (now > this.next.nod) { this.next.nod = now + rnd(1400, 2500); if (!this.reduced) p.hy.v += 15; }
        break;
      case "thinking":
        T.ex = 2.3 + Math.sin(now / 900) * 0.5; T.ey = -2.5 + Math.sin(now / 1300) * 0.35; T.bRy = -2; T.bRr = -7; T.bLy = -0.5;
        T.hr = -5 + Math.sin(now / 1100); T.hx = -0.6; T.curve = 0.3; T.dots = 1;
        break;
      case "talking":
        g = this.gaze(now); T.ex = g.x * 0.5; T.ey = g.y * 0.4; this.talk(now, T); T.curve = 0.85;
        T.hy = -T.open * 0.7; T.hr = g.x * 0.5 + Math.sin(now / 700) * 1.3;
        break;
      case "reading": {
        const lineMs = 1250;
        if (now - this.lineStart >= lineMs) { this.lineStart = now; this.line = (this.line + 1) % 3; if (Math.random() < 0.35) this.blinkNow(now); }
        T.glasses = 1; T.ex = -2.3 + 4.6 * clamp((now - this.lineStart) / lineMs, 0, 1); T.ey = 0.2 + this.line * 0.8;
        T.bLy = T.bRy = -0.9; T.hy = 0.6; T.hr = -1.5; T.curve = 0.55;
        break;
      }
      case "browsing": {
        if (now > this.next.glance) { this.next.glance = now + rnd(3200, 6000); this.glanceUntil = now + 800; }
        const up = now < this.glanceUntil;
        T.laptop = 1; T.ex = up ? 0 : Math.sin(now / 600) * 1.3; T.ey = up ? -0.3 : 3.1; T.hy = -2.6; T.curve = 0.7;
        T.hr = up ? 0 : Math.sin(now / 1700) * 1.6;
        if (!up && now > this.next.key && !this.reduced) { this.next.key = now + rnd(55, 150); p.lj.v += rnd(4, 14); if (Math.random() < 0.15) p.hy.v += 5; }
        break;
      }
      case "calling":
        if (now > this.next.speak) { this.speaking = !this.speaking; this.next.speak = now + (this.speaking ? rnd(1500, 2600) : rnd(1100, 1900)); }
        g = this.gaze(now); T.headset = 1; T.hr = 4; T.ex = g.x * 0.4; T.ey = g.y * 0.4;
        if (this.speaking) { this.talk(now, T); T.waves = 1; T.hy = -T.open * 0.6; T.curve = 0.85; }
        else if (now > this.next.nod) { this.next.nod = now + rnd(900, 1500); if (!this.reduced) p.hy.v += 12; }
        break;
      case "scheduled":
        lidLock = 1; T.hr = 7; T.hy = 1.6 + Math.sin((now / 5000) * Math.PI * 2) * 0.9; T.zzz = 1; T.curve = 0.55; T.bLy = T.bRy = 0.7; T.ey = 0.8;
        break;
      case "done":
        lidLock = 0; T.happy = 1; T.curve = 1.45; T.open = 0.22; T.spark = 1; T.bLy = T.bRy = -1;
        T.hr = Math.sin(now / 240) * 2.4 * Math.exp(-elapsed * 0.7) + Math.sin(now / 900);
        break;
      case "stuck":
        T.bLr = -13; T.bLy = 0.7; T.bRr = 13; T.bRy = 0.7; T.curve = -0.4; T.ey = 1.3; T.ex = -0.8; T.sweat = 1; T.hr = -2;
        T.hx = Math.sin(elapsed * 24) * 1.9 * Math.exp(-elapsed * 3.2);
        break;
    }
    if (lidLock !== null) { T.lid = lidLock; this.blinkRelease = 0; }
    else {
      if (!this.reduced && now > this.next.blink) { this.blinkNow(now); this.next.blink = now + (Math.random() < 0.18 ? rnd(150, 230) : rnd(2200, 5600)); }
      if (this.blinkRelease && now > this.blinkRelease) { p.lid.t = 0; this.blinkRelease = 0; }
      T.lid = this.reduced ? 0 : p.lid.t;
    }
    for (const key of Object.keys(T) as FaceChannel[]) p[key].t = T[key];
    const steps = dt > 1 / 90 ? 2 : 1;
    const h = dt / steps;
    for (const key of Object.keys(p) as FaceChannel[]) {
      const spring = p[key];
      if (this.reduced) { spring.x = spring.t; spring.v = 0; continue; }
      for (let i = 0; i < steps; i++) { spring.v += (spring.k * (spring.t - spring.x) - spring.c * spring.v) * h; spring.x += spring.v * h; }
    }
    this.paint({ now, dt, reduced: this.reduced, state: this.state, at: (key) => p[key].x, target: (key) => p[key].t });
  }
}

/** Runs a rig every frame while its element is on screen; returns what stops it. */
export function runFaceRig(element: Element, rig: FaceRig) {
  let last = performance.now();
  let frame = 0;
  const loop = (now: number) => {
    rig.tick(now, Math.min(0.05, (now - last) / 1000));
    last = now;
    frame = requestAnimationFrame(loop);
  };
  // Only a face on screen moves: a chat can hold many cards with a face each, scrolled far away.
  const start = () => {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(loop);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const visibility = typeof IntersectionObserver === "undefined" ? null
    : new IntersectionObserver(([entry]) => (entry?.isIntersecting ? start() : stop()));
  if (visibility) visibility.observe(element);
  else start();
  return () => {
    visibility?.disconnect();
    stop();
  };
}

/** Draws a pose as the flat face, by moving the parts of the drawing above. */
function flatPainter(e: Parts) {
  // A face at rest only breathes: most parts keep their values frame after frame, and writing an attribute again,
  // even unchanged, makes the browser restyle that part. Each value is written only when it changes.
  const written = new WeakMap<Element, Record<string, string>>();
  const set = (element: Element, name: string, value: string) => {
    let values = written.get(element);
    if (!values) written.set(element, (values = {}));
    if (values[name] === value) return;
    values[name] = value;
    element.setAttribute(name, value);
  };
  return ({ now, reduced, at: P }: FacePose) => {
    const breath = reduced ? 0 : Math.sin((now / 3600) * Math.PI * 2) * 0.3;
    const ex = P("ex"), ey = P("ey"), lid = clamp(P("lid"), 0, 1), happy = clamp(P("happy"), 0, 1);
    set(e.root, "transform", `translate(${f2(P("hx"))} ${f2(P("hy") + breath)}) rotate(${f2(P("hr"))} 23 26) translate(23 26) scale(${f2(P("sx"))} ${f2(P("sy"))}) translate(-23 -26)`);
    const ry = String(f2(Math.max(0.45, 4.5 * (1 - lid))));
    const cy = String(f2(12.67 + lid * 1.3));
    set(e.eL, "ry", ry); set(e.eR, "ry", ry); set(e.eL, "cy", cy); set(e.eR, "cy", cy);
    set(e.eyes, "transform", `translate(${f2(ex)} ${f2(ey)})`);
    set(e.eyes, "opacity", String(f2(1 - happy)));
    set(e.happy, "opacity", String(f2(happy)));
    set(e.happy, "transform", `translate(${f2(ex * 0.8)} ${f2(ey * 0.6 - (1 - happy) * 1.5)})`);
    set(e.bL, "transform", `translate(${f2(ex * 0.55)} ${f2(ey * 0.3 + P("bLy"))}) rotate(${f2(P("bLr"))} 10 3.5)`);
    set(e.bR, "transform", `translate(${f2(ex * 0.55)} ${f2(ey * 0.3 + P("bRy"))}) rotate(${f2(P("bRr"))} 36 3.5)`);
    set(e.nose, "transform", `translate(${f2(ex * 0.45)} ${f2(ey * 0.25)})`);
    const curve = P("curve"), open = clamp(P("open"), 0, 1.2), center = 40.6 + 6.4 * curve;
    set(e.mouth, "d", `M16.4 42.4 Q27.5 ${f2(center - open * 4.6)} 36.1 38.8 Q27.5 ${f2(center + open * 5.6)} 16.4 42.4Z`);
    set(e.mouth, "transform", `translate(${f2(ex * 0.4)} ${f2(ey * 0.2)})`);
    const glasses = P("glasses"), laptop = P("laptop"), headset = P("headset");
    set(e.gl, "transform", `translate(${f2(ex * 0.75)} ${f2(ey * 0.4 - (1 - glasses) * 9)})`);
    set(e.gl, "opacity", String(f2(clamp(glasses * 1.3, 0, 1))));
    set(e.lap, "transform", `translate(0 ${f2((1 - laptop) * 26 + P("lj"))})`);
    set(e.lap, "opacity", String(f2(clamp(laptop * 1.6, 0, 1))));
    set(e.hs, "transform", `translate(${f2(ex * 0.25)} ${f2(-(1 - headset) * 10)})`);
    set(e.hs, "opacity", String(f2(clamp(headset * 1.5, 0, 1))));
    for (const key of ["dots", "zzz", "spark", "sweat", "waves"] as const) set(e[key], "opacity", String(f2(clamp(P(key), 0, 1))));
  };
}

type HarperFaceProps = {
  state: HarperFaceState;
  /** Rendered width in px; the face keeps its own proportions. */
  size?: number;
  /** Eyes follow the pointer. Off by default: at bubble size it reads as jitter. */
  followCursor?: boolean;
  /** Small sizes draw thicker lines so the face stays legible. */
  compact?: boolean;
  className?: string;
  label?: string;
  /** Line color; defaults to the face's ink. A selected (dark) tab passes white. */
  color?: string;
};

export function HarperFace({ state, size = 48, followCursor = false, compact, className, label, color }: HarperFaceProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const rigRef = useRef<FaceRig | null>(null);
  /** The state a rig built later (followCursor changed) starts in. */
  const stateRef = useRef(state);
  const small = compact ?? size < 40;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    ensureFaceStyles();
    // The parts are drawn here, not through dangerouslySetInnerHTML: React re-applied that markup on some re-renders
    // and the rig kept moving the detached parts. React renders no children into this svg, so it never touches them.
    svg.innerHTML = FACE;
    const q = (selector: string) => svg.querySelector(selector) as SVGElement;
    const parts: Parts = {
      root: q(".f-root"), bL: q(".f-browL"), bR: q(".f-browR"), eyes: q(".f-eyes"), eL: q(".f-eyeL"), eR: q(".f-eyeR"),
      happy: q(".f-happy"), gl: q(".f-glasses"), nose: q(".f-nose"), mouth: q(".f-mouth"), lap: q(".f-laptop"),
      hs: q(".f-headset"), waves: q(".f-waves"), dots: q(".f-dots"), zzz: q(".f-zzz"), spark: q(".f-spark"), sweat: q(".f-sweat"),
    };
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (followCursor) listenToPointer();
    const rig = new FaceRig(svg, flatPainter(parts), reduced, followCursor);
    rig.set(stateRef.current);
    rigRef.current = rig;
    const stop = runFaceRig(svg, rig);
    return () => {
      stop();
      rigRef.current = null;
    };
  }, [followCursor]);

  useEffect(() => {
    stateRef.current = state;
    rigRef.current?.set(state);
  }, [state]);

  return (
    <svg
      ref={svgRef}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("harper-face", small && "harper-face-small", className)}
      style={{ width: size, height: size * (66 / 64), ...(color ? { color } : {}) }}
      viewBox="-9 -12 64 66"
    />
  );
}
