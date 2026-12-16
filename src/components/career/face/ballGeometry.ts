/**
 * Harper's face is drawn flat, on a 46 x 46 sheet. These helpers lay that sheet on a ball, turn the ball and give
 * back what is seen of it from the front, as SVG path data. The ball sits at the origin with its front at +z;
 * x runs right and y runs down, as on screen.
 */
export type Vec = [number, number, number];
export type Point = [number, number];
type Matrix = [Vec, Vec, Vec];

/** The ball's radius in the face's own units: the face covers the middle half of the ball, as it does on its tile. */
export const BALL_RADIUS = 46;
/** The point of the sheet that touches the front of the ball. */
const SHEET_CENTER: Point = [23, 22];

/** A point of the sheet on the ball. Seen straight from the front it stays exactly where the flat drawing has it. */
export function onBall([x, y]: Point): Vec {
  const u = (x - SHEET_CENTER[0]) / BALL_RADIUS;
  const v = (y - SHEET_CENTER[1]) / BALL_RADIUS;
  return [u, v, Math.sqrt(Math.max(0, 1 - u * u - v * v))];
}

/** Angles in radians. Positive yaw looks right, positive pitch looks down, positive roll leans right. */
export function rotation(yaw: number, pitch: number, roll: number): Matrix {
  const [sy, cy] = [Math.sin(yaw), Math.cos(yaw)];
  const [sp, cp] = [Math.sin(pitch), Math.cos(pitch)];
  const [sr, cr] = [Math.sin(roll), Math.cos(roll)];
  // Turn first, then nod, then lean: the order a head on a neck does it, so a nod while turned stays a nod.
  return [
    [cr * cy + sr * sp * sy, -sr * cp, cr * sy - sr * sp * cy],
    [sr * cy - cr * sp * sy, cr * cp, sr * sy + cr * sp * cy],
    [-cp * sy, -sp, cp * cy],
  ];
}

export const rotate = (m: Matrix, [x, y, z]: Vec): Vec => [
  m[0][0] * x + m[0][1] * y + m[0][2] * z,
  m[1][0] * x + m[1][1] * y + m[1][2] * z,
  m[2][0] * x + m[2][1] * y + m[2][2] * z,
];

const mix = (a: Vec, b: Vec, t: number): Vec => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const unit = (v: Vec): Vec => {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

const n2 = (value: number) => Math.round(value * 100) / 100;
const at = (p: Vec) => `${n2(p[0] * BALL_RADIUS)} ${n2(p[1] * BALL_RADIUS)}`;

/** A cubic curve as points. */
export function cubic(a: Point, b: Point, c: Point, d: Point, steps = 10): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const s = 1 - t;
    const [p, q, r, w] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
    return [p * a[0] + q * b[0] + r * c[0] + w * d[0], p * a[1] + q * b[1] + r * c[1] + w * d[1]];
  });
}
/** A quadratic curve as points. */
export function quadratic(a: Point, b: Point, c: Point, steps = 12): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const s = 1 - t;
    return [s * s * a[0] + 2 * s * t * b[0] + t * t * c[0], s * s * a[1] + 2 * s * t * b[1] + t * t * c[1]];
  });
}
export function ellipse([cx, cy]: Point, rx: number, ry: number, steps = 24): Point[] {
  return Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
  });
}

/** The shape with only its part on the near side left, cut along the ball's outline. */
function nearSide(shape: Vec[]): Vec[] {
  if (shape.every((p) => p[2] >= 0)) return shape;
  const kept: Vec[] = [];
  shape.forEach((point, i) => {
    const previous = shape[(i + shape.length - 1) % shape.length];
    if (point[2] >= 0 !== previous[2] >= 0)
      kept.push(unit(mix(previous, point, previous[2] / (previous[2] - point[2]))));
    if (point[2] >= 0) kept.push(point);
  });
  return kept;
}

/** A filled shape painted on the ball. */
export function paintedShape(shape: Vec[]): string {
  const seen = nearSide(shape);
  return seen.length < 3 ? "" : `M${seen.map(at).join("L")}Z`;
}

/**
 * A pen line painted on the ball. Its width lies on the surface too, so the line thins as it goes round the side
 * instead of staying a flat stroke.
 */
export function paintedLine(line: Vec[], width: number): string {
  const half = width / 2 / BALL_RADIUS;
  const last = line.length - 1;
  const directions = line.map((_, i) => {
    const a = line[Math.max(0, i - 1)];
    const b = line[Math.min(last, i + 1)];
    return unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  });
  const sides = line.map((point, i) => unit(cross(point, directions[i])));
  const offset = (i: number, side: number, along: number): Vec => {
    const [p, s, d] = [line[i], sides[i], directions[i]];
    return unit([
      p[0] + (s[0] * side + d[0] * along) * half,
      p[1] + (s[1] * side + d[1] * along) * half,
      p[2] + (s[2] * side + d[2] * along) * half,
    ]);
  };
  // Round ends, as the flat face's lines have.
  const cap = (i: number, sign: number) =>
    [1, 2, 3, 4].map((step) => {
      const a = (step / 5) * Math.PI;
      return offset(i, Math.cos(a) * sign, Math.sin(a) * sign);
    });
  return paintedShape([
    ...line.map((_, i) => offset(i, 1, 0)),
    ...cap(last, 1),
    ...line.map((_, i) => offset(last - i, -1, 0)),
    ...cap(0, -1),
  ]);
}

/**
 * A wire standing off the ball (a headset's band, a pair of glasses): a round wire is as thick from every side, so
 * this is a centre line to stroke, split into what passes in front of the ball and what passes behind it.
 */
export function wire(line: Vec[]): { front: string; back: string } {
  const paths = { front: "", back: "" };
  let open: "front" | "back" | null = null;
  line.forEach((point, i) => {
    const side = point[2] >= 0 ? "front" : "back";
    const previous = line[i - 1];
    if (side !== open && previous) {
      const edge = mix(previous, point, previous[2] / (previous[2] - point[2]));
      if (open) paths[open] += `L${at(edge)}`;
      paths[side] += `M${at(edge)}`;
    } else if (!previous) {
      paths[side] += `M${at(point)}`;
      open = side;
      return;
    }
    paths[side] += `L${at(point)}`;
    open = side;
  });
  return paths;
}

/** Points round the ball from one direction to another, standing `lift` radii from the centre, ending at `liftTo`. */
export function arc(from: Vec, to: Vec, lift: number, liftTo = lift, steps = 12): Vec[] {
  const [a, b] = [unit(from), unit(to)];
  const angle = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) || 1e-6;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const [p, q] = [Math.sin((1 - t) * angle), Math.sin(t * angle)].map((v) => (v / Math.sin(angle)) * (lift + (liftTo - lift) * t));
    return [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q];
  });
}

export const lifted = (points: Vec[], lift: number): Vec[] =>
  points.map(([x, y, z]) => [x * lift, y * lift, z * lift]);

/** The outline of a solid, from points on its surface. */
export function outline(points: Vec[]): string {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Vec[]) => {
    const hull: Vec[] = [];
    for (const p of list) {
      while (hull.length > 1) {
        const [a, b] = [hull[hull.length - 2], hull[hull.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        hull.pop();
      }
      hull.push(p);
    }
    return hull.slice(0, -1);
  };
  return `M${[...half(sorted), ...half(sorted.reverse())].map(at).join("L")}Z`;
}

/** Where a point lands on screen, in the face's units. */
export const screen = (p: Vec): Point => [n2(p[0] * BALL_RADIUS), n2(p[1] * BALL_RADIUS)];
