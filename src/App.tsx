import * as React from 'react';
import { DEFAULT_GAME_CONFIG } from './config/gameConfig';
import type {
  DebugSnapshot,
  GameConfig,
  GameConfigPatch,
  GameEngineBridge,
  GamePhase,
  GesturePose,
  HudSnapshot,
  HudSnapshotV2,
  HudSnapshotV3,
  InputModeOverride,
} from './types/game';
import { createGameEngineBridge } from './game/engine';
import {
  EMPTY_NEW_RECORDS,
  loadPersonalBest,
  recordRunResult,
  type NewRecordFlags,
  type PersonalBest,
} from './game/records';
import { DebugDrawer } from './ui/DebugDrawer';
import { HudOverlay } from './ui/HudOverlay';
import { drawHandOverlay } from './vision/handOverlay';

export interface AppProps {
  /** 注入核心引擎实例；未注入时默认使用核心引擎 createGameEngineBridge()。 */
  engine?: GameEngineBridge | null;
  /** 是否默认显示右下角摄像头镜像小窗（仅在摄像头就绪时有画面）。 */
  showVideoPreview?: boolean;
}

const clamp01 = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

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
    isHandTracked: Boolean(v3.isHandTracked ?? debug?.isHandTracked ?? false),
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
  const [muted, setMuted] = React.useState(() => activeEngine.getMuted?.() ?? false);
  const [startingGesture, setStartingGesture] = React.useState(false);
  const [personalBest, setPersonalBest] = React.useState<PersonalBest>(() => loadPersonalBest());
  const [newRecords, setNewRecords] = React.useState<NewRecordFlags>(EMPTY_NEW_RECORDS);

  const startSeqRef = React.useRef(0);
  const prevPhaseRef = React.useRef<GamePhase>(hud.phase);

  const v3Hud = React.useMemo(
    () => normalizeHudV3(hud, debugOpen ? debug : undefined),
    [hud, debugOpen, debug],
  );
  const hudRef = React.useRef(v3Hud);
  hudRef.current = v3Hud;

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    activeEngine.mount(canvas, video);
    return () => {
      if (activeEngine.dispose) {
        activeEngine.dispose();
      } else {
        activeEngine.unmount?.();
      }
    };
  }, [activeEngine]);

  React.useEffect(() => {
    setHud(
      activeEngine.getHudSnapshotV3?.() ??
        activeEngine.getHudSnapshotV2?.() ??
        activeEngine.getHudSnapshot(),
    );
    setMuted(activeEngine.getMuted?.() ?? false);
  }, [activeEngine]);

  // 引擎若提供订阅接口则使用推送，否则以 10Hz 轮询快照，UI 与游戏主循环解耦。
  React.useEffect(() => {
    const unsubscribe = activeEngine.subscribe?.(
      (snapshot: HudSnapshot | HudSnapshotV2 | HudSnapshotV3) => {
        setHud(snapshot);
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

  // 仅在调试面板打开时拉取 DebugSnapshot，关闭时完全零轮询开销。
  React.useEffect(() => {
    if (!debugOpen) return;
    setDebug(activeEngine.getDebugSnapshot());
    const timer = window.setInterval(() => {
      setDebug(activeEngine.getDebugSnapshot());
    }, 120);
    return () => window.clearInterval(timer);
  }, [activeEngine, debugOpen]);

  // 结算进入 gameover 时更新个人最佳纪录，开新局或回标题时清空本局新纪录标记。
  React.useEffect(() => {
    const prevPhase = prevPhaseRef.current;
    prevPhaseRef.current = v3Hud.phase;
    if (v3Hud.phase === 'gameover' && prevPhase !== 'gameover') {
      setPersonalBest((prevBest) => {
        const { best, flags } = recordRunResult(prevBest, {
          score: v3Hud.score,
          wave: v3Hud.waveIndex,
          maxCombo: v3Hud.maxCombo,
        });
        setNewRecords(flags);
        return best;
      });
    } else if (v3Hud.phase === 'playing' && prevPhase !== 'playing' && prevPhase !== 'paused') {
      setNewRecords(EMPTY_NEW_RECORDS);
    } else if (v3Hud.phase === 'title') {
      setNewRecords(EMPTY_NEW_RECORDS);
    }
  }, [v3Hud.phase, v3Hud.score, v3Hud.waveIndex, v3Hud.maxCombo]);

  const skipTutorial = React.useCallback(() => {
    activeEngine.skipTutorial?.();
  }, [activeEngine]);

  const handleStartGesture = React.useCallback(
    (opts?: { replayTutorial?: boolean }) => {
      const seq = ++startSeqRef.current;
      setStartingGesture(true);
      void Promise.resolve(activeEngine.startGesture(opts))
        .catch(() => {
          // 摄像头权限或设备异常由引擎写入 hud.cameraError 反馈给开始页。
        })
        .finally(() => {
          if (startSeqRef.current === seq) {
            setStartingGesture(false);
          }
        });
    },
    [activeEngine],
  );

  const handleStartMouse = React.useCallback(
    (opts?: { replayTutorial?: boolean }) => {
      startSeqRef.current += 1;
      setStartingGesture(false);
      activeEngine.startMouse(opts);
    },
    [activeEngine],
  );

  const handleReplayTutorial = React.useCallback(() => {
    startSeqRef.current += 1;
    setStartingGesture(false);
    if (activeEngine.replayTutorial) {
      activeEngine.replayTutorial();
      return;
    }
    activeEngine.startMouse({ replayTutorial: true });
  }, [activeEngine]);

  const handleTogglePause = React.useCallback(() => {
    activeEngine.togglePause();
  }, [activeEngine]);

  const handleRestart = React.useCallback(() => {
    startSeqRef.current += 1;
    setStartingGesture(false);
    activeEngine.restart();
  }, [activeEngine]);

  const handleReturnToTitle = React.useCallback(() => {
    startSeqRef.current += 1;
    setStartingGesture(false);
    activeEngine.returnToTitle?.();
  }, [activeEngine]);

  const handleTriggerUltimate = React.useCallback(() => {
    activeEngine.triggerUltimate?.();
  }, [activeEngine]);

  const handleToggleDebug = React.useCallback(() => {
    setDebugOpen((prev) => !prev);
  }, []);

  const handleSelectUpgrade = React.useCallback(
    (upgradeId: string) => {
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

  // 键盘快捷键（通过 hudRef 保持监听稳定，避免 10Hz 重复拆装监听器）：
  // ESC（跳过教学 / 暂停，选卡界面禁用）、P（暂停，选卡界面禁用）、1/2/3（选卡）、Enter（结算再战）、M（静音）。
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
      const latestHud = hudRef.current;

      if (key === 'm') {
        event.preventDefault();
        event.stopPropagation();
        handleToggleMute();
        return;
      }

      if (latestHud.upgradeModal.open) {
        if (key === '1' || key === '2' || key === '3') {
          const option = latestHud.upgradeModal.options[Number(key) - 1];
          if (option) {
            event.preventDefault();
            event.stopPropagation();
            handleSelectUpgrade(option.id);
          }
          return;
        }
        if (key === 'escape' || key === 'p') {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }

      if (key === 'escape') {
        event.preventDefault();
        event.stopPropagation();
        if (latestHud.tutorial.active && latestHud.phase === 'playing') {
          skipTutorial();
        } else if (latestHud.phase === 'playing' || latestHud.phase === 'paused') {
          handleTogglePause();
        }
        return;
      }

      if (key === 'p' && (latestHud.phase === 'playing' || latestHud.phase === 'paused')) {
        event.preventDefault();
        event.stopPropagation();
        handleTogglePause();
        return;
      }

      if (key === 'enter' && latestHud.phase === 'gameover') {
        event.preventDefault();
        event.stopPropagation();
        handleRestart();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleRestart, handleSelectUpgrade, handleToggleMute, handleTogglePause, skipTutorial]);

  const pipVisible = videoPreview && v3Hud.cameraReady && v3Hud.phase !== 'title';
  const pipDrawingActive = pipVisible && v3Hud.phase === 'playing';
  const pipStatus = v3Hud.isHandTracked
    ? '● 追踪中'
    : v3Hud.isTrackingGrace
      ? '● 缓冲'
      : '● 未检测到手';
  const pipStatusColor = v3Hud.isHandTracked
    ? '#2BFF9B'
    : v3Hud.isTrackingGrace
      ? '#FFD166'
      : '#FF8AA8';

  React.useEffect(() => {
    if (!pipDrawingActive) return;
    let rafId = 0;
    let lastDrawMs = 0;
    const draw = (now: number): void => {
      if (document.hidden) {
        rafId = 0;
        return;
      }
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
    const startLoop = (): void => {
      if (!document.hidden && rafId === 0) {
        rafId = requestAnimationFrame(draw);
      }
    };
    const onVisibility = (): void => {
      if (document.hidden) {
        if (rafId !== 0) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        startLoop();
      }
    };
    startLoop();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId !== 0) cancelAnimationFrame(rafId);
    };
  }, [activeEngine, pipDrawingActive]);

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
          {pipVisible ? (
            <button
              type="button"
              className="gm-pip-hide-btn"
              onClick={() => setVideoPreview(false)}
              aria-label="隐藏摄像头画中画"
            >
              隐藏
            </button>
          ) : null}
        </div>
      </div>

      {v3Hud.cameraReady && v3Hud.phase !== 'title' && !videoPreview ? (
        <button
          type="button"
          className="gm-pip-show-btn"
          onClick={() => setVideoPreview(true)}
          aria-label="显示摄像头画中画"
        >
          显示画中画
        </button>
      ) : null}

      <HudOverlay
        hud={v3Hud}
        onStartGesture={handleStartGesture}
        onStartMouse={handleStartMouse}
        onTogglePause={handleTogglePause}
        onRestart={handleRestart}
        onReturnToTitle={handleReturnToTitle}
        onTriggerUltimate={handleTriggerUltimate}
        onToggleDebug={handleToggleDebug}
        debugOpen={debugOpen}
        onSkipTutorial={skipTutorial}
        onReplayTutorial={handleReplayTutorial}
        onSelectUpgrade={handleSelectUpgrade}
        onToggleMute={handleToggleMute}
        muted={muted}
        startingGesture={startingGesture}
        personalBest={personalBest}
        newRecords={newRecords}
        showVideoPreview={videoPreview}
        debug={debugOpen ? debug : undefined}
      />

      <DebugDrawer
        open={debugOpen}
        debug={debug}
        config={config}
        hud={v3Hud}
        onClose={handleToggleDebug}
        onModeOverrideChange={handleModeOverrideChange}
        onForceUltimate={handleForceUltimate}
        onConfigPatch={handleConfigPatch}
      />
    </div>
  );
}

export default App;
