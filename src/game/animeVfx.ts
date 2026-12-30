/**
 * Lightweight anime VFX helpers.
 * Geometric polygons and additive strokes only — no per-particle shadowBlur.
 */
import type { World } from './world';
import { emberCap, speedlineCount } from './perfCaps';

const TAU = Math.PI * 2;
const SCARF_MAX = 10;

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  spin: number;
  hue: number;
  petal: boolean;
}

interface TrailPoint {
  x: number;
  y: number;
}

const embers: Ember[] = [];
const scarf: TrailPoint[] = [];
let lastPx = 0;
let lastPy = 0;
let lastT = -1;
let speedSmooth = 0;
let arenaW = 0;
let arenaH = 0;
let backdropCache: HTMLCanvasElement | null = null;
let magicCircleCache: HTMLCanvasElement | null = null;
let magicCircleChargeCache: HTMLCanvasElement | null = null;
const vignetteCaches = new Map<string, HTMLCanvasElement>();

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function spawnEmber(w: number, h: number, anywhere: boolean): Ember {
  return {
    x: rand(0, w),
    y: anywhere ? rand(0, h) : h + rand(4, 28),
    vx: rand(-12, 12),
    vy: rand(-28, -10),
    size: rand(1.4, 3.4),
    rot: rand(0, TAU),
    spin: rand(-2.4, 2.4),
    hue: Math.random(),
    petal: Math.random() > 0.45,
  };
}

export function resetAnimeVfx(): void {
  embers.length = 0;
  scarf.length = 0;
  lastT = -1;
  speedSmooth = 0;
}

export function tickAnimeVfx(world: World): void {
  const t = world.elapsedSec;
  const dt = lastT < 0 ? 0.016 : Math.max(0, Math.min(0.05, t - lastT));
  lastT = t;

  const emberLimit = emberCap();
  if (arenaW !== world.width || arenaH !== world.height || embers.length === 0) {
    arenaW = world.width;
    arenaH = world.height;
    embers.length = 0;
    backdropCache = null;
    vignetteCaches.clear();
    for (let i = 0; i < emberLimit; i += 1) embers.push(spawnEmber(arenaW, arenaH, true));
  } else if (embers.length > emberLimit) {
    embers.length = emberLimit;
  }

  for (const ember of embers) {
    ember.x += ember.vx * dt + Math.sin(t * 1.4 + ember.rot) * 8 * dt;
    ember.y += ember.vy * dt;
    ember.rot += ember.spin * dt;
    if (ember.y < -12 || ember.x < -16 || ember.x > arenaW + 16) {
      Object.assign(ember, spawnEmber(arenaW, arenaH, false));
    }
  }

  const p = world.player;
  const dist = Math.hypot(p.x - lastPx, p.y - lastPy);
  const instSpeed = dt > 0 ? dist / dt : 0;
  speedSmooth += (instSpeed - speedSmooth) * Math.min(1, dt * 10);
  lastPx = p.x;
  lastPy = p.y;

  if (world.phase === 'title') {
    scarf.length = 0;
    return;
  }

  const head = scarf[0];
  const jump = head ? Math.hypot(p.x - head.x, p.y - head.y) : 0;
  if (jump > 46) {
    scarf.length = 0;
    scarf.push({ x: p.x, y: p.y });
  } else if (!head || jump > 2.4) {
    scarf.unshift({ x: p.x, y: p.y });
    if (scarf.length > SCARF_MAX) scarf.pop();
  } else {
    head.x = p.x;
    head.y = p.y;
  }
}

export function getMoveSpeed(): number {
  return speedSmooth;
}

