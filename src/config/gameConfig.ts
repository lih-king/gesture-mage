import type {
  GameConfig,
  GameConfigV2,
  UpgradeCardOption,
  WaveConfig,
} from '../types/game';

export const DEFAULT_GAME_CONFIG: GameConfig = {
  maxDeltaSec: 0.05,
  arenaMarginRatio: 0.08,
  gesture: {
    positionEmaAlpha: 0.35,
    metricEmaAlpha: 0.4,
    pinchEnterThreshold: 0.28,
    pinchExitThreshold: 0.4,
    fistEnterThreshold: 0.52,
    fistExitThreshold: 0.65,
    fistHoldDurationMs: 150,
    trackingGraceMs: 280,
    holdPositionAfterLostMs: 280,
    reacquireCeasefireMs: 40,
  },
  player: {
    maxHp: 100,
    moveLerpSpeed: 30,
    hitRadiusPx: 10,
    invulnDurationSec: 1.0,
    basicDamage: 15,
    basicSpeedPxPerSec: 700,
    basicCooldownMs: 180,
    basicRadiusPx: 8,
    ultMaxCharge: 100,
    ultStartCharge: 25,
    ultDamage: 60,
    ultRadiusPx: 9999,
    ultClearBulletsForScore: true,
    chargePerHit: 6,
    chargePerKill: 15,
    chargePerSec: 3,
  },
  feedback: {
    hitFlashMs: 65,
    screenShakeMs: 140,
    screenShakeIntensityPx: 7,
    hitstopMs: 40,
  },
};

export const WAVE_CONFIGS: WaveConfig[] = [
  {
    wave: 1,
    name: '初试法阵',
    durationSec: 10,
    intermissionSec: 1.5,
    spawns: [
      { enemyType: 'floater', count: 5, spawnIntervalSec: 1.6, startDelaySec: 0.5, bulletPattern: 'straight', bulletSpeedPxPerSec: 175, fireIntervalSec: 1.8, enemyHp: 30 },
    ],
  },
  {
    wave: 2,
    name: '棱镜交叉',
    durationSec: 12,
    intermissionSec: 1.5,
    spawns: [
      { enemyType: 'floater', count: 6, spawnIntervalSec: 1.5, startDelaySec: 0.4, bulletPattern: 'aimed', bulletSpeedPxPerSec: 210, fireIntervalSec: 1.5, enemyHp: 45 },
      { enemyType: 'spinner', count: 2, spawnIntervalSec: 4.5, startDelaySec: 2.5, bulletPattern: 'fan', bulletSpeedPxPerSec: 195, fireIntervalSec: 2.0, enemyHp: 75 },
    ],
  },
  {
    wave: 3,
    name: '奥术风暴',
    durationSec: 14,
    intermissionSec: 2.0,
    spawns: [
      { enemyType: 'floater', count: 7, spawnIntervalSec: 1.4, startDelaySec: 0.3, bulletPattern: 'aimed', bulletSpeedPxPerSec: 245, fireIntervalSec: 1.25, enemyHp: 60 },
      { enemyType: 'spinner', count: 4, spawnIntervalSec: 3.0, startDelaySec: 1.2, bulletPattern: 'ring', bulletSpeedPxPerSec: 220, fireIntervalSec: 1.75, enemyHp: 110 },
    ],
  },
];

// ---------- v2 增量配置 ----------

export const DEFAULT_GAME_CONFIG_V2: GameConfigV2 = {
  ...DEFAULT_GAME_CONFIG,
  gesture: { ...DEFAULT_GAME_CONFIG.gesture },
  player: { ...DEFAULT_GAME_CONFIG.player },
  feedback: { ...DEFAULT_GAME_CONFIG.feedback },
  skipTutorialByDefault: false,
  grazeRadiusMultiplier: 2.4,
  comboDecayMs: 3500,
  hitstopMs: { eliteKill: 25, fistClear: 40 },
  upgradeHoverConfirmMs: 1200,
};

