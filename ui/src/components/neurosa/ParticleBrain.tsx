import { Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

interface Brain {
  pts: Float32Array;
  edges: Uint16Array;
  adjacency: number[][];
}

function prng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildBrain(count: number): Brain {
  const rnd = prng(20261214);
  const pts = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const pick = rnd();
    let x = 0;
    let y = 0;
    let z = 0;
      if (pick < 0.87) {
        const side = rnd() < 0.5 ? -1 : 1;
        const u = rnd() * 2 - 1;
        const theta = rnd() * Math.PI * 2;
        const ring = Math.sqrt(1 - u * u);
        const dx = ring * Math.cos(theta);
        const dz = ring * Math.sin(theta);
        const fold =
          Math.sin(theta * 9 + Math.sin(u * 7) * 2.2) * Math.cos(u * 12 + dz * 3) * 0.065 +
          Math.sin(theta * 17 - u * 8) * 0.025;
        const depth = rnd() < 0.88 ? 1 : Math.cbrt(rnd());
        const r = depth * (1 + fold);
        x = side * (0.055 + Math.abs(dx) * 0.64 * r);
        y = u * 0.69 * r;
        z = dz * 0.94 * r;
        if (y < 0) y *= 0.76;
        x *= 1 - 0.1 * z;
        y = y * (1 - 0.09 * Math.abs(z)) + 0.12;
    } else if (pick < 0.95) {
      const u = rnd() * 2 - 1;
      const theta = rnd() * Math.PI * 2;
      const ring = Math.sqrt(1 - u * u);
      const ridge = 1 + 0.06 * Math.sin(u * 26);
      x = ring * Math.cos(theta) * 0.42 * ridge;
      y = -0.42 + u * 0.22 * ridge;
      z = -0.6 + ring * Math.sin(theta) * 0.3 * ridge;
    } else {
      const t = rnd();
      const theta = rnd() * Math.PI * 2;
      const r = 0.1 * (1 - 0.35 * t);
      x = Math.cos(theta) * r;
      y = -0.4 - t * 0.6;
      z = -0.28 - t * 0.14 + Math.sin(theta) * r;
    }
    pts[i * 3] = x;
    pts[i * 3 + 1] = y;
    pts[i * 3 + 2] = z;
  }

  const pairs: number[] = [];
  const adjacency: number[][] = Array.from({ length: count }, () => []);
  const maxD2 = 0.15 * 0.15;
  for (let i = 0; i < count; i++) {
    let found = 0;
    const ax = pts[i * 3] ?? 0;
    const ay = pts[i * 3 + 1] ?? 0;
    const az = pts[i * 3 + 2] ?? 0;
    for (let j = i + 1; j < count && found < 3; j++) {
      const dx = ax - (pts[j * 3] ?? 0);
      const dy = ay - (pts[j * 3 + 1] ?? 0);
      const dz = az - (pts[j * 3 + 2] ?? 0);
      if (dx * dx + dy * dy + dz * dz < maxD2) {
        pairs.push(i, j);
        adjacency[i]?.push(j);
        adjacency[j]?.push(i);
        found++;
      }
    }
  }
  return { pts, edges: Uint16Array.from(pairs), adjacency };
}

const START_Y = -0.7;
const START_X = 0.18;

