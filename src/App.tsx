import * as React from 'react';
import {
  DEFAULT_GAME_CONFIG,
  DEFAULT_GAME_CONFIG_V2,
  UPGRADE_CARDS,
} from './config/gameConfig';
import type {
  DebugSnapshot,
  GameConfig,
  GameConfigPatch,
  GameEngineBridge,
  GesturePose,
  HudSnapshot,
  HudSnapshotV2,
  HudSnapshotV3,
  InputModeOverride,
  TutorialStep,
  UpgradeCardOption,
} from './types/game';
import { createGameEngineBridge } from './game/engine';
import { DebugDrawer } from './ui/DebugDrawer';
import { HudOverlay } from './ui/HudOverlay';
import { drawHandOverlay } from './vision/handOverlay';

export interface AppProps {
  /** 注入核心引擎实例；未注入时默认使用核心引擎 createGameEngineBridge()。 */
  engine?: GameEngineBridge | null;
  /** 是否默认显示右下角摄像头镜像小窗（仅在摄像头就绪时有画面）。 */
  showVideoPreview?: boolean;
}

const TUTORIAL_STORAGE_KEY = 'mage_tutorial_done';
const clamp01 = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

function readTutorialDone(): boolean {
  try {
    return window.localStorage.getItem(TUTORIAL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeTutorialDone(): void {
  try {
    window.localStorage.setItem(TUTORIAL_STORAGE_KEY, '1');
  } catch {
    // 隐私模式或存储受限时忽略。
  }
}

function mergeConfig(base: GameConfig, patch: GameConfigPatch): GameConfig {
  return {
    ...base,
    ...(patch.maxDeltaSec !== undefined ? { maxDeltaSec: patch.maxDeltaSec } : {}),
    ...(patch.arenaMarginRatio !== undefined ? { arenaMarginRatio: patch.arenaMarginRatio } : {}),
    gesture: { ...base.gesture, ...patch.gesture },
    player: { ...base.player, ...patch.player },
    feedback: { ...base.feedback, ...patch.feedback },
  };
}

/** 把 v1 引擎的 HudSnapshot 无缝补全为 HudSnapshotV2；v2/v3 快照原样透传。 */
export function normalizeHudV2(
  raw: HudSnapshot | HudSnapshotV2 | HudSnapshotV3,
  debug?: DebugSnapshot,
): HudSnapshotV2 {
  const v2 = raw as Partial<HudSnapshotV2>;
  const isV2 =
    typeof v2.inputMode === 'string' &&
    Boolean(v2.tutorial) &&
    Boolean(v2.upgradeModal) &&
    typeof v2.combo === 'number';
  if (isV2) return raw as HudSnapshotV2;

  const pose: GesturePose = debug?.gesturePose ?? 'none';
  const activeGesture: HudSnapshotV2['activeGesture'] =
    pose === 'open_palm' ? 'palm' : pose === 'pinch' ? 'pinch' : pose === 'fist' ? 'fist' : 'none';
  let gestureConfidence = 0;
  if (activeGesture === 'pinch' && debug?.pinchRatio !== null && debug?.pinchRatio !== undefined) {
    gestureConfidence = clamp01(1 - Math.abs(debug.pinchRatio - 0.24) * 2.5);
  } else if (activeGesture === 'fist' && debug?.fistCurlRatio !== null && debug?.fistCurlRatio !== undefined) {
    gestureConfidence = clamp01(debug.fistCurlRatio);
  } else if (activeGesture === 'palm') {
    gestureConfidence = debug?.isHandTracked ? 0.86 : 0.7;
  }

  return {
    ...raw,
    inputMode: raw.activeSource === 'gesture' ? 'gesture' : 'mouse_keyboard',
    activeGesture,
    gestureConfidence,
    tutorial: { active: false, step: 'done', progress: 1 },
    combo: 0,
    maxCombo: 0,
    comboMultiplier: 1,
    comboDecayRatio: 0,
    grazeCount: 0,
    shield: 0,
    maxShield: 0,
    fistCooldownRatio: 0,
    boss: null,
    upgradeModal: { open: false, options: [], hoverIndex: null, hoverProgress: 0 },
    ownedUpgrades: [],
  };
}

/** 把 v1/v2/v3 快照统一补全为 HudSnapshotV3；v2 的 hoverIndex/hoverProgress 平滑映射到 v3 选卡字段。 */
export function normalizeHudV3(
  raw: HudSnapshot | HudSnapshotV2 | HudSnapshotV3,
  debug?: DebugSnapshot,
): HudSnapshotV3 {
  const base = normalizeHudV2(raw, debug);
  const v3 = raw as Partial<HudSnapshotV3>;
  const modal = base.upgradeModal;
  const hoverIndex = modal.hoverIndex ?? null;
  const v3Modal = v3.upgradeModal;
  const detectedFingerCount: 1 | 2 | 3 | null =
    v3Modal && v3Modal.detectedFingerCount !== undefined
      ? v3Modal.detectedFingerCount
      : hoverIndex !== null && hoverIndex >= 0 && hoverIndex <= 2
        ? ((hoverIndex + 1) as 1 | 2 | 3)
        : null;
  const confirmProgress =
    v3Modal?.confirmProgress !== undefined
      ? clamp01(v3Modal.confirmProgress)
      : hoverIndex !== null
        ? clamp01(modal.hoverProgress ?? 0)
        : 0;
  return {
    ...base,
    activeGesture: v3.activeGesture ?? base.activeGesture,
    ultCharging: Boolean(v3.ultCharging),
    ultChargeHoldRatio: clamp01(v3.ultChargeHoldRatio ?? 0),
    ultReadyToRelease: Boolean(v3.ultReadyToRelease),
    upgradeModal: {
      ...modal,
      detectedFingerCount,
      confirmProgress,
    },
  };
}

interface AppTutorialState {
  active: boolean;
  step: TutorialStep;
  progress: number;
}

const DONE_TUTORIAL: AppTutorialState = { active: false, step: 'done', progress: 1 };

export function App({ engine = null, showVideoPreview = false }: AppProps): React.ReactElement {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const pipCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const defaultEngine = React.useMemo(() => createGameEngineBridge(), []);
  const activeEngine = engine ?? defaultEngine;

  const [hud, setHud] = React.useState<HudSnapshot | HudSnapshotV2 | HudSnapshotV3>(
    () =>
      activeEngine.getHudSnapshotV3?.() ??
      activeEngine.getHudSnapshotV2?.() ??
      activeEngine.getHudSnapshot(),
  );
  const [debug, setDebug] = React.useState<DebugSnapshot>(() => activeEngine.getDebugSnapshot());
  const [config, setConfig] = React.useState<GameConfig>(DEFAULT_GAME_CONFIG);
  const [debugOpen, setDebugOpen] = React.useState(false);
  const [videoPreview, setVideoPreview] = React.useState(showVideoPreview);
  const [uiInputMode, setUiInputMode] = React.useState<'gesture' | 'mouse_keyboard'>('mouse_keyboard');
  const [muted, setMuted] = React.useState(() => activeEngine.getMuted?.() ?? false);
  const [appTutorial, setAppTutorial] = React.useState<AppTutorialState>(DONE_TUTORIAL);
  const [ownedUpgrades, setOwnedUpgrades] = React.useState<
    Array<UpgradeCardOption & { count?: number }>
  >([]);

  const tutorialEverStartedRef = React.useRef(false);
  const lastPointerRef = React.useRef<{ x: number; y: number } | null>(null);
  const tutorialRef = React.useRef(appTutorial);
  tutorialRef.current = appTutorial;

  const v2Hud = React.useMemo(() => normalizeHudV2(hud, debug), [hud, debug]);
  const v3Hud = React.useMemo(() => normalizeHudV3(hud, debug), [hud, debug]);
  const tutorialActiveRef = React.useRef(v2Hud.tutorial.active || appTutorial.active);
  tutorialActiveRef.current = v2Hud.tutorial.active || appTutorial.active;

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    activeEngine.mount(canvas, video);
    return () => {
      activeEngine.unmount?.();
    };
  }, [activeEngine]);

  React.useEffect(() => {
    setHud(
      activeEngine.getHudSnapshotV3?.() ??
        activeEngine.getHudSnapshotV2?.() ??
        activeEngine.getHudSnapshot(),
    );
    setDebug(activeEngine.getDebugSnapshot());
    setMuted(activeEngine.getMuted?.() ?? false);
  }, [activeEngine]);

  // 引擎若提供订阅接口则使用推送，否则以 10Hz 轮询快照，UI 与游戏主循环解耦。
  React.useEffect(() => {
    const unsubscribe = activeEngine.subscribe?.(
      (snapshot: HudSnapshot | HudSnapshotV2 | HudSnapshotV3) => {
        setHud(snapshot);
        const next = snapshot as HudSnapshotV2;
        if (next.inputMode === 'gesture' && next.activeGesture !== 'none') {
          setUiInputMode('gesture');
        }
      },
    );
    if (typeof unsubscribe === 'function') return unsubscribe;

    const timer = window.setInterval(() => {
      const nextHud =
        activeEngine.getHudSnapshotV3?.() ??
        activeEngine.getHudSnapshotV2?.() ??
        activeEngine.getHudSnapshot();
      setHud(nextHud);
    }, 100);
    return () => window.clearInterval(timer);
  }, [activeEngine]);

  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setDebug(activeEngine.getDebugSnapshot());
    }, debugOpen ? 120 : 250);
    return () => window.clearInterval(timer);
  }, [activeEngine, debugOpen]);

  const beginTutorial = React.useCallback(() => {
    tutorialEverStartedRef.current = true;
    setAppTutorial({ active: true, step: 'move', progress: 0 });
  }, []);

  React.useEffect(() => {
    if (tutorialEverStartedRef.current && appTutorial.step === 'done') {
      writeTutorialDone();
    }
  }, [appTutorial.step]);

  const skipTutorial = React.useCallback(() => {
    tutorialEverStartedRef.current = false;
    writeTutorialDone();
    setAppTutorial(DONE_TUTORIAL);
    activeEngine.skipTutorial?.();
  }, [activeEngine]);

  const advanceTutorial = React.useCallback((step: TutorialStep, amount: number) => {
    setAppTutorial((prev) => {
      if (!prev.active || prev.step !== step) return prev;
      const progress = prev.progress + amount;
      if (progress < 1) return { ...prev, progress: clamp01(progress) };
      const order: TutorialStep[] = ['move', 'cast', 'clear', 'done'];
      const nextStep = order[order.indexOf(step) + 1] ?? 'done';
      if (nextStep === 'done') return DONE_TUTORIAL;
      return { active: true, step: nextStep, progress: 0 };
    });
  }, []);

  const maybeStartAppTutorial = React.useCallback(() => {
    if (DEFAULT_GAME_CONFIG_V2.skipTutorialByDefault) return;
    // 引擎已接入 v2 / v3 HUD / 教学状态机时完全交由引擎驱动。
    if (activeEngine.getHudSnapshotV2 || activeEngine.getHudSnapshotV3) return;
    if (!readTutorialDone()) beginTutorial();
  }, [activeEngine, beginTutorial]);

  const handleStartGesture = React.useCallback(
    (opts?: { replayTutorial?: boolean }) => {
      void Promise.resolve(activeEngine.startGesture(opts)).catch(() => {
        // 摄像头权限或设备异常由引擎写入 hud.cameraError 反馈给开始页。
      });
      if (opts?.replayTutorial) beginTutorial();
      else maybeStartAppTutorial();
    },
    [activeEngine, beginTutorial, maybeStartAppTutorial],
  );

  const handleStartMouse = React.useCallback(
    (opts?: { replayTutorial?: boolean }) => {
      activeEngine.startMouse(opts);
      if (opts?.replayTutorial) beginTutorial();
      else maybeStartAppTutorial();
    },
    [activeEngine, beginTutorial, maybeStartAppTutorial],
  );

  const handleReplayTutorial = React.useCallback(() => {
    if (activeEngine.replayTutorial) {
      activeEngine.replayTutorial();
      return;
    }
    handleStartMouse({ replayTutorial: true });
  }, [activeEngine, handleStartMouse]);

  const handleTogglePause = React.useCallback(() => {
    activeEngine.togglePause();
  }, [activeEngine]);

  const handleRestart = React.useCallback(() => {
    activeEngine.restart();
  }, [activeEngine]);

  const handleToggleDebug = React.useCallback(() => {
    setDebugOpen((prev) => !prev);
  }, []);

  const handleSelectUpgrade = React.useCallback(
    (upgradeId: string) => {
      const card = UPGRADE_CARDS.find((item) => item.id === upgradeId);
      if (card) {
        setOwnedUpgrades((prev) => {
          const existing = prev.find((item) => item.id === card.id);
          if (existing) {
            return prev.map((item) =>
              item.id === card.id ? { ...item, count: (item.count ?? 1) + 1 } : item,
            );
          }
          return [...prev, { ...card, count: 1 }];
        });
      }
      activeEngine.selectUpgrade?.(upgradeId);
    },
    [activeEngine],
  );

  const handleToggleMute = React.useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      activeEngine.setMuted?.(next);
      return next;
    });
  }, [activeEngine]);

  const handleModeOverrideChange = React.useCallback(
    (mode: InputModeOverride) => {
      activeEngine.setModeOverride?.(mode);
    },
    [activeEngine],
  );

  const handleForceUltimate = React.useCallback(() => {
    activeEngine.forceUltimate?.();
  }, [activeEngine]);

  const handleConfigPatch = React.useCallback(
    (patch: GameConfigPatch) => {
      setConfig((prev) => mergeConfig(prev, patch));
      activeEngine.patchConfig?.(patch);
    },
    [activeEngine],
  );

  // 监听指针活动：自动切换 inputMode 显示，并驱动 App 层 3 步教学。
  React.useEffect(() => {
    const onPointerMove = (event: PointerEvent): void => {
      setUiInputMode('mouse_keyboard');
      const prev = lastPointerRef.current;
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      if (prev) {
        const dist = Math.hypot(event.clientX - prev.x, event.clientY - prev.y);
        if (dist > 2) advanceTutorial('move', Math.min(0.16, dist / 90));
      }
    };
    const onPointerDown = (event: PointerEvent): void => {
      setUiInputMode('mouse_keyboard');
      if (event.button === 0) advanceTutorial('cast', 0.36);
      if (event.button === 2) advanceTutorial('clear', 0.5);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [advanceTutorial]);

  // 手势姿态驱动 App 层教学进度（仅当 App 教学激活时生效）。
  React.useEffect(() => {
    if (!appTutorial.active || v2Hud.tutorial.active) return;
    const gesture = v3Hud.activeGesture;
    if (gesture === 'palm' || gesture === 'pistol') advanceTutorial('move', 0.12);
    else if (gesture === 'pinch') advanceTutorial('cast', 0.12);
    else if (gesture === 'fist' || gesture === 'fist_charge' || gesture === 'palm_release')
      advanceTutorial('clear', 0.14);
  }, [v3Hud.activeGesture, v2Hud.tutorial.active, appTutorial.active, advanceTutorial]);

  // 键盘快捷键：ESC（跳过教学 / 暂停）、1/2/3（选卡）、Enter（结算再来一局）、M（静音）。
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      setUiInputMode('mouse_keyboard');

      if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
        advanceTutorial('move', 0.28);
      }
      if (key === ' ') advanceTutorial('cast', 0.36);
      if (key === 'e' || key === 'f') advanceTutorial('clear', 0.5);
      if (key === 'm') {
        event.preventDefault();
        event.stopPropagation();
        handleToggleMute();
      }

      if (key === 'escape') {
        event.preventDefault();
        event.stopPropagation();
        if (tutorialActiveRef.current) {
          skipTutorial();
        } else if (v2Hud.phase === 'playing' || v2Hud.phase === 'paused') {
          handleTogglePause();
        }
        return;
      }

      if (v2Hud.upgradeModal.open && ['1', '2', '3'].includes(key)) {
        const idx = Number(key) - 1;
        const option = v2Hud.upgradeModal.options[idx];
        if (option) {
          event.preventDefault();
          event.stopPropagation();
          handleSelectUpgrade(option.id);
        }
        return;
      }

      if (key === 'enter' && v2Hud.phase === 'gameover') {
        event.preventDefault();
        event.stopPropagation();
        handleRestart();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    advanceTutorial,
    handleRestart,
    handleSelectUpgrade,
    handleToggleMute,
    handleTogglePause,
    skipTutorial,
    v2Hud.phase,
    v2Hud.upgradeModal,
  ]);

  const tutorial =
    activeEngine.getHudSnapshotV2 || activeEngine.getHudSnapshotV3 || v2Hud.tutorial.active
      ? v2Hud.tutorial
      : appTutorial;
  const combinedOwned = [...v2Hud.ownedUpgrades, ...ownedUpgrades].reduce<
    Array<UpgradeCardOption & { count?: number }>
  >((acc, card) => {
    const existing = acc.find((item) => item.id === card.id);
    if (existing) {
      existing.count = (existing.count ?? 1) + (card.count ?? 1);
      return acc;
    }
    acc.push({ ...card, count: card.count ?? 1 });
    return acc;
  }, []);
  const hudForOverlay: HudSnapshotV3 = {
    ...v3Hud,
    inputMode: uiInputMode,
    tutorial,
    ownedUpgrades: combinedOwned,
  };

  const pipVisible = videoPreview && hud.cameraReady;
  const pipStatus = debug.isHandTracked ? '● 追踪中' : debug.isTrackingGrace ? '● 缓冲' : '● 未检测到手';
  const pipStatusColor = debug.isHandTracked ? '#2BFF9B' : debug.isTrackingGrace ? '#FFD166' : '#FF8AA8';

  React.useEffect(() => {
    if (!pipVisible) return;
    let rafId = 0;
    let lastDrawMs = 0;
    const draw = (now: number): void => {
      if (now - lastDrawMs >= 66) {
        lastDrawMs = now;
        const canvas = pipCanvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            const preview = activeEngine.getHandPreview?.();
            drawHandOverlay(
              ctx,
              canvas.width,
              canvas.height,
              preview?.landmarks ?? null,
              Boolean(preview?.detected),
            );
          }
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [activeEngine, pipVisible]);

  return (
    <div
      style={{
        position: 'relative',
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        background: '#070B19',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          display: 'block',
          width: '100%',
          height: '100%',
        }}
      />

      <div
        className="gm-pip"
        style={{
          visibility: pipVisible ? 'visible' : 'hidden',
          opacity: pipVisible ? 1 : 0,
        }}
      >
        <div className="gm-pip-frame">
          <video
            ref={videoRef}
            muted
            autoPlay
            playsInline
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              transform: 'scaleX(-1)',
              display: 'block',
              background: 'rgba(13, 19, 38, 0.72)',
            }}
          />
          <canvas
            ref={pipCanvasRef}
            width={320}
            height={240}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              transform: 'scaleX(-1)',
              pointerEvents: 'none',
            }}
          />
          <div className="gm-pip-status" style={{ color: pipStatusColor, borderColor: `${pipStatusColor}88` }}>
            {pipStatus}
          </div>
        </div>
      </div>

      {hud.cameraReady && hud.phase !== 'title' ? (
        <button
          type="button"
          className="gm-pip-toggle"
          onClick={() => setVideoPreview((prev) => !prev)}
          style={{
            bottom: videoPreview ? 168 : 14,
          }}
        >
          {videoPreview ? '隐藏画中画' : '显示画中画'}
        </button>
      ) : null}

      <HudOverlay
        hud={hudForOverlay}
        onStartGesture={handleStartGesture}
        onStartMouse={handleStartMouse}
        onTogglePause={handleTogglePause}
        onRestart={handleRestart}
        onToggleDebug={handleToggleDebug}
        debugOpen={debugOpen}
        onSkipTutorial={skipTutorial}
        onReplayTutorial={handleReplayTutorial}
        onSelectUpgrade={handleSelectUpgrade}
        onToggleMute={handleToggleMute}
        muted={muted}
        showVideoPreview={videoPreview}
        debug={debug}
      />

      <DebugDrawer
        open={debugOpen}
        debug={debug}
        config={config}
        hud={hudForOverlay}
        onClose={handleToggleDebug}
        onModeOverrideChange={handleModeOverrideChange}
        onForceUltimate={handleForceUltimate}
        onConfigPatch={handleConfigPatch}
      />
    </div>
  );
}

export default App;