/** 完整 9 张肉鸽强化卡牌，覆盖弹幕压制 / 控场保命 / 风险收益三大流派。 */
export const UPGRADE_CARDS: UpgradeCardOption[] = [
  {
    id: 'multi_orb',
    title: '多重奥弹',
    desc: '每次施法额外发射 +2 散射弹，单发造成 75% 伤害。',
    tag: '弹幕压制',
    rarity: 'rare',
    archetype: 'barrage',
    icon: '✦',
  },
  {
    id: 'chain_arc',
    title: '连锁电弧',
    desc: '命中后弹射 180px 内最近敌人，造成 50% 伤害。',
    tag: '弹幕压制',
    rarity: 'rare',
    archetype: 'barrage',
    icon: '⚡',
  },
  {
    id: 'pierce_ray',
    title: '贯穿射线',
    desc: '法球可穿透 1 个目标，且弹速 +20%。',
    tag: '弹幕压制',
    rarity: 'common',
    archetype: 'barrage',
    icon: '➶',
  },
  {
    id: 'frost_nova',
    title: '霜冻新星',
    desc: '清屏附加 2.5s 冰冻停火（叠加 +1s），冻结全场敌弹与敌人。',
    tag: '控场保命',
    rarity: 'epic',
    archetype: 'control',
    icon: '❄',
  },
  {
    id: 'wide_pulse',
    title: '扩域冲击',
    desc: '清屏伤害 +20%，自然充能冷却 -2s。',
    tag: '控场保命',
    rarity: 'common',
    archetype: 'control',
    icon: '◎',
  },
  {
    id: 'arcane_shield',
    title: '奥术护盾',
    desc: '+1 护盾层数，每波开始时自动刷新 1 层。',
    tag: '控场保命',
    rarity: 'rare',
    archetype: 'control',
    icon: '◇',
  },
  {
    id: 'graze_charge',
    title: '擦弹充能',
    desc: '每次擦弹使清屏冷却 -0.6s，越是险境越施放自如。',
    tag: '风险收益',
    rarity: 'common',
    archetype: 'risk',
    icon: '✧',
  },
  {
    id: 'overdrive_combo',
    title: '过载连击',
    desc: '≥15 连击时射速 +35%（叠加 +15%），且弹道化作璀璨金色。',
    tag: '风险收益',
    rarity: 'epic',
    archetype: 'risk',
    icon: '☀',
  },
  {
    id: 'magnet_rune',
    title: '磁力符文',
    desc: '拾取范围 +100%，每次拾取回复 5% 能量。',
    tag: '风险收益',
    rarity: 'common',
    archetype: 'risk',
    icon: '🧲',
  },
];

export interface TutorialStepCopy {
  step: 'move' | 'cast' | 'clear';
  title: string;
  gesture: {
    icon: string;
    action: string;
    desc: string;
    hint: string;
  };
  mouse_keyboard: {
    icon: string;
    action: string;
    desc: string;
    hint: string;
  };
}

/** v3 手势选卡角标：1 / 2 / 3 根手指对应三张强化卡。 */
export const UPGRADE_FINGER_BADGES: Array<{ num: 1 | 2 | 3; emoji: string; label: string }> = [
  { num: 1, emoji: '☝️', label: '比 1' },
  { num: 2, emoji: '✌️', label: '比 2' },
  { num: 3, emoji: '🤟/👌', label: '比 3' },
];

/** 前置交互教学：手势版（v3 2 步核心教学）与键鼠版（原有 3 步不变）引导文案。 */
export const TUTORIAL_STEPS_COPY: Record<'move' | 'cast' | 'clear', TutorialStepCopy> = {
  move: {
    step: 'move',
    title: '第一步 · 枪形走位自动连发',
    gesture: {
      icon: '🔫',
      action: '右手枪形 / 伸食指移动',
      desc: '手肘撑桌轻松移动，自动连发奥术弹击碎 2 个水晶',
      hint: '把手放进画面舒适区，小幅动手腕即可走位',
    },
    mouse_keyboard: {
      icon: '🖱',
      action: '移动鼠标 / WASD',
      desc: '移动鼠标或按 WASD / 方向键控制法师走位',
      hint: '鼠标移动即可，方向键亦可微调',
    },
  },
  cast: {
    step: 'cast',
    title: '第二步 · 枪形走位自动连发',
    gesture: {
      icon: '🔫',
      action: '右手枪形 / 伸食指移动',
      desc: '手肘撑桌轻松移动，自动连发奥术弹击碎 2 个水晶',
      hint: '把手放进画面舒适区，小幅动手腕即可走位',
    },
    mouse_keyboard: {
      icon: '⚡',
      action: '左键 / 空格普攻',
      desc: '按住鼠标左键或空格键，持续发射奥术法球',
      hint: '空格键与左键效果相同',
    },
  },
  clear: {
    step: 'clear',
    title: '第二步 · 握拳蓄力 → 张掌清屏',
    gesture: {
      icon: '✊→🖐️',
      action: '先握拳蓄力，再张开五指',
      desc: '满能后握拳聚能 0.25 秒，张掌瞬间释放清屏冲击波',
      hint: '蓄力变金即可张掌，松开比枪形可取消蓄力',
    },
    mouse_keyboard: {
      icon: '💥',
      action: 'E / F / 右键清屏',
      desc: '能量蓄满时按 E、F 或鼠标右键释放清屏大招',
      hint: '清屏可清除全场敌弹并转化为分数',
    },
  },
};
