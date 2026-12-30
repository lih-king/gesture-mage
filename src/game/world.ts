/**
 * 游戏世界（v2）：
 * - 3 步前置交互教学状态机（move → cast → clear → done）与 localStorage 记忆
 * - 9 张肉鸽强化卡池、波次间 3 选 1 慢动作（0.1x）与 1.2s 手势悬停确认
 * - 擦弹 + 连击倍率（1.0 / 1.5 / 2.0 / 3.0）+ 护盾 + 狂暴 + 霜冻控场
 * - 第 2 波冲刺怪（0.8s 红色激光预警）+ 第 3 波 Boss「奥术核心」（P1 螺旋弹幕 / P2 双护盾水晶 50% 减伤 + 环形密弹）
 * - 3 种掉落物（能量球 / 狂暴水晶 / 护盾符文）+ 磁力吸附
 */
import { UPGRADE_CARDS, WAVE_CONFIGS } from '../config/gameConfig';
import type {
  BossSnapshot,
  BulletPattern,
  EnemyType,
  GameConfigV2,
  GamePhase,
  InputFrame,
  TutorialStep,
  UpgradeCardOption,
  WaveConfig,
} from '../types/game';
import { floatingTextCap, particleCap, shockwaveCap, sparkCap } from './perfCaps';

export const TUTORIAL_STORAGE_KEY = 'mage_tutorial_done';

export interface Player {
  x: number;
  y: number;
  invulnSec: number;
  flashMs: number;
}

export type EnemyRole = 'normal' | 'dasher' | 'boss' | 'crystal' | 'dummy';
export type DashPhase = 'enter' | 'telegraph' | 'dash' | 'recover';

export interface Enemy {
  id: number;
  type: EnemyType;
  role: EnemyRole;
  name?: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  radius: number;
  pattern: BulletPattern;
  bulletSpeed: number;
  fireInterval: number;
  fireCd: number;
  angle: number;
  spin: number;
  flashMs: number;
  // Dasher 专用
  dashPhase?: DashPhase;
  dashTimerSec?: number;
  dashTargetX?: number;
  dashTargetY?: number;
  // Boss 专用
  bossPhase?: 1 | 2;
  bossSpiralAngle?: number;
  bossPatternToggle?: number;
  // Shield Crystal 专用
  orbitOwnerId?: number;
  orbitAngle?: number;
  orbitRadius?: number;
}

export type EnemyBulletKind = 'orb' | 'shard' | 'fireball';

export interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  dmg: number;
  pierceLeft?: number;
  hitIds?: number[];
  golden?: boolean;
  grazed?: boolean;
  harmless?: boolean;
  tint?: string;
  bulletKind?: EnemyBulletKind;
  pierceStyle?: boolean;
}

export interface HitSpark {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

export type DropKind = 'energy' | 'frenzy' | 'shield';

export interface Drop {
  id: number;
  kind: DropKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  radius: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  attract?: boolean;
}

export interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color?: string;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
  comic?: boolean;
}

export interface LightningArc {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  life: number;
  maxLife: number;
}

export interface TutorialState {
  active: boolean;
  mode: 'gesture' | 'mouse_keyboard';
  step: TutorialStep;
  progress: number;
  movedDistPx: number;
  targetX: number;
  targetY: number;
  castKills: number;
  castHits: number;
  stepHoldSec: number;
}

export interface UpgradeModalState {
  open: boolean;
  options: UpgradeCardOption[];
  hoverIndex: number | null;
  hoverProgress: number;
  detectedFingerCount: 1 | 2 | 3 | null;
  confirmProgress: number;
}

export interface UpdateWorldExtras {
  moveSpeedWeight?: number;
  ultCharging?: boolean;
  detectedFingerCount?: 1 | 2 | 3 | null;
  upgradeConfirmProgress?: number;
  upgradeConfirmedIndex?: 0 | 1 | 2 | null;
}

interface SpawnState {
  enemyType: EnemyType;
  role: EnemyRole;
  count: number;
  spawnIntervalSec: number;
  bulletPattern: BulletPattern;
  bulletSpeedPxPerSec: number;
  fireIntervalSec: number;
  enemyHp: number;
  spawned: number;
  nextSpawn: number;
}

export type WorldEvent =
  | { type: 'wave'; wave: number; name: string }
  | { type: 'intermission' }
  | { type: 'shoot'; overdrive?: boolean }
  | { type: 'hit'; x: number; y: number }
  | { type: 'kill'; x: number; y: number; enemyType: EnemyType; combo: number }
  | { type: 'graze'; combo: number }
  | { type: 'pickup'; kind: DropKind }
  | { type: 'shieldBreak' }
  | { type: 'tutorialStep' }
  | { type: 'upgrade' }
  | { type: 'bossPhase' }
  | { type: 'dashWarn' }
  | { type: 'hurt' }
  | { type: 'ult'; x: number; y: number }
  | { type: 'gameover' };

export interface World {
  width: number;
  height: number;
  phase: GamePhase;
  player: Player;
  hp: number;
  shield: number;
  maxShield: number;
  ultCharge: number;
  score: number;
  kills: number;
  combo: number;
  maxCombo: number;
  comboTimerMs: number;
  grazeCount: number;
  frenzySec: number;
  frostFreezeSec: number;
  enemies: Enemy[];
  playerBullets: Bullet[];
  enemyBullets: Bullet[];
  drops: Drop[];
  particles: Particle[];
  shockwaves: Shockwave[];
  floatingTexts: FloatingText[];
  lightningArcs: LightningArc[];
  hitSparks: HitSpark[];
  muzzleFlashMs: number;
  muzzleAngle: number;
  basicCooldownMs: number;
  ultIntentLatch: boolean;
  shakeMs: number;
  hitstopMs: number;
  impactFrameMs: number;
  cutInMs: number;
  cutInMaxMs: number;
  waveSlot: number;
  loopCount: number;
  waveTimeSec: number;
  intermissionSec: number;
  inIntermission: boolean;
  bossSpawnedThisWave: boolean;
  spawnState: SpawnState[];
  nextEnemyId: number;
  nextDropId: number;
  elapsedSec: number;
  tutorial: TutorialState;
  upgradeModal: UpgradeModalState;
  ownedUpgradeCounts: Record<string, number>;
  ownedUpgrades: UpgradeCardOption[];
  events: WorldEvent[];
}

export const waves: WaveConfig[] = WAVE_CONFIGS;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function getUpgradeCount(world: World, id: string): number {
  return world.ownedUpgradeCounts[id] ?? 0;
}

export function getComboMultiplier(combo: number): number {
  if (combo >= 30) return 3.0;
  if (combo >= 15) return 2.0;
  if (combo >= 5) return 1.5;
  return 1.0;
}

export function getFistBaseCooldownSec(world: World): number {
  const wideStacks = getUpgradeCount(world, 'wide_pulse');
  return Math.max(4, 10 - wideStacks * 2);
}

