export type InputSource = 'gesture' | 'mouse' | 'keyboard';
export type InputModeOverride = 'auto' | InputSource;
export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';
export type EnemyType = 'floater' | 'spinner';
export type BulletPattern = 'straight' | 'aimed' | 'fan' | 'ring';
export type GesturePose = 'none' | 'open_palm' | 'pinch' | 'fist';

export interface InputFrame {
  timestampMs: number;
  source: InputSource;
  isTrackingGrace: boolean;   // 短暂丢帧保护期：保持原位并停火
  isHandTracked: boolean;
  aimNormX: number;           // [0, 1] 镜像+安全边距后坐标
  aimNormY: number;
  holdPosition: boolean;      // true 时 world 冻结移动保持原位
  basicAttackIntent: boolean;
  ultimateIntent: boolean;
  gesturePose: GesturePose;
}

export interface HudSnapshot {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  ultCharge: number;          // 0 ~ 100
  ultMaxCharge: number;
  ultReady: boolean;
  waveIndex: number;          // 1-based
  totalWaves: number;
  waveRemainingSec: number;
  score: number;
  kills: number;
  activeSource: InputSource;
  isTrackingGrace: boolean;
  cameraReady: boolean;
  cameraError: string | null;
}

export interface DebugSnapshot {
  fps: number;
  dtMs: number;
  modeOverride: InputModeOverride;
  activeSource: InputSource;
  isHandTracked: boolean;
  isTrackingGrace: boolean;
  holdPosition: boolean;
  gesturePose: GesturePose;
  pinchRatio: number | null;
  fistCurlRatio: number | null;
  fistHoldMs: number;
  basicCooldownRemainingMs: number;
  lostFrameElapsedMs: number;
  aimNormX: number;
  aimNormY: number;
  enemyCount: number;
  enemyBulletCount: number;
  playerBulletCount: number;
}

export interface WaveSpawnEntry {
  enemyType: EnemyType;
  count: number;
  spawnIntervalSec: number;
  startDelaySec: number;
  bulletPattern: BulletPattern;
  bulletSpeedPxPerSec: number;
  fireIntervalSec: number;
  enemyHp: number;
}

export interface WaveConfig {
  wave: number;
  name: string;
  durationSec: number;
  intermissionSec: number;
  spawns: WaveSpawnEntry[];
}

export interface GameConfig {
  maxDeltaSec: number;
  arenaMarginRatio: number;
  gesture: {
    positionEmaAlpha: number;
    metricEmaAlpha: number;
    pinchEnterThreshold: number;
    pinchExitThreshold: number;
    fistEnterThreshold: number;
    fistExitThreshold: number;
    fistHoldDurationMs: number;
    trackingGraceMs: number;
    holdPositionAfterLostMs: number;
    reacquireCeasefireMs: number;
  };
  player: {
    maxHp: number;
    moveLerpSpeed: number;
    hitRadiusPx: number;
    invulnDurationSec: number;
    basicDamage: number;
    basicSpeedPxPerSec: number;
    basicCooldownMs: number;
    basicRadiusPx: number;
    ultMaxCharge: number;
    ultStartCharge: number;
    ultDamage: number;
    ultRadiusPx: number;
    ultClearBulletsForScore: boolean;
    chargePerHit: number;
    chargePerKill: number;
    chargePerSec: number;
  };
  feedback: {
    hitFlashMs: number;
    screenShakeMs: number;
    screenShakeIntensityPx: number;
    hitstopMs: number;
  };
}

// 以下为 UI 层与核心引擎解耦所需的补充类型（不含对上方冻结契约的改动）。

/** 调试面板运行时参数微调补丁，支持按层级部分覆盖。 */
export type GameConfigPatch = {
  maxDeltaSec?: number;
  arenaMarginRatio?: number;
  gesture?: Partial<GameConfig['gesture']>;
  player?: Partial<GameConfig['player']>;
  feedback?: Partial<GameConfig['feedback']>;
};

/** App 与核心引擎之间的桥接接口；注入外部实现后 UI 全部由引擎快照驱动。 */
export interface GameEngineBridge {
  /** 挂载渲染画布与摄像头 video 元素，启动主循环。 */
  mount(canvas: HTMLCanvasElement, video: HTMLVideoElement): void;
  /** 卸载并释放画布事件与循环（可选）。 */
  unmount?(): void;
  /** 彻底销毁引擎并释放摄像头流、Worker 与音频上下文（可选）。 */
  dispose?(): void;
  /** 以摄像头手势模式开始游戏（可选传入教学重放参数，兼容 0 参数调用）。 */
  startGesture: (opts?: { replayTutorial?: boolean }) => Promise<void> | void;
  /** 以纯键鼠模式开始游戏（可选传入教学重放参数，兼容 0 参数调用）。 */
  startMouse: (opts?: { replayTutorial?: boolean }) => void;
  /** 切换暂停 / 继续。 */
  togglePause(): void;
  /** 重新开始一局。 */
  restart(): void;
  /** 返回标题页（可选）。 */
  returnToTitle?: () => void;
  /** 触发清屏大招（受满能与教学阶段约束，供移动端点击大招环调用，可选）。 */
  triggerUltimate?: () => void;
  /** 读取当前 HUD 快照。 */
  getHudSnapshot(): HudSnapshot;
  /** 读取当前调试快照。 */
  getDebugSnapshot(): DebugSnapshot;
  /** 调试面板：切换输入模式覆盖（可选）。 */
  setModeOverride?(mode: InputModeOverride): void;
  /** 调试面板：强制释放大招（可选）。 */
  forceUltimate?(): void;
  /** 调试面板：运行时微调配置（可选）。 */
  patchConfig?(patch: GameConfigPatch): void;

