"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Dice tray. Real (if small) rigid-body physics: dice tumble, bounce off the walls and
 * each other, and settle flat; the face that ends up on top is the result. Drawn like
 * the rest of the site — orthographic line art with hidden edges dashed.
 *
 * Roll by shaking the phone (DeviceMotion), dragging across the tray, tapping it,
 * pressing Space, or the Roll button.
 */

import {
  V3,
  Die,
  Stats,
  World,
  COS,
  SIN,
  CAM,
  STEP,
  MAX_DICE,
  STATS_KEY,
  EMPTY_STATS,
  add,
  sub,
  mul,
  dot,
  len,
  norm,
  FACES,
  PIPS,
  restingDie,
  snap,
  step,
  kick,
} from "@/lib/dice-physics";

/* ---------- drawing ---------- */

type Palette = { ink: string; muted: string; card: string; paper: string; line: string; accent: string };

function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    ink: v("--ink", "#16202b"),
    muted: v("--muted", "#56606c"),
    card: v("--card", "#fbfaf6"),
    paper: v("--paper", "#f4f2eb"),
    line: v("--line", "#cdd0cc"),
    accent: v("--accent", "#b93a1f"),
  };
}

const project = (q: V3): [number, number] => [q[0], q[1] * COS - q[2] * SIN];

