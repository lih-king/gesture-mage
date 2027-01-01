/**
 * 战斗结算（v2）：
 * - 穿透（pierce_ray）与连锁电弧（chain_arc）
 * - 擦弹（2.4r）+ 擦弹充能（graze_charge）+ 连击倍率
 * - 护盾抵挡（shield）+ 霜冻新星（frost_nova）+ 扩域冲击（wide_pulse）
 * - Boss P2 护盾水晶 50% 减伤 + 精英/清屏分级顿帧（25ms / 40ms）
 */
import type { GameConfigV2, InputFrame } from '../types/game';
import { particleCap, shockwaveCap, sparkCap } from './perfCaps';
import {
  addCombo,
  getComboMultiplier,
  getFistBaseCooldownSec,
  getUpgradeCount,
  pushFloatingText,
  spawnBurst,
  spawnDrop,
  spawnSparkStreaks,
  triggerImpactFrame,
  triggerUltCutIn,
  type Enemy,
  type World,
} from './world';

const circlesHit = (ax: number, ay: number, ar: number, bx: number, by: number, br: number): boolean => {
  const rr = ar + br;
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy <= rr * rr;
};

function hasActiveBossShield(world: World): boolean {
  return world.enemies.some((e) => e.role === 'crystal');
}

function applyDamageToEnemy(
  world: World,
  cfg: GameConfigV2,
  e: Enemy,
  rawDmg: number,
  hitX: number,
  hitY: number,
  isUlt = false,
): boolean {
  const shieldedBoss = e.role === 'boss' && hasActiveBossShield(world);
  const finalDmg = Math.max(1, Math.round(rawDmg * (shieldedBoss ? 0.5 : 1)));
  e.hp -= finalDmg;
  e.flashMs = cfg.feedback.hitFlashMs;

  if (!isUlt) {
    const crit = finalDmg >= 20;
    pushFloatingText(
      world,
      hitX + (Math.random() - 0.5) * 14,
      hitY - 10,
      shieldedBoss ? `${finalDmg}🛡` : `${finalDmg}`,
      shieldedBoss ? '#93c5fd' : crit ? '#fde047' : '#e0f2fe',
      crit ? 1.18 : 0.98,
      0.55,
      true,
    );
    if (crit) {
      pushFloatingText(world, hitX + 10, hitY - 28, 'CRITICAL!!', '#fff7c2', 1.28, 0.64, true);
    }
  }

  return e.hp <= 0;
}

function noteComboCallout(world: World, before: number): void {
  const crossed =
    (before < 5 && world.combo >= 5) ||
    (before < 15 && world.combo >= 15) ||
    (before < 30 && world.combo >= 30);
  if (!crossed) return;
  pushFloatingText(world, world.player.x, world.player.y - 46, 'COMBO!', '#ffe08a', 1.28, 0.7, true);
}

