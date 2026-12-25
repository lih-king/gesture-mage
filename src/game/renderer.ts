/**
 * 2D Canvas 渲染（v2）：
 * - 深空奥术霓虹视觉（#070B19）+ 预渲染离屏光晕贴图（零逐帧 shadowBlur 开销，稳 60FPS）
 * - 教学信标环、冲刺怪 0.8s 红色激光预警、Boss「奥术核心」与 P2 护盾水晶能量连线
 * - 连锁电弧、3 种掉落物、护盾六边形力场、霜冻停火冰霜滤镜、跳字伤害与连击反馈
 */
import type { GameConfigV2, GesturePose, InputFrame } from '../types/game';
import { getUpgradeCount, type Drop, type Enemy, type World } from './world';

export interface RenderInfo {
  input: InputFrame;
  fistHoldMs: number;
  fistHoldTargetMs: number;
  ultReady: boolean;
}

const TAU = Math.PI * 2;

// 预渲染光晕贴图缓存：避免每颗子弹重复触发高开销 shadowBlur
const glowSpriteCache = new Map<string, HTMLCanvasElement>();

function getGlowSprite(coreColor: string, glowColor: string, radius: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const r = Math.max(4, Math.round(radius));
  const key = `${coreColor}|${glowColor}|${r}`;
  const cached = glowSpriteCache.get(key);
  if (cached) return cached;

  const size = r * 6;
  const half = size / 2;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return null;

  const grad = g.createRadialGradient(half, half, r * 0.15, half, half, half);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.28, coreColor);
  grad.addColorStop(0.55, glowColor);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);

  glowSpriteCache.set(key, c);
  return c;
}