export function addCombo(world: World, cfg: GameConfigV2, amount: number): void {
  world.combo += amount;
  if (world.combo > world.maxCombo) world.maxCombo = world.combo;
  world.comboTimerMs = cfg.comboDecayMs;
}

export function pushFloatingText(
  world: World,
  x: number,
  y: number,
  text: string,
  color: string,
  scale = 1,
  life = 0.7,
  comic = false,
): void {
  if (world.floatingTexts.length >= floatingTextCap()) world.floatingTexts.shift();
  world.floatingTexts.push({
    x,
    y,
    vy: comic ? -78 - Math.random() * 22 : -42 - Math.random() * 18,
    text,
    color,
    scale,
    life,
    maxLife: life,
    comic,
  });
}

export function triggerImpactFrame(world: World, durationMs = 34): void {
  world.impactFrameMs = Math.max(world.impactFrameMs, durationMs);
}

export function triggerUltCutIn(world: World): void {
  world.cutInMaxMs = 400;
  world.cutInMs = 400;
  triggerImpactFrame(world, 34);
}

export function spawnSparkStreaks(
  world: World,
  x: number,
  y: number,
  count: number,
  speed: number,
  color: string,
): void {
  const budget = Math.max(0, particleCap() - world.particles.length);
  const n = Math.min(count, budget);
  const base = Math.random() * Math.PI * 2;
  for (let i = 0; i < n; i += 1) {
    const a = base + (i / Math.max(1, n)) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
    const s = speed * (0.55 + Math.random() * 0.7);
    world.particles.push({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: 0.28 + Math.random() * 0.16,
      maxLife: 0.42,
      size: 2.2 + Math.random() * 1.6,
      color,
    });
  }
}

export function spawnBurst(
  world: World,
  x: number,
  y: number,
  count: number,
  speed: number,
  life: number,
  color: string,
  size = 3,
): void {
  const budget = Math.max(0, particleCap() - world.particles.length);
  const n = Math.min(count, budget);
  for (let i = 0; i < n; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const s = (0.3 + Math.random() * 0.7) * speed;
    world.particles.push({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life,
      maxLife: life,
      size: size * (0.6 + Math.random() * 0.8),
      color,
    });
  }
}

export function spawnDrop(world: World, x: number, y: number, kind?: DropKind): void {
  if (world.drops.length >= 16) return;
  const roll = Math.random();
  const chosen: DropKind =
    kind ?? (roll < 0.5 ? 'energy' : roll < 0.8 ? 'frenzy' : 'shield');
  world.drops.push({
    id: world.nextDropId++,
    kind: chosen,
    x,
    y,
    vx: (Math.random() - 0.5) * 40,
    vy: -25 - Math.random() * 20,
    life: 9.0,
    maxLife: 9.0,
    radius: 12,
  });
}