/** Obracający się mózg z cząsteczek i synaps — Canvas 2D z własną projekcją 3D. */
export function ParticleBrain({ className }: { className?: string }) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(false);
  const rot = useRef({ x: START_X, y: START_Y });
  const [paused, setPaused] = useState(false);
  const growth = useRef(0);
  const reduced = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      reduced.current = true;
      growth.current = 1;
      pausedRef.current = true;
      setPaused(true);
    }

    const count = window.innerWidth < 640 ? 2600 : 5200;
    const brain = buildBrain(count);
    const proj = new Float32Array(count * 3);
    const css = getComputedStyle(document.documentElement);
    const primary = css.getPropertyValue("--primary").trim() || "oklch(0.864 0.169 171.3)";
    const glow = css.getPropertyValue("--primary-glow").trim() || primary;
    const light = css.getPropertyValue("--foreground").trim() || primary;
    const alpha = (color: string, a: number) => color.replace(/\)\s*$/, ` / ${a})`);
    const pointColors = [alpha(glow, 0.24), alpha(primary, 0.64), alpha(light, 0.88)];
    const lineColors = [alpha(glow, 0.07), alpha(primary, 0.22)];
    const pulseCore = alpha(light, 0.95);
    const pulseHalo = alpha(primary, 0.22);

    const rnd = prng(7);
    const edgeCount = brain.edges.length / 2;
    const pulses = Array.from({ length: Math.min(48, edgeCount) }, () => ({
      from: 0,
      to: 0,
      t: rnd(),
      speed: 0.6 + rnd() * 0.9,
    }));
    const hop = (p: (typeof pulses)[number], start?: number) => {
      const from = start ?? Math.floor(rnd() * count);
      const next = brain.adjacency[from] ?? [];
      const to = next[Math.floor(rnd() * next.length)];
      if (to === undefined) {
        const e = Math.floor(rnd() * edgeCount);
        p.from = brain.edges[e * 2] ?? 0;
        p.to = brain.edges[e * 2 + 1] ?? 0;
      } else {
        p.from = from;
        p.to = to;
      }
      p.t = 0;
    };
    for (const p of pulses) hop(p);

    let width = 0;
    let height = 0;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let visible = true;
    const io = new IntersectionObserver((entries) => {
      visible = entries[0]?.isIntersecting ?? true;
    });
    io.observe(canvas);

    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const down = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      rot.current.y += (e.clientX - lastX) * 0.009;
      rot.current.x = Math.max(-1.1, Math.min(1.1, rot.current.x + (e.clientY - lastY) * 0.007));
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const up = () => {
      dragging = false;
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);

    let frame = 0;
    let last = performance.now();
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible || width === 0) return;
      const moving = !pausedRef.current && !dragging;
      if (moving) {
        rot.current.y += dt * 0.32;
        growth.current = Math.min(1, growth.current + dt / 5);
      }
      const active = Math.max(1, Math.floor(count * (0.07 + 0.93 * growth.current)));

      const cy = Math.cos(rot.current.y);
      const sy = Math.sin(rot.current.y);
      const cx = Math.cos(rot.current.x);
      const sx = Math.sin(rot.current.x);
      const scale = Math.min(width, height) * 0.5;
      const ox = width / 2;
      const oy = height / 2 - scale * 0.05;
      const { pts, edges } = brain;
      for (let i = 0; i < active; i++) {
        const x = pts[i * 3] ?? 0;
        const y = pts[i * 3 + 1] ?? 0;
        const z = pts[i * 3 + 2] ?? 0;
        const x1 = x * cy + z * sy;
        const z1 = -x * sy + z * cy;
        const y1 = y * cx - z1 * sx;
        const z2 = y * sx + z1 * cx;
        const f = 3 / (3 - z2);
        proj[i * 3] = ox + x1 * scale * f;
        proj[i * 3 + 1] = oy - y1 * scale * f;
        proj[i * 3 + 2] = z2;
      }

      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = "lighter";
      ctx.lineWidth = 0.6;
      for (let bucket = 0; bucket < 2; bucket++) {
        ctx.strokeStyle = lineColors[bucket] ?? primary;
        ctx.beginPath();
        for (let e = 0; e < edges.length; e += 2) {
          const from = edges[e] ?? 0, to = edges[e + 1] ?? 0;
          if (from >= active || to >= active) continue;
          const a = from * 3;
          const b = to * 3;
          const front = (proj[a + 2] ?? 0) + (proj[b + 2] ?? 0) > 0 ? 1 : 0;
          if (front !== bucket) continue;
          ctx.moveTo(proj[a] ?? 0, proj[a + 1] ?? 0);
          ctx.lineTo(proj[b] ?? 0, proj[b + 1] ?? 0);
        }
        ctx.stroke();
      }
      for (let bucket = 0; bucket < 3; bucket++) {
        ctx.fillStyle = pointColors[bucket] ?? primary;
        for (let i = 0; i < active; i++) {
          const z = proj[i * 3 + 2] ?? 0;
          const b = z < -0.25 ? 0 : z < 0.3 ? 1 : 2;
          if (b !== bucket) continue;
          const s = 1 + (z + 1) * 0.75;
          ctx.fillRect((proj[i * 3] ?? 0) - s / 2, (proj[i * 3 + 1] ?? 0) - s / 2, s, s);
        }
      }
      for (const p of pulses) {
        if (moving) {
          p.t += dt * p.speed * 3.6;
          if (p.t >= 1) hop(p, p.to);
        }
        if (p.from >= active || p.to >= active) continue;
        const a = p.from * 3;
        const b = p.to * 3;
        const px = (proj[a] ?? 0) + ((proj[b] ?? 0) - (proj[a] ?? 0)) * p.t;
        const py = (proj[a + 1] ?? 0) + ((proj[b + 1] ?? 0) - (proj[a + 1] ?? 0)) * p.t;
        ctx.fillStyle = pulseHalo;
        ctx.beginPath();
        ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = pulseCore;
        ctx.beginPath();
        ctx.arc(px, py, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
    };
    draw(performance.now());

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      io.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
    };
  }, []);

  const toggle = () => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  };
  const restart = () => {
    rot.current = { x: START_X, y: START_Y };
    growth.current = reduced.current ? 1 : 0;
    pausedRef.current = reduced.current;
    setPaused(reduced.current);
  };
  const control =
    "inline-flex size-10 cursor-pointer items-center justify-center rounded-full border border-input bg-background/70 text-foreground backdrop-blur-sm transition-colors hover:border-primary hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className={cn("relative mx-auto aspect-square w-full max-w-[560px]", className)}>
      <div className="pointer-events-none absolute inset-[12%] rounded-full bg-primary/10 blur-3xl" />
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={t("Dekoracyjna animacja mózgu, niezależna od danych użytkownika")}
        className="absolute inset-0 size-full cursor-grab touch-pan-y active:cursor-grabbing"
      />
      <p className="pointer-events-none absolute bottom-1 left-1 max-w-[65%] rounded bg-background/80 px-2 py-1 text-[10px] text-muted-foreground">{t("Animacja poglądowa. Zapisane źródła i relacje sprawdzisz w panelu pamięci.")}</p>
      <div className="absolute bottom-1 right-1 flex gap-2 opacity-0 focus-within:opacity-100 pointer-events-none">
        <button type="button" onClick={toggle} className={control} aria-label={paused ? t("Wznów animację") : t("Wstrzymaj animację")}>
          {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
        </button>
        <button type="button" onClick={restart} className={control} aria-label={t("Uruchom animację od początku")}>
          <RotateCcw className="size-4" />
        </button>
      </div>
    </div>
  );
}