  // ---------- v2 可选扩展方法（向后兼容 v1 引擎） ----------
  /** 跳过前置交互教学。 */
  skipTutorial?: () => void;
  /** 重温前置交互教学。 */
  replayTutorial?: () => void;
  /** 选择波次间强化卡片。 */
  selectUpgrade?: (upgradeId: string) => void;
  /** 设置静音状态。 */
  setMuted?: (muted: boolean) => void;
  /** 读取静音状态。 */
  getMuted?: () => boolean;
  /** 读取 v2 HUD 快照（v2 引擎实现）。 */
  getHudSnapshotV2?: () => HudSnapshotV2;
  /** 读取 v3 HUD 快照（v3 引擎实现，向后兼容 v1/v2）。 */
  getHudSnapshotV3?: () => HudSnapshotV3;
  /** 订阅 HUD 快照推送（可选；未实现时由 App 轮询读取）。 */
  subscribe?: (listener: (hud: HudSnapshot | HudSnapshotV2 | HudSnapshotV3) => void) => void | (() => void);
  /** 读取画中画骨架叠加所需的最新手部关键点。 */
  getHandPreview?: () => {
    detected: boolean;
    trackingGrace: boolean;
    landmarks: Array<{ x: number; y: number; z: number }> | null;
  };
}

// ---------- v2 增量契约（完全向后兼容 v1） ----------

export type TutorialStep = 'move' | 'cast' | 'clear' | 'done';
export type UpgradeRarity = 'common' | 'rare' | 'epic';
export type UpgradeArchetype = 'barrage' | 'control' | 'risk';

export interface UpgradeCardOption {
  id: string;
  title: string;
  desc: string;
  tag: string;
  rarity: UpgradeRarity;
  archetype?: UpgradeArchetype;
  icon?: string;
}

export interface BossSnapshot {
  active: boolean;
  name: string;
  hp: number;
  maxHp: number;
  phase: 1 | 2;
  shieldCrystalsLeft: number;
}

// ---------- v3 手势与 HUD 增量契约（完全向后兼容 v1/v2） ----------

export type ActiveGestureV2 = 'none' | 'palm' | 'pinch' | 'fist';
export type ActiveGestureV3 = 'none' | 'pistol' | 'fist_charge' | 'palm_release';
export type ActiveGesture = ActiveGestureV2 | ActiveGestureV3;

export interface HudSnapshotV2 extends HudSnapshot {
  inputMode: 'gesture' | 'mouse_keyboard';
  activeGesture: ActiveGesture;
  gestureConfidence: number; // 0 ~ 1
  tutorial: {
    active: boolean;
    step: TutorialStep;
    progress: number; // 0 ~ 1
  };
  combo: number;
  maxCombo: number;
  comboMultiplier: number; // 1.0 | 1.5 | 2.0 | 3.0
  comboDecayRatio: number; // 0 ~ 1
  grazeCount: number;
  shield: number;
  maxShield: number;
  fistCooldownRatio: number; // 0(就绪) ~ 1(冷却中)
  boss: BossSnapshot | null;
  upgradeModal: {
    open: boolean;
    options: UpgradeCardOption[];
    hoverIndex?: number | null;
    hoverProgress?: number; // 0 ~ 1
    /** v3 可选：纯手势选卡识别到的手指数量（1/2/3 对应卡片 index 0/1/2）。 */
    detectedFingerCount?: 1 | 2 | 3 | null;
    /** v3 可选：0 ~ 1（对应 0 ~ 800ms 锁定进度）。 */
    confirmProgress?: number;
  };
  ownedUpgrades: Array<UpgradeCardOption & { count?: number }>;
}

export interface GameConfigV2 extends GameConfig {
  skipTutorialByDefault: boolean;
  grazeRadiusMultiplier: number;  // 2.4
  comboDecayMs: number;           // 3500
  hitstopMs: { eliteKill: number; fistClear: number }; // 25 / 40
  upgradeHoverConfirmMs: number;  // 1200
}

export interface HudSnapshotV3 extends HudSnapshotV2 {
  activeGesture: ActiveGesture;
  isHandTracked: boolean;
  ultCharging: boolean;
  ultChargeHoldRatio: number; // 0~1（0.1 对应 250ms 可释放阈值，1.0 对应 2.5s 过载释放）
  ultReadyToRelease: boolean; // 蓄力 >= 250ms 为 true
  upgradeModal: {
    open: boolean;
    options: UpgradeCardOption[];
    hoverIndex?: number | null;
    hoverProgress?: number;
    detectedFingerCount: 1 | 2 | 3 | null;
    confirmProgress: number; // 0~1（对应 0~800ms 锁定进度）
  };
}
