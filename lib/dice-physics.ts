/**
 * Dice physics: small rigid-body simulation used by components/DiceTray.tsx.
 * Pure functions with no DOM access, so it can be exercised outside the browser.
 */

export type V3 = [number, number, number];

export type Die = {
  p: V3; // centre, tray coordinates (px); z is height above the floor
  v: V3;
  ax: V3; // local axes in world space (orientation)
  ay: V3;
  az: V3;
  w: V3; // angular velocity (rad/s, world)
  rest: number; // seconds spent nearly still
  settled: boolean;
  value: number;
};

export type Stats = { rolls: number; faces: number[]; history: { n: number; values: number[] }[] };

export const TILT = 0.52; // camera tilt (rad): see the tops and the near sides
export const COS = Math.cos(TILT);
export const SIN = Math.sin(TILT);
export const CAM: V3 = [0, SIN, COS];
export const G = 2600; // px/s²
export const STEP = 1 / 240;
export const MAX_DICE = 5;
export const STATS_KEY = "dice-tray-stats";
export const EMPTY_STATS: Stats = { rolls: 0, faces: [0, 0, 0, 0, 0, 0], history: [] };

/* ---------- small vector helpers ---------- */
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Unbiased random number in [0, 1), from the crypto source when available. */
export function rand(): number {
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const b = new Uint32Array(1);
    crypto.getRandomValues(b);
    return b[0] / 2 ** 32;
  }
  return Math.random();
}
export const spread = (k: number) => (rand() * 2 - 1) * k;

export function rotate(a: V3, k: V3, angle: number): V3 {
  // Rodrigues' rotation of a about unit axis k
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(mul(a, c), mul(cross(k, a), s)), mul(k, dot(k, a) * (1 - c)));
}

/** Faces: local normal, the value printed on it (opposite faces sum to 7). */
export const FACES: { axis: "ax" | "ay" | "az"; sign: 1 | -1; value: number }[] = [
  { axis: "az", sign: 1, value: 1 },
  { axis: "az", sign: -1, value: 6 },
  { axis: "ax", sign: 1, value: 2 },
  { axis: "ax", sign: -1, value: 5 },
  { axis: "ay", sign: 1, value: 3 },
  { axis: "ay", sign: -1, value: 4 },
];

/** Pip layout on a face, in face coordinates (-1..1). */
export const PIPS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-0.5, -0.5], [0.5, 0.5]],
  3: [[-0.5, -0.5], [0, 0], [0.5, 0.5]],
  4: [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]],
  5: [[-0.5, -0.5], [0.5, -0.5], [0, 0], [-0.5, 0.5], [0.5, 0.5]],
  6: [[-0.5, -0.55], [0.5, -0.55], [-0.5, 0], [0.5, 0], [-0.5, 0.55], [0.5, 0.55]],
};

export function topFace(d: Die): { value: number; up: V3 } {
  let best = FACES[0];
  let bestZ = -Infinity;
  for (const f of FACES) {
    const z = d[f.axis][2] * f.sign;
    if (z > bestZ) {
      bestZ = z;
      best = f;
    }
  }
  return { value: best.value, up: mul(d[best.axis], best.sign) };
}

/** Random orientation lying flat (used for the opening layout). */
export function restingDie(x: number, y: number, half: number): Die {
  const f = FACES[Math.floor(rand() * 6)];
  const yaw = rand() * Math.PI * 2;
  // Build axes with face f pointing up, then yaw about z.
  const up: V3 = [0, 0, 1];
  const a: V3 = [Math.cos(yaw), Math.sin(yaw), 0];
  const b = cross(up, a);
  const axes: Record<"ax" | "ay" | "az", V3> = { ax: a, ay: b, az: up };
  if (f.axis === "az") {
    axes.az = mul(up, f.sign);
    axes.ax = a;
    axes.ay = cross(axes.az, axes.ax);
  } else if (f.axis === "ax") {
    axes.ax = mul(up, f.sign);
    axes.ay = a;
    axes.az = cross(axes.ax, axes.ay);
  } else {
    axes.ay = mul(up, f.sign);
    axes.az = a;
    axes.ax = cross(axes.ay, axes.az);
  }
  return { p: [x, y, half], v: [0, 0, 0], ...axes, w: [0, 0, 0], rest: 1, settled: true, value: f.value };
}