function handleEnemyKilled(world: World, cfg: GameConfigV2, e: Enemy): void {
  world.kills += 1;

  if (e.role === 'dummy') {
    spawnBurst(world, e.x, e.y, 16, 260, 0.45, '#38bdf8', 3.5);
    world.events.push({ type: 'kill', x: e.x, y: e.y, enemyType: e.type, combo: world.combo });
    return;
  }

  const comboGain = e.role === 'boss' ? 10 : e.role === 'crystal' ? 3 : e.role === 'dasher' || e.type === 'spinner' ? 2 : 1;
  addCombo(world, cfg, comboGain);
  const mult = getComboMultiplier(world.combo);

  const baseScore =
    e.role === 'boss' ? 500 : e.role === 'crystal' ? 120 : e.role === 'dasher' ? 55 : e.type === 'spinner' ? 35 : 20;
  const gained = Math.round(baseScore * mult);
  world.score += gained;
  world.ultCharge = Math.min(cfg.player.ultMaxCharge, world.ultCharge + cfg.player.chargePerKill);

  const color =
    e.role === 'boss'
      ? '#f472b6'
      : e.role === 'crystal'
        ? '#38bdf8'
        : e.role === 'dasher'
          ? '#fb7185'
          : e.type === 'spinner'
            ? '#c084fc'
            : '#22e6ff';

  const burstCount = e.role === 'boss' ? 42 : e.role === 'crystal' || e.role === 'dasher' ? 20 : 14;
  spawnBurst(world, e.x, e.y, burstCount, e.role === 'boss' ? 480 : 320, 0.55, color, e.role === 'boss' ? 4.5 : 3.5);
  spawnSparkStreaks(world, e.x, e.y, e.role === 'boss' ? 18 : 10, e.role === 'boss' ? 560 : 380, color);

  if (e.role === 'boss') {
    // 击败 Boss：清理剩余水晶与敌弹，大号庆祝浮字
    world.enemies = world.enemies.filter((other) => other.role !== 'crystal');
    world.enemyBullets = [];
    world.shockwaves.push({
      x: e.x,
      y: e.y,
      radius: 0,
      maxRadius: Math.hypot(world.width, world.height) * 0.7,
      life: 0.75,
      maxLife: 0.75,
      color: '#f472b6',
    });
    world.hitstopMs = cfg.hitstopMs.fistClear;
    triggerImpactFrame(world, 34);
    world.shakeMs = cfg.feedback.screenShakeMs * 1.8;
    pushFloatingText(world, e.x, e.y - 20, `BOSS 击破! +${gained}`, '#fde047', 1.5, 1.4, true);
    spawnDrop(world, e.x - 24, e.y, 'shield');
    spawnDrop(world, e.x + 24, e.y, 'frenzy');
  } else if (e.role === 'crystal') {
    world.hitstopMs = Math.max(world.hitstopMs, cfg.hitstopMs.eliteKill);
    pushFloatingText(world, e.x, e.y - 16, '护盾水晶击破!', '#38bdf8', 1.15, 0.95, true);
    spawnDrop(world, e.x, e.y, 'energy');
  } else if (e.role === 'dasher' || e.type === 'spinner') {
    world.hitstopMs = Math.max(world.hitstopMs, cfg.hitstopMs.eliteKill);
    if (Math.random() < 0.55) spawnDrop(world, e.x, e.y);
  } else if (Math.random() < 0.28) {
    spawnDrop(world, e.x, e.y);
  }

  world.events.push({ type: 'kill', x: e.x, y: e.y, enemyType: e.type, combo: world.combo });
}

