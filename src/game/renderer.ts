/**
 * 2D Canvas 渲染（v3.5 · 严格 8 层弹幕绘制顺序 + 预渲染印章 + 敌人强剪影 + 敌我三维视觉隔离）：
 * 1. 深空背景 (#050814 低饱和网格与法阵)
 * 2. 地面冲锋红毯预警（Dasher 28px 宽红毯，0.8s 进度推进 + 末 150ms 闪白，压在脚下）
 * 3. 我方冷色星光符文弹幕与技能（半透明 0.45~0.58 无白芯，不抢敌弹视线）
 * 4. Boss P2 护盾水晶正弦双股能量锁链
 * 5. 四类分兵种敌人装甲本体（浮游魔眼 / 星轮棱镜炮台 / 绯红尖矛 + 突进4帧残影 / Boss奥术核心）+ 开火前摇收缩环 + 36×3px 细血条
 * 6. 玩家本体 + 施法微型六芒阵枪口闪光 + 蓄力收缩法阵
 * 7. lighter 混合几何碎片 / 十字星芒受击火花 / 空心六边形霜冻新星 / 双层旋转大招法阵
 * 8. 绝对顶层敌方弹幕预渲染印章（红玉 orb / 琥珀晶针 shard / 品红星芒 fireball，统一 55% #FFFFFF 白芯 + 1.5px 暗描边）
 */
import type { ActiveGestureV3, GameConfigV2, GesturePose, InputFrame } from '../types/game';
import {
  drawAnimeBolt,
  drawAnimeSky,
  drawBossDomainRing,
  drawCelMage,
  drawChargeSuction,
  drawChargeVignette,
  drawComicText,
  drawImpactFrame,
  drawInkShockwave,
  drawJaggedAura,
  drawMagicCircle,
  drawManaEmbers,
  drawScarfTrail,
  drawSpeedlines,
  drawCachedVignette,
  drawStarBurst,
  drawUltCutIn,
  drawUltSpeedlines,
  getMoveSpeed,
  tickAnimeVfx,
} from './animeVfx';
import { getUpgradeCount, type Drop, type Enemy, type EnemyBulletKind, type World } from './world';

export interface RenderInfo {
  input: InputFrame;
  fistHoldMs: number;
  fistHoldTargetMs: number;
  ultReady: boolean;
  activeGesture?: ActiveGestureV3;
  ultCharging?: boolean;
  ultChargeHoldRatio?: number;
  ultReadyToRelease?: boolean;
}

const TAU = Math.PI * 2;
const WINDUP_SEC = 0.28;

let reducedMotionQuery: MediaQueryList | null = null;
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (!reducedMotionQuery) {
    reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  }
  return reducedMotionQuery.matches;
}

const glowSpriteCache = new Map<string, HTMLCanvasElement>();
const bulletStampCache = new Map<string, HTMLCanvasElement>();
const starStampCache = new Map<string, HTMLCanvasElement>();

function getStarStamp(color: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cached = starStampCache.get(color);
  if (cached) return cached;
  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.translate(size / 2, size / 2);
  drawStarBurst(g, 16, color);
  starStampCache.set(color, canvas);
  return canvas;
}

function getGlowSprite(coreColor: string, glowColor: string, radius: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const r = Math.max(4, Math.round(radius));
  const key = `${coreColor}|${glowColor}|${r}`;
  const cached = glowSpriteCache.get(key);
  if (cached) return cached;

  const size = r * 5;
  const half = size / 2;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  const grad = g.createRadialGradient(half, half, r * 0.15, half, half, half);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.32, coreColor);
  grad.addColorStop(0.6, glowColor);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);

  glowSpriteCache.set(key, c);
  return c;
}

