# 奥术手印 · Arcane Gesture v2 — UI 与契约全面升级规范

请直接在 `/workspace/gesture-wizard-game` 目录下升级以下 5 个文件（不要改动 `src/vision/*`、`src/game/*`、`src/audio/*`）：
1. `src/types/game.ts`
2. `src/config/gameConfig.ts`
3. `src/ui/HudOverlay.tsx`
4. `src/ui/DebugDrawer.tsx`
5. `src/App.tsx`

## 兼容性硬性要求
- 必须 **100% 向后兼容 v1**！`src/game/engine.ts` 当前导出 `createGameEngineBridge()` 并实现 v1 的 `GameEngineBridge` / `HudSnapshot` / `GameConfig`。
- 所有 v2 新增的字段（`HudSnapshotV2`、`GameConfigV2`）以及 `GameEngineBridge` 上的新方法（`skipTutorial?`、`replayTutorial?`、`selectUpgrade?`、`setMuted?`、`getMuted?`）都必须是**可选（optional）**或带有向后兼容转换层（`normalizeHudV2(hud)`），确保修改完这 5 个文件后立刻在 `/workspace/gesture-wizard-game` 运行 `npx tsc --noEmit && npm run build` 达到 **0 报错**！
- `src/App.tsx` 必须保留 `import { createGameEngineBridge } from './game/engine';` 作为默认引擎。

---

## 1. `src/types/game.ts` 增量契约
保留原有全部 v1 类型与字段，并新增：
```ts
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

export interface HudSnapshotV2 extends HudSnapshot {
  inputMode: 'gesture' | 'mouse_keyboard';
  activeGesture: 'none' | 'palm' | 'pinch' | 'fist';
  gestureConfidence: number; // 0 ~ 1
  tutorial: {
    active: boolean;
    step: TutorialStep;
    progress: number; // 0 ~ 1
  };
  combo: number;
  maxCombo?: number;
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
    hoverIndex: number | null;
    hoverProgress: number; // 0 ~ 1
  };
  ownedUpgrades?: UpgradeCardOption[];
}

export interface GameConfigV2 extends GameConfig {
  skipTutorialByDefault: boolean;
  grazeRadiusMultiplier: number;  // 2.4
  comboDecayMs: number;           // 3500
  hitstopMs: { eliteKill: number; fistClear: number }; // 25 / 40
  upgradeHoverConfirmMs: number;  // 1200
}
```
在 `GameEngineBridge` 上新增可选方法：
- `skipTutorial?: () => void;`
- `replayTutorial?: () => void;`
- `selectUpgrade?: (upgradeId: string) => void;`
- `setMuted?: (muted: boolean) => void;`
- `getHudSnapshotV2?: () => HudSnapshotV2;`（同时 `subscribe` 回调可接收 `HudSnapshot | HudSnapshotV2`）。

---

## 2. `src/config/gameConfig.ts`
保留 `DEFAULT_GAME_CONFIG` 与 `WAVE_CONFIGS`，并新增导出：
- `DEFAULT_GAME_CONFIG_V2: GameConfigV2`（`skipTutorialByDefault: false`, `grazeRadiusMultiplier: 2.4`, `comboDecayMs: 3500`, `hitstopMs: { eliteKill: 25, fistClear: 40 }`, `upgradeHoverConfirmMs: 1200`）
- `UPGRADE_CARDS: UpgradeCardOption[]`（完整 9 张卡牌，3 大流派）：
  - **弹幕压制** (`barrage`)：
    1. `multi_orb` — 多重奥弹（+2 散射弹，单发 75% 伤害，rare）
    2. `chain_arc` — 连锁电弧（命中弹射 180px 内最近敌人 50% 伤害，rare）
    3. `pierce_ray` — 贯穿射线（法球穿透 1 个目标且弹速 +20%，common）
  - **控场保命** (`control`)：
    4. `frost_nova` — 霜冻新星（握拳清屏附加 2.5s 冰冻停火，epic）
    5. `wide_pulse` — 扩域冲击（清屏半径 +40%、冷却 -2s，common）
    6. `arcane_shield` — 奥术护盾（+1 护盾，每波刷新 1 层，rare）
  - **风险收益** (`risk`)：
    7. `graze_charge` — 擦弹充能（每次擦弹清屏冷却 -0.6s，common）
    8. `overdrive_combo` — 过载连击（≥15 连击射速 +35% 且弹道变金，epic）
    9. `magnet_rune` — 磁力符文（拾取范围 +100%，拾取回 5% 能量，common）
- `TUTORIAL_STEPS_COPY`：3 步教学（`move` / `cast` / `clear`）对应的手势版与键鼠版引导文案。

---

## 3. `src/ui/HudOverlay.tsx` — 深空奥术霓虹风全面重做
视觉系统：
- 深空底色 `#070B19`、我方奥术青 `#00F0FF`、大招紫 `#B829FF`、敌方红 `#FF2A5F`、收益金 `#FFD166`。
- 浮层毛玻璃 `rgba(13, 19, 38, 0.72)` + `backdropFilter: 'blur(12px)'` + 1px 霓虹细边。
- 无需 Tailwind，使用内联样式 + 组件内 `<style>` 关键帧动画（魔法阵旋转、脉冲呼吸、卡片错峰弹出）。