/** 释放握拳清屏大招：范围/全屏伤害 + 清除敌弹 + 可选霜冻新星控场。 */
export function castUltimate(world: World, cfg: GameConfigV2, force = false): boolean {
  if (world.phase !== 'playing' || world.upgradeModal.open) return false;
  if (!force && world.ultCharge < cfg.player.ultMaxCharge) return false;
  world.ultCharge = 0;
  const p = world.player;

  const wideStacks = getUpgradeCount(world, 'wide_pulse');
  const frostStacks = getUpgradeCount(world, 'frost_nova');
  const ultDmg = cfg.player.ultDamage * (1 + wideStacks * 0.2);
  const effectiveRadius =
    cfg.player.ultRadiusPx >= 9999
      ? Math.hypot(world.width, world.height)
      : cfg.player.ultRadiusPx * (1 + wideStacks * 0.4);

  // 霜冻新星：2.5s 起，每额外叠加 1 层 +1.0s 冰冻停火
  if (frostStacks > 0) {
    const freezeSec = 2.5 + (frostStacks - 1) * 1.0;
    world.frostFreezeSec = Math.max(world.frostFreezeSec, freezeSec);
    pushFloatingText(world, p.x, p.y - 42, `❄ 霜冻停火 ${freezeSec.toFixed(1)}s`, '#67e8f9', 1.3, 1.1);
  }

  // 对范围内敌人造成伤害
  const killedList: Enemy[] = [];
  const survivors: Enemy[] = [];
  for (const e of world.enemies) {
    const dist = Math.hypot(e.x - p.x, e.y - p.y);
    if (dist <= effectiveRadius + e.radius) {
      const dead = applyDamageToEnemy(world, cfg, e, ultDmg, e.x, e.y, true);
      if (dead) killedList.push(e);
      else survivors.push(e);
    } else {
      survivors.push(e);
    }
  }
  world.enemies = survivors;
  for (const k of killedList) handleEnemyKilled(world, cfg, k);

  // 清除敌方弹幕（碎裂为光点吸向法师）
  const mult = getComboMultiplier(world.combo);
  const remainingBullets = [];
  let clearedCount = 0;
  for (const b of world.enemyBullets) {
    const dist = Math.hypot(b.x - p.x, b.y - p.y);
    if (dist <= effectiveRadius + b.r) {
      clearedCount += 1;
      if (world.particles.length < particleCap()) {
        world.particles.push({
          x: b.x,
          y: b.y,
          vx: (Math.random() - 0.5) * 60,
          vy: (Math.random() - 0.5) * 60,
          life: 0.85,
          maxLife: 0.85,
          size: 3,
          color: frostStacks > 0 ? '#67e8f9' : '#00e5ff',
          attract: true,
        });
      }
    } else {
      remainingBullets.push(b);
    }
  }
  world.enemyBullets = remainingBullets;

  if (cfg.player.ultClearBulletsForScore && clearedCount > 0) {
    world.score += Math.round(clearedCount * 2 * mult);
  }

  const maxRadius = Math.min(Math.hypot(world.width, world.height), effectiveRadius * (1 + wideStacks * 0.15));
  world.shockwaves.push({
    x: p.x,
    y: p.y,
    radius: 0,
    maxRadius,
    life: 0.7,
    maxLife: 0.7,
    color: frostStacks > 0 ? '#38bdf8' : undefined,
  });
  world.shockwaves.push({
    x: p.x,
    y: p.y,
    radius: 0,
    maxRadius: maxRadius * 0.72,
    life: 0.52,
    maxLife: 0.52,
    color: frostStacks > 0 ? '#67e8f9' : '#facc15',
  });
  spawnBurst(world, p.x, p.y, 44, 680, 0.6, frostStacks > 0 ? '#67e8f9' : '#9bf6ff', 3);
  spawnSparkStreaks(world, p.x, p.y, 22, 720, frostStacks > 0 ? '#e0f2fe' : '#fff7c2');
  world.shakeMs = cfg.feedback.screenShakeMs * 1.6;
  world.hitstopMs = 45;
  triggerUltCutIn(world);
  world.events.push({ type: 'ult', x: p.x, y: p.y });
  return true;
}

function triggerChainArc(world: World, cfg: GameConfigV2, sourceEnemy: Enemy, baseDmg: number): void {
  const chainStacks = getUpgradeCount(world, 'chain_arc');
  if (chainStacks <= 0) return;
  let nearest: Enemy | null = null;
  let bestDist = 180;
  for (const other of world.enemies) {
    if (other.id === sourceEnemy.id || other.hp <= 0) continue;
    const d = Math.hypot(other.x - sourceEnemy.x, other.y - sourceEnemy.y);
    if (d <= bestDist) {
      bestDist = d;
      nearest = other;
    }
  }
  if (!nearest || nearest.hp <= 0) return;

  const arcDmg = baseDmg * 0.5 * chainStacks;
  world.lightningArcs.push({
    x1: sourceEnemy.x,
    y1: sourceEnemy.y,
    x2: nearest.x,
    y2: nearest.y,
    life: 0.16,
    maxLife: 0.16,
  });
  const dead = applyDamageToEnemy(world, cfg, nearest, arcDmg, nearest.x, nearest.y);
  spawnBurst(world, nearest.x, nearest.y, 5, 180, 0.22, '#60a5fa', 2.5);
  if (dead) {
    const targetId = nearest.id;
    const idx = world.enemies.findIndex((e) => e.id === targetId);
    if (idx !== -1) {
      world.enemies.splice(idx, 1);
      handleEnemyKilled(world, cfg, nearest);
    }
  }
}