function drawPolygonPath(ctx: CanvasRenderingContext2D, sides: number, r: number, innerRatio?: number): void {
  ctx.beginPath();
  const total = innerRatio ? sides * 2 : sides;
  for (let i = 0; i < total; i += 1) {
    const a = (i / total) * TAU - Math.PI / 2;
    const rad = innerRatio && i % 2 === 1 ? r * innerRatio : r;
    const x = Math.cos(a) * rad;
    const y = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawHexagram(ctx: CanvasRenderingContext2D, r: number): void {
  for (const offset of [0, Math.PI / 3]) {
    ctx.beginPath();
    for (let i = 0; i < 3; i += 1) {
      const a = offset + (i / 3) * TAU - Math.PI / 2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }
}

/** 预渲染 32×32 Layer 8 敌方弹幕发光印章（无运行时 shadowBlur，稳 60fps）。 */
function getEnemyBulletStamp(kind: EnemyBulletKind, ringColor: string, radius: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const r = Math.max(5, Math.min(7, Math.round(radius)));
  const key = `${kind}|${ringColor}|${r}`;
  const cached = bulletStampCache.get(key);
  if (cached) return cached;

  const size = 32;
  const half = size / 2;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  const halo = g.createRadialGradient(half, half, r * 0.7, half, half, half - 1);
  halo.addColorStop(0, ringColor);
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  g.globalAlpha = 0.42;
  g.fillStyle = halo;
  g.beginPath();
  g.arc(half, half, half - 1, 0, TAU);
  g.fill();
  g.globalAlpha = 1;

  g.save();
  g.translate(half, half);
  if (kind === 'shard') {
    // 10×18px 胖菱形高速针弹（朝向 -Y，绘制时按速度旋转）
    g.fillStyle = ringColor;
    g.strokeStyle = 'rgba(5, 8, 20, 0.72)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, -r * 1.55);
    g.lineTo(r * 0.85, 0);
    g.lineTo(0, r * 1.25);
    g.lineTo(-r * 0.85, 0);
    g.closePath();
    g.fill();
    g.stroke();

    g.fillStyle = '#ffffff';
    g.beginPath();
    g.moveTo(0, -r * 0.88);
    g.lineTo(r * 0.44, 0);
    g.lineTo(0, r * 0.65);
    g.lineTo(-r * 0.44, 0);
    g.closePath();
    g.fill();
  } else if (kind === 'fireball') {
    // 4 齿旋转星芒弹（Boss / 扇形弹）
    drawPolygonPath(g, 4, r * 1.38, 0.56);
    g.fillStyle = ringColor;
    g.fill();
    g.strokeStyle = 'rgba(5, 8, 20, 0.72)';
    g.lineWidth = 1.5;
    g.stroke();

    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(0, 0, r * 0.54, 0, TAU);
    g.fill();
  } else {
    // 14px 慢速大玉（适合擦弹）
    g.fillStyle = ringColor;
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.fill();
    g.strokeStyle = 'rgba(5, 8, 20, 0.72)';
    g.lineWidth = 1.5;
    g.stroke();

    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(0, 0, r * 0.54, 0, TAU);
    g.fill();
  }
  g.restore();

  bulletStampCache.set(key, c);
  return c;
}

// ---------- Layer 1：深空低饱和背景 ----------
function drawBackground(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
  drawAnimeSky(ctx, w, h, t);
  drawManaEmbers(ctx);

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(t * 0.05);
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.1)';
  ctx.lineWidth = 1.2;
  const R = Math.min(w, h) * 0.34;
  for (const k of [1, 0.82, 0.52]) {
    ctx.beginPath();
    ctx.arc(0, 0, R * k, 0, TAU);
    ctx.stroke();
  }
  drawHexagram(ctx, R * 0.82);
  ctx.restore();
}

function drawTutorialBeacon(ctx: CanvasRenderingContext2D, world: World): void {
  if (!world.tutorial.active || world.tutorial.step !== 'move' || world.tutorial.mode === 'gesture') return;
  const { targetX: x, targetY: y } = world.tutorial;
  const pulse = 1 + Math.sin(world.elapsedSec * 5) * 0.1;

  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.arc(0, 0, 44 * pulse, world.elapsedSec, world.elapsedSec + TAU);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
  ctx.beginPath();
  ctx.arc(0, 0, 42, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#bae6fd';
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('移动到此法阵', 0, 62);
  ctx.restore();
}

// ---------- Layer 2：地面冲锋红毯预警（压在角色与弹幕下方） ----------
function drawDashWarningCarpets(ctx: CanvasRenderingContext2D, world: World): void {
  for (const e of world.enemies) {
    if (
      e.role !== 'dasher' ||
      e.dashPhase !== 'telegraph' ||
      e.dashTargetX === undefined ||
      e.dashTargetY === undefined
    ) {
      continue;
    }
    const ang = Math.atan2(e.dashTargetY - e.y, e.dashTargetX - e.x);
    const len = Math.hypot(world.width, world.height);
    const remainSec = Math.max(0, e.dashTimerSec ?? 0);
    const progress = Math.max(0, Math.min(1, 1 - remainSec / 0.8));
    const finalFlash = remainSec <= 0.15;
    const halfW = 14; // 宽 28px 冲锋红毯

    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.rotate(ang);

    // 红毯底色
    ctx.fillStyle = finalFlash ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 42, 95, 0.12)';
    ctx.fillRect(0, -halfW, len, halfW * 2);

    // 从后向前推进的充能填充条
    ctx.fillStyle = finalFlash ? 'rgba(255, 255, 255, 0.36)' : 'rgba(255, 42, 95, 0.28)';
    ctx.fillRect(0, -halfW, len * progress, halfW * 2);

    // 两侧虚线警示边框
    ctx.strokeStyle = finalFlash ? 'rgba(255, 255, 255, 0.9)' : 'rgba(255, 42, 95, 0.72)';
    ctx.lineWidth = finalFlash ? 2 : 1.5;
    if (!finalFlash) ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.moveTo(0, -halfW);
    ctx.lineTo(len, -halfW);
    ctx.moveTo(0, halfW);
    ctx.lineTo(len, halfW);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }
}

// ---------- Layer 3：我方冷色星光符文箭（低遮挡、无白芯） ----------
function drawPlayerBullets(ctx: CanvasRenderingContext2D, world: World): void {
  if (world.playerBullets.length === 0) return;
  ctx.save();
  for (const b of world.playerBullets) {
    const angle = Math.atan2(b.vy, b.vx) + Math.PI / 2;
    const primary = b.golden ? '#FACC15' : '#00E5FF';
    const tailColor = b.golden ? 'rgba(250, 204, 21, 0.22)' : 'rgba(0, 229, 255, 0.22)';

    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(angle);

    const tailLen = b.pierceStyle ? 26 : 14;
    ctx.fillStyle = tailColor;
    ctx.beginPath();
    ctx.moveTo(-2, 4);
    ctx.lineTo(2, 4);
    ctx.lineTo(0, 4 + tailLen);
    ctx.closePath();
    ctx.fill();

    if (b.pierceStyle) {
      ctx.strokeStyle = primary;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.lineTo(0, tailLen);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    drawAnimeBolt(ctx, !!b.golden, !!b.pierceStyle);
    ctx.restore();
  }
  ctx.restore();
}

// ---------- Layer 4：Boss P2 护盾水晶正弦双股能量锁链 ----------
function drawBossChains(ctx: CanvasRenderingContext2D, world: World): void {
  const t = world.elapsedSec;
  for (const e of world.enemies) {
    if (e.role !== 'crystal' || e.orbitOwnerId === undefined) continue;
    const boss = world.enemies.find((b) => b.id === e.orbitOwnerId);
    if (!boss) continue;

    const dx = boss.x - e.x;
    const dy = boss.y - e.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / dist;
    const ny = dx / dist;
    const segs = 14;

    ctx.save();
    for (const sign of [-1, 1]) {
      ctx.strokeStyle = sign === 1 ? 'rgba(56, 189, 248, 0.85)' : 'rgba(192, 132, 252, 0.65)';
      ctx.lineWidth = sign === 1 ? 2 : 1.5;
      ctx.beginPath();
      for (let i = 0; i <= segs; i += 1) {
        const f = i / segs;
        const amp = Math.sin(f * Math.PI) * 5.5;
        const wave = Math.sin(f * 10 - t * 8) * amp * sign;
        const px = e.x + dx * f + nx * wave;
        const py = e.y + dy * f + ny * wave;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // 流动符文菱形节点
    for (let i = 0; i < 3; i += 1) {
      const f = ((i / 3) + t * 0.65) % 1;
      const px = e.x + dx * f;
      const py = e.y + dy * f;
      ctx.fillStyle = '#bae6fd';
      ctx.beginPath();
      ctx.moveTo(px, py - 3.5);
      ctx.lineTo(px + 3.5, py);
      ctx.lineTo(px, py + 3.5);
      ctx.lineTo(px - 3.5, py);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

// ---------- Layer 5：四类敌人装甲本体 + 开火前摇收缩环 + 细血条 ----------
function drawWindupRing(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, windup: number, color: string): void {
  if (windup <= 0) return;
  ctx.save();
  const ringR = Math.max(4, r * 1.45 - windup * (r * 1.1));
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.35 + windup * 0.65;
  ctx.lineWidth = 1.5 + windup * 1.5;
  ctx.beginPath();
  ctx.arc(x, y, ringR, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawDasherSilhouette(ctx: CanvasRenderingContext2D, r: number, wingSpread: number, fill: string, rim: string): void {
  ctx.beginPath();
  ctx.moveTo(r * 1.28, 0);
  ctx.lineTo(-r * 0.15, r * 0.42 * wingSpread);
  ctx.lineTo(-r * 0.95, r * 0.95 * wingSpread);
  ctx.lineTo(-r * 0.45, 0);
  ctx.lineTo(-r * 0.95, -r * 0.95 * wingSpread);
  ctx.lineTo(-r * 0.15, -r * 0.42 * wingSpread);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#050814';
  ctx.stroke();

  ctx.strokeStyle = rim;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(r * 1.02, 0);
  ctx.lineTo(-r * 0.65, r * 0.65 * wingSpread);
  ctx.moveTo(r * 1.02, 0);
  ctx.lineTo(-r * 0.65, -r * 0.65 * wingSpread);
  ctx.stroke();
}

function drawEnemy(ctx: CanvasRenderingContext2D, e: Enemy, world: World): void {
  const flashing = e.flashMs >= 48;
  const frozen = world.frostFreezeSec > 0 && e.role !== 'dummy';
  const t = world.elapsedSec;
  const windup =
    !frozen && e.role !== 'dummy' && e.role !== 'dasher' && e.fireCd > 0 && e.fireCd <= WINDUP_SEC
      ? 1 - e.fireCd / WINDUP_SEC
      : 0;
  const aimToPlayer = Math.atan2(world.player.y - e.y, world.player.x - e.x);
  const outlineColor = '#050814';

  // Dasher 突进 4 帧递减残影
  if (e.role === 'dasher' && e.dashPhase === 'dash' && Math.hypot(e.vx, e.vy) > 40) {
    const facing = Math.atan2(e.vy, e.vx);
    for (let k = 1; k <= 4; k += 1) {
      ctx.save();
      ctx.globalAlpha = 0.28 * (1 - k / 5);
      ctx.translate(e.x - e.vx * 0.018 * k, e.y - e.vy * 0.018 * k);
      ctx.rotate(facing);
      drawDasherSilhouette(ctx, e.radius, 0.9, '#ff2a5f', '#fda4af');
      ctx.restore();
    }
  }

  ctx.save();
  ctx.translate(e.x, e.y);

  if (e.role === 'boss') {
    const p2 = e.bossPhase === 2;
    const rimColor = flashing ? '#ffffff' : frozen ? '#67e8f9' : p2 ? '#ff0099' : '#c084fc';
    const goldColor = flashing ? '#ffffff' : p2 ? '#ffb800' : '#d8b4fe';
    const armorFill = flashing ? '#ffffff' : p2 ? '#291020' : '#18112e';
    const armorExpand = p2 ? 12 : 0; // P2 破甲外层装甲外扩 12px

    ctx.save();
    ctx.rotate(p2 ? e.angle * 1.6 : e.angle);
    drawPolygonPath(ctx, 8, e.radius * 1.1 + armorExpand * 0.5, 0.85);
    ctx.fillStyle = armorFill;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = outlineColor;
    ctx.stroke();
    drawPolygonPath(ctx, 8, e.radius * 0.96 + armorExpand * 0.4, 0.82);
    ctx.lineWidth = 2;
    ctx.strokeStyle = rimColor;
    ctx.stroke();

    const petalExpand = 1 + windup * 0.16;
    for (let i = 0; i < 4; i += 1) {
      const a = (i / 4) * TAU;
      ctx.save();
      ctx.rotate(a);
      ctx.translate((e.radius * 1.16 + armorExpand) * petalExpand, 0);
      ctx.fillStyle = armorFill;
      ctx.strokeStyle = goldColor;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-6, 7);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, -7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    ctx.save();
    ctx.rotate(-e.angle * (p2 ? 2.1 : 1.4));
    ctx.strokeStyle = goldColor;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, e.radius * 0.68, 0, TAU);
    ctx.stroke();
    drawHexagram(ctx, e.radius * 0.64);
    ctx.restore();

    ctx.fillStyle = flashing ? '#ffffff' : '#090714';
    ctx.beginPath();
    ctx.arc(0, 0, e.radius * 0.42, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = rimColor;
    ctx.stroke();

    const eyeOff = e.radius * 0.12;
    const ex = Math.cos(aimToPlayer) * eyeOff;
    const ey = Math.sin(aimToPlayer) * eyeOff;
    ctx.fillStyle = windup > 0.35 ? '#ffffff' : '#ff2a5f';
    ctx.beginPath();
    ctx.ellipse(ex, ey, e.radius * (0.19 - windup * 0.05), e.radius * 0.09, aimToPlayer + Math.PI / 2, 0, TAU);
    ctx.fill();

    if (p2) {
      drawBossDomainRing(ctx, e.radius, t);
    }

    if (world.enemies.some((other) => other.role === 'crystal')) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, e.radius * 1.42, t, t + TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  } else if (e.role === 'crystal') {
    ctx.rotate(Math.sin(t * 2.5 + e.id) * 0.15);
    ctx.fillStyle = flashing ? '#ffffff' : '#0c2238';
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -e.radius * 1.25);
    ctx.lineTo(e.radius * 0.72, -e.radius * 0.2);
    ctx.lineTo(e.radius * 0.52, e.radius * 1.05);
    ctx.lineTo(0, e.radius * 1.25);
    ctx.lineTo(-e.radius * 0.52, e.radius * 1.05);
    ctx.lineTo(-e.radius * 0.72, -e.radius * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = flashing ? '#ffffff' : '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -e.radius * 0.95);
    ctx.lineTo(e.radius * 0.45, 0);
    ctx.lineTo(0, e.radius * 0.95);
    ctx.lineTo(-e.radius * 0.45, 0);
    ctx.closePath();
    ctx.stroke();
  } else if (e.role === 'dasher') {
    const facing =
      e.dashPhase === 'telegraph' && e.dashTargetX !== undefined && e.dashTargetY !== undefined
        ? Math.atan2(e.dashTargetY - e.y, e.dashTargetX - e.x)
        : Math.hypot(e.vx, e.vy) > 10
          ? Math.atan2(e.vy, e.vx)
          : Math.PI / 2;
    ctx.rotate(facing);

    const wingSpread = e.dashPhase === 'telegraph' ? 1.28 : e.dashPhase === 'dash' ? 0.9 : 1.0;
    const flameLen = e.dashPhase === 'dash' ? e.radius * 1.2 : e.dashPhase === 'telegraph' ? e.radius * 0.85 : e.radius * 0.45;
    ctx.fillStyle = e.dashPhase === 'telegraph' || e.dashPhase === 'dash' ? 'rgba(255, 42, 95, 0.78)' : 'rgba(251, 113, 133, 0.45)';
    ctx.beginPath();
    ctx.moveTo(-e.radius * 0.4, -5);
    ctx.lineTo(-e.radius * 0.4 - flameLen, 0);
    ctx.lineTo(-e.radius * 0.4, 5);
    ctx.closePath();
    ctx.fill();

    drawDasherSilhouette(
      ctx,
      e.radius,
      wingSpread,
      flashing ? '#ffffff' : '#2a1220',
      flashing ? '#ffffff' : frozen ? '#67e8f9' : '#ff2a5f',
    );
  } else if (e.role === 'dummy') {
    ctx.rotate(e.angle);
    drawPolygonPath(ctx, 4, e.radius);
    ctx.fillStyle = flashing ? '#ffffff' : '#0e253d';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = outlineColor;
    ctx.stroke();
    drawPolygonPath(ctx, 4, e.radius * 0.78);
    ctx.lineWidth = 2;
    ctx.strokeStyle = flashing ? '#ffffff' : '#00E5FF';
    ctx.stroke();
  } else if (e.type === 'floater') {
    const hoverFlicker = 0.75 + 0.25 * Math.sin(t * 18 + e.id);
    ctx.fillStyle = 'rgba(139, 92, 246, 0.35)';
    ctx.beginPath();
    ctx.moveTo(-6, e.radius * 0.75);
    ctx.lineTo(0, e.radius * (1.28 + hoverFlicker * 0.22));
    ctx.lineTo(6, e.radius * 0.75);
    ctx.closePath();
    ctx.fill();

    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(dir * (e.radius * 0.55), -e.radius * 0.52);
      ctx.lineTo(dir * (e.radius * 1.18), -e.radius * 0.15);
      ctx.lineTo(dir * (e.radius * 0.95), e.radius * 0.58);
      ctx.lineTo(dir * (e.radius * 0.45), e.radius * 0.45);
      ctx.closePath();
      ctx.fillStyle = flashing ? '#ffffff' : '#181930';
      ctx.fill();
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.strokeStyle = flashing ? '#ffffff' : frozen ? '#67e8f9' : '#a78bfa';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.fillStyle = flashing ? '#ffffff' : '#11182c';
    ctx.beginPath();
    ctx.arc(0, 0, e.radius * 0.76, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.strokeStyle = flashing ? '#ffffff' : frozen ? '#67e8f9' : windup > 0 ? '#ff2a5f' : '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, e.radius * 0.64, 0, TAU);
    ctx.stroke();

    const irisOff = e.radius * 0.18;
    const ix = Math.cos(aimToPlayer) * irisOff;
    const iy = Math.sin(aimToPlayer) * irisOff;
    ctx.fillStyle = flashing ? '#ffffff' : windup > 0.45 ? '#ffb800' : '#ff2a5f';
    ctx.beginPath();
    ctx.arc(ix, iy, e.radius * (0.31 - windup * 0.08), 0, TAU);
    ctx.fill();
    ctx.fillStyle = windup > 0.45 ? '#ffffff' : '#2a0612';
    ctx.beginPath();
    ctx.arc(ix, iy, e.radius * (0.14 + windup * 0.04), 0, TAU);
    ctx.fill();
  } else {
    ctx.rotate(e.angle);
    const petalOut = e.radius * (0.48 + windup * 0.28);
    for (let i = 0; i < 3; i += 1) {
      ctx.save();
      ctx.rotate((i / 3) * TAU);
      ctx.translate(0, -petalOut);
      ctx.fillStyle = flashing ? '#ffffff' : '#1f1538';
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -e.radius * 0.62);
      ctx.lineTo(e.radius * 0.46, 0);
      ctx.lineTo(0, e.radius * 0.26);
      ctx.lineTo(-e.radius * 0.46, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = flashing ? '#ffffff' : frozen ? '#67e8f9' : '#c084fc';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = flashing ? '#ffffff' : '#0f0a20';
    ctx.beginPath();
    ctx.arc(0, 0, e.radius * 0.48, 0, TAU);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = outlineColor;
    ctx.stroke();

    ctx.fillStyle = flashing ? '#ffffff' : windup > 0 ? '#ffb800' : '#a855f7';
    ctx.beginPath();
    ctx.arc(0, 0, e.radius * (0.24 + windup * 0.14), 0, TAU);
    ctx.fill();
    if (windup > 0.4) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, e.radius * 0.12, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();

  if (!flashing) {
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.fillStyle = 'rgba(5, 8, 20, 0.28)';
    ctx.beginPath();
    ctx.ellipse(e.radius * 0.16, e.radius * 0.2, e.radius * 0.72, e.radius * 0.5, 0.35, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(-e.radius * 0.12, -e.radius * 0.16, e.radius * 0.72, Math.PI * 1.05, Math.PI * 1.62);
    ctx.stroke();
    ctx.restore();
  }

  if (windup > 0) {
    drawWindupRing(ctx, e.x, e.y, e.radius, windup, e.type === 'spinner' ? '#FFB800' : '#FF2A5F');
  }

  if (e.hp < e.maxHp && e.role !== 'boss') {
    const wBar = 36;
    const hBar = 3;
    const bx = e.x - wBar / 2;
    const by = e.y - e.radius - 11;
    ctx.fillStyle = 'rgba(5, 8, 20, 0.85)';
    ctx.fillRect(bx - 1, by - 1, wBar + 2, hBar + 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(bx, by, wBar, hBar);
    ctx.fillStyle = e.role === 'crystal' ? '#38bdf8' : e.role === 'dasher' ? '#ff2a5f' : '#4ade80';
    ctx.fillRect(bx, by, wBar * Math.max(0, e.hp / e.maxHp), hBar);
  }
}

function drawDrop(ctx: CanvasRenderingContext2D, d: Drop, t: number): void {
  const pulse = 1 + Math.sin(t * 7 + d.id) * 0.12;
  const color = d.kind === 'energy' ? '#22e6ff' : d.kind === 'frenzy' ? '#f59e0b' : '#34d399';
  const glow =
    d.kind === 'energy'
      ? 'rgba(34,230,255,0.4)'
      : d.kind === 'frenzy'
        ? 'rgba(245,158,11,0.4)'
        : 'rgba(52,211,153,0.4)';
  const sprite = getGlowSprite(color, glow, d.radius * 0.65);
  if (sprite) {
    const s = sprite.width * pulse;
    ctx.drawImage(sprite, d.x - s / 2, d.y - s / 2, s, s);
  }
  ctx.save();
  ctx.translate(d.x, d.y);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(d.kind === 'energy' ? '⚡' : d.kind === 'frenzy' ? '🔥' : '🛡', 0, 1);
  ctx.restore();
}

function auraColor(pose: GesturePose, source: string, overdrive: boolean, frenzy: boolean, ultCharging: boolean): string {
  if (ultCharging || pose === 'fist') return '#ffb800';
  if (frenzy) return '#f59e0b';
  if (overdrive) return '#fde047';
  if (pose === 'pinch') return '#00e5ff';
  if (source === 'gesture') return 'rgba(134, 239, 172, 0.8)';
  return 'rgba(196, 181, 253, 0.65)';
}

// ---------- Layer 6：玩家本体与蓄力收缩法阵 ----------
function drawPlayer(ctx: CanvasRenderingContext2D, world: World, cfg: GameConfigV2, info: RenderInfo): void {
  const p = world.player;
  const t = world.elapsedSec;
  const blinking = p.invulnSec > 0 && Math.floor(p.invulnSec * 12) % 2 === 0;
  const flash = p.flashMs >= cfg.feedback.hitFlashMs * 3 - 20;
  const r = cfg.player.hitRadiusPx;
  const overdrive = getUpgradeCount(world, 'overdrive_combo') > 0 && world.combo >= 15;
  const frenzy = world.frenzySec > 0;
  const ultCharging = !!info.ultCharging;
  const chargeRatio = info.ultChargeHoldRatio ?? 0;
  const readyToRelease = !!info.ultReadyToRelease;

  drawMagicCircle(ctx, p.x, p.y, r + 8, t, ultCharging);
  drawScarfTrail(ctx, ultCharging);
  if (ultCharging) drawChargeSuction(ctx, p.x, p.y, t, chargeRatio);

  ctx.save();
  ctx.translate(p.x, p.y);
  if (blinking) ctx.globalAlpha = 0.45;

  if (ultCharging) drawJaggedAura(ctx, r + 10, t, readyToRelease);

  if (world.muzzleFlashMs > 0) {
    const mfAlpha = (world.muzzleFlashMs / 85) * 0.75;
    const mx = Math.cos(world.muzzleAngle) * (r + 16);
    const my = Math.sin(world.muzzleAngle) * (r + 16);
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(t * 9);
    ctx.strokeStyle = overdrive || frenzy ? `rgba(250, 204, 21, ${mfAlpha})` : `rgba(0, 229, 255, ${mfAlpha})`;
    ctx.lineWidth = 1.6;
    drawHexagram(ctx, 9);
    ctx.restore();
  }

  ctx.strokeStyle = 'rgba(253, 224, 71, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, r * cfg.grazeRadiusMultiplier, 0, TAU);
  ctx.stroke();

  if (world.shield > 0) {
    ctx.strokeStyle = '#050814';
    ctx.lineWidth = 3.4;
    drawPolygonPath(ctx, 6, r + 19);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.9)';
    ctx.lineWidth = 2;
    drawPolygonPath(ctx, 6, r + 19);
    ctx.stroke();
  }

  const pose: GesturePose =
    info.input.source === 'gesture'
      ? info.input.gesturePose
      : info.input.ultimateIntent
        ? 'fist'
        : info.input.basicAttackIntent
          ? 'pinch'
          : 'open_palm';
  const color = auraColor(pose, info.input.source, overdrive, frenzy, ultCharging);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, r + 13 + Math.sin(t * 4) * 1.5, 0, TAU);
  ctx.stroke();

  if (pose === 'pinch' && !ultCharging) {
    ctx.fillStyle = overdrive ? '#fde047' : '#00e5ff';
    for (let i = 0; i < 6; i += 1) {
      const a = t * 6 + (i / 6) * TAU;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * (r + 13), Math.sin(a) * (r + 13), 2.1, 0, TAU);
      ctx.fill();
    }
  }

  if (ultCharging) {
    const shrinkR = r + 42 - Math.min(1, chargeRatio) * 24;
    ctx.lineWidth = readyToRelease ? 3.5 : 2.5;
    ctx.strokeStyle = readyToRelease ? '#facc15' : '#ff2a5f';
    ctx.beginPath();
    ctx.arc(0, 0, shrinkR, 0, TAU);
    ctx.stroke();

    ctx.lineWidth = 3.5;
    ctx.strokeStyle = readyToRelease ? '#fef08a' : '#ff7adf';
    ctx.beginPath();
    ctx.arc(0, 0, r + 24, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, chargeRatio));
    ctx.stroke();

    if (readyToRelease) {
      ctx.fillStyle = '#fef08a';
      ctx.font = 'italic 800 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#050814';
      ctx.strokeText('🖐 张掌释放!', 0, -r - 34);
      ctx.fillText('🖐 张掌释放!', 0, -r - 34);
    }
  } else if (info.ultReady) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.55)';
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, r + 31, t, t + TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  drawCelMage(ctx, 24, flash, overdrive, frenzy);

  if (info.input.holdPosition && info.input.source === 'gesture') {
    ctx.strokeStyle = '#ffcc55';
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, r + 38, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

// ---------- Layer 8（绝对最顶层）：预渲染敌方弹幕发光印章 ----------
function drawEnemyBullets(ctx: CanvasRenderingContext2D, world: World): void {
  if (world.enemyBullets.length === 0) return;
  const frozen = world.frostFreezeSec > 0;
  const t = world.elapsedSec;

  // 批量绘制所有移动中敌弹尾迹（按冰冻/常规样式单次 stroke，大幅减少 draw calls）
  ctx.save();
  ctx.strokeStyle = frozen ? 'rgba(103, 232, 249, 0.25)' : 'rgba(255, 42, 95, 0.26)';
  ctx.lineWidth = 5.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  let hasTrail = false;
  for (const b of world.enemyBullets) {
    const spd = Math.hypot(b.vx, b.vy);
    if (spd > 20) {
      const nx = b.vx / spd;
      const ny = b.vy / spd;
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - nx * 9, b.y - ny * 9);
      hasTrail = true;
    }
  }
  if (hasTrail) ctx.stroke();
  ctx.restore();

  for (const b of world.enemyBullets) {
    const kind: EnemyBulletKind = b.bulletKind ?? 'orb';
    const ringColor = frozen
      ? '#67E8F9'
      : kind === 'shard'
        ? '#FFB800'
        : kind === 'fireball'
          ? '#FF0099'
          : '#FF2A5F';
    const r = Math.max(5, Math.min(7, b.r));

    const stamp = getEnemyBulletStamp(kind, ringColor, r);
    if (stamp) {
      if (kind === 'orb') {
        ctx.drawImage(stamp, b.x - stamp.width / 2, b.y - stamp.height / 2);
      } else {
        const ang = kind === 'shard' ? Math.atan2(b.vy, b.vx) + Math.PI / 2 : t * 7 + b.x * 0.05;
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(ang);
        ctx.drawImage(stamp, -stamp.width / 2, -stamp.height / 2);
        ctx.restore();
      }
    } else {
      ctx.fillStyle = ringColor;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(b.x, b.y, r * 0.54, 0, TAU);
      ctx.fill();
    }
  }
}

export function renderWorld(
  ctx: CanvasRenderingContext2D,
  world: World,
  cfg: GameConfigV2,
  info: RenderInfo,
  dpr: number,
): void {
  const { width: W, height: H } = world;
  const reducedMotion = prefersReducedMotion();
  tickAnimeVfx(world);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();

  if (!reducedMotion && world.shakeMs > 0) {
    const s = (world.shakeMs / Math.max(1, cfg.feedback.screenShakeMs)) * cfg.feedback.screenShakeIntensityPx;
    ctx.translate((Math.random() - 0.5) * s * 2, (Math.random() - 0.5) * s * 2);
  }

  if (!reducedMotion && world.impactFrameMs > 0 && world.phase === 'playing') {
    drawImpactFrame(ctx, world);
    ctx.restore();
    return;
  }

  // Layer 1：深空背景
  drawBackground(ctx, W, H, world.elapsedSec);
  const moveSpeed = getMoveSpeed();
  if (world.phase === 'playing' && moveSpeed > 220) {
    drawSpeedlines(ctx, W, H, Math.min(1, (moveSpeed - 220) / 420), world.elapsedSec);
  }
  drawTutorialBeacon(ctx, world);

  // Layer 2：地面冲锋红毯预警（压脚下）
  drawDashWarningCarpets(ctx, world);

  // Layer 3：我方冷色星光符文弹幕与技能
  drawPlayerBullets(ctx, world);
  for (const d of world.drops) drawDrop(ctx, d, world.elapsedSec);

  // Layer 4：Boss 水晶双股正弦能量锁链
  drawBossChains(ctx, world);

  // Layer 5：四类强剪影敌人装甲本体 + 开火前摇 + 细血条
  for (const e of world.enemies) drawEnemy(ctx, e, world);

  // Layer 6：玩家本体与蓄力收缩法阵
  if (world.phase !== 'title') drawPlayer(ctx, world, cfg, info);

  // Layer 7：lighter 混合几何碎片 / 连锁电弧 / 命中星芒 / 空心六边形霜冻新星 / 双层大招法阵
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  for (const arc of world.lightningArcs) {
    const alpha = Math.max(0, arc.life / arc.maxLife);
    const dx = arc.x2 - arc.x1;
    const dy = arc.y2 - arc.y1;
    const p1x = arc.x1 + dx * 0.33 + (Math.random() - 0.5) * 16;
    const p1y = arc.y1 + dy * 0.33 + (Math.random() - 0.5) * 16;
    const p2x = arc.x1 + dx * 0.67 + (Math.random() - 0.5) * 16;
    const p2y = arc.y1 + dy * 0.67 + (Math.random() - 0.5) * 16;

    ctx.strokeStyle = `rgba(125, 211, 252, ${alpha * 0.85})`;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(arc.x1, arc.y1);
    ctx.lineTo(p1x, p1y);
    ctx.lineTo(p2x, p2y);
    ctx.lineTo(arc.x2, arc.y2);
    ctx.stroke();
  }

  for (const sp of world.hitSparks) {
    const alpha = Math.max(0, sp.life / sp.maxLife);
    const sz = sp.size * (1.25 - alpha * 0.4);
    const stamp = getStarStamp(sp.color);
    ctx.globalAlpha = alpha;
    if (stamp) {
      const draw = sz * 2.4;
      ctx.drawImage(stamp, sp.x - draw / 2, sp.y - draw / 2, draw, draw);
    } else {
      ctx.save();
      ctx.translate(sp.x, sp.y);
      drawStarBurst(ctx, sz, sp.color);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;

  for (const s of world.shockwaves) {
    const alpha = Math.max(0, s.life / s.maxLife);
    ctx.save();
    ctx.translate(s.x, s.y);
    if (s.color === '#38bdf8') {
      ctx.globalAlpha = alpha * 0.55;
      ctx.strokeStyle = '#A5F3FC';
      ctx.lineWidth = 2.2;
      drawPolygonPath(ctx, 6, s.radius);
      ctx.stroke();
    } else {
      drawInkShockwave(ctx, s.radius, s.color ? s.color : '#a855f7', alpha * 0.9, s.maxRadius > 140 ? 4.2 : 2.2);

      if (s.maxRadius > 140) {
        ctx.globalAlpha = alpha * 0.28;
        ctx.strokeStyle = '#00E5FF';
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(2, s.radius - 10), 0, TAU);
        ctx.stroke();

        ctx.rotate(world.elapsedSec * 2.2);
        ctx.globalAlpha = alpha * 0.7;
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 1.8;
        drawHexagram(ctx, s.radius * 0.8);
        ctx.rotate(-world.elapsedSec * 3.4);
        ctx.strokeStyle = '#67e8f9';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, s.radius * 0.62, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  for (const pt of world.particles) {
    const alpha = Math.max(0, Math.min(1, pt.life / pt.maxLife)) * 0.82;
    const spd = Math.hypot(pt.vx, pt.vy);
    ctx.globalAlpha = alpha;
    if (spd > 90) {
      const nx = pt.vx / spd;
      const ny = pt.vy / spd;
      const len = Math.min(16, 5 + spd * 0.018);
      ctx.strokeStyle = pt.color;
      ctx.lineWidth = pt.size;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(pt.x - nx * len, pt.y - ny * len);
      ctx.stroke();
    } else {
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;

  // Layer 8（绝对最顶层）：高危敌方弹幕发光印章
  drawEnemyBullets(ctx, world);

  // 跳字伤害与反馈
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const ft of world.floatingTexts) {
    const alpha = Math.max(0, Math.min(1, ft.life / ft.maxLife));
    if (ft.comic) {
      drawComicText(ctx, ft.text, ft.x, ft.y, ft.scale, ft.color, alpha, ft.life / ft.maxLife);
    } else {
      ctx.globalAlpha = alpha;
      ctx.font = `700 ${Math.round(13 * ft.scale)}px system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
  }
  ctx.globalAlpha = 1;

  if (info.ultCharging && world.phase === 'playing') {
    drawChargeVignette(ctx, W, H, info.ultChargeHoldRatio ?? 0);
  }
  drawUltSpeedlines(ctx, world);
  drawUltCutIn(ctx, world);

  if (world.frostFreezeSec > 0 && world.phase === 'playing') {
    const a = Math.min(0.28, (world.frostFreezeSec / 2.5) * 0.28);
    drawCachedVignette(ctx, W, H, a, '56, 189, 248');
  }

  if (world.player.flashMs > cfg.feedback.hitFlashMs && world.phase === 'playing') {
    const a = Math.min(0.35, (world.player.flashMs / (cfg.feedback.hitFlashMs * 3)) * 0.35);
    drawCachedVignette(ctx, W, H, a, '255, 77, 109');
  }

  ctx.restore();
}