function drawTray(ctx: CanvasRenderingContext2D, dice: Die[], world: World, pal: Palette, showCallouts: boolean) {
  const { w: W, h: H, half } = world;
  const cw = W;
  const ch = H * COS;
  ctx.clearRect(0, 0, cw, ch + 4);

  // Tray floor: drafting grid, border, centre lines.
  ctx.save();
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.55;
  const g = half;
  for (let x = g; x < W; x += g) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, ch);
    ctx.stroke();
  }
  for (let y = g; y < H; y += g) {
    ctx.beginPath();
    ctx.moveTo(0, y * COS);
    ctx.lineTo(cw, y * COS);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([14, 3, 3, 3]);
  ctx.strokeStyle = pal.muted;
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.moveTo(cw / 2, 0);
  ctx.lineTo(cw / 2, ch);
  ctx.moveTo(0, ch / 2);
  ctx.lineTo(cw, ch / 2);
  ctx.stroke();
  ctx.restore();

  // Draw far dice first.
  const order = [...dice].sort((a, b) => dot(a.p, CAM) - dot(b.p, CAM));

  for (const d of order) {
    const corners: V3[] = [];
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) corners.push(add(d.p, mul(add(add(mul(d.ax, sx), mul(d.ay, sy)), mul(d.az, sz)), half)));

    // Shadow: footprint dropped to the floor, offset away from the light.
    const lift = Math.max(0, d.p[2] - half);
    const shadow = corners.map((c) => project([c[0] + lift * 0.25 + 3, c[1] + lift * 0.25 + 3, 0]));
    const hull = convexHull(shadow);
    ctx.save();
    ctx.globalAlpha = Math.max(0.05, 0.16 - lift / 1200);
    ctx.fillStyle = pal.ink;
    ctx.beginPath();
    hull.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Faces facing the camera.
    const visible = new Set<number>();
    FACES.forEach((f, i) => {
      const n = mul(d[f.axis], f.sign);
      if (dot(n, CAM) > 0.02) visible.add(i);
    });
    const top = d.settled ? d.value : 0;

    FACES.forEach((f, i) => {
      if (!visible.has(i)) return;
      const n = mul(d[f.axis], f.sign);
      const others = (["ax", "ay", "az"] as const).filter((k) => k !== f.axis);
      const u = d[others[0]];
      const v = d[others[1]];
      const c = add(d.p, mul(n, half));
      const quad = [
        add(c, mul(add(mul(u, -1), mul(v, -1)), half)),
        add(c, mul(add(mul(u, 1), mul(v, -1)), half)),
        add(c, mul(add(mul(u, 1), mul(v, 1)), half)),
        add(c, mul(add(mul(u, -1), mul(v, 1)), half)),
      ].map(project);
      ctx.beginPath();
      quad.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = pal.card;
      ctx.fill();
      // Light from above: side faces get a little tone.
      const shade = 1 - Math.max(0, n[2]);
      if (shade > 0.05) {
        ctx.save();
        ctx.globalAlpha = shade * 0.1;
        ctx.fillStyle = pal.ink;
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = "round";
      ctx.stroke();

      // Pips: circles on the face plane, projected.
      const isTop = d.settled && f.value === top && n[2] > 0.9;
      ctx.fillStyle = isTop && showCallouts ? pal.accent : pal.ink;
      for (const [pu, pv] of PIPS[f.value]) {
        const centre = add(c, add(mul(u, pu * half), mul(v, pv * half)));
        ctx.beginPath();
        for (let k = 0; k <= 12; k++) {
          const t = (k / 12) * Math.PI * 2;
          const q = add(centre, add(mul(u, Math.cos(t) * half * 0.16), mul(v, Math.sin(t) * half * 0.16)));
          const [x, y] = project(q);
          if (k) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.fill();
      }
    });

    // Hidden edges, dashed, drawn through the solid like on a drawing.
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = pal.muted;
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1;
    for (let i = 0; i < 8; i++)
      for (let j = i + 1; j < 8; j++) {
        if (((i ^ j) & (i ^ j) - 1) !== 0) continue; // corners differ in exactly one sign → an edge
        const bit = i ^ j; // which local axis the edge runs along
        const fixed = [0, 1, 2].filter((k) => !(bit & (4 >> k)));
        // Faces adjacent to this edge: the two fixed axes, with the corner's sign on each.
        const signs = [(i >> 2) & 1, (i >> 1) & 1, i & 1].map((s) => (s ? 1 : -1));
        const names = ["ax", "ay", "az"] as const;
        const adjacent = fixed.map((k) => FACES.findIndex((f) => f.axis === names[k] && f.sign === signs[k]));
        if (adjacent.some((idx) => visible.has(idx))) continue;
        const [x1, y1] = project(corners[i]);
        const [x2, y2] = project(corners[j]);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    ctx.restore();
  }

  // Callout balloons with each die's value, once everything has settled.
  if (showCallouts) {
    const placed: [number, number][] = [];
    for (const d of [...dice].sort((a, b) => a.p[0] - b.p[0])) {
      const [x, y] = project([d.p[0], d.p[1], half * 2]);
      let bx = x + half * 1.15;
      let by = y - half * 1.1;
      if (bx > cw - 16) bx = x - half * 1.15;
      if (by < 16) by = y + half * 2.4;
      for (const [px, py] of placed) if (Math.hypot(px - bx, py - by) < 30) by -= 30;
      placed.push([bx, by]);
      ctx.save();
      ctx.strokeStyle = pal.accent;
      ctx.fillStyle = pal.paper;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fillStyle = pal.accent;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.fillStyle = pal.paper;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = pal.accent;
      ctx.font = "500 13px var(--font-plex-mono), ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(d.value), bx, by + 0.5);
      ctx.restore();
    }
  }
}

function convexHull(points: [number, number][]): [number, number][] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const crossZ = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && crossZ(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (const p of [...pts].reverse()) {
    while (upper.length >= 2 && crossZ(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/* ---------- small UI bits ---------- */

function DieGlyph({ value, size = 28 }: { value: number; size?: number }) {
  return (
    <svg viewBox="-12 -12 24 24" width={size} height={size} aria-hidden="true" className="flex-none">
      <rect x="-11" y="-11" width="22" height="22" rx="3.5" fill="var(--card)" stroke="currentColor" strokeWidth="1.4" />
      {PIPS[value].map(([u, v], i) => (
        <circle key={i} cx={u * 11} cy={v * 11} r="2.1" fill="currentColor" />
      ))}
    </svg>
  );
}

function chiSquare(faces: number[]): { chi: number; n: number } {
  const n = faces.reduce((a, b) => a + b, 0);
  if (!n) return { chi: 0, n };
  const e = n / 6;
  return { chi: faces.reduce((s, c) => s + (c - e) ** 2 / e, 0), n };
}

/* ---------- component ---------- */

type MotionState = "unknown" | "needs-permission" | "on" | "denied" | "unsupported";

export function DiceTray() {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dice = useRef<Die[]>([]);
  const world = useRef<World>({ w: 600, h: 400, half: 28 });
  const palette = useRef<Palette | null>(null);
  const frame = useRef(0);
  const rolling = useRef(false);
  const lastBuzz = useRef(0);
  const reduced = useRef(false);

  const [count, setCount] = useState(2);
  const [result, setResult] = useState<number[] | null>(null);
  const [moving, setMoving] = useState(false);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [motion, setMotion] = useState<MotionState>("unknown");
  const [coarse, setCoarse] = useState(false);

  /* Stats persist per viewer, in this browser only. */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STATS_KEY);
      if (raw) setStats({ ...EMPTY_STATS, ...(JSON.parse(raw) as Stats) });
    } catch {
      /* private mode or blocked storage: start fresh */
    }
    reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setCoarse(window.matchMedia("(pointer: coarse)").matches);
  }, []);

  const saveStats = useCallback((next: Stats) => {
    setStats(next);
    try {
      localStorage.setItem(STATS_KEY, JSON.stringify(next));
    } catch {
      /* not remembered — fine */
    }
  }, []);

  const render = useCallback(() => {
    const c = canvas.current;
    if (!c || !palette.current) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const allStill = dice.current.every((d) => d.settled);
    drawTray(ctx, dice.current, world.current, palette.current, allStill && result !== null);
  }, [result]);

  /* Finish a roll: record it once every die has settled. */
  const finish = useCallback(() => {
    const values = dice.current.map((d) => d.value);
    setResult(values);
    setMoving(false);
    if (rolling.current) {
      rolling.current = false;
      setStats((prev) => {
        const faces = [...prev.faces];
        values.forEach((v) => (faces[v - 1] += 1));
        const n = prev.rolls + 1;
        const next = { rolls: n, faces, history: [{ n, values }, ...prev.history].slice(0, 8) };
        try {
          localStorage.setItem(STATS_KEY, JSON.stringify(next));
        } catch {
          /* fine */
        }
        return next;
      });
    }
  }, []);

  /* Animation loop: fixed-step physics, one draw per frame. */
  const loop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    let last = performance.now();
    let acc = 0;
    const tick = (now: number) => {
      acc += Math.min(0.05, (now - last) / 1000);
      last = now;
      let impact = 0;
      while (acc >= STEP) {
        impact = Math.max(impact, step(dice.current, world.current, STEP));
        acc -= STEP;
      }
      if (impact > 420 && now - lastBuzz.current > 90 && "vibrate" in navigator) {
        lastBuzz.current = now;
        try {
          navigator.vibrate(Math.min(18, impact / 60));
        } catch {
          /* no haptics */
        }
      }
      const c = canvas.current;
      const ctx = c?.getContext("2d");
      if (c && ctx && palette.current) {
        const dpr = window.devicePixelRatio || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawTray(ctx, dice.current, world.current, palette.current, false);
      }
      if (dice.current.every((d) => d.settled)) {
        finish();
        return;
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [finish]);

  /* Start or feed a roll. */
  const throwDice = useCallback(
    (strength = 900, dir?: [number, number]) => {
      if (!dice.current.length) return;
      kick(dice.current, strength, dir);
      rolling.current = true;
      setResult(null);
      setMoving(true);
      if (reduced.current) {
        // No animation: run the same physics to rest in one go, then draw the outcome.
        for (let i = 0; i < 240 * 20 && !dice.current.every((d) => d.settled); i++) step(dice.current, world.current, STEP);
        dice.current.forEach((d) => {
          if (!d.settled) snap(d, world.current.half);
        });
        finish();
        return;
      }
      loop();
    },
    [finish, loop],
  );

  /* Lay out the dice at rest (on mount and when the count changes). */
  const layout = useCallback(
    (n: number) => {
      const { w: W, h: H, half } = world.current;
      const gap = Math.min(half * 3, (W - half * 4) / Math.max(1, n));
      const x0 = W / 2 - (gap * (n - 1)) / 2;
      dice.current = Array.from({ length: n }, (_, i) => restingDie(x0 + i * gap, H / 2 + (i % 2 ? half * 0.6 : -half * 0.6), half));
      setResult(dice.current.map((d) => d.value));
    },
    [],
  );

  /* Size the canvas to its box, at device resolution. */
  useEffect(() => {
    const el = wrap.current;
    const c = canvas.current;
    if (!el || !c) return;
    palette.current = readPalette();
    const resize = () => {
      const rect = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.round(rect.width * dpr);
      c.height = Math.round(rect.height * dpr);
      const W = rect.width;
      const H = rect.height / COS;
      const half = Math.max(18, Math.min(36, Math.min(W, H) * 0.075));
      const scaleX = world.current.w ? W / world.current.w : 1;
      const scaleY = world.current.h ? H / world.current.h : 1;
      world.current = { w: W, h: H, half };
      if (!dice.current.length) layout(count);
      else
        dice.current.forEach((d) => {
          d.p = [d.p[0] * scaleX, d.p[1] * scaleY, Math.max(d.p[2], half)];
        });
      render();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Re-read colours when the sheet switches between vellum and blueprint. */
  useEffect(() => {
    const update = () => {
      palette.current = readPalette();
      render();
    };
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", update);
    return () => {
      mo.disconnect();
      media.removeEventListener("change", update);
    };
  }, [render]);

  useEffect(() => {
    render();
  }, [render, result]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  /* Shake to roll. */
  const onMotion = useRef<(e: DeviceMotionEvent) => void>(() => {});
  useEffect(() => {
    let gravity: V3 = [0, 0, 0];
    let lastKick = 0;
    onMotion.current = (e: DeviceMotionEvent) => {
      let a: V3 | null = null;
      if (e.acceleration && e.acceleration.x !== null) {
        a = [e.acceleration.x ?? 0, e.acceleration.y ?? 0, e.acceleration.z ?? 0];
      } else if (e.accelerationIncludingGravity && e.accelerationIncludingGravity.x !== null) {
        const g = e.accelerationIncludingGravity;
        const raw: V3 = [g.x ?? 0, g.y ?? 0, g.z ?? 0];
        gravity = add(mul(gravity, 0.85), mul(raw, 0.15)); // low-pass = gravity estimate
        a = sub(raw, gravity);
      }
      if (!a) return;
      const m = len(a);
      const now = performance.now();
      if (m > 11 && now - lastKick > 110) {
        lastKick = now;
        // Device x is screen-right, device y is screen-up.
        const dir = norm([a[0], -a[1], 0]);
        throwDice(Math.min(1600, 300 + m * 55), [dir[0], dir[1]]);
      }
    };
  }, [throwDice]);

  useEffect(() => {
    if (typeof window === "undefined" || !("DeviceMotionEvent" in window)) {
      setMotion("unsupported");
      return;
    }
    // Listen straight away: most phones send motion without asking. iOS sends nothing until
    // permission is granted, so offer the button there until real readings arrive.
    const DME = window.DeviceMotionEvent as unknown as { requestPermission?: () => Promise<"granted" | "denied"> };
    if (typeof DME.requestPermission === "function") setMotion("needs-permission");
    else setMotion("on");
    const handler = (e: DeviceMotionEvent) => {
      const a = e.acceleration ?? e.accelerationIncludingGravity;
      if (a && a.x !== null) setMotion((m) => (m === "needs-permission" ? "on" : m));
      onMotion.current(e);
    };
    window.addEventListener("devicemotion", handler);
    return () => window.removeEventListener("devicemotion", handler);
  }, []);

  const enableMotion = async () => {
    const DME = window.DeviceMotionEvent as unknown as { requestPermission?: () => Promise<"granted" | "denied"> };
    try {
      const answer = await DME.requestPermission?.();
      setMotion(answer === "granted" ? "on" : "denied");
    } catch {
      setMotion("denied");
    }
  };

  /* Drag across the tray to shake it; a quick tap rolls. */
  const drag = useRef<{ x: number; y: number; t: number; moved: number; start: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0, start: performance.now() };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = drag.current;
    if (!s) return;
    const now = performance.now();
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    const dt = Math.max(1, now - s.t) / 1000;
    s.moved += Math.hypot(dx, dy);
    const speed = Math.hypot(dx, dy) / dt;
    if (speed > 500 && now - s.t > 60) {
      throwDice(Math.min(1500, speed * 0.45), [dx / (Math.hypot(dx, dy) || 1), dy / (Math.hypot(dx, dy) || 1)]);
      s.t = now;
      s.x = e.clientX;
      s.y = e.clientY;
    } else if (now - s.t > 60) {
      s.t = now;
      s.x = e.clientX;
      s.y = e.clientY;
    }
  };
  const onPointerUp = () => {
    const s = drag.current;
    drag.current = null;
    if (s && s.moved < 10 && performance.now() - s.start < 400) throwDice();
  };

  const changeCount = (n: number) => {
    setCount(n);
    cancelAnimationFrame(frame.current);
    rolling.current = false;
    setMoving(false);
    layout(n);
  };

  const total = result?.reduce((a, b) => a + b, 0) ?? 0;
  const { chi, n: faceCount } = chiSquare(stats.faces);
  const maxFace = Math.max(1, ...stats.faces);
  const expected = faceCount / 6;

  const hint =
    motion === "on" && coarse
      ? "Shake your phone to roll. Or tap the tray."
      : motion === "needs-permission" && coarse
        ? "Tap “Enable shake” to roll by shaking your phone — or just tap the tray."
        : coarse
          ? "Tap the tray to roll, or drag across it to shake."
          : "Drag across the tray to shake it, click it, or press Space.";

  const announce = moving ? "Rolling…" : result ? `${result.join(" and ")}${result.length > 1 ? `, total ${total}` : ""}` : "";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      {/* ---- Tray ---- */}
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Number of dice" className="flex border border-line-strong">
            {Array.from({ length: MAX_DICE }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={count === n}
                aria-label={`${n} ${n === 1 ? "die" : "dice"}`}
                onClick={() => changeCount(n)}
                className={`grid min-h-11 min-w-11 place-items-center border-r border-line-strong font-mono text-sm transition-colors last:border-r-0 active:translate-y-px ${
                  count === n ? "bg-ink text-paper" : "bg-card hover:text-accent"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
          <span className="label hidden sm:inline">Dice</span>
          <div className="ml-auto flex gap-2">
            {motion === "needs-permission" && coarse ? (
              <button type="button" onClick={enableMotion} className="btn btn-secondary">
                Enable shake
              </button>
            ) : null}
            <button type="button" onClick={() => throwDice()} className="btn btn-primary">
              Roll
            </button>
          </div>
        </div>

        <div
          ref={wrap}
          className="ticks relative h-[52svh] min-h-[18rem] max-h-[34rem] border-[1.5px] border-line-strong bg-card lg:h-[30rem]"
        >
          <canvas
            ref={canvas}
            tabIndex={0}
            role="button"
            aria-label="Dice tray. Press Space or Enter to roll."
            aria-describedby="dice-hint"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (drag.current = null)}
            onKeyDown={(e) => {
              if (e.key === " " || e.key === "Enter") {
                e.preventDefault();
                throwDice();
              }
            }}
            className="absolute inset-0 h-full w-full cursor-grab touch-none select-none outline-offset-4 active:cursor-grabbing"
          />
          <p className="label pointer-events-none absolute left-3 top-2">Tray · iso view</p>
          <p className="label pointer-events-none absolute bottom-2 right-3">{moving ? "Rolling…" : `${count} × D6`}</p>
        </div>
        <p id="dice-hint" className="mt-3 font-mono text-xs uppercase tracking-[0.1em] text-muted">
          {motion === "denied" ? "Motion access was turned off — tap the tray to roll instead." : hint}
        </p>
      </div>

      {/* ---- Inspection report ---- */}
      <aside aria-label="Inspection report" className="border border-line-strong bg-card">
        <h3 className="label border-b border-line-strong bg-paper-2 px-4 py-2.5">Inspection report</h3>

        <div className="border-b border-line px-4 py-4">
          <p className="label">Result{stats.rolls ? ` · roll ${stats.rolls}` : ""}</p>
          <div className="mt-2 flex min-h-[3.25rem] items-center gap-3">
            {moving ? (
              <span className="font-mono text-sm text-muted">Rolling…</span>
            ) : result ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {result.map((v, i) => (
                    <DieGlyph key={i} value={v} size={30} />
                  ))}
                </div>
                {result.length > 1 ? (
                  <p className="ml-auto text-right">
                    <span className="label block">Total</span>
                    <span className="font-display text-4xl font-semibold leading-none text-accent">{total}</span>
                  </p>
                ) : (
                  <span className="ml-auto font-display text-4xl font-semibold leading-none text-accent">{result[0]}</span>
                )}
              </>
            ) : null}
          </div>
          <p aria-live="polite" className="sr-only">
            {announce}
          </p>
        </div>

        <div className="border-b border-line px-4 py-4">
          <p className="label">Recent rolls</p>
          {stats.history.length ? (
            <ol className="mt-2 space-y-1 font-mono text-xs">
              {stats.history.map((h) => (
                <li key={h.n} className="flex justify-between gap-3">
                  <span className="text-muted">#{h.n}</span>
                  <span>{h.values.join(" · ")}</span>
                  <span className="w-8 text-right">{h.values.reduce((a, b) => a + b, 0)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-sm text-muted">Nothing yet. Give it a shake.</p>
          )}
        </div>

        <div className="px-4 py-4">
          <p className="label">Fairness check · every face rolled here</p>
          <div className="relative mt-3 flex h-16 items-end gap-2" aria-hidden="true">
            {stats.faces.map((c, i) => (
              <div key={i} className="flex-1 bg-ink/80" style={{ height: `${(c / maxFace) * 100}%`, minHeight: c ? 2 : 0 }} />
            ))}
            {faceCount ? (
              <div
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-accent"
                style={{ bottom: `${(expected / maxFace) * 100}%` }}
              />
            ) : null}
          </div>
          <div className="mt-1 flex gap-2 font-mono text-[0.65rem] text-muted" aria-hidden="true">
            {stats.faces.map((_, i) => (
              <span key={i} className="flex-1 text-center">
                {i + 1}
              </span>
            ))}
          </div>
          {faceCount ? (
            <p className="mt-1 font-mono text-[0.65rem] text-muted">
              <span className="text-accent">- - -</span> expected {expected.toFixed(1)} per face
            </p>
          ) : null}
          <p className="mt-3 text-sm">
            {faceCount < 30 ? (
              <span className="text-muted">
                {faceCount} of 30 faces needed for a χ² test.
              </span>
            ) : (
              <>
                χ² = <span className="font-mono">{chi.toFixed(2)}</span>{" "}
                <span className="text-muted">(5 dof, {faceCount} faces) · </span>
                {chi < 11.07 ? (
                  <span className="text-accent">within tolerance at 95%</span>
                ) : (
                  <span className="text-accent">outside 95% — fair dice land here 1 run in 20, so keep rolling</span>
                )}
              </>
            )}
          </p>
          {stats.rolls ? (
            <button
              type="button"
              onClick={() => saveStats(EMPTY_STATS)}
              className="mt-3 inline-flex min-h-11 items-center font-mono text-[0.65rem] uppercase tracking-[0.12em] text-muted underline underline-offset-2 hover:text-accent"
            >
              Reset log
            </button>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