function applyPlayerHit(world: World, cfg: GameConfigV2, dmg: number): void {
  const p = world.player;
  if (world.shield > 0) {
    world.shield -= 1;
    p.invulnSec = Math.max(0.85, cfg.player.invulnDurationSec * 0.85);
    p.flashMs = cfg.feedback.hitFlashMs * 2;
    world.shakeMs = cfg.feedback.screenShakeMs * 0.7;
    spawnBurst(world, p.x, p.y, 18, 280, 0.45, '#34d399', 3.2);
    world.shockwaves.push({
      x: p.x,
      y: p.y,
      radius: 0,
      maxRadius: 95,
      life: 0.35,
      maxLife: 0.35,
      color: '#34d399',
    });
    pushFloatingText(world, p.x, p.y - 28, '🛡 护盾抵挡!', '#34d399', 1.15, 0.85);
    world.events.push({ type: 'shieldBreak' });
    return;
  }

  world.hp = Math.max(0, world.hp - dmg);
  world.combo = 0;
  world.comboTimerMs = 0;
  p.invulnSec = cfg.player.invulnDurationSec;
  p.flashMs = cfg.feedback.hitFlashMs * 3;
  world.shakeMs = cfg.feedback.screenShakeMs;
  world.hitstopMs = cfg.feedback.hitstopMs;
  spawnBurst(world, p.x, p.y, 14, 260, 0.4, '#ff4d6d', 3);
  pushFloatingText(world, p.x, p.y - 24, `-${dmg}`, '#ff4d6d', 1.15, 0.75);
  world.events.push({ type: 'hurt' });
  if (world.hp <= 0) {
    world.phase = 'gameover';
    world.events.push({ type: 'gameover' });
  }
}

