import type { GhostEdge, GhostMemory } from "./types";

/**
 * Ghost visual engine: a perspective projection of a folded bilateral point cloud with
 * the memory graph inside. Seed, constants and drawing order match reference/index.html.
 */
interface Point {
  x: number;
  y: number;
  z: number;
}
interface CloudPoint extends Point {
  alpha: number;
  size: number;
}

const SOURCE_COLORS = new Map([
  ["Notatki", "#66e8f4"],
  ["Notes", "#66e8f4"],
  ["GitHub", "#a79af4"],
  ["Gmail", "#e5b26e"],
  ["Agent", "#76d6a5"],
  ["Dokumenty", "#79a7f6"],
  ["Documents", "#79a7f6"],
  ["Markdown", "#d7a1ee"],
  ["JSON", "#f1a09d"],
]);

export function sourceColor(source: string): string {
  const fixed = SOURCE_COLORS.get(source);
  if (fixed !== undefined) return fixed;
  let hash = 0;
  for (const c of source) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${String(hash % 360)} 67% 72%)`;
}

let brain: { cloud: CloudPoint[]; folds: Point[][] } | null = null;
function brainShape() {
  if (brain) return brain;
  let seed = 34983;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const cloud: CloudPoint[] = [];
  for (const side of [-1, 1])
    for (let i = 0; i < 850; i++) {
      const phi = Math.acos(2 * rand() - 1);
      const theta = 2 * Math.PI * rand();
      const fold =
        1 + 0.07 * Math.sin(theta * 9 + phi * 6) + 0.035 * Math.cos(phi * 17 - theta * 5);
      const x = side * 0.49 + Math.sin(phi) * Math.cos(theta) * 0.48 * fold;
      const y = Math.cos(phi) * 0.7 * fold;
      const z = Math.sin(phi) * Math.sin(theta) * 0.59 * fold;
      if (side * x < 0.035) continue;
      cloud.push({ x, y, z, alpha: 0.15 + rand() * 0.45, size: 0.6 + rand() * 1.05 });
    }
  const folds: Point[][] = [];
  for (const s of [-1, 1])
    for (let j = 0; j < 13; j++) {
      const points: Point[] = [];
      for (let k = 0; k <= 80; k++) {
        const a = (k / 80) * 2 * Math.PI;
        const p = 0.3 + j * 0.19 + 0.08 * Math.sin(a * 7 + j);
        const r = 1 + 0.055 * Math.sin(a * 9 + p * 6);
        const x = s * 0.49 + Math.sin(p) * Math.cos(a) * 0.475 * r;
        const y = Math.cos(p) * 0.705 * r;
        const z = Math.sin(p) * Math.sin(a) * 0.595 * r;
        if (s * x > 0.035) points.push({ x, y, z });
      }
      folds.push(points);
    }
  brain = { cloud, folds };
  return brain;
}

function nodePosition(i: number): Point {
  const phi = Math.acos(1 - 2 * ((i * 0.61803398875 + 0.19) % 1));
  const theta = i * 2.39996323 + 0.5;
  const s = i % 2 === 0 ? -1 : 1;
  return {
    x: s * 0.47 + Math.sin(phi) * Math.cos(theta) * 0.39,
    y: Math.cos(phi) * 0.6,
    z: Math.sin(phi) * Math.sin(theta) * 0.54,
  };
}

export interface Scene {
  memories: readonly GhostMemory[];
  visible: ReadonlySet<string>;
  edges: readonly GhostEdge[];
  selected: string | null;
  emptyLabel: string;
}

export class GhostEngine {
  autoRotate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  private angleY = -0.28;
  private angleX = 0.13;
  private zoom = 1;
  private width = 0;
  private height = 0;
  private hits: { id: string; x: number; y: number; r: number }[] = [];
  private drag: { x: number; y: number; lastX: number; lastY: number; moved: boolean } | null =
    null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private frame = 0;
  private previous = 0;
  private onScreen = true;
  private detach: (() => void) | null = null;

  constructor(
    private readonly scene: () => Scene,
    private readonly onSelect: (id: string) => void,
    private readonly onAutoRotate: (on: boolean) => void,
  ) {}

  attach(canvas: HTMLCanvasElement): void {
    this.stop();
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    const events = new AbortController();
    const { signal } = events;
    canvas.addEventListener("pointerdown", (e) => this.pointerDown(e), { signal });
    canvas.addEventListener("pointermove", (e) => this.pointerMove(e), { signal });
    canvas.addEventListener("pointerup", (e) => this.pointerUp(e), { signal });
    canvas.addEventListener("pointercancel", () => (this.drag = null), { signal });
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
      },
      { passive: false, signal },
    );
    canvas.addEventListener("keydown", (e) => this.key(e), { signal });
    document.addEventListener("visibilitychange", () => (this.previous = performance.now()), {
      signal,
    });
    const size = new ResizeObserver(() => this.resize());
    size.observe(canvas);
    // Embedded pages scroll: do not spend frames on a graph nobody sees.
    const screen = new IntersectionObserver((entries) => {
      this.onScreen = entries.at(-1)?.isIntersecting ?? true;
      this.previous = performance.now();
    });
    screen.observe(canvas);
    this.detach = () => {
      events.abort();
      size.disconnect();
      screen.disconnect();
    };
    this.resize();
    this.frame = requestAnimationFrame(this.animate);
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.detach?.();
    this.detach = null;
    this.drag = null;
  }

  setAutoRotate(on: boolean): void {
    this.autoRotate = on;
    this.onAutoRotate(on);
  }

  zoomBy(factor: number): void {
    this.zoom = Math.max(0.65, Math.min(1.8, this.zoom * factor));
    this.draw();
  }

  resetView(): void {
    this.angleY = -0.28;
    this.angleX = 0.13;
    this.zoom = 1;
    this.draw();
  }

  private readonly animate = (t: number) => {
    if (this.autoRotate && !this.drag && !document.hidden && this.onScreen)
      if (t - this.previous > 25) {
        this.angleY += Math.min(50, t - this.previous) * 0.00014;
        this.previous = t;
        this.draw();
      }
    this.frame = requestAnimationFrame(this.animate);
  };

  private pointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.drag = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
    this.canvas?.setPointerCapture(e.pointerId);
  }

  private pointerMove(e: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.moved = true;
    if (drag.moved) {
      this.setAutoRotate(false);
      this.angleY += (e.clientX - drag.lastX) * 0.009;
      this.tilt((e.clientY - drag.lastY) * 0.009);
      this.draw();
    }
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
  }

  private pointerUp(e: PointerEvent): void {
    const drag = this.drag;
    this.drag = null;
    if (!drag || drag.moved || !this.canvas) return;
    const box = this.canvas.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    const hit = [...this.hits].reverse().find((p) => Math.hypot(p.x - x, p.y - y) <= p.r);
    if (!hit) return;
    this.setAutoRotate(false);
    this.onSelect(hit.id);
  }

  private key(e: KeyboardEvent): void {
    const actions: Record<string, () => void> = {
      ArrowLeft: () => (this.angleY -= 0.12),
      ArrowRight: () => (this.angleY += 0.12),
      ArrowUp: () => this.tilt(-0.12),
      ArrowDown: () => this.tilt(0.12),
      "+": () => this.zoomBy(1.12),
      "-": () => this.zoomBy(1 / 1.12),
    };
    if (!Object.hasOwn(actions, e.key)) return;
    e.preventDefault();
    this.setAutoRotate(false);
    actions[e.key]?.();
    this.draw();
  }

  private tilt(by: number): void {
    this.angleX = Math.max(-1.3, Math.min(1.3, this.angleX + by));
  }

  private project(p: Point) {
    const cy = Math.cos(this.angleY);
    const sy = Math.sin(this.angleY);
    const cx = Math.cos(this.angleX);
    const sx = Math.sin(this.angleX);
    const xx = p.x * cy + p.z * sy;
    const zz = -p.x * sy + p.z * cy;
    const yy = p.y * cx - zz * sx;
    const z = p.y * sx + zz * cx;
    const perspective = 3.1 / (3.1 - z);
    const scale = this.unit() * perspective;
    return {
      x: this.width / 2 + xx * scale,
      y: this.height * 0.49 + yy * scale,
      z,
      scale: perspective,
    };
  }

  private unit(): number {
    return Math.min(this.width * 0.42, this.height * 0.61) * this.zoom;
  }

  private resize(): void {
    if (!this.canvas) return;
    const box = this.canvas.getBoundingClientRect();
    this.width = box.width;
    this.height = box.height;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(this.width * dpr));
    this.canvas.height = Math.max(1, Math.round(this.height * dpr));
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  draw(): void {
    const { ctx, width: W, height: H } = this;
    if (!ctx || !W || !H) return;
    const { cloud, folds } = brainShape();
    const scene = this.scene();
    const circle = (x: number, y: number, r: number) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
    };
    ctx.clearRect(0, 0, W, H);
    const unit = this.unit();
    ctx.save();
    ctx.translate(W / 2, H * 0.49);
    ctx.strokeStyle = "#4bb4cd16";
    ctx.lineWidth = 1;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.ellipse(0, 0, unit * (1.12 + k * 0.14), unit * (0.82 + k * 0.11), -0.18, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([2, 8]);
    ctx.strokeStyle = "#3d6c8133";
    ctx.beginPath();
    ctx.moveTo(-unit * 1.35, 0);
    ctx.lineTo(unit * 1.35, 0);
    ctx.moveTo(0, -unit * 0.93);
    ctx.lineTo(0, unit * 0.93);
    ctx.stroke();
    ctx.restore();

    for (const line of folds) {
      ctx.beginPath();
      line.forEach((point, i) => {
        const p = this.project(point);
        if (i) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      });
      ctx.strokeStyle = "rgba(57,161,188,0.12)";
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
    const dots = cloud
      .map((p) => ({ ...this.project(p), a: p.alpha, size: p.size }))
      .sort((a, b) => a.z - b.z);
    for (const p of dots) {
      ctx.fillStyle = `rgba(76,207,231,${String(p.a * (0.46 + Math.max(0, p.z) * 0.35))})`;
      circle(p.x, p.y, p.size * p.scale);
      ctx.fill();
    }

    const nodes = scene.memories
      .map((m, i) => ({ ...this.project(nodePosition(i)), m }))
      .filter((n) => scene.visible.has(n.m.id))
      .sort((a, b) => a.z - b.z);
    const byId = new Map(nodes.map((n) => [n.m.id, n]));
    for (const edge of scene.edges) {
      const a = byId.get(edge.a);
      const b = byId.get(edge.b);
      if (!a || !b) continue;
      const sim = edge.kind === "sim";
      ctx.strokeStyle = sim ? "#e8b96bad" : "#57d6eb56";
      ctx.lineWidth = sim ? 1.8 : 1;
      ctx.setLineDash(sim ? [6, 5] : []);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    this.hits = [];
    for (const p of nodes) {
      const color = sourceColor(p.m.source);
      const selected = p.m.id === scene.selected;
      const r = (selected ? 7 : 4.7) * p.scale;
      ctx.save();
      ctx.shadowBlur = selected ? 22 : 11;
      ctx.shadowColor = color;
      ctx.fillStyle = color;
      circle(p.x, p.y, r);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.6;
      circle(p.x, p.y, r + 4);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (selected) {
        ctx.strokeStyle = "#d5faff";
        circle(p.x, p.y, r + 8);
        ctx.stroke();
        ctx.font = "11px ui-monospace, monospace";
        const label = p.m.title.slice(0, 32);
        const labelWidth = ctx.measureText(label).width;
        const lx = Math.max(5, Math.min(W - labelWidth - 17, p.x + 13));
        const ly = Math.max(12, Math.min(H - 25, p.y - 22));
        ctx.fillStyle = "#061320ee";
        ctx.fillRect(lx, ly, labelWidth + 12, 21);
        ctx.strokeStyle = "#5ad3e6";
        ctx.strokeRect(lx, ly, labelWidth + 12, 21);
        ctx.fillStyle = "#d5faff";
        ctx.fillText(label, lx + 6, ly + 14);
      }
      ctx.restore();
      this.hits.push({ id: p.m.id, x: p.x, y: p.y, r: Math.max(12, r + 5) });
    }
    if (!nodes.length) {
      ctx.fillStyle = "#b8ccd8";
      ctx.textAlign = "center";
      ctx.font = "14px system-ui";
      ctx.fillText(scene.emptyLabel, W / 2, H * 0.88);
      ctx.textAlign = "start";
    }
  }
}