function drawBackground(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.42, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
  bg.addColorStop(0, '#131b3a');
  bg.addColorStop(0.55, '#070b19');
  bg.addColorStop(1, '#03050c');
  ctx.fillStyle = bg;
  ctx.fillRect(-20, -20, w + 40, h + 40);

  // 奥术透视网格
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.055)';
  ctx.lineWidth = 1;
  const step = 52;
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

  // 中央旋转六芒法阵
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(t * 0.07);
  ctx.strokeStyle = 'rgba(139, 92, 246, 0.14)';
  ctx.lineWidth = 1.5;
  const R = Math.min(w, h) * 0.34;
  for (const k of [1, 0.82, 0.52]) {
    ctx.beginPath();
    ctx.arc(0, 0, R * k, 0, TAU);
    ctx.stroke();
  }
  for (const offset of [0, Math.PI / 3]) {
    ctx.beginPath();
    for (let i = 0; i < 3; i += 1) {
      const a = offset + (i / 3) * TAU;
      const x = Math.cos(a) * R * 0.82;
      const y = Math.sin(a) * R * 0.82;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function drawTutorialBeacon(ctx: CanvasRenderingContext2D, world: World): void {
  if (!world.tutorial.active || world.tutorial.step !== 'move') return;
  const { targetX: x, targetY: y } = world.tutorial;
  const pulse = 1 + Math.sin(world.elapsedSec * 5) * 0.1;

  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.arc(0, 0, 44 * pulse, world.elapsedSec, world.elapsedSec + TAU);
  ctx.stroke();
  ctx.setLineDash([]);

  const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, 42);
  grad.addColorStop(0, 'rgba(56, 189, 248, 0.38)');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 42, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#bae6fd';
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('移动到此法阵', 0, 62);
  ctx.restore();
}

function drawEnemy(ctx: CanvasRenderingContext2D, e: Enemy, world: World): void {
  const flashing = e.flashMs > 0;
  const frozen = world.frostFreezeSec > 0 && e.role !== 'dummy';

  // 冲刺怪 0.8s 红色激光线预警
  if (e.role === 'dasher' && e.dashPhase === 'telegraph' && e.dashTargetX !== undefined && e.dashTargetY !== undefined) {
    const ang = Math.atan2(e.dashTargetY - e.y, e.dashTargetX - e.x);
    const len = Math.hypot(world.width, world.height);
    const blink = 0.45 + 0.55 * Math.abs(Math.sin(world.elapsedSec * 22));
    ctx.save();
    ctx.strokeStyle = `rgba(251, 113, 133, ${0.75 * blink})`;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.moveTo(e.x, e.y);
    ctx.lineTo(e.x + Math.cos(ang) * len, e.y + Math.sin(ang) * len);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Boss P2 护盾水晶能量连线
  if (e.role === 'crystal' && e.orbitOwnerId !== undefined) {
    const boss = world.enemies.find((b) => b.id === e.orbitOwnerId);
    if (boss) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(e.x, e.y);
      ctx.lineTo(boss.x, boss.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(e.angle);

  if (e.role === 'boss') {
    const p2 = e.bossPhase === 2;
    const outerColor = flashing ? '#ffffff' : frozen ? '#67e8f9' : p2 ? '#f43f5e' : '#a855f7';
    // 外环锯齿星轮
    ctx.strokeStyle = outerColor;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * TAU;
      const r = i % 2 === 0 ? e.radius * 1.18 : e.radius * 0.85;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fillStyle = flashing ? '#ffffff' : p2 ? 'rgba(244, 63, 94, 0.25)' : 'rgba(168, 85, 247, 0.25)';
    ctx.fill();
    ctx.stroke();

    // 内核
    const core = ctx.createRadialGradient(0, 0, 4, 0, 0, e.radius * 0.72);
    core.addColorStop(0, '#ffffff');
    core.addColorStop(0.45, outerColor);
    core.addColorStop(1, 'rgba(15, 23, 42, 0.9)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, e.radius * 0.72, 0, TAU);
    ctx.fill();

    // 有护盾水晶时显示减伤力场环
    if (world.enemies.some((other) => other.role === 'crystal')) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, e.radius * 1.35, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  } else if (e.role === 'crystal') {
    ctx.fillStyle = flashing ? '#ffffff' : '#38bdf8';
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * TAU;
      const r = i % 2 === 0 ? e.radius : e.radius * 0.72;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (e.role === 'dasher') {
    ctx.fillStyle = flashing ? '#ffffff' : frozen ? '#67e8f9' : '#fb7185';
    ctx.beginPath();
    ctx.moveTo(e.radius * 1.25, 0);
    ctx.lineTo(-e.radius * 0.9, e.radius * 0.85);
    ctx.lineTo(-e.radius * 0.45, 0);
    ctx.lineTo(-e.radius * 0.9, -e.radius * 0.85);
    ctx.closePath();
    ctx.fill();
  } else if (e.role === 'dummy') {
    ctx.fillStyle = flashing ? '#ffffff' : '#38bdf8';
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -e.radius);
    ctx.lineTo(e.radius * 0.85, 0);
    ctx.lineTo(0, e.radius);
    ctx.lineTo(-e.radius * 0.85, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (e.type === 'floater') {
    ctx.fillStyle = flashing ? '#ffffff' : frozen ? '#67e8f9' : '#22e6ff';
    ctx.beginPath();
    ctx.arc(0, 0, e.radius, 0, TAU);
    ctx.fill();
    ctx.fillStyle = flashing ? '#ffffff' : 'rgba(4, 20, 40, 0.82)';
    ctx.beginPath();
    ctx.arc(0, 0, e.radius * 0.45, 0, TAU);
    ctx.fill();
  } else {
    ctx.fillStyle = flashing ? '#ffffff' : frozen ? '#67e8f9' : '#a855f7';
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * TAU - Math.PI / 2;
      const r = i % 2 === 0 ? e.radius * 1.15 : e.radius * 0.55;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();

  // 普通/精英血条（Boss 血条由顶栏 HUD 渲染，也保留细微头顶条）
  if (e.hp < e.maxHp && e.role !== 'boss') {
    const wBar = e.radius * 2.2;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(e.x - wBar / 2, e.y - e.radius - 12, wBar, 4);
    ctx.fillStyle = e.role === 'crystal' ? '#38bdf8' : e.role === 'dasher' ? '#fb7185' : '#4ade80';
    ctx.fillRect(e.x - wBar / 2, e.y - e.radius - 12, wBar * Math.max(0, e.hp / e.maxHp), 4);
  }
}

function drawDrop(ctx: CanvasRenderingContext2D, d: Drop, t: number): void {
  const pulse = 1 + Math.sin(t * 7 + d.id) * 0.12;
  const color = d.kind === 'energy' ? '#22e6ff' : d.kind === 'frenzy' ? '#f59e0b' : '#34d399';
  const glow = d.kind === 'energy' ? 'rgba(34,230,255,0.45)' : d.kind === 'frenzy' ? 'rgba(245,158,11,0.45)' : 'rgba(52,211,153,0.45)';
  const sprite = getGlowSprite(color, glow, d.radius * 0.7);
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

function auraColor(pose: GesturePose, source: string, overdrive: boolean, frenzy: boolean): string {
  if (pose === 'fist') return '#ff3ec8';
  if (frenzy) return '#f59e0b';
  if (overdrive) return '#fde047';
  if (pose === 'pinch') return '#22e6ff';
  if (source === 'gesture') return 'rgba(134, 239, 172, 0.85)';
  return 'rgba(196, 181, 253, 0.65)';
}

function drawPlayer(ctx: CanvasRenderingContext2D, world: World, cfg: GameConfigV2, info: RenderInfo): void {
  const p = world.player;
  const t = world.elapsedSec;
  const blinking = p.invulnSec > 0 && Math.floor(p.invulnSec * 12) % 2 === 0;
  const flash = p.flashMs > 0;
  const r = cfg.player.hitRadiusPx;
  const overdrive = getUpgradeCount(world, 'overdrive_combo') > 0 && world.combo >= 15;
  const frenzy = world.frenzySec > 0;

  ctx.save();
  ctx.translate(p.x, p.y);
  if (blinking) ctx.globalAlpha = 0.45;

  // 擦弹参考虚线圈（2.4r）
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, r * cfg.grazeRadiusMultiplier, 0, TAU);
  ctx.stroke();

  // 护盾六边形力场
  if (world.shield > 0) {
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.78)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = t * 0.9 + (i / 6) * TAU;
      const rad = r + 19;
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.stroke();
  }

  // 手势状态光环
  const pose: GesturePose =
    info.input.source === 'gesture'
      ? info.input.gesturePose
      : info.input.ultimateIntent
        ? 'fist'
        : info.input.basicAttackIntent
          ? 'pinch'
          : 'open_palm';
  const color = auraColor(pose, info.input.source, overdrive, frenzy);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, r + 13 + Math.sin(t * 4) * 1.5, 0, TAU);
  ctx.stroke();

  if (pose === 'pinch') {
    ctx.fillStyle = overdrive ? '#fde047' : '#9bf6ff';
    for (let i = 0; i < 6; i += 1) {
      const a = t * 6 + (i / 6) * TAU;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * (r + 13), Math.sin(a) * (r + 13), 2.3, 0, TAU);
      ctx.fill();
    }
  }

  if (pose === 'fist' || (info.input.ultimateIntent && info.ultReady)) {
    const progress = Math.min(1, info.fistHoldMs / Math.max(1, info.fistHoldTargetMs));
    ctx.lineWidth = 4;
    ctx.strokeStyle = info.ultReady ? '#ff3ec8' : 'rgba(255, 62, 200, 0.35)';
    ctx.beginPath();
    ctx.arc(0, 0, r + 24, -Math.PI / 2, -Math.PI / 2 + TAU * (info.input.source === 'gesture' ? progress : 1));
    ctx.stroke();
  }

  if (info.ultReady) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(155, 246, 255, 0.55)';
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, r + 31, t, t + TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 法师本体
  const body = ctx.createRadialGradient(0, 0, 1, 0, 0, r + 5);
  body.addColorStop(0, '#ffffff');
  body.addColorStop(0.45, flash ? '#ffb3c1' : overdrive ? '#fef08a' : '#8ff6ff');
  body.addColorStop(1, flash ? '#ff4d6d' : frenzy ? '#f59e0b' : '#6d4aff');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, r + 5, 0, TAU);
  ctx.fill();

  // 法师帽
  ctx.fillStyle = flash ? '#ffffff' : '#5b34d6';
  ctx.beginPath();
  ctx.moveTo(-r - 4, -r + 1);
  ctx.lineTo(r + 4, -r + 1);
  ctx.lineTo(1, -r - 16);
  ctx.closePath();
  ctx.fill();

  // 丢帧保护提示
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

export function renderWorld(
  ctx: CanvasRenderingContext2D,
  world: World,
  cfg: GameConfigV2,
  info: RenderInfo,
  dpr: number,
): void {
  const { width: W, height: H } = world;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();

  if (world.shakeMs > 0) {
    const s = (world.shakeMs / Math.max(1, cfg.feedback.screenShakeMs)) * cfg.feedback.screenShakeIntensityPx;
    ctx.translate((Math.random() - 0.5) * s * 2, (Math.random() - 0.5) * s * 2);
  }

  drawBackground(ctx, W, H, world.elapsedSec);
  drawTutorialBeacon(ctx, world);

  // 掉落物
  for (const d of world.drops) drawDrop(ctx, d, world.elapsedSec);

  // 敌人
  for (const e of world.enemies) drawEnemy(ctx, e, world);

  // 连锁电弧
  for (const arc of world.lightningArcs) {
    const alpha = Math.max(0, arc.life / arc.maxLife);
    ctx.save();
    ctx.strokeStyle = `rgba(96, 165, 250, ${alpha})`;
    ctx.lineWidth = 3 * alpha + 1;
    ctx.beginPath();
    ctx.moveTo(arc.x1, arc.y1);
    const mx = (arc.x1 + arc.x2) * 0.5 + (Math.random() - 0.5) * 18;
    const my = (arc.y1 + arc.y2) * 0.5 + (Math.random() - 0.5) * 18;
    ctx.lineTo(mx, my);
    ctx.lineTo(arc.x2, arc.y2);
    ctx.stroke();
    ctx.restore();
  }

  // 玩家法球（离屏光晕贴图）
  const cyanOrb = getGlowSprite('#22e6ff', 'rgba(34, 230, 255, 0.45)', cfg.player.basicRadiusPx);
  const goldOrb = getGlowSprite('#fde047', 'rgba(250, 204, 21, 0.5)', cfg.player.basicRadiusPx);
  for (const b of world.playerBullets) {
    const sprite = b.golden ? goldOrb : cyanOrb;
    if (sprite) {
      ctx.drawImage(sprite, b.x - sprite.width / 2, b.y - sprite.height / 2);
    } else {
      ctx.fillStyle = b.golden ? '#fde047' : '#d8fbff';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.fill();
    }
  }

  // 敌方弹幕（离屏光晕贴图）
  const pinkBullet = getGlowSprite('#ff7adf', 'rgba(255, 62, 200, 0.45)', 5.5);
  const purpleBullet = getGlowSprite('#c084fc', 'rgba(192, 132, 252, 0.48)', 6);
  const frozenBullet = getGlowSprite('#67e8f9', 'rgba(103, 232, 249, 0.45)', 5.5);
  const frozen = world.frostFreezeSec > 0;
  for (const b of world.enemyBullets) {
    const sprite = frozen ? frozenBullet : b.tint === '#c084fc' ? purpleBullet : pinkBullet;
    if (sprite) {
      const scale = b.r / 5.5;
      const w = sprite.width * scale;
      const h = sprite.height * scale;
      ctx.drawImage(sprite, b.x - w / 2, b.y - h / 2, w, h);
    } else {
      ctx.fillStyle = frozen ? '#67e8f9' : '#ff7adf';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.fill();
    }
  }

  // 冲击波环
  for (const s of world.shockwaves) {
    const alpha = Math.max(0, s.life / s.maxLife);
    ctx.strokeStyle = s.color ? s.color : `rgba(155, 246, 255, ${alpha})`;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 10 * alpha + 2;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.radius, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 62, 200, ${alpha * 0.6})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.radius * 0.82, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // 粒子
  for (const pt of world.particles) {
    ctx.globalAlpha = Math.max(0, Math.min(1, pt.life / pt.maxLife));
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (world.phase !== 'title') drawPlayer(ctx, world, cfg, info);

  // 跳字伤害与反馈
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const ft of world.floatingTexts) {
    const alpha = Math.max(0, Math.min(1, ft.life / ft.maxLife));
    ctx.globalAlpha = alpha;
    ctx.font = `700 ${Math.round(13 * ft.scale)}px system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, ft.x, ft.y);
  }
  ctx.globalAlpha = 1;

  // 霜冻新星屏幕冰霜边缘
  if (world.frostFreezeSec > 0 && world.phase === 'playing') {
    const a = Math.min(0.28, (world.frostFreezeSec / 2.5) * 0.28);
    const fg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72);
    fg.addColorStop(0, 'rgba(56, 189, 248, 0)');
    fg.addColorStop(1, `rgba(56, 189, 248, ${a})`);
    ctx.fillStyle = fg;
    ctx.fillRect(-20, -20, W + 40, H + 40);
  }

  // 玩家受击红闪
  if (world.player.flashMs > cfg.feedback.hitFlashMs && world.phase === 'playing') {
    const a = Math.min(0.35, (world.player.flashMs / (cfg.feedback.hitFlashMs * 3)) * 0.35);
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.7);
    vg.addColorStop(0, 'rgba(255, 77, 109, 0)');
    vg.addColorStop(1, `rgba(255, 77, 109, ${a})`);
    ctx.fillStyle = vg;
    ctx.fillRect(-20, -20, W + 40, H + 40);
  }

  ctx.restore();
}
