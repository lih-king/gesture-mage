# 手势控制法师施法 / 弹幕躲避小游戏 v1 — UI 与配置模块开发契约

请严格按照以下冻结的 TypeScript 契约与目录结构，在当前工作区（`/workspace/gesture-wizard-game`）内创建以下 5 个文件：

1. `src/types/game.ts`
2. `src/config/gameConfig.ts`
3. `src/ui/HudOverlay.tsx`
4. `src/ui/DebugDrawer.tsx`
5. `src/App.tsx`

注意：
- 技术栈为 Vite + TypeScript + React（React 只负责开始页、HUD、结算页和可折叠调试面板，游戏主循环与 Canvas 渲染由核心引擎模块负责）。
- 核心引擎模块（`src/game/engine.ts` 等）由队友并行开发，因此 `App.tsx` 中可以通过清晰的 props / 回调接口（或在 `src/types/game.ts` 中补充可选的 `GameEngineBridge` 接口）与核心引擎解耦，同时确保仅凭这 5 个文件自身在 TypeScript 下无类型错误、结构干净、可直接嵌入 Vite + React 项目。

---

## 文件 1：`src/types/game.ts`（必须严格保留以下全部导出类型）

```ts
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
```

---

## 文件 2：`src/config/gameConfig.ts`（必须严格保留以下默认参数与前 3 波配置）

```ts
import type { GameConfig, WaveConfig } from '../types/game';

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
    trackingGraceMs: 260,
    holdPositionAfterLostMs: 320,
    reacquireCeasefireMs: 140,
  },
  player: {
    maxHp: 100,
    moveLerpSpeed: 18,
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
```

---

## 文件 3：`src/ui/HudOverlay.tsx`
- 接收 `hud: HudSnapshot` 以及操作回调（`onStartGesture`、`onStartMouse`、`onTogglePause`、`onRestart`、`onToggleDebug`、`debugOpen`）。
- 暗色魔法风格半透明浮层，不遮挡中间战斗区：
  - **Title 开始页**：展示游戏名「奥术手印 · Arcane Gesture」、简明手势说明（张掌走位 / 捏合普攻 / 握拳清屏大招），提供「开启摄像头游玩」和「纯键鼠模式」两个入口，并显示 `cameraError` 提示（若有）。
  - **Playing 局内 HUD**：左上显示 HP 血条 + 大招充能条（满能高亮提示「握拳释放清屏大招！」）；顶部居中显示波次进度（`第 X/Y 波` + 当前波名 + 倒计时）；右上显示分数、击杀数、当前输入源徽章（手势/鼠标/键盘）、暂停与调试按钮；当 `isTrackingGrace` 为 true 时给出轻量提示「手部信号短暂丢失，保持原位」。
  - **Paused / GameOver 浮层**：暂停菜单（继续/重开）与结算面板（最终分数、击杀数、抵达波次、再来一局）。

## 文件 4：`src/ui/DebugDrawer.tsx`
- 可折叠右侧调试抽屉，接收 `open: boolean`、`debug: DebugSnapshot`、`config: GameConfig` 以及回调（`onClose`、`onModeOverrideChange`、`onForceUltimate`、`onConfigPatch`）。
- 展示实时指标：FPS / dt、当前输入源 & 手势姿态、`pinchRatio` 与 `fistCurlRatio` 进度条、`fistHoldMs`、普攻冷却、丢帧计时、归一化坐标、场上敌人/弹幕/玩家法球数量。
- 提供快捷操作：输入模式切换按钮组（`auto` / `gesture` / `mouse` / `keyboard`）与「强制释放大招」按钮。

## 文件 5：`src/App.tsx`
- 作为根容器，承载全屏 `<canvas>` 挂载点、`<video>`（隐藏/左下角可选小窗镜像预览）、`HudOverlay` 与 `DebugDrawer`。
- 通过清晰的引擎桥接接口（支持注入外部 `engine` 实例，未注入时提供可安全运行的本地占位/演示状态，方便单独预览 UI），把 `HudSnapshot` / `DebugSnapshot` 传给 UI 组件。
- 样式使用内联样式或独立简洁 CSS，无需依赖 Tailwind 等额外构建配置即可正常渲染。