function paintAnimeSky(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#12082a');
  sky.addColorStop(0.42, '#0a1030');
  sky.addColorStop(0.78, '#070b1c');
  sky.addColorStop(1, '#050814');
  ctx.fillStyle = sky;
  ctx.fillRect(-20, -20, w + 40, h + 40);

  ctx.fillStyle = 'rgba(255, 244, 214, 0.9)';
  ctx.beginPath();
  ctx.arc(w * 0.82, h * 0.14, Math.min(w, h) * 0.045, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#0a1030';
  ctx.beginPath();
  ctx.arc(w * 0.835, h * 0.128, Math.min(w, h) * 0.038, 0, TAU);
  ctx.fill();

  ctx.fillStyle = 'rgba(226, 232, 255, 0.5)';
  for (let i = 0; i < 28; i += 1) {
    const sx = ((i * 97) % 1000) / 1000 * w;
    const sy = ((i * 53) % 700) / 1000 * h * 0.55;
    ctx.fillRect(sx, sy, i % 5 === 0 ? 2 : 1.2, i % 5 === 0 ? 2 : 1.2);
  }

  const floor = ctx.createRadialGradient(w * 0.5, h * 0.72, 20, w * 0.5, h * 0.78, Math.max(w, h) * 0.55);
  floor.addColorStop(0, 'rgba(88, 56, 180, 0.16)');
  floor.addColorStop(0.55, 'rgba(24, 18, 64, 0.1)');
  floor.addColorStop(1, 'rgba(5, 8, 20, 0)');
  ctx.fillStyle = floor;
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.78, w * 0.48, h * 0.22, 0, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.045)';
  ctx.lineWidth = 1;
  const step = 56;
  ctx.beginPath();
  for (let x = 0; x <= w; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = 0; y <= h; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();
}

function ensureBackdrop(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (backdropCache && backdropCache.width === w && backdropCache.height === h) return backdropCache;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const g = canvas.getContext('2d');
  if (!g) return null;
  paintAnimeSky(g, w, h);
  backdropCache = canvas;
  return canvas;
}

export function drawAnimeSky(ctx: CanvasRenderingContext2D, w: number, h: number, _t: number): void {
  const cached = ensureBackdrop(w, h);
  if (cached) {
    ctx.drawImage(cached, 0, 0, w, h);
    return;
  }
  paintAnimeSky(ctx, w, h);
}

export function drawManaEmbers(ctx: CanvasRenderingContext2D): void {
  for (const ember of embers) {
    ctx.save();
    ctx.translate(ember.x, ember.y);
    ctx.rotate(ember.rot);
    if (ember.petal) {
      ctx.fillStyle = ember.hue > 0.66 ? 'rgba(255, 209, 102, 0.55)' : ember.hue > 0.33 ? 'rgba(244, 114, 182, 0.42)' : 'rgba(125, 211, 252, 0.5)';
      ctx.beginPath();
      ctx.ellipse(0, 0, ember.size * 1.5, ember.size * 0.7, 0, 0, TAU);
      ctx.fill();
    } else {
      ctx.fillStyle = ember.hue > 0.5 ? 'rgba(0, 240, 255, 0.7)' : 'rgba(255, 236, 170, 0.7)';
      ctx.beginPath();
      ctx.moveTo(0, -ember.size);
      ctx.lineTo(ember.size * 0.7, 0);
      ctx.lineTo(0, ember.size);
      ctx.lineTo(-ember.size * 0.7, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

export function drawSpeedlines(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  intensity: number,
  t: number,
): void {
  if (intensity <= 0.04) return;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const count = speedlineCount();
  ctx.save();
  ctx.strokeStyle = `rgba(226, 232, 255, ${0.08 + intensity * 0.28})`;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * TAU + t * 0.15;
    const inner = Math.min(w, h) * (0.34 + (i % 3) * 0.03);
    const outer = Math.hypot(w, h) * 0.62;
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
  }
  ctx.stroke();
  ctx.restore();
}

function bakeMagicCircle(charging: boolean): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const size = 192;
  const half = size / 2;
  const radius = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.translate(half, half);
  const glow = g.createRadialGradient(0, 0, 4, 0, 0, radius * 2.4);
  glow.addColorStop(0, charging ? 'rgba(255, 209, 102, 0.28)' : 'rgba(0, 240, 255, 0.2)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = glow;
  g.beginPath();
  g.arc(0, 0, radius * 2.4, 0, TAU);
  g.fill();
  g.strokeStyle = charging ? 'rgba(255, 209, 102, 0.9)' : 'rgba(0, 240, 255, 0.82)';
  g.lineWidth = 1.8;
  g.beginPath();
  g.arc(0, 0, radius * 2.15, 0, TAU);
  g.stroke();
  g.setLineDash([5, 7]);
  g.beginPath();
  g.arc(0, 0, radius * 1.78, 0, TAU);
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = charging ? 'rgba(255, 122, 223, 0.85)' : 'rgba(184, 41, 255, 0.78)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(0, 0, radius * 1.42, 0, TAU);
  g.stroke();
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * TAU;
    g.beginPath();
    g.moveTo(Math.cos(a) * radius * 1.42, Math.sin(a) * radius * 1.42);
    g.lineTo(Math.cos(a) * radius * 2.05, Math.sin(a) * radius * 2.05);
    g.stroke();
  }
  g.strokeStyle = 'rgba(255, 244, 214, 0.8)';
  g.lineWidth = 1.3;
  for (const offset of [0, Math.PI / 3]) {
    g.beginPath();
    for (let i = 0; i < 3; i += 1) {
      const a = offset + (i / 3) * TAU - Math.PI / 2;
      const px = Math.cos(a) * radius * 1.18;
      const py = Math.sin(a) * radius * 1.18;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.stroke();
  }
  return canvas;
}

export function drawMagicCircle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  t: number,
  charging: boolean,
): void {
  if (charging) {
    if (!magicCircleChargeCache) magicCircleChargeCache = bakeMagicCircle(true);
  } else if (!magicCircleCache) {
    magicCircleCache = bakeMagicCircle(false);
  }
  const stamp = charging ? magicCircleChargeCache : magicCircleCache;
  ctx.save();
  ctx.translate(x, y + radius * 0.55);
  ctx.scale(1, 0.42);
  ctx.rotate(t * 0.9);
  if (stamp) {
    const drawSize = radius * 5.1;
    ctx.drawImage(stamp, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
  }
  ctx.restore();
}

export function drawScarfTrail(ctx: CanvasRenderingContext2D, charging: boolean): void {
  if (scarf.length < 3) return;
  const left: TrailPoint[] = [];
  const right: TrailPoint[] = [];
  const mid: TrailPoint[] = [];
  for (let i = 0; i < scarf.length; i += 1) {
    const prev = scarf[Math.max(0, i - 1)];
    const next = scarf[Math.min(scarf.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const t = i / Math.max(1, scarf.length - 1);
    const half = 10.5 * (1 - t) + 2.2;
    const wave = Math.sin(i * 0.85 + scarf[0].x * 0.01) * (4.5 * (1 - t * 0.4));
    const cx = scarf[i].x + nx * wave;
    const cy = scarf[i].y + 10 + ny * wave;
    mid.push({ x: cx, y: cy });
    left.push({ x: cx + nx * half, y: cy + ny * half });
    right.push({ x: cx - nx * half, y: cy - ny * half });
  }

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(left[0].x, left[0].y);
  for (let i = 1; i < left.length; i += 1) ctx.lineTo(left[i].x, left[i].y);
  for (let i = right.length - 1; i >= 0; i -= 1) ctx.lineTo(right[i].x, right[i].y);
  ctx.closePath();
  ctx.fillStyle = charging ? 'rgba(255, 184, 0, 0.78)' : 'rgba(139, 92, 246, 0.78)';
  ctx.fill();
  ctx.strokeStyle = '#050814';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(mid[0].x, mid[0].y);
  for (let i = 1; i < mid.length; i += 1) ctx.lineTo(mid[i].x, mid[i].y);
  ctx.strokeStyle = charging ? 'rgba(255, 244, 180, 0.9)' : 'rgba(186, 230, 253, 0.85)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
}

export function drawJaggedAura(
  ctx: CanvasRenderingContext2D,
  radius: number,
  t: number,
  ready: boolean,
): void {
  const spikes = 14;
  ctx.save();
  ctx.rotate(t * 1.8);
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i += 1) {
    const a = (i / (spikes * 2)) * TAU;
    const jag = i % 2 === 0 ? radius * (1.55 + 0.18 * Math.sin(t * 14 + i)) : radius * 1.08;
    const px = Math.cos(a) * jag;
    const py = Math.sin(a) * jag;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = ready ? 'rgba(255, 209, 102, 0.22)' : 'rgba(255, 42, 95, 0.2)';
  ctx.fill();
  ctx.strokeStyle = '#050814';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.strokeStyle = ready ? '#ffe08a' : '#ff7adf';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

export function drawChargeSuction(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  t: number,
  ratio: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  const streaks = 12;
  for (let i = 0; i < streaks; i += 1) {
    const a = (i / streaks) * TAU + t * 1.4;
    const outer = 78 - ratio * 18 + (i % 3) * 6;
    const inner = 18 + (1 - ratio) * 8;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(255, 209, 102, 0.7)' : 'rgba(255, 122, 223, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * outer, Math.sin(a) * outer);
    ctx.lineTo(Math.cos(a + 0.18) * inner, Math.sin(a + 0.18) * inner);
    ctx.stroke();
  }
  ctx.restore();
}

function ensureVignette(w: number, h: number, rgb: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const key = `${Math.round(w)}x${Math.round(h)}|${rgb}`;
  const cached = vignetteCaches.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const g = canvas.getContext('2d');
  if (!g) return null;
  const vg = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.28, w / 2, h / 2, Math.max(w, h) * 0.72);
  vg.addColorStop(0, `rgba(${rgb}, 0)`);
  vg.addColorStop(1, `rgba(${rgb}, 1)`);
  g.fillStyle = vg;
  g.fillRect(0, 0, w, h);
  vignetteCaches.set(key, canvas);
  return canvas;
}

export function drawCachedVignette(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  alpha: number,
  rgb = '48, 8, 42',
): void {
  const cached = ensureVignette(w, h, rgb);
  if (!cached || alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.drawImage(cached, 0, 0, w, h);
  ctx.restore();
}

export function drawChargeVignette(ctx: CanvasRenderingContext2D, w: number, h: number, ratio: number): void {
  drawCachedVignette(ctx, w, h, 0.12 + ratio * 0.22);
}

export function drawCelMage(
  ctx: CanvasRenderingContext2D,
  radius: number,
  flash: boolean,
  overdrive: boolean,
  frenzy: boolean,
): void {
  const ink = '#050814';
  const light = flash ? '#ffffff' : overdrive ? '#fff3b0' : frenzy ? '#ffd27a' : '#9af6ff';
  const mid = flash ? '#ffffff' : overdrive ? '#f5c542' : frenzy ? '#f59e0b' : '#5b8cff';
  const shadow = flash ? '#dbeafe' : overdrive ? '#b45309' : frenzy ? '#9a3412' : '#312e81';

  ctx.save();
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.moveTo(-radius * 1.15, -radius * 0.1);
  ctx.quadraticCurveTo(-radius * 1.7, radius * 1.35, -radius * 0.2, radius * 1.55);
  ctx.quadraticCurveTo(radius * 0.9, radius * 1.2, radius * 1.05, radius * 0.15);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(0, radius * 0.15, radius * 0.95, radius * 1.12, 0, 0, TAU);
  ctx.fillStyle = mid;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = shadow;
  ctx.fillRect(0, -radius * 2, radius * 2, radius * 4);
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.ellipse(-radius * 0.28, -radius * 0.18, radius * 0.42, radius * 0.55, -0.4, 0, TAU);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.ellipse(0, radius * 0.15, radius * 0.95, radius * 1.12, 0, 0, TAU);
  ctx.stroke();

  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.arc(0, -radius * 0.55, radius * 0.72, 0, TAU);
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, -radius * 0.55, radius * 0.72, 0, TAU);
  ctx.clip();
  ctx.fillStyle = shadow;
  ctx.fillRect(radius * 0.08, -radius * 2, radius * 2, radius * 3);
  ctx.restore();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.3;
  ctx.beginPath();
  ctx.arc(0, -radius * 0.55, radius * 0.72, 0, TAU);
  ctx.stroke();

  ctx.fillStyle = flash ? '#ffffff' : '#1e1b4b';
  ctx.beginPath();
  ctx.moveTo(-radius * 1.15, -radius * 0.72);
  ctx.lineTo(radius * 1.15, -radius * 0.72);
  ctx.lineTo(radius * 0.18, -radius * 2.15);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.fillStyle = flash ? '#ffffff' : '#facc15';
  ctx.beginPath();
  ctx.arc(radius * 0.12, -radius * 1.55, 2.4, 0, TAU);
  ctx.fill();

  ctx.fillStyle = flash ? '#111827' : '#0f172a';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.22, -radius * 0.52, radius * 0.1, radius * 0.16, 0, 0, TAU);
  ctx.ellipse(radius * 0.24, -radius * 0.52, radius * 0.1, radius * 0.16, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-radius * 0.18, -radius * 0.58, radius * 0.045, 0, TAU);
  ctx.arc(radius * 0.28, -radius * 0.58, radius * 0.045, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(-radius * 0.18, -radius * 0.7, radius * 0.55, Math.PI * 1.05, Math.PI * 1.55);
  ctx.stroke();
  ctx.restore();
}

export function drawAnimeBolt(
  ctx: CanvasRenderingContext2D,
  golden: boolean,
  pierce: boolean,
): void {
  const aura = golden ? '#facc15' : '#00e5ff';
  const ink = '#050814';
  const len = pierce ? 18 : 13;

  ctx.fillStyle = golden ? 'rgba(250, 204, 21, 0.28)' : 'rgba(0, 229, 255, 0.28)';
  ctx.beginPath();
  ctx.moveTo(0, -len - 4);
  ctx.lineTo(6.2, 2);
  ctx.lineTo(0, len * 0.7);
  ctx.lineTo(-6.2, 2);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = aura;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(0, -len);
  ctx.lineTo(4.1, 0);
  ctx.lineTo(0, 7);
  ctx.lineTo(-4.1, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -len * 0.72);
  ctx.lineTo(1.7, 0);
  ctx.lineTo(0, 4.2);
  ctx.lineTo(-1.7, 0);
  ctx.closePath();
  ctx.fill();
}

export function drawStarBurst(
  ctx: CanvasRenderingContext2D,
  size: number,
  color: string,
): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * TAU - Math.PI / 2;
    const rad = i % 2 === 0 ? size : size * 0.38;
    const x = Math.cos(a) * rad;
    const y = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#050814';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

export function drawInkShockwave(
  ctx: CanvasRenderingContext2D,
  radius: number,
  color: string,
  alpha: number,
  thick: number,
): void {
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#050814';
  ctx.lineWidth = thick + 2.4;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = thick;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = Math.max(1, thick * 0.35);
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(2, radius - thick * 0.35), 0, TAU);
  ctx.stroke();
}

export function drawBossDomainRing(
  ctx: CanvasRenderingContext2D,
  radius: number,
  t: number,
): void {
  ctx.save();
  ctx.rotate(t * 1.35);
  ctx.strokeStyle = '#050814';
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 1.72, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = '#ff2a5f';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 1.72, 0, TAU);
  ctx.stroke();
  ctx.rotate(-t * 2.4);
  ctx.strokeStyle = '#c084fc';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([7, 6]);
  ctx.beginPath();
  ctx.arc(0, 0, radius * 1.98, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * TAU;
    ctx.save();
    ctx.rotate(a);
    ctx.translate(radius * 1.98, 0);
    ctx.fillStyle = '#f472b6';
    ctx.strokeStyle = '#050814';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.lineTo(4, 0);
    ctx.lineTo(0, 4);
    ctx.lineTo(-4, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

export function drawComicText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  scale: number,
  color: string,
  alpha: number,
  lifeRatio: number,
): void {
  const bounce = Math.sin(Math.min(1, (1 - lifeRatio) * 3.2) * Math.PI) * 8;
  const size = Math.round(15 * scale);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y - bounce);
  ctx.rotate(-0.08);
  ctx.font = `italic 900 ${size}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3.5, size * 0.28);
  ctx.strokeStyle = '#050814';
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

export function drawImpactFrame(ctx: CanvasRenderingContext2D, world: World): void {
  const { width: w, height: h } = world;
  ctx.fillStyle = '#050505';
  ctx.fillRect(-20, -20, w + 40, h + 40);

  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let i = 0; i < 28; i += 1) {
    const a = (i / 28) * TAU;
    ctx.moveTo(w * 0.5 + Math.cos(a) * 40, h * 0.5 + Math.sin(a) * 40);
    ctx.lineTo(w * 0.5 + Math.cos(a) * Math.hypot(w, h), h * 0.5 + Math.sin(a) * Math.hypot(w, h));
  }
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 3;
  for (const e of world.enemies) {
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.radius * 1.15, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }
  const p = world.player;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 18, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(p.x - 16, p.y - 10);
  ctx.lineTo(p.x + 16, p.y - 10);
  ctx.lineTo(p.x + 2, p.y - 34);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

export function drawUltCutIn(ctx: CanvasRenderingContext2D, world: World): void {
  if (world.cutInMs <= 0 || world.impactFrameMs > 0) return;
  const maxMs = Math.max(1, world.cutInMaxMs);
  const elapsed = maxMs - world.cutInMs;
  const sweep = Math.min(1, elapsed / 80);
  const fade = world.cutInMs < 90 ? world.cutInMs / 90 : 1;
  const alpha = sweep * fade;
  const { width: w, height: h } = world;
  const slide = (1 - sweep) * w * 0.35;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(w * 0.5 + slide, h * 0.42);
  ctx.rotate(-0.18);

  ctx.fillStyle = 'rgba(5, 8, 20, 0.82)';
  ctx.strokeStyle = '#050814';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-w * 0.62, -34);
  ctx.lineTo(w * 0.62, -46);
  ctx.lineTo(w * 0.58, 40);
  ctx.lineTo(-w * 0.66, 50);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.save();
  ctx.translate(-w * 0.28, 2);
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.ellipse(0, 0, 34, 16, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#050814';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.fillStyle = '#00e5ff';
  ctx.beginPath();
  ctx.arc(2, 0, 10, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#050814';
  ctx.beginPath();
  ctx.arc(3, 0, 4.5, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(6, -3, 2.2, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-46, 0);
  ctx.lineTo(46, 0);
  ctx.stroke();
  ctx.restore();

  ctx.font = 'italic 900 28px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#050814';
  ctx.strokeText('「奥义 · 星陨秘术!!」', -w * 0.16, 2);
  ctx.fillStyle = '#fff4c2';
  ctx.fillText('「奥义 · 星陨秘术!!」', -w * 0.16, 2);
  ctx.restore();
}

export function drawUltSpeedlines(ctx: CanvasRenderingContext2D, world: World): void {
  if (world.cutInMs <= 0) return;
  const alpha = Math.min(0.55, world.cutInMs / 400);
  drawSpeedlines(ctx, world.width, world.height, alpha, world.elapsedSec * 4);
}