export function resolveCombat(world: World, cfg: GameConfigV2, input: InputFrame): void {
  if (world.phase !== 'playing' || world.upgradeModal.open) return;
  const p = world.player;

  // 大招（边沿触发：持续按住只释放一次）
  const canUlt = !world.tutorial.active || world.tutorial.step === 'clear';
  const wantsUlt = canUlt && input.ultimateIntent && !input.isTrackingGrace;
  if (wantsUlt && !world.ultIntentLatch) {
    world.ultIntentLatch = true;
    castUltimate(world, cfg, false);
  } else if (!input.ultimateIntent) {
    world.ultIntentLatch = false;
  }

  // 玩家法球 vs 敌人（支持贯穿 pierce_ray 与连锁电弧 chain_arc）
  const bullets = world.playerBullets;
  for (let i = bullets.length - 1; i >= 0; i -= 1) {
    const b = bullets[i];
    if (!b) continue;
    let removed = false;
    for (let j = world.enemies.length - 1; j >= 0; j -= 1) {
      if (j >= world.enemies.length) {
        j = world.enemies.length;
        continue;
      }
      const e = world.enemies[j];
      if (!e || e.hp <= 0) continue;
      if (b.hitIds && b.hitIds.includes(e.id)) continue;
      if (!circlesHit(b.x, b.y, b.r, e.x, e.y, e.radius)) continue;

      if (b.hitIds) b.hitIds.push(e.id);
      if (world.tutorial.active && (world.tutorial.step === 'cast' || (world.tutorial.step === 'move' && world.tutorial.mode === 'gesture'))) {
        world.tutorial.castHits += 1;
      }

      if (world.hitSparks.length < sparkCap()) {
        world.hitSparks.push({
          x: b.x,
          y: b.y,
          life: 0.16,
          maxLife: 0.16,
          color: b.golden ? '#facc15' : '#00e5ff',
          size: b.golden ? 13 : 11,
        });
      }
      if (world.shockwaves.length < shockwaveCap()) {
        world.shockwaves.push({
          x: b.x,
          y: b.y,
          radius: 0,
          maxRadius: 26,
          life: 0.18,
          maxLife: 0.18,
          color: b.golden ? '#facc15' : '#67e8f9',
        });
      }
      const comboBefore = world.combo;
      const dead = applyDamageToEnemy(world, cfg, e, b.dmg, b.x, b.y);
      world.ultCharge = Math.min(cfg.player.ultMaxCharge, world.ultCharge + cfg.player.chargePerHit);
      spawnBurst(world, b.x, b.y, 4, 160, 0.25, b.golden ? '#fde047' : '#9bf6ff', 2.5);
      world.events.push({ type: 'hit', x: b.x, y: b.y });

      if (dead) {
        const idx = world.enemies.indexOf(e);
        if (idx !== -1) world.enemies.splice(idx, 1);
        handleEnemyKilled(world, cfg, e);
      }
      noteComboCallout(world, comboBefore);

      // 连锁电弧（可能击杀其他敌人或 Boss 并引发数组收缩，外层循环开头已做安全边界钳制）
      triggerChainArc(world, cfg, e, b.dmg);

      if ((b.pierceLeft ?? 0) > 0) {
        b.pierceLeft = (b.pierceLeft ?? 1) - 1;
      } else {
        bullets.splice(i, 1);
        removed = true;
        break;
      }
    }
    if (removed) continue;
  }

  // 擦弹检测（2.4r 外圈，无伤擦过即加连击 + 充能）
  const hitR = cfg.player.hitRadiusPx;
  const grazeR = hitR * cfg.grazeRadiusMultiplier;
  const grazeStacks = getUpgradeCount(world, 'graze_charge');
  const baseCdSec = getFistBaseCooldownSec(world);

  for (let i = world.enemyBullets.length - 1; i >= 0; i -= 1) {
    const b = world.enemyBullets[i];
    if (b.harmless) continue;

    const bulletR = b.r * 0.7;
    const hitInner = circlesHit(b.x, b.y, bulletR, p.x, p.y, hitR);

    if (hitInner) {
      if (p.invulnSec <= 0) {
        world.enemyBullets.splice(i, 1);
        applyPlayerHit(world, cfg, b.dmg);
        if (world.phase !== 'playing') return;
      }
      continue;
    }

    if (!b.grazed && circlesHit(b.x, b.y, bulletR, p.x, p.y, grazeR)) {
      b.grazed = true;
      world.grazeCount += 1;
      const comboBefore = world.combo;
      addCombo(world, cfg, 1);
      noteComboCallout(world, comboBefore);
      const mult = getComboMultiplier(world.combo);
      world.score += Math.round(15 * mult);
      const grazeBonusCharge = 4 + grazeStacks * ((0.6 / baseCdSec) * cfg.player.ultMaxCharge);
      world.ultCharge = Math.min(cfg.player.ultMaxCharge, world.ultCharge + grazeBonusCharge);
      spawnBurst(world, (p.x + b.x) * 0.5, (p.y + b.y) * 0.5, 5, 140, 0.24, '#fde047', 2.2);
      pushFloatingText(world, p.x, p.y - 22, 'GRAZE!', '#fde047', 0.88, 0.45);
      world.events.push({ type: 'graze', combo: world.combo });
    }
  }

  // 敌人本体接触玩家（跳过教学靶）
  if (p.invulnSec <= 0 && world.phase === 'playing') {
    for (const e of world.enemies) {
      if (e.role === 'dummy') continue;
      if (!circlesHit(e.x, e.y, e.radius * 0.8, p.x, p.y, hitR)) continue;
      applyPlayerHit(world, cfg, e.role === 'dasher' ? 18 : 15);
      break;
    }
  }
}
