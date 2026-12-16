"use client";

import { useEffect, useRef, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import {
  BALL_RADIUS as R,
  arc,
  cubic,
  ellipse,
  lifted,
  onBall,
  outline,
  paintedLine,
  paintedShape,
  quadratic,
  rotate,
  rotation,
  screen,
  wire,
  type Point,
  type Vec,
} from "./ballGeometry";
import {
  FaceRig,
  ensureFaceStyles,
  listenToPointer,
  runFaceRig,
  type FacePose,
  type HarperFaceState,
} from "./HarperFace";

/**
 * Harper's face on a ball instead of a flat circle. The features are the same flat pen drawing, laid on the ball's
 * surface, so when Harper looks somewhere the whole ball turns a little and the drawing goes round with it. It
 * moves on the same rig as HarperFace (all ten states); only the drawing differs. The light stays still while the
 * ball turns under it.
 */

const TURN = Math.PI * 2;
const rad = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const n2 = (v: number) => Math.round(v * 100) / 100;

const BROW_L: Point[] = [...cubic([19, 6], [19, 6], [16.83, 1], [10, 1], 8), ...cubic([10, 1], [3.44, 1], [1, 6], [1, 6], 8).slice(1)];
const BROW_R: Point[] = [...cubic([45, 6], [45, 6], [42.83, 1], [36, 1], 8), ...cubic([36, 1], [29.44, 1], [27, 6], [27, 6], 8).slice(1)];
// The corner at the bottom is rounded just enough for the line to bend round it.
const NOSE: Point[] = [
  ...quadratic([21.5, 10], [17.6, 18.7], [13.7, 27.4], 6),
  ...quadratic([13.7, 27.4], [13, 29], [14.7, 29], 5).slice(1),
  ...quadratic([14.7, 29], [20.3, 29], [26, 29], 4).slice(1),
];
const HAPPY_L = quadratic([6.4, 14.2], [10, 8.6], [13.6, 14.2], 10);
const HAPPY_R = quadratic([32.4, 14.2], [36, 8.6], [39.6, 14.2], 10);
const LENS_L = ellipse([10, 12.7], 7.6, 7.6, 28);
const LENS_R = ellipse([36, 12.7], 7.6, 7.6, 28);
const BRIDGE = quadratic([17.6, 11.4], [23, 8.4], [28.4, 11.4], 8);
/** Where the ears would be. */
const EAR_L: Vec = [-1, 0.02, -0.12];
const EAR_R: Vec = [1, 0.02, -0.12];

const shift = (points: Point[], dx: number, dy: number): Point[] => points.map(([x, y]) => [x + dx, y + dy]);
function tilt(points: Point[], degrees: number, [cx, cy]: Point): Point[] {
  const [s, c] = [Math.sin(rad(degrees)), Math.cos(rad(degrees))];
  return points.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
}

/** Headset cushions: a short drum on each ear. */
const CUSHIONS = [-1, 1].map((side) =>
  [0.98, 1.17].flatMap((x) =>
    Array.from({ length: 16 }, (_, i): Vec => {
      const a = (i / 16) * TURN;
      const r = x > 1 ? 0.15 : 0.18;
      return [side * x, 0.04 + Math.sin(a) * r, -0.04 + Math.cos(a) * r];
    })
  )
);
const BAND: Vec[] = Array.from({ length: 33 }, (_, i) => {
  const a = rad(-88 + (176 * i) / 32);
  return [Math.sin(a) * 1.08, -Math.cos(a) * 1.08, -0.04];
});
const BOOM = arc([-1, 0.16, 0.06], onBall([7, 44]), 1.1);

/** Things in the air around the head. They are not on the ball, so they do not turn with it. */
const AIR = (big: number) => `
<g class="b-dots" opacity="0" fill="currentColor"><circle cx="35" cy="-36" r="${1.6 * big}"/><circle cx="41.5" cy="-42" r="${2.2 * big}"/><circle cx="49.5" cy="-49" r="${2.9 * big}"/></g>
<g class="b-zzz" opacity="0" fill="currentColor" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-weight="700"><text x="33" y="-33" font-size="${9 * big}">z</text><text x="41" y="-41" font-size="${7.5 * big}">z</text><text x="48" y="-48" font-size="${6 * big}">z</text></g>
<g class="b-spark" opacity="0" fill="currentColor"><path d="M42 -46 l1.7 4.4 4.4 1.7 -4.4 1.7 -1.7 4.4 -1.7 -4.4 -4.4 -1.7 4.4 -1.7z"/><path d="M-43 -38 l1.3 3.2 3.2 1.3 -3.2 1.3 -1.3 3.2 -1.3 -3.2 -3.2 -1.3 3.2 -1.3z"/><path d="M53 -22 l1 2.6 2.6 1 -2.6 1 -1 2.6 -1 -2.6 -2.6 -1 2.6 -1z"/></g>`;

const drawing = (id: string, small: boolean) => `
<defs>
  <radialGradient id="${id}-body" cx="0.36" cy="0.28" r="0.82">
    <stop offset="0" stop-color="#ffffff"/><stop offset="0.42" stop-color="#fcfcfd"/><stop offset="0.7" stop-color="#f1f2f4"/><stop offset="0.9" stop-color="#e2e4e8"/><stop offset="1" stop-color="#d8dade"/>
  </radialGradient>
  <radialGradient id="${id}-edge" cx="0.46" cy="0.42" r="0.6">
    <stop offset="0.66" stop-color="#2c3040" stop-opacity="0"/><stop offset="0.86" stop-color="#2c3040" stop-opacity="0.035"/><stop offset="1" stop-color="#2c3040" stop-opacity="0.13"/>
  </radialGradient>
  <radialGradient id="${id}-bounce" cx="0.5" cy="0.4" r="0.62">
    <stop offset="0.86" stop-color="#ffffff" stop-opacity="0"/><stop offset="1" stop-color="#ffffff" stop-opacity="0.5"/>
  </radialGradient>
  <radialGradient id="${id}-gloss">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.62"/><stop offset="0.5" stop-color="#ffffff" stop-opacity="0.26"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
  </radialGradient>
</defs>
<g class="b-ball">
  <g class="b-behind"><path class="st b-glasses-back"/><g class="b-headset-back"><path class="st b-band-back"/><path class="fl b-cushion-back"/></g></g>
  <circle r="${R}" fill="url(#${id}-body)"/>
  <path class="b-ink" fill="currentColor"/>
  <path class="b-eyes" fill="currentColor"/>
  <path class="b-happy" fill="currentColor" opacity="0"/>
  <circle r="${R}" fill="url(#${id}-edge)"/>
  <circle r="${R}" fill="url(#${id}-bounce)"/>
  <ellipse cx="-17" cy="-25" rx="17" ry="11" transform="rotate(-34 -17 -25)" fill="url(#${id}-gloss)"/>
  <path class="st b-glasses"/>
  <g class="b-headset"><path class="st b-band"/><path class="fl b-cushion"/><circle class="fl b-mic" r="2.6"/></g>
  <g class="b-waves" opacity="0"><g class="f-waves"><path class="st" d="M0 -3 q2.6 3 0 6"/><path class="st" d="M4 -5.4 q4.2 5.4 0 10.8"/></g></g>
  <g class="b-sweat" opacity="0"><g class="f-sweat"><path d="M0 0 q-4 5.8 0 8.3 q4 -2.5 0 -8.3z" fill="#8fbbe9"/></g></g>
</g>
<g class="b-laptop" opacity="0">
  <path d="M-27 0 h54 a4 4 0 0 1 4 4 v18 h-62 v-18 a4 4 0 0 1 4 -4z" fill="#e9ebef" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
  <circle cy="11.5" r="2.8" fill="currentColor" opacity=".35"/>
  <path d="M-36 24 H36" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
</g>${AIR(small ? 1.3 : 1.1)}`;

type Spring = { x: number; v: number };
function settle(spring: Spring, target: number, stiffness: number, damping: number, dt: number) {
  for (let i = 0; i < 2; i++) {
    spring.v += (stiffness * (target - spring.x) - damping * spring.v) * (dt / 2);
    spring.x += spring.v * (dt / 2);
  }
}

/** Where the ball faces, and the drawing of it. */
class Ball {
  /** The head follows where the eyes look, a moment behind them. */
  private yaw: Spring = { x: 0, v: 0 };
  private pitch: Spring = { x: 0, v: 0 };
  /** Turning on top of that: whole turns, and being turned by hand. */
  private turn: Spring = { x: 0, v: 0 };
  private tip: Spring = { x: 0, v: 0 };
  private turnTo = 0;
  private tipTo = 0;
  private held: { x: number; y: number; at: number } | null = null;
  private around = { yaw: 0, until: 0, next: performance.now() + 5000 };
  private state: HarperFaceState = "idle";
  private part: (name: string) => SVGElement;
  private pen: number;

  constructor(svg: SVGSVGElement, small: boolean) {
    const found = new Map<string, SVGElement>();
    this.part = (name) => {
      let element = found.get(name);
      if (!element) {
        element = svg.querySelector(`.b-${name}`) as SVGElement;
        found.set(name, element);
      }
      return element;
    };
    this.pen = small ? 3 : 2.1;
  }

  /** Once around, ending where it was. */
  spin() {
    if (this.held) return;
    this.turnTo += TURN;
    this.turn.v -= 2.2; // winds up a little the other way first
  }

  grab(x: number, y: number) {
    this.held = { x, y, at: performance.now() };
    this.turn.v = 0;
    this.tip.v = 0;
  }
  drag(x: number, y: number, pxRadius: number) {
    if (!this.held) return;
    const now = performance.now();
    const seconds = Math.max(0.004, (now - this.held.at) / 1000);
    const [dx, dy] = [(x - this.held.x) / pxRadius, (y - this.held.y) / pxRadius];
    this.turn.x += dx;
    this.tip.x += dy;
    this.turn.v += (dx / seconds - this.turn.v) * 0.4;
    this.tip.v += (dy / seconds - this.tip.v) * 0.4;
    this.held = { x, y, at: now };
  }
  /** Let go: it carries on the way it was thrown and comes back to the front. */
  release() {
    if (!this.held) return;
    if (performance.now() - this.held.at > 80) this.turn.v = this.tip.v = 0;
    this.held = null;
    this.turn.v = clamp(this.turn.v, -22, 22);
    this.tip.v = clamp(this.tip.v, -12, 12);
    this.turnTo = Math.round((this.turn.x + this.turn.v * 0.28) / TURN) * TURN;
    this.tipTo = Math.round(this.tip.x / TURN) * TURN;
  }

  private face(pose: FacePose) {
    const { at: P, target: T, now, dt, reduced, state } = pose;
    if (state !== this.state) {
      this.state = state;
      this.around = { yaw: 0, until: 0, next: now + 4000 + Math.random() * 5000 };
      if (state === "done" && !reduced) this.spin();
    }
    // With nothing to do, Harper now and then looks off to one side.
    if (state === "idle" && !reduced && now > this.around.next)
      this.around = {
        yaw: (Math.random() < 0.5 ? -1 : 1) * (0.32 + Math.random() * 0.22),
        until: now + 900 + Math.random() * 700,
        next: now + 9000 + Math.random() * 9000,
      };
    const around = now < this.around.until ? this.around.yaw : 0;
    // Following lines of text is the eyes' work; the head hardly moves.
    const reach = state === "reading" ? 0.3 : 1;
    const yaw = T("ex") * 0.1 * reach + around;
    const pitch = T("ey") * 0.08 * reach;
    if (reduced) {
      this.yaw = { x: yaw, v: 0 };
      this.pitch = { x: pitch, v: 0 };
    } else {
      settle(this.yaw, yaw, 85, 14.5, dt);
      settle(this.pitch, pitch, 85, 14.5, dt);
    }
    if (!this.held) {
      if (reduced) {
        this.turn = { x: this.turnTo, v: 0 };
        this.tip = { x: this.tipTo, v: 0 };
      } else {
        settle(this.turn, this.turnTo, 18, 7.2, dt);
        settle(this.tip, this.tipTo, 46, 10.5, dt);
      }
      // A whole turn later it faces the same way, so count from the front again.
      if (Math.abs(this.turn.x - this.turnTo) < 1e-3 && Math.abs(this.turn.v) < 1e-3) {
        this.turn = { x: 0, v: 0 };
        this.turnTo = 0;
      }
      if (Math.abs(this.tip.x - this.tipTo) < 1e-3 && Math.abs(this.tip.v) < 1e-3) {
        this.tip = { x: 0, v: 0 };
        this.tipTo = 0;
      }
    }
    // What lifts and drops the flat face nods the ball, and what shakes it side to side turns it. The laptop raises
    // the flat face to make room; the ball needs none.
    const nod = (P("hy") + 2.6 * P("laptop")) * 0.075;
    return rotation(this.yaw.x + P("hx") * 0.09 + this.turn.x, this.pitch.x + nod + this.tip.x, rad(P("hr")));
  }

  paint = (pose: FacePose) => {
    const { at: P, now, reduced } = pose;
    const m = this.face(pose);
    const laid = (points: Point[]) => points.map((p) => rotate(m, onBall(p)));
    const turned = (points: Vec[]) => points.map((p) => rotate(m, p));
    const set = (name: string, attribute: string, value: string | number) => this.part(name).setAttribute(attribute, String(value));
    const pen = this.pen;

    const breath = reduced ? 0 : Math.sin((now / 3600) * TURN) * 0.3;
    const hop = (P("hy") + 2.6 * P("laptop")) * 0.8 + breath;
    set("ball", "transform", `translate(0 ${n2(hop)}) scale(${n2(1 + (P("sx") - 1) * 0.35)} ${n2(1 + (P("sy") - 1) * 0.35)})`);

    // The ball's turn carries the features; on top of it the eyes lead and the rest drifts after them.
    const ex = P("ex") * 0.6;
    const ey = P("ey") * 0.55;
    const lid = clamp(P("lid"), 0, 1);
    const happy = clamp(P("happy"), 0, 1);
    const curve = P("curve");
    const open = clamp(P("open"), 0, 1.2);
    const middle = 40.6 + 6.4 * curve;
    const lip = pen / 2;
    const ends: [Point, Point] = [[16.4, 42.4], [36.1, 38.8]];
    const mouth = open < 0.04
      ? paintedLine(laid(quadratic(ends[0], [27.5, middle], ends[1], 14)), pen)
      : paintedShape(laid([
          ...quadratic([ends[0][0] - lip, ends[0][1]], [27.5, middle - open * 4.6 - lip * 2], [ends[1][0] + lip, ends[1][1]], 14),
          ...quadratic([ends[1][0] + lip, ends[1][1]], [27.5, middle + open * 5.6 + lip * 2], [ends[0][0] - lip, ends[0][1]], 14),
        ]));
    set("ink", "d", [
      paintedLine(laid(tilt(shift(BROW_L, ex * 0.4, ey * 0.2 + P("bLy")), P("bLr"), [10, 3.5])), pen),
      paintedLine(laid(tilt(shift(BROW_R, ex * 0.4, ey * 0.2 + P("bRy")), P("bRr"), [36, 3.5])), pen),
      paintedLine(laid(shift(NOSE, ex * 0.2, ey * 0.1)), pen),
      mouth,
    ].join(""));
    // A shut eye is a short line, about as heavy as the other lines.
    const ry = Math.max(pen * 0.4, 4.5 * (1 - lid));
    const rx = 3 + lid * 0.7;
    const eyeY = 12.67 + lid * 1.3 + ey;
    set("eyes", "d", paintedShape(laid(ellipse([10 + ex, eyeY], rx, ry))) + paintedShape(laid(ellipse([36 + ex, eyeY], rx, ry))));
    set("eyes", "opacity", n2(1 - happy));
    set("happy", "opacity", n2(happy));
    if (happy > 0.01) {
      const rise = ey * 0.6 - (1 - happy) * 1.5;
      set("happy", "d", paintedLine(laid(shift(HAPPY_L, ex, rise)), pen) + paintedLine(laid(shift(HAPPY_R, ex, rise)), pen));
    }

    const glasses = P("glasses");
    set("glasses", "opacity", n2(clamp(glasses * 1.3, 0, 1)));
    set("glasses-back", "opacity", n2(clamp(glasses * 1.3, 0, 1)));
    if (glasses > 0.01) {
      const drop = -(1 - glasses) * 9;
      const frame = (points: Point[]) => turned(lifted(shift(points, 0, drop).map(onBall), 1.06));
      const [left, right] = [LENS_L, LENS_R].map((lens) => frame([...lens, lens[0]]));
      const wires = [
        left,
        right,
        frame(BRIDGE),
        turned(arc(onBall([2.5, 11.4 + drop]), EAR_L, 1.06, 1)),
        turned(arc(onBall([43.5, 11.4 + drop]), EAR_R, 1.06, 1)),
      ].map(wire);
      set("glasses", "d", wires.map((w) => w.front).join(""));
      set("glasses-back", "d", wires.map((w) => w.back).join(""));
    }

    const headset = P("headset");
    set("headset", "opacity", n2(clamp(headset * 1.5, 0, 1)));
    set("headset-back", "opacity", n2(clamp(headset * 1.5, 0, 1)));
    if (headset > 0.01) {
      const lift = -(1 - headset) * 0.25;
      const worn = (points: Vec[]) => turned(points.map(([x, y, z]): Vec => [x, y + lift, z]));
      const [band, boom] = [wire(worn(BAND)), wire(worn(BOOM))];
      set("band", "d", band.front + boom.front);
      set("band-back", "d", band.back + boom.back);
      const drums = CUSHIONS.map((drum) => {
        const points = worn(drum);
        return { near: points.reduce((sum, p) => sum + p[2], 0) / points.length > -0.12, d: outline(points) };
      });
      set("cushion", "d", drums.filter((drum) => drum.near).map((drum) => drum.d).join(""));
      set("cushion-back", "d", drums.filter((drum) => !drum.near).map((drum) => drum.d).join(""));
      const tip = worn([BOOM[BOOM.length - 1]])[0];
      const [cx, cy] = screen(tip);
      set("mic", "cx", cx);
      set("mic", "cy", cy);
      set("mic", "opacity", tip[2] > 0 ? 1 : 0);
    }

    /** A flat mark that goes where its point on the ball goes, and is gone with it round the back. */
    const pinned = (name: string, channel: "waves" | "sweat", point: Point, scale: number) => {
      const spot = rotate(m, onBall(point));
      const [x, y] = screen(spot);
      set(name, "transform", `translate(${x} ${y}) scale(${scale})`);
      set(name, "opacity", n2(clamp(P(channel), 0, 1) * clamp(spot[2] * 4, 0, 1)));
    };
    pinned("waves", "waves", [44, 40], 1);
    pinned("sweat", "sweat", [50, -1], 1);

    const laptop = P("laptop");
    set("laptop", "transform", `translate(0 ${n2(20 + (1 - laptop) * 30 + P("lj"))})`);
    set("laptop", "opacity", n2(clamp(laptop * 1.6, 0, 1)));
    for (const key of ["dots", "zzz", "spark"] as const) set(key, "opacity", n2(clamp(P(key), 0, 1)));
  };
}

let drawn = 0;

type HarperBallProps = {
  state: HarperFaceState;
  /** The ball's diameter in px. */
  size?: number;
  /** Harper turns toward the pointer. */
  followCursor?: boolean;
  /** Drag to turn the ball, press to send it once around. */
  grabbable?: boolean;
  /** Each time this number goes up, the ball goes once around. */
  turns?: number;
  className?: string;
  label?: string;
};

export function HarperBall({ state, size = 52, followCursor = false, grabbable = false, turns = 0, className, label }: HarperBallProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const ballRef = useRef<Ball | null>(null);
  const rigRef = useRef<FaceRig | null>(null);
  const reducedRef = useRef(false);
  const stateRef = useRef(state);
  const turnsRef = useRef(turns);
  const pressRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const small = size < 72;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    ensureFaceStyles();
    // Drawn here, not by React, for the reason HarperFace gives. The class names f-… bring the props' own motion.
    svg.innerHTML = drawing(`harper-ball-${(drawn += 1)}`, small);
    for (const name of ["dots", "zzz", "spark"]) svg.querySelector(`.b-${name}`)?.classList.add(`f-${name}`);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (followCursor) listenToPointer();
    const ball = new Ball(svg, small);
    const rig = new FaceRig(svg, ball.paint, reduced, followCursor);
    rig.set(stateRef.current);
    ballRef.current = ball;
    rigRef.current = rig;
    reducedRef.current = reduced;
    const stop = runFaceRig(svg, rig);
    return () => {
      stop();
      ballRef.current = null;
      rigRef.current = null;
    };
  }, [followCursor, small]);

  useEffect(() => {
    stateRef.current = state;
    rigRef.current?.set(state);
  }, [state]);

  const spin = () => {
    if (reducedRef.current) return;
    rigRef.current?.blinkNow(performance.now());
    ballRef.current?.spin();
  };

  useEffect(() => {
    if (turns > turnsRef.current) spin();
    turnsRef.current = turns;
  }, [turns]);

  const hand = grabbable
    ? {
        onPointerDown: (event: PointerEvent<SVGSVGElement>) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pressRef.current = { x: event.clientX, y: event.clientY, moved: false };
          ballRef.current?.grab(event.clientX, event.clientY);
        },
        onPointerMove: (event: PointerEvent<SVGSVGElement>) => {
          const press = pressRef.current;
          if (!press) return;
          if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) press.moved = true;
          ballRef.current?.drag(event.clientX, event.clientY, size / 2);
        },
        onPointerUp: () => {
          const press = pressRef.current;
          pressRef.current = null;
          ballRef.current?.release();
          if (press && !press.moved) spin();
        },
        onPointerCancel: () => {
          pressRef.current = null;
          ballRef.current?.release();
        },
      }
    : {};

  return (
    <svg
      ref={svgRef}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        "harper-face",
        small && "harper-face-small",
        grabbable && "cursor-grab touch-none select-none active:cursor-grabbing",
        className
      )}
      width={size}
      height={size}
      viewBox={`${-R} ${-R} ${R * 2} ${R * 2}`}
      {...hand}
    />
  );
}