五大核心界面：
1. **开始页（`phase === 'title'`）**：
   - 背景旋转 SVG 奥术魔法阵 + 标题「奥术手印 · ARCANE GESTURE」。
   - **摄像头预检胶囊**：绿灯「摄像头手势就绪」 / 黄灯「键鼠模式可用」，显示 `cameraError`（如有）。
   - **前置 3 步手势/键鼠速览卡片**（张掌走位 / 捏合施法 / 握拳清屏），清晰展示操作方式。
   - 主 CTA 按钮「开启摄像头试炼」、次按钮「纯键鼠试炼」，底部辅按钮「重温教学」与「音效开/关」。
2. **前置 3 步交互教学浮层（`hud.tutorial.active && phase === 'playing'`）**：
   - 顶部居中轻提示条（不遮挡画布中央战斗区！），带步骤指示 `1/3`、`2/3`、`3/3`、当前步骤动态手势/键鼠图示与文案、实时完成进度条（`hud.tutorial.progress`）。
   - 右上角常驻「跳过教学 (ESC)」按钮。
   - 根据 `hud.inputMode` 在手势提示与键鼠提示之间实时切换。
3. **局内四角极简 HUD（`phase === 'playing'`，中心 60% 零遮挡）**：
   - **左上**：菱形奥术护盾格（`shield / maxShield`）+ HP 渐变血条 + 波次名称与进度条。
   - **顶部居中**：当 `hud.boss?.active` 时展开 **Boss 血条「奥术核心」**，显示 Phase 1/2 徽章与剩余护盾水晶数（`shieldCrystalsLeft > 0` 时高亮「击碎护盾水晶破除 50% 减伤」）。
   - **右上**：总分（金色等宽数字）+ 连击倍率环（`combo`、`comboMultiplier`、`comboDecayRatio` 3.5s 衰减条）+ 擦弹计数 + 暂停 / 调试按钮（调试面板默认收起）。
   - **左下**：握拳清屏大招环形充能/冷却脉冲指示器（满能时紫金脉冲提示「握拳 / 空格 释放清屏」）。
   - **右下**：实时手势状态徽章（显示 `activeGesture` 对应图标 + 置信度条，位于 160×120 摄像头画中画上方）。
   - 丢帧保护期（`isTrackingGrace`）时在底部中央给出轻提示「手部信号短暂丢失，保持原位」。
4. **波次间 3 选 1 肉鸽强化卡片层（`hud.upgradeModal.open`）**：
   - 全屏暗色毛玻璃遮罩，3 张塔罗风流派卡片错峰弹出（按 `rarity` 区分边框光效：common 青、rare 紫、epic 金）。
   - 支持鼠标点击、键盘 `1 / 2 / 3`、以及手势光标悬停 1.2s 自动选中（当 `hoverIndex === idx` 时在卡片四周渲染 `hoverProgress` 进度条）。
5. **暂停与结算战绩页（`phase === 'paused' | 'gameover'`）**：
   - 结算页采用双栏布局：左侧展示核心战绩（总分、抵达波次、最高连击、擦弹次数、总击杀），右侧展示本次获得的强化构筑列表 + 自动流派称号（如「奥术弹幕大师 / 霜冻掌控者 / 擦弹刀锋舞者 / 奥术学徒」），底部主按钮「再来一局 (Enter)」。

---

## 4. `src/ui/DebugDrawer.tsx`
- 默认收起，深空毛玻璃风格与 v2 UI 保持一致。
- 保留全部 v1 实时指标与模式切换/强制大招按钮，并补充显示 v2 状态摘要（当前教学步骤、连击数、擦弹数、护盾层数、Boss 状态）。

---

## 5. `src/App.tsx`
- 保留 `import { createGameEngineBridge } from './game/engine';` 作为默认引擎。
- 提供 `normalizeHudV2(raw: HudSnapshot | HudSnapshotV2)`，把 v1 引擎的 `HudSnapshot` 无缝补全为 `HudSnapshotV2`，并在 `App.tsx` 中支持：
  - 监听 `pointermove` / `keydown` 自动更新 `inputMode` 显示；
  - 键盘快捷键：`ESC`（教学中跳过教学，否则切换暂停）、`1/2/3`（升级弹窗打开时选卡）、`Enter`（结算页再来一局）；
  - `localStorage('mage_tutorial_done')` 持久化与「重温教学」入口；
  - 右下角 `160×120` 镜像摄像头画中画（带毛玻璃边框，仅在摄像头就绪时显示）；
  - 即使核心引擎尚未接入 v2 教学状态机，App 层也可以在首次点击开始时提供**可交互的前置 3 步教学引导体验**（一旦引擎本身返回 `tutorial.active` 则完全交由引擎驱动），确保现在立刻就能体验到前置教学与全新 UI！

完成后请务必在 `/workspace/gesture-wizard-game` 运行 `npx tsc --noEmit && npm run build` 确认 0 报错。