export function hasCompletedTutorialBefore(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(TUTORIAL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markTutorialCompleted(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(TUTORIAL_STORAGE_KEY, '1');
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function createWorld(width: number, height: number, cfg: GameConfigV2): World {
  return {
    width,
    height,
    phase: 'title',
    player: { x: width * 0.5, y: height * 0.75, invulnSec: 0, flashMs: 0 },
    hp: cfg.player.maxHp,
    shield: 1,
    maxShield: 1,
    ultCharge: cfg.player.ultStartCharge,
    score: 0,
    kills: 0,
    combo: 0,
    maxCombo: 0,
    comboTimerMs: 0,
    grazeCount: 0,
    frenzySec: 0,
    frostFreezeSec: 0,
    enemies: [],
    playerBullets: [],
    enemyBullets: [],
    drops: [],
    particles: [],
    shockwaves: [],
    floatingTexts: [],
    lightningArcs: [],
    hitSparks: [],
    muzzleFlashMs: 0,
    muzzleAngle: -Math.PI / 2,
    basicCooldownMs: 0,
    ultIntentLatch: false,
    shakeMs: 0,
    hitstopMs: 0,
    impactFrameMs: 0,
    cutInMs: 0,
    cutInMaxMs: 400,
    waveSlot: 0,
    loopCount: 0,
    waveTimeSec: 0,
    intermissionSec: 0,
    inIntermission: false,
    bossSpawnedThisWave: false,
    spawnState: [],
    nextEnemyId: 1,
    nextDropId: 1,
    elapsedSec: 0,
    tutorial: {
      active: false,
      mode: 'mouse_keyboard',
      step: 'done',
      progress: 0,
      movedDistPx: 0,
      targetX: width * 0.5,
      targetY: height * 0.45,
      castKills: 0,
      castHits: 0,
      stepHoldSec: 0,
    },
    upgradeModal: {
      open: false,
      options: [],
      hoverIndex: null,
      hoverProgress: 0,
      detectedFingerCount: null,
      confirmProgress: 0,
    },
    ownedUpgradeCounts: {},
    ownedUpgrades: [],
    events: [],
  };
}

export function resizeWorld(world: World, width: number, height: number): void {
  world.width = Math.max(320, width);
  world.height = Math.max(240, height);
  world.player.x = clamp(world.player.x, 16, world.width - 16);
  world.player.y = clamp(world.player.y, 16, world.height - 16);
  if (world.tutorial.active && world.tutorial.step === 'move') {
    world.tutorial.targetX = clamp(world.tutorial.targetX, 80, world.width - 80);
    world.tutorial.targetY = clamp(world.tutorial.targetY, 100, world.height - 100);
  }
}

export function currentWave(world: World): WaveConfig {
  return waves[world.waveSlot % waves.length];
}

export function displayWaveIndex(world: World): number {
  return world.loopCount * waves.length + world.waveSlot + 1;
}

export function getBossSnapshot(world: World): BossSnapshot | null {
  const boss = world.enemies.find((e) => e.role === 'boss');
  if (!boss) return null;
  const crystalsLeft = world.enemies.filter((e) => e.role === 'crystal').length;
  return {
    active: true,
    name: boss.name ?? '奥术核心',
    hp: Math.max(0, Math.ceil(boss.hp)),
    maxHp: Math.ceil(boss.maxHp),
    phase: boss.bossPhase ?? 1,
    shieldCrystalsLeft: crystalsLeft,
  };
}

function setupWave(world: World, slot: number): void {
  world.waveSlot = slot % waves.length;
  world.waveTimeSec = 0;
  world.inIntermission = false;
  world.bossSpawnedThisWave = false;

  // 奥术护盾：每波开始自动刷新 1 层（不超过上限）
  if (getUpgradeCount(world, 'arcane_shield') > 0 && world.shield < world.maxShield) {
    world.shield = Math.min(world.maxShield, world.shield + 1);
    pushFloatingText(world, world.player.x, world.player.y - 30, '+1 护盾刷新', '#34d399', 1.05, 0.9);
  }

  const w = currentWave(world);
  const speedScale = 1 + world.loopCount * 0.14;
  const hpScale = 1 + world.loopCount * 0.35;
  const spawns: SpawnState[] = w.spawns.map((s) => ({
    enemyType: s.enemyType,
    role: 'normal',
    count: s.count,
    spawnIntervalSec: s.spawnIntervalSec / speedScale,
    bulletPattern: s.bulletPattern,
    bulletSpeedPxPerSec: s.bulletSpeedPxPerSec * speedScale,
    fireIntervalSec: Math.max(0.55, s.fireIntervalSec / speedScale),
    enemyHp: Math.round(s.enemyHp * hpScale),
    spawned: 0,
    nextSpawn: s.startDelaySec,
  }));

  // 第 2 波起加入冲刺预警怪（0.8s 红色激光线预警）
  if (w.wave === 2 || world.loopCount > 0) {
    spawns.push({
      enemyType: 'spinner',
      role: 'dasher',
      count: w.wave === 2 ? 3 : 2 + world.loopCount,
      spawnIntervalSec: Math.max(2.2, 3.8 / speedScale),
      bulletPattern: 'aimed',
      bulletSpeedPxPerSec: 230 * speedScale,
      fireIntervalSec: 2.2,
      enemyHp: Math.round(68 * hpScale),
      spawned: 0,
      nextSpawn: 2.0,
    });
  }

  // 第 3 波：Boss「奥术核心」登场，缩减杂兵数量让 Boss 成为主角
  if (w.wave === 3) {
    for (const s of spawns) {
      s.count = Math.max(2, Math.floor(s.count * 0.45));
    }
    spawnBoss(world, hpScale, speedScale);
    world.bossSpawnedThisWave = true;
  }

  world.spawnState = spawns;
  world.events.push({ type: 'wave', wave: displayWaveIndex(world), name: w.wave === 3 ? '奥术核心降临' : w.name });
}

function spawnBoss(world: World, hpScale: number, speedScale: number): void {
  const maxHp = Math.round(860 * hpScale);
  const boss: Enemy = {
    id: world.nextEnemyId++,
    type: 'spinner',
    role: 'boss',
    name: '奥术核心',
    x: world.width * 0.5,
    y: -60,
    vx: 110 * speedScale,
    vy: 0,
    hp: maxHp,
    maxHp,
    radius: 48,
    pattern: 'ring',
    bulletSpeed: 215 * speedScale,
    fireInterval: Math.max(0.55, 0.95 / speedScale),
    fireCd: 1.2,
    angle: 0,
    spin: 1.1,
    flashMs: 0,
    bossPhase: 1,
    bossSpiralAngle: 0,
    bossPatternToggle: 0,
  };
  world.enemies.push(boss);
  world.events.push({ type: 'bossPhase' });
  pushFloatingText(world, world.width * 0.5, world.height * 0.28, '⚠ BOSS · 奥术核心', '#f472b6', 1.5, 1.6);
}

export function spawnBossShieldCrystals(world: World, boss: Enemy): void {
  const hpScale = 1 + world.loopCount * 0.3;
  const crystalHp = Math.round(130 * hpScale);
  for (let i = 0; i < 2; i += 1) {
    const orbitAngle = i * Math.PI;
    const orbitRadius = 96;
    world.enemies.push({
      id: world.nextEnemyId++,
      type: 'floater',
      role: 'crystal',
      name: '护盾水晶',
      x: boss.x + Math.cos(orbitAngle) * orbitRadius,
      y: boss.y + Math.sin(orbitAngle) * orbitRadius,
      vx: 0,
      vy: 0,
      hp: crystalHp,
      maxHp: crystalHp,
      radius: 17,
      pattern: 'aimed',
      bulletSpeed: 200,
      fireInterval: 2.6,
      fireCd: 1.5 + i * 0.6,
      angle: 0,
      spin: 2.2,
      flashMs: 0,
      orbitOwnerId: boss.id,
      orbitAngle,
      orbitRadius,
    });
  }
}

function spawnTutorialCrystals(world: World): void {
  world.enemies = [];
  const positions = [
    { x: world.width * 0.36, y: world.height * 0.28 },
    { x: world.width * 0.64, y: world.height * 0.28 },
  ];
  for (const pos of positions) {
    world.enemies.push({
      id: world.nextEnemyId++,
      type: 'floater',
      role: 'dummy',
      name: '训练魔晶',
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      hp: 30,
      maxHp: 30,
      radius: 22,
      pattern: 'straight',
      bulletSpeed: 0,
      fireInterval: 999,
      fireCd: 999,
      angle: 0,
      spin: 1.6,
      flashMs: 0,
    });
  }
}

function startTutorialMoveStep(world: World, mode: 'gesture' | 'mouse_keyboard' = 'mouse_keyboard'): void {
  world.tutorial = {
    active: true,
    mode,
    step: 'move',
    progress: 0,
    movedDistPx: 0,
    targetX: world.width * 0.34,
    targetY: world.height * 0.52,
    castKills: 0,
    castHits: 0,
    stepHoldSec: 0,
  };
  world.enemies = [];
  world.enemyBullets = [];
  world.playerBullets = [];
  if (mode === 'gesture') {
    // v3 手势模式 2 步教学：第 1 步直接刷出 2 颗魔晶，枪形移动 + 自动连发击碎即进第 2 步
    spawnTutorialCrystals(world);
  }
}

function startTutorialCastStep(world: World): void {
  world.tutorial.step = 'cast';
  world.tutorial.progress = 0;
  world.tutorial.castKills = 0;
  world.tutorial.castHits = 0;
  world.enemies = [];
  const positions = [
    { x: world.width * 0.36, y: world.height * 0.28 },
    { x: world.width * 0.64, y: world.height * 0.28 },
  ];
  for (const pos of positions) {
    world.enemies.push({
      id: world.nextEnemyId++,
      type: 'floater',
      role: 'dummy',
      name: '训练魔晶',
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      hp: 30,
      maxHp: 30,
      radius: 22,
      pattern: 'straight',
      bulletSpeed: 0,
      fireInterval: 999,
      fireCd: 999,
      angle: 0,
      spin: 1.6,
      flashMs: 0,
    });
  }
}

function startTutorialClearStep(world: World, cfg: GameConfigV2): void {
  world.tutorial.step = 'clear';
  world.tutorial.progress = 0;
  world.ultCharge = cfg.player.ultMaxCharge;
  world.enemies = [];
  world.enemyBullets = [];
  // 在法师周围布设一圈缓慢、无伤害的教学弹幕环，让玩家体验一拳清屏爽感
  const cx = world.width * 0.5;
  const cy = world.height * 0.38;
  const count = 18;
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * Math.PI * 2;
    const rad = Math.min(world.width, world.height) * 0.19;
    world.enemyBullets.push({
      x: cx + Math.cos(a) * rad,
      y: cy + Math.sin(a) * rad,
      vx: Math.cos(a) * 18,
      vy: Math.sin(a) * 18,
      r: 7,
      dmg: 0,
      harmless: true,
      tint: '#f472b6',
    });
  }
}

export function completeTutorial(world: World, cfg: GameConfigV2, skipped = false): void {
  markTutorialCompleted();
  world.tutorial.active = false;
  world.tutorial.step = 'done';
  world.tutorial.progress = 1;
  world.enemies = [];
  world.enemyBullets = [];
  world.playerBullets = [];
  if (skipped) {
    world.ultCharge = Math.max(cfg.player.ultStartCharge, Math.min(world.ultCharge, cfg.player.ultMaxCharge));
  } else {
    world.score += 100;
    world.ultCharge = Math.max(cfg.player.ultStartCharge, 50);
    world.events.push({ type: 'tutorialStep' });
    pushFloatingText(world, world.player.x, world.player.y - 36, '教学完成！正式开战', '#38bdf8', 1.3, 1.3);
  }
  setupWave(world, 0);
}

export function openUpgradeModal(world: World): void {
  // 优先抽取未满级或未拥有的卡牌，确保 3 张互不重复且尽量覆盖不同流派
  const pool = [...UPGRADE_CARDS];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  // 优先未拥有卡牌排在前面，提高构筑多样性
  pool.sort((a, b) => (getUpgradeCount(world, a.id) > 0 ? 1 : 0) - (getUpgradeCount(world, b.id) > 0 ? 1 : 0));
  const picked = pool.slice(0, 3);
  world.upgradeModal = {
    open: true,
    options: picked,
    hoverIndex: null,
    hoverProgress: 0,
    detectedFingerCount: null,
    confirmProgress: 0,
  };
}

export function applyUpgradeSelection(world: World, upgradeId: string): boolean {
  if (!world.upgradeModal.open) return false;
  const card =
    world.upgradeModal.options.find((c) => c.id === upgradeId) ??
    UPGRADE_CARDS.find((c) => c.id === upgradeId);
  if (!card) return false;

  world.ownedUpgradeCounts[card.id] = (world.ownedUpgradeCounts[card.id] ?? 0) + 1;
  if (!world.ownedUpgrades.some((u) => u.id === card.id)) {
    world.ownedUpgrades.push(card);
  }

  // 即时生效型卡牌
  if (card.id === 'arcane_shield') {
    world.maxShield += 1;
    world.shield = Math.min(world.maxShield, world.shield + 1);
  }

  world.upgradeModal = {
    open: false,
    options: [],
    hoverIndex: null,
    hoverProgress: 0,
    detectedFingerCount: null,
    confirmProgress: 0,
  };
  world.events.push({ type: 'upgrade' });
  pushFloatingText(world, world.player.x, world.player.y - 34, `获得强化 · ${card.title}`, '#facc15', 1.25, 1.2);
  spawnBurst(world, world.player.x, world.player.y, 24, 340, 0.55, '#facc15', 3.5);

  // 进入下一波
  const nextSlot = world.waveSlot + 1;
  if (nextSlot >= waves.length) {
    world.loopCount += 1;
    setupWave(world, 0);
  } else {
    setupWave(world, nextSlot);
  }
  return true;
}

export function resetRun(
  world: World,
  cfg: GameConfigV2,
  opts: { replayTutorial?: boolean; inputMode?: 'gesture' | 'mouse_keyboard' } = {},
): void {
  world.phase = 'playing';
  world.player.x = world.width * 0.5;
  world.player.y = world.height * 0.75;
  world.player.invulnSec = 0;
  world.player.flashMs = 0;
  world.hp = cfg.player.maxHp;
  world.maxShield = 1;
  world.shield = 1;
  world.ultCharge = cfg.player.ultStartCharge;
  world.score = 0;
  world.kills = 0;
  world.combo = 0;
  world.maxCombo = 0;
  world.comboTimerMs = 0;
  world.grazeCount = 0;
  world.frenzySec = 0;
  world.frostFreezeSec = 0;
  world.enemies = [];
  world.playerBullets = [];
  world.enemyBullets = [];
  world.drops = [];
  world.particles = [];
  world.shockwaves = [];
  world.floatingTexts = [];
  world.lightningArcs = [];
  world.hitSparks = [];
  world.muzzleFlashMs = 0;
  world.muzzleAngle = -Math.PI / 2;
  world.basicCooldownMs = 0;
  world.ultIntentLatch = false;
  world.shakeMs = 0;
  world.hitstopMs = 0;
  world.impactFrameMs = 0;
  world.cutInMs = 0;
  world.cutInMaxMs = 400;
  world.waveSlot = 0;
  world.loopCount = 0;
  world.waveTimeSec = 0;
  world.intermissionSec = 0;
  world.inIntermission = false;
  world.bossSpawnedThisWave = false;
  world.upgradeModal = { open: false, options: [], hoverIndex: null, hoverProgress: 0, detectedFingerCount: null, confirmProgress: 0 };
  world.ownedUpgradeCounts = {};
  world.ownedUpgrades = [];
  world.events = [];

  const shouldRunTutorial =
    opts.replayTutorial === true || (!cfg.skipTutorialByDefault && !hasCompletedTutorialBefore());

  const tutorialMode = opts.inputMode ?? 'mouse_keyboard';
  if (shouldRunTutorial) {
    startTutorialMoveStep(world, tutorialMode);
  } else {
    world.tutorial = {
      active: false,
      mode: tutorialMode,
      step: 'done',
      progress: 1,
      movedDistPx: 0,
      targetX: world.width * 0.5,
      targetY: world.height * 0.5,
      castKills: 0,
      castHits: 0,
      stepHoldSec: 0,
    };
    setupWave(world, 0);
  }
}

function spawnEnemy(world: World, s: SpawnState): void {
  const margin = 64;
  const x = margin + Math.random() * Math.max(40, world.width - margin * 2);
  const y = -28;

  if (s.role === 'dasher') {
    world.enemies.push({
      id: world.nextEnemyId++,
      type: 'spinner',
      role: 'dasher',
      name: '裂隙冲刺者',
      x,
      y,
      vx: 0,
      vy: 140,
      hp: s.enemyHp,
      maxHp: s.enemyHp,
      radius: 25,
      pattern: 'aimed',
      bulletSpeed: s.bulletSpeedPxPerSec,
      fireInterval: s.fireIntervalSec,
      fireCd: 99,
      angle: 0,
      spin: 3.5,
      flashMs: 0,
      dashPhase: 'enter',
      dashTimerSec: 0.75,
      dashTargetX: world.player.x,
      dashTargetY: world.player.y,
    });
    return;
  }

  const isSpinner = s.enemyType === 'spinner';
  world.enemies.push({
    id: world.nextEnemyId++,
    type: s.enemyType,
    role: 'normal',
    x,
    y,
    vx: (Math.random() - 0.5) * (isSpinner ? 65 : 95),
    vy: isSpinner ? 38 + Math.random() * 18 : 50 + Math.random() * 25,
    hp: s.enemyHp,
    maxHp: s.enemyHp,
    radius: isSpinner ? 25 : 18,
    pattern: s.bulletPattern,
    bulletSpeed: s.bulletSpeedPxPerSec,
    fireInterval: s.fireIntervalSec,
    fireCd: 0.45 + Math.random() * 0.45,
    angle: Math.random() * Math.PI * 2,
    spin: isSpinner ? 2.4 : 1.0,
    flashMs: 0,
  });
}

function fireEnemyBullet(world: World, e: Enemy): void {
  const spd = e.bulletSpeed;
  const p = world.player;
  const push = (vx: number, vy: number, r = 5.5, dmg = 10, tint?: string, bulletKind: EnemyBulletKind = 'orb'): void => {
    world.enemyBullets.push({ x: e.x, y: e.y, vx, vy, r, dmg, tint, bulletKind });
  };

  if (e.role === 'boss') {
    const phase = e.bossPhase ?? 1;
    const toggle = (e.bossPatternToggle ?? 0) % 3;
    e.bossPatternToggle = toggle + 1;
    const baseAngle = e.bossSpiralAngle ?? 0;

    if (phase === 1) {
      // P1：双臂螺旋弹幕 + 偶发瞄准 3 连发
      const arms = 6;
      for (let i = 0; i < arms; i += 1) {
        const a = baseAngle + (i / arms) * Math.PI * 2;
        push(Math.cos(a) * spd, Math.sin(a) * spd, 6, 12, '#ff2a5f', 'orb');
      }
      e.bossSpiralAngle = baseAngle + 0.34;
      if (toggle === 2) {
        const aim = Math.atan2(p.y - e.y, p.x - e.x);
        for (let k = -1; k <= 1; k += 1) {
          const a = aim + k * 0.16;
          push(Math.cos(a) * spd * 1.15, Math.sin(a) * spd * 1.15, 6, 12, '#ffb800', 'fireball');
        }
      }
    } else {
      // P2：高密度环形弹幕 + 交错螺旋
      if (toggle === 0) {
        const count = 16;
        for (let i = 0; i < count; i += 1) {
          const a = baseAngle + (i / count) * Math.PI * 2;
          push(Math.cos(a) * spd * 0.92, Math.sin(a) * spd * 0.92, 6, 14, '#ff00cc', 'shard');
        }
        e.bossSpiralAngle = baseAngle + 0.22;
      } else {
        const arms = 8;
        for (let i = 0; i < arms; i += 1) {
          const a = baseAngle + (i / arms) * Math.PI * 2;
          push(Math.cos(a) * spd * 1.08, Math.sin(a) * spd * 1.08, 6, 13, '#ffb800', 'fireball');
        }
        e.bossSpiralAngle = baseAngle - 0.28;
      }
    }
    return;
  }

  if (e.pattern === 'straight') {
    push(0, spd, 5.5, 10, '#ff2a5f', 'orb');
  } else if (e.pattern === 'aimed') {
    const a = Math.atan2(p.y - e.y, p.x - e.x);
    push(Math.cos(a) * spd, Math.sin(a) * spd, 6, 10, '#ff00cc', 'shard');
  } else if (e.pattern === 'fan') {
    const a0 = Math.atan2(p.y - e.y, p.x - e.x);
    for (let k = -2; k <= 2; k += 1) {
      const a = a0 + k * 0.2;
      push(Math.cos(a) * spd, Math.sin(a) * spd, 6, 10, '#ffb800', 'fireball');
    }
  } else {
    const count = 10;
    for (let k = 0; k < count; k += 1) {
      const a = e.angle + (k / count) * Math.PI * 2;
      push(Math.cos(a) * spd, Math.sin(a) * spd, 5.5, 10, '#ff2a5f', 'orb');
    }
  }
}

function firePlayerBasic(world: World, cfg: GameConfigV2): void {
  const p = world.player;
  const multiStacks = getUpgradeCount(world, 'multi_orb');
  const pierceStacks = getUpgradeCount(world, 'pierce_ray');
  const overdriveActive = getUpgradeCount(world, 'overdrive_combo') > 0 && world.combo >= 15;
  const frenzyActive = world.frenzySec > 0;

  // 自动索敌最近目标（Boss 水晶优先度与普通敌人一致，距离最近即可）
  let best: Enemy | null = null;
  let bestDist = Infinity;
  for (const e of world.enemies) {
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < bestDist) {
      bestDist = d;
      best = e;
    }
  }
  const baseAngle = best ? Math.atan2(best.y - p.y, best.x - p.x) : -Math.PI / 2;

  const extraFromMulti = multiStacks * 2;
  const extraFromFrenzy = frenzyActive ? 1 : 0;
  const totalCount = 1 + extraFromMulti + extraFromFrenzy;
  const spreadStep = 0.19; // ~11 deg
  const speed = cfg.player.basicSpeedPxPerSec * (1 + pierceStacks * 0.2);
  const dmg = cfg.player.basicDamage * (multiStacks > 0 ? 0.75 : 1) * (frenzyActive ? 1.15 : 1);

  for (let i = 0; i < totalCount; i += 1) {
    const offset = (i - (totalCount - 1) / 2) * spreadStep;
    const angle = baseAngle + offset;
    world.playerBullets.push({
      x: p.x + Math.cos(angle) * 14,
      y: p.y + Math.sin(angle) * 14,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r: cfg.player.basicRadiusPx,
      dmg,
      pierceLeft: pierceStacks,
      hitIds: [],
      golden: overdriveActive || frenzyActive,
      pierceStyle: pierceStacks > 0,
    });
  }

  let cooldown = cfg.player.basicCooldownMs;
  if (overdriveActive) cooldown /= 1.35;
  if (frenzyActive) cooldown /= 1.45;
  world.basicCooldownMs = Math.max(55, cooldown);
  world.muzzleFlashMs = 85;
  world.muzzleAngle = baseAngle;
  world.events.push({ type: 'shoot', overdrive: overdriveActive });
}

function updateTutorial(world: World, cfg: GameConfigV2, rawDt: number, prevX: number, prevY: number): void {
  const tut = world.tutorial;
  if (!tut.active) return;

  if (tut.step === 'move') {
    if (tut.mode === 'gesture') {
      // v3 手势 2 步教学第 1 步：枪形走位 + 自动连发击碎 2 颗魔晶 -> 直接进入第 2 步清屏教学
      const remainingDummies = world.enemies.filter((e) => e.role === 'dummy').length;
      tut.castKills = Math.max(tut.castKills, 2 - remainingDummies);
      tut.progress = clamp((tut.castKills * 2 + Math.min(2, tut.castHits * 0.4)) / 4, 0, 1);
      if (remainingDummies === 0) {
        tut.progress = 1;
        world.events.push({ type: 'tutorialStep' });
        pushFloatingText(world, world.player.x, world.player.y - 32, '枪形连发掌握！', '#00e5ff', 1.2, 0.9);
        startTutorialClearStep(world, cfg);
      }
    } else {
      const distMoved = Math.hypot(world.player.x - prevX, world.player.y - prevY);
      tut.movedDistPx += distMoved;
      const distToBeacon = Math.hypot(world.player.x - tut.targetX, world.player.y - tut.targetY);
      const byDistance = clamp(tut.movedDistPx / 200, 0, 1);
      const byBeacon = distToBeacon < 58 ? 1 : clamp(1 - (distToBeacon - 58) / 240, 0, 0.85);
      tut.progress = Math.max(tut.progress, byDistance, byBeacon);

      if (tut.progress >= 1 || distToBeacon < 52) {
        tut.progress = 1;
        world.events.push({ type: 'tutorialStep' });
        spawnBurst(world, tut.targetX, tut.targetY, 20, 260, 0.5, '#38bdf8', 3.5);
        pushFloatingText(world, world.player.x, world.player.y - 32, '走位掌握！', '#38bdf8', 1.2, 0.9);
        startTutorialCastStep(world);
      }
    }
  } else if (tut.step === 'cast') {
    const remainingDummies = world.enemies.filter((e) => e.role === 'dummy').length;
    tut.castKills = Math.max(tut.castKills, 2 - remainingDummies);
    tut.progress = clamp((tut.castKills * 2 + Math.min(2, tut.castHits * 0.4)) / 4, 0, 1);
    if (remainingDummies === 0) {
      tut.progress = 1;
      world.events.push({ type: 'tutorialStep' });
      pushFloatingText(world, world.player.x, world.player.y - 32, '施法熟练！', '#22e6ff', 1.2, 0.9);
      startTutorialClearStep(world, cfg);
    }
  } else if (tut.step === 'clear') {
    // 保持大招满充能，便于随时握拳清屏
    if (world.enemyBullets.length > 0 && world.ultCharge < cfg.player.ultMaxCharge) {
      world.ultCharge = cfg.player.ultMaxCharge;
    }
    // 当教学弹幕环被清屏（或数量归零）时完成教学
    if (world.enemyBullets.length === 0) {
      tut.progress = 1;
      tut.stepHoldSec += rawDt;
      if (tut.stepHoldSec >= 0.45) {
        completeTutorial(world, cfg, false);
      }
    }
  }
}

export function updateUpgradeModalHover(world: World, cfg: GameConfigV2, input: InputFrame, rawDt: number): void {
  const modal = world.upgradeModal;
  if (!modal.open || modal.options.length === 0) return;

  // 手势模式或鼠标悬停在卡片区时，按横坐标三等分定位悬停卡
  const inVerticalBand = input.aimNormY >= 0.16 && input.aimNormY <= 0.9;
  let idx: number | null = null;
  if (inVerticalBand && (input.source === 'gesture' || input.isHandTracked)) {
    if (input.aimNormX < 0.36) idx = 0;
    else if (input.aimNormX < 0.64) idx = 1;
    else idx = 2;
    if (idx >= modal.options.length) idx = modal.options.length - 1;
  }

  if (idx === null) {
    modal.hoverIndex = null;
    modal.hoverProgress = 0;
    return;
  }

  if (modal.hoverIndex !== idx) {
    modal.hoverIndex = idx;
    modal.hoverProgress = 0;
  } else {
    const confirmSec = Math.max(0.4, cfg.upgradeHoverConfirmMs / 1000);
    modal.hoverProgress = clamp(modal.hoverProgress + rawDt / confirmSec, 0, 1);
    if (modal.hoverProgress >= 1) {
      const chosen = modal.options[idx];
      if (chosen) applyUpgradeSelection(world, chosen.id);
    }
  }
}

export function updateWorld(
  world: World,
  cfg: GameConfigV2,
  input: InputFrame,
  rawDt: number,
  extras?: UpdateWorldExtras,
): void {
  // v3 肉鸽选卡界面：世界逻辑完全暂停（dt = 0），仅响应 1/2/3 指手势确认（键盘 1/2/3 与鼠标点击由桥接处理）
  if (world.phase === 'playing' && world.upgradeModal.open) {
    const modal = world.upgradeModal;
    const fingerCount = extras?.detectedFingerCount ?? null;
    const confirmProgress = extras?.upgradeConfirmProgress ?? 0;
    modal.detectedFingerCount = fingerCount;
    modal.confirmProgress = confirmProgress;
    modal.hoverIndex = fingerCount !== null ? fingerCount - 1 : null;
    modal.hoverProgress = confirmProgress;
    const confirmedIdx = extras?.upgradeConfirmedIndex ?? null;
    if (confirmedIdx !== null && modal.options[confirmedIdx]) {
      applyUpgradeSelection(world, modal.options[confirmedIdx].id);
    }
    return;
  }

  world.elapsedSec += rawDt;
  world.impactFrameMs = Math.max(0, world.impactFrameMs - rawDt * 1000);
  world.cutInMs = Math.max(0, world.cutInMs - rawDt * 1000);
  if (world.phase !== 'playing') {
    updateParticles(world, rawDt);
    return;
  }

  // 顿帧（hitstop）期间仍衰减屏幕震动与粒子
  if (world.hitstopMs > 0) {
    world.hitstopMs = Math.max(0, world.hitstopMs - rawDt * 1000);
    world.shakeMs = Math.max(0, world.shakeMs - rawDt * 1000);
    updateParticles(world, rawDt * 0.25);
    return;
  }

  const dt = rawDt;
  const W = world.width;
  const H = world.height;
  const p = world.player;
  const prevX = p.x;
  const prevY = p.y;

  // 计时器衰减
  world.shakeMs = Math.max(0, world.shakeMs - dt * 1000);
  world.basicCooldownMs = Math.max(0, world.basicCooldownMs - dt * 1000);
  world.muzzleFlashMs = Math.max(0, world.muzzleFlashMs - dt * 1000);
  if (extras?.ultCharging && world.particles.length < particleCap()) {
    const ang = Math.random() * Math.PI * 2;
    const dist = 54 + Math.random() * 34;
    world.particles.push({
      x: p.x + Math.cos(ang) * dist,
      y: p.y + Math.sin(ang) * dist,
      vx: -Math.cos(ang) * 40,
      vy: -Math.sin(ang) * 40,
      life: 0.36,
      maxLife: 0.36,
      size: 2.6,
      color: '#facc15',
      attract: true,
    });
  }
  p.invulnSec = Math.max(0, p.invulnSec - dt);
  p.flashMs = Math.max(0, p.flashMs - dt * 1000);
  world.frenzySec = Math.max(0, world.frenzySec - dt);
  world.frostFreezeSec = Math.max(0, world.frostFreezeSec - dt);

  // 连击衰减
  if (world.combo > 0) {
    world.comboTimerMs = Math.max(0, world.comboTimerMs - dt * 1000);
    if (world.comboTimerMs <= 0) {
      world.combo = 0;
    }
  }

  // 大招 / 握拳清屏能量自然充能（结合 wide_pulse 冷却缩减）
  const baseCdSec = getFistBaseCooldownSec(world);
  const passiveRate = Math.max(cfg.player.chargePerSec, cfg.player.ultMaxCharge / baseCdSec);
  world.ultCharge = Math.min(cfg.player.ultMaxCharge, world.ultCharge + passiveRate * dt);

  // 玩家走位（v3：大招蓄力期间移速权重降为 0.25）
  if (!input.holdPosition) {
    const tx = clamp(input.aimNormX * W, 16, W - 16);
    const ty = clamp(input.aimNormY * H, 16, H - 16);
    const speedWeight = extras?.moveSpeedWeight ?? 1;
    const k = 1 - Math.exp(-cfg.player.moveLerpSpeed * speedWeight * dt);
    p.x += (tx - p.x) * k;
    p.y += (ty - p.y) * k;
  }

  // 玩家普攻（键鼠教学 move 阶段不开火；手势 2 步教学 move 阶段即允许枪形自动连发）
  const canCast =
    !world.tutorial.active ||
    world.tutorial.step !== 'move' ||
    world.tutorial.mode === 'gesture';
  if (canCast && input.basicAttackIntent && !input.isTrackingGrace && world.basicCooldownMs <= 0) {
    firePlayerBasic(world, cfg);
  }

  // 教学状态机推进
  if (world.tutorial.active) {
    updateTutorial(world, cfg, dt, prevX, prevY);
  } else {
    // 正式波次推进与刷怪
    const w = currentWave(world);
    const bossAlive = world.enemies.some((e) => e.role === 'boss');
    if (world.inIntermission) {
      world.intermissionSec -= dt;
      if (world.intermissionSec <= 0) {
        openUpgradeModal(world);
        return;
      }
    } else {
      world.waveTimeSec += dt;
      for (const s of world.spawnState) {
        if (s.spawned < s.count && world.waveTimeSec >= s.nextSpawn) {
          spawnEnemy(world, s);
          s.spawned += 1;
          s.nextSpawn += s.spawnIntervalSec;
        }
      }
      const allSpawned = world.spawnState.every((s) => s.spawned >= s.count);
      const waveCompleted =
        w.wave === 3
          ? !bossAlive && allSpawned && world.enemies.length === 0
          : world.waveTimeSec >= w.durationSec || (allSpawned && world.enemies.length === 0);

      if (waveCompleted) {
        world.inIntermission = true;
        world.intermissionSec = Math.min(1.0, w.intermissionSec);
        world.events.push({ type: 'intermission' });
      }
    }
  }

  const frozen = world.frostFreezeSec > 0;
  const enemyTimeScale = frozen ? 0.08 : 1;

  // 敌人更新
  for (const e of world.enemies) {
    e.flashMs = Math.max(0, e.flashMs - dt * 1000);
    e.angle += e.spin * dt * enemyTimeScale;

    if (e.role === 'dummy') {
      // 训练靶柔和漂浮
      e.y += Math.sin(world.elapsedSec * 2.5 + e.id) * 14 * dt;
      continue;
    }

    if (e.role === 'boss') {
      const targetY = Math.max(115, H * 0.22);
      if (e.y < targetY) {
        e.y = Math.min(targetY, e.y + 130 * dt);
      } else {
        e.x += e.vx * dt * enemyTimeScale;
        if (e.x < 90) {
          e.x = 90;
          e.vx = Math.abs(e.vx);
        } else if (e.x > W - 90) {
          e.x = W - 90;
          e.vx = -Math.abs(e.vx);
        }
        e.y = targetY + Math.sin(world.elapsedSec * 1.4) * 18;
      }

      // 血量 <= 50% 进入 P2，召唤 2 颗环绕护盾水晶（50% 减伤）
      if (e.bossPhase === 1 && e.hp <= e.maxHp * 0.5) {
        e.bossPhase = 2;
        e.fireInterval = Math.max(0.45, e.fireInterval * 0.78);
        spawnBossShieldCrystals(world, e);
        world.shockwaves.push({
          x: e.x,
          y: e.y,
          radius: 0,
          maxRadius: 260,
          life: 0.55,
          maxLife: 0.55,
          color: '#c084fc',
        });
        world.shakeMs = cfg.feedback.screenShakeMs * 1.3;
        world.events.push({ type: 'bossPhase' });
        pushFloatingText(world, e.x, e.y - 54, 'P2 · 护盾水晶觉醒（50%减伤）', '#c084fc', 1.35, 1.5);
      }

      if (!frozen && e.y >= targetY - 10) {
        e.fireCd -= dt;
        if (e.fireCd <= 0) {
          fireEnemyBullet(world, e);
          e.fireCd = e.fireInterval;
        }
      }
      continue;
    }

    if (e.role === 'crystal') {
      const boss = world.enemies.find((b) => b.id === e.orbitOwnerId);
      if (boss) {
        e.orbitAngle = (e.orbitAngle ?? 0) + 1.45 * dt * enemyTimeScale;
        const rad = e.orbitRadius ?? 96;
        e.x = boss.x + Math.cos(e.orbitAngle) * rad;
        e.y = boss.y + Math.sin(e.orbitAngle) * rad;
      }
      if (!frozen) {
        e.fireCd -= dt;
        if (e.fireCd <= 0) {
          fireEnemyBullet(world, e);
          e.fireCd = e.fireInterval;
        }
      }
      continue;
    }

    if (e.role === 'dasher') {
      const dPhase = e.dashPhase ?? 'enter';
      e.dashTimerSec = (e.dashTimerSec ?? 0) - dt * enemyTimeScale;
      if (dPhase === 'enter') {
        e.y += e.vy * dt * enemyTimeScale;
        if (e.dashTimerSec <= 0 || e.y >= H * 0.24) {
          e.dashPhase = 'telegraph';
          e.dashTimerSec = 0.8; // 0.8s 红色激光线预警
          e.dashTargetX = p.x;
          e.dashTargetY = p.y;
          e.vx = 0;
          e.vy = 0;
          world.events.push({ type: 'dashWarn' });
        }
      } else if (dPhase === 'telegraph') {
        // 前 0.35s 轻微跟踪玩家，后 0.45s 锁定轨迹让玩家可躲避
        if ((e.dashTimerSec ?? 0) > 0.45) {
          e.dashTargetX = p.x;
          e.dashTargetY = p.y;
        }
        if ((e.dashTimerSec ?? 0) <= 0) {
          const ang = Math.atan2((e.dashTargetY ?? p.y) - e.y, (e.dashTargetX ?? p.x) - e.x);
          const dashSpd = 560;
          e.vx = Math.cos(ang) * dashSpd;
          e.vy = Math.sin(ang) * dashSpd;
          e.dashPhase = 'dash';
          e.dashTimerSec = 0.7;
          spawnBurst(world, e.x, e.y, 10, 220, 0.3, '#fb7185', 3);
        }
      } else if (dPhase === 'dash') {
        e.x += e.vx * dt * enemyTimeScale;
        e.y += e.vy * dt * enemyTimeScale;
        if (Math.random() < 0.65) {
          world.particles.push({
            x: e.x,
            y: e.y,
            vx: -e.vx * 0.1,
            vy: -e.vy * 0.1,
            life: 0.25,
            maxLife: 0.25,
            size: 4,
            color: '#fb7185',
          });
        }
        if ((e.dashTimerSec ?? 0) <= 0 || e.x < 24 || e.x > W - 24 || e.y < 24 || e.y > H - 24) {
          e.x = clamp(e.x, 32, W - 32);
          e.y = clamp(e.y, 32, H - 32);
          e.vx = 0;
          e.vy = 0;
          e.dashPhase = 'recover';
          e.dashTimerSec = 1.1;
        }
      } else {
        // recover：短暂喘息后再次锁定
        if ((e.dashTimerSec ?? 0) <= 0) {
          e.dashPhase = 'telegraph';
          e.dashTimerSec = 0.8;
          e.dashTargetX = p.x;
          e.dashTargetY = p.y;
          world.events.push({ type: 'dashWarn' });
        }
      }
      continue;
    }

    // 普通敌人
    e.x += e.vx * dt * enemyTimeScale;
    e.y += e.vy * dt * enemyTimeScale;
    if (e.x < 28) {
      e.x = 28;
      e.vx = Math.abs(e.vx);
    } else if (e.x > W - 28) {
      e.x = W - 28;
      e.vx = -Math.abs(e.vx);
    }
    if (e.y > H * 0.44) e.vy = -Math.abs(e.vy) * 0.6;
    if (e.y < 42 && e.vy < 0) e.vy = Math.abs(e.vy);

    if (!frozen) {
      e.fireCd -= dt;
      if (e.fireCd <= 0) {
        fireEnemyBullet(world, e);
        e.fireCd = e.fireInterval;
      }
    }
  }

  // 子弹更新
  for (const b of world.playerBullets) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
  }
  const bulletTimeScale = frozen ? 0.12 : 1;
  for (const b of world.enemyBullets) {
    b.x += b.vx * dt * bulletTimeScale;
    b.y += b.vy * dt * bulletTimeScale;
  }
  world.playerBullets = world.playerBullets.filter(
    (b) => b.x > -40 && b.x < W + 40 && b.y > -40 && b.y < H + 40,
  );
  world.enemyBullets = world.enemyBullets.filter(
    (b) => b.x > -40 && b.x < W + 40 && b.y > -40 && b.y < H + 40,
  );

  // 掉落物更新与磁力吸附
  const magnetStacks = getUpgradeCount(world, 'magnet_rune');
  const magnetRadius = 115 * (1 + magnetStacks);
  for (let i = world.drops.length - 1; i >= 0; i -= 1) {
    const d = world.drops[i];
    d.life -= dt;
    if (d.life <= 0) {
      world.drops.splice(i, 1);
      continue;
    }
    const dx = p.x - d.x;
    const dy = p.y - d.y;
    const dist = Math.hypot(dx, dy) || 1;
    if (dist < magnetRadius) {
      const pull = 520 + (1 - dist / magnetRadius) * 420;
      d.vx += (dx / dist) * pull * dt * 6;
      d.vy += (dy / dist) * pull * dt * 6;
      d.vx *= 0.9;
      d.vy *= 0.9;
    } else {
      d.vx *= 0.96;
      d.vy = Math.min(75, d.vy + 110 * dt);
    }
    d.x = clamp(d.x + d.vx * dt, 18, W - 18);
    d.y = clamp(d.y + d.vy * dt, 18, H - 18);

    // 拾取判定
    if (dist <= cfg.player.hitRadiusPx + d.radius + 8) {
      world.drops.splice(i, 1);
      world.events.push({ type: 'pickup', kind: d.kind });
      if (d.kind === 'energy') {
        world.ultCharge = Math.min(cfg.player.ultMaxCharge, world.ultCharge + 18);
        world.score += Math.round(25 * getComboMultiplier(world.combo));
        pushFloatingText(world, p.x, p.y - 26, '+18% 能量', '#22e6ff', 1.0, 0.75);
      } else if (d.kind === 'frenzy') {
        world.frenzySec = Math.max(world.frenzySec, 5.0);
        pushFloatingText(world, p.x, p.y - 26, '🔥 狂暴 5s!', '#f59e0b', 1.2, 0.95);
      } else {
        if (world.shield < world.maxShield) {
          world.shield += 1;
          pushFloatingText(world, p.x, p.y - 26, '+1 护盾', '#34d399', 1.15, 0.85);
        } else {
          world.hp = Math.min(cfg.player.maxHp, world.hp + 15);
          pushFloatingText(world, p.x, p.y - 26, '+15 HP', '#34d399', 1.05, 0.85);
        }
      }
      // 磁力符文：每次拾取额外回复 5% 能量
      if (magnetStacks > 0) {
        world.ultCharge = Math.min(cfg.player.ultMaxCharge, world.ultCharge + 5 * magnetStacks);
      }
      spawnBurst(world, d.x, d.y, 10, 200, 0.35, d.kind === 'frenzy' ? '#f59e0b' : d.kind === 'shield' ? '#34d399' : '#22e6ff', 3);
    }
  }

  updateParticles(world, dt);
}