/** Lay a die exactly flat on its nearest face (keeping its yaw) and read the value. */
export function snap(d: Die, half: number) {
  const top = topFace(d);
  const face = FACES.find((f) => f.value === top.value)!;
  const others = (["ax", "ay", "az"] as const).filter((k) => k !== face.axis);
  const keep = d[others[0]];
  const flat = Math.hypot(keep[0], keep[1]) > 1e-3 ? norm([keep[0], keep[1], 0]) : ([1, 0, 0] as V3);
  const up: V3 = [0, 0, face.sign];
  if (face.axis === "az") {
    d.az = up;
    d.ax = flat;
    d.ay = cross(d.az, d.ax);
  } else if (face.axis === "ax") {
    d.ax = up;
    d.ay = flat;
    d.az = cross(d.ax, d.ay);
  } else {
    d.ay = up;
    d.ax = flat;
    d.az = cross(d.ax, d.ay);
  }
  d.p[2] = half;
  d.v = [0, 0, 0];
  d.w = [0, 0, 0];
  d.rest = 1;
  d.settled = true;
  d.value = top.value;
}

export type World = { w: number; h: number; half: number };

/** One fixed physics step for every die. Returns the strongest impact speed (for haptics). */
export function step(dice: Die[], world: World, dt: number): number {
  const { w: W, h: H, half } = world;
  const r = half * 1.25; // footprint radius for die-die contacts
  const reach = half * 1.75; // a tumbling die's corner can reach √3·half from its centre
  // The back wall sits further in, so a die's projected top never leaves the tray.
  const back = reach + (2 * half * SIN) / COS;
  let impact = 0;

  for (const d of dice) {
    if (d.settled) continue;
    d.v[2] -= G * dt;
    d.p = add(d.p, mul(d.v, dt));

    // Orientation: integrate angular velocity, then re-orthonormalise.
    const sp = len(d.w);
    if (sp > 1e-6) {
      const k = mul(d.w, 1 / sp);
      d.ax = rotate(d.ax, k, sp * dt);
      d.ay = rotate(d.ay, k, sp * dt);
      d.az = rotate(d.az, k, sp * dt);
    }
    d.az = norm(d.az);
    d.ax = norm(sub(d.ax, mul(d.az, dot(d.ax, d.az))));
    d.ay = cross(d.az, d.ax);

    // Floor: lift the die so its lowest corner touches z = 0.
    let lowest = Infinity;
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          const z = (d.ax[2] * sx + d.ay[2] * sy + d.az[2] * sz) * half;
          lowest = Math.min(lowest, z);
        }
    const bottom = d.p[2] + lowest;
    const onFloor = bottom <= 0.5;
    if (bottom < 0) {
      d.p[2] -= bottom;
      if (d.v[2] < 0) {
        const hit = -d.v[2];
        d.v[2] = hit > 60 ? hit * 0.32 : 0;
        if (hit > 150) {
          impact = Math.max(impact, hit);
          // A hard landing kicks some speed into spin.
          d.w = add(d.w, [spread(hit / 90), spread(hit / 90), spread(hit / 120)]);
        }
      }
    }

    // Lid: an invisible glass top that keeps a tossed die inside the visible tray.
    const ceiling = Math.max(half * 1.2, (d.p[1] * COS - 4) / SIN - reach);
    if (d.p[2] > ceiling) {
      d.p[2] = ceiling;
      if (d.v[2] > 0) d.v[2] = -d.v[2] * 0.4;
    }

    if (onFloor) {
      // Ground friction and rolling: spin follows sliding velocity.
      const f = Math.min(1, 5.5 * dt);
      d.v[0] -= d.v[0] * f;
      d.v[1] -= d.v[1] * f;
      const roll: V3 = [-d.v[1] / half, d.v[0] / half, d.w[2]];
      const g = Math.min(1, 3 * dt);
      d.w = [d.w[0] + (roll[0] - d.w[0]) * g, d.w[1] + (roll[1] - d.w[1]) * g, d.w[2] * (1 - Math.min(1, 2.5 * dt))];

      // Once slow, gravity tips the die onto its nearest face.
      const speed = Math.hypot(d.v[0], d.v[1]);
      if (speed < 160) {
        const { up } = topFace(d);
        const tip = cross(up, [0, 0, 1]);
        d.w = add(d.w, mul(tip, 70 * dt));
        d.w = mul(d.w, 1 - Math.min(1, 5 * dt));
      }
    }

    // Walls (tray coordinates: x across, y down the screen).
    if (d.p[0] < reach) {
      d.p[0] = reach;
      impact = Math.max(impact, Math.abs(d.v[0]));
      d.v[0] = Math.abs(d.v[0]) * 0.55;
      d.w[2] += spread(6);
    } else if (d.p[0] > W - reach) {
      d.p[0] = W - reach;
      impact = Math.max(impact, Math.abs(d.v[0]));
      d.v[0] = -Math.abs(d.v[0]) * 0.55;
      d.w[2] += spread(6);
    }
    if (d.p[1] < back) {
      d.p[1] = back;
      impact = Math.max(impact, Math.abs(d.v[1]));
      d.v[1] = Math.abs(d.v[1]) * 0.55;
      d.w[2] += spread(6);
    } else if (d.p[1] > H - reach) {
      d.p[1] = H - reach;
      impact = Math.max(impact, Math.abs(d.v[1]));
      d.v[1] = -Math.abs(d.v[1]) * 0.55;
      d.w[2] += spread(6);
    }
  }

  // Die-die contacts: push apart in plan and swap the normal component of velocity.
  for (let i = 0; i < dice.length; i++)
    for (let j = i + 1; j < dice.length; j++) {
      const a = dice[i];
      const b = dice[j];
      const dx = b.p[0] - a.p[0];
      const dy = b.p[1] - a.p[1];
      const dz = b.p[2] - a.p[2];
      const dist = Math.hypot(dx, dy);
      const min = r * 1.6;
      if (dist >= min || Math.abs(dz) > half * 1.8) continue;
      const nx = dist ? dx / dist : 1;
      const ny = dist ? dy / dist : 0;
      const push = (min - dist) / 2;
      a.p[0] -= nx * push;
      a.p[1] -= ny * push;
      b.p[0] += nx * push;
      b.p[1] += ny * push;
      const rel = (b.v[0] - a.v[0]) * nx + (b.v[1] - a.v[1]) * ny;
      if (rel < 0) {
        const j2 = -rel * 0.85;
        a.v[0] -= nx * j2;
        a.v[1] -= ny * j2;
        b.v[0] += nx * j2;
        b.v[1] += ny * j2;
        impact = Math.max(impact, -rel);
        // Glancing hits spin both dice.
        a.w = add(a.w, [spread(5), spread(5), spread(8)]);
        b.w = add(b.w, [spread(5), spread(5), spread(8)]);
        a.settled = false;
        b.settled = false;
        a.rest = 0;
        b.rest = 0;
      }
    }

  // Settling: still for long enough → snap exactly flat and read the top face.
  for (const d of dice) {
    if (d.settled) continue;
    const still = Math.hypot(d.v[0], d.v[1], d.v[2]) < 14 && len(d.w) < 0.7 && d.p[2] < half * 1.05;
    d.rest = still ? d.rest + dt : 0;
    if (d.rest > 0.3) snap(d, half);
  }
  return impact;
}

/** Throw energy into every die: a shake, a drag, a tap or a key press. */
export function kick(dice: Die[], strength: number, dir?: [number, number]) {
  for (const d of dice) {
    const [dx, dy] = dir ?? [spread(1), spread(1)];
    const mag = strength * (0.75 + rand() * 0.5);
    let vx = d.v[0] + dx * mag + spread(strength * 0.35);
    let vy = d.v[1] + dy * mag + spread(strength * 0.35);
    const sp = Math.hypot(vx, vy);
    if (sp > 2400) {
      vx *= 2400 / sp;
      vy *= 2400 / sp;
    }
    // Repeated shakes keep the dice airborne without launching them out of the tray.
    d.v = [vx, vy, Math.min(1000, Math.max(d.v[2], 0) + 480 + rand() * 380)];
    d.w = add(d.w, [spread(26), spread(26), spread(18)]);
    d.settled = false;
    d.rest = 0;
  }
}