export function updateParticles(world: World, dt: number): void {
  const p = world.player;
  for (const pt of world.particles) {
    if (pt.attract) {
      const dx = p.x - pt.x;
      const dy = p.y - pt.y;
      const d = Math.hypot(dx, dy) || 1;
      pt.vx += (dx / d) * 1800 * dt;
      pt.vy += (dy / d) * 1800 * dt;
      pt.vx *= 0.96;
      pt.vy *= 0.96;
      if (d < 14) pt.life = 0;
    }
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.life -= dt;
  }
  world.particles = world.particles.filter((pt) => pt.life > 0);
  const pCap = particleCap();
  if (world.particles.length > pCap) world.particles.splice(0, world.particles.length - pCap);

  for (const s of world.shockwaves) {
    s.life -= dt;
    const t = 1 - Math.max(0, s.life) / s.maxLife;
    s.radius = s.maxRadius * (1 - Math.pow(1 - t, 3));
  }
  world.shockwaves = world.shockwaves.filter((s) => s.life > 0);
  const swCap = shockwaveCap();
  if (world.shockwaves.length > swCap) world.shockwaves.splice(0, world.shockwaves.length - swCap);

  for (const ft of world.floatingTexts) {
    ft.y += ft.vy * dt;
    ft.vy *= ft.comic ? 0.9 : 0.94;
    if (ft.comic) ft.vy += 46 * dt;
    ft.life -= dt;
  }
  world.floatingTexts = world.floatingTexts.filter((ft) => ft.life > 0);
  const textCap = floatingTextCap();
  if (world.floatingTexts.length > textCap) world.floatingTexts.splice(0, world.floatingTexts.length - textCap);

  for (const arc of world.lightningArcs) {
    arc.life -= dt;
  }
  world.lightningArcs = world.lightningArcs.filter((arc) => arc.life > 0);

  for (const sp of world.hitSparks) {
    sp.life -= dt;
  }
  world.hitSparks = world.hitSparks.filter((sp) => sp.life > 0);
  const spCap = sparkCap();
  if (world.hitSparks.length > spCap) world.hitSparks.splice(0, world.hitSparks.length - spCap);
}

export function waveRemainingSec(world: World): number {
  if (world.tutorial.active) return 0;
  if (world.inIntermission) return Math.max(0, world.intermissionSec);
  const w = currentWave(world);
  if (w.wave === 3 && world.enemies.some((e) => e.role === 'boss')) return 0;
  return Math.max(0, w.durationSec - world.waveTimeSec);
}
