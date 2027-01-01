/**
 * 游戏引擎（v2）：
 * - requestAnimationFrame 主循环（dt 钳制到 maxDeltaSec）
 * - 完整实现 GameEngineBridge（含 HudSnapshotV2、skipTutorial、replayTutorial、selectUpgrade、setMuted/getMuted、subscribe）
 * - 快捷键：ESC（教学中跳过教学，战斗中暂停）、P（暂停）、M（静音）、1/2/3（肉鸽选卡）
 */
import { SoundEngine } from '../audio/soundEngine';
import { DEFAULT_GAME_CONFIG_V2, WAVE_CONFIGS } from '../config/gameConfig';
import type {
  DebugSnapshot,
  GameConfigPatch,
  GameConfigV2,
  GameEngineBridge,
  ActiveGesture,
  GesturePose,
  HudSnapshot,
  HudSnapshotV2,
  HudSnapshotV3,
  InputFrame,
  InputModeOverride,
  InputSource,
} from '../types/game';
import { CameraError, describeCameraError, startCamera, type CameraSession } from '../vision/camera';
import { GestureFilter, type GestureState } from '../vision/gestureFilter';
import { HandTracker } from '../vision/handTracker';
import { EMPTY_GESTURE, InputAdapter } from '../vision/inputAdapter';
import { castUltimate, resolveCombat } from './combat';
import { canvasDprCap } from './perfCaps';
import { renderWorld } from './renderer';
import {
  applyUpgradeSelection,
  completeTutorial,
  createWorld,
  displayWaveIndex,
  getBossSnapshot,
  getComboMultiplier,
  resetRun,
  resizeWorld,
  updateWorld,
  waveRemainingSec,
  type World,
  type WorldEvent,
} from './world';

export interface GameEngineBridgeOptions {
  config?: Partial<GameConfigV2>;
}

function cloneConfigV2(cfg?: Partial<GameConfigV2>): GameConfigV2 {
  const base = DEFAULT_GAME_CONFIG_V2;
  return {
    ...base,
    ...cfg,
    gesture: { ...base.gesture, ...(cfg?.gesture ?? {}) },
    player: { ...base.player, ...(cfg?.player ?? {}) },
    feedback: { ...base.feedback, ...(cfg?.feedback ?? {}) },
    hitstopMs: { ...base.hitstopMs, ...(cfg?.hitstopMs ?? {}) },
  };
}

function applyPatch(cfg: GameConfigV2, patch: GameConfigPatch): void {
  if (patch.maxDeltaSec !== undefined) cfg.maxDeltaSec = patch.maxDeltaSec;
  if (patch.arenaMarginRatio !== undefined) cfg.arenaMarginRatio = patch.arenaMarginRatio;
  if (patch.gesture) Object.assign(cfg.gesture, patch.gesture);
  if (patch.player) Object.assign(cfg.player, patch.player);
  if (patch.feedback) Object.assign(cfg.feedback, patch.feedback);
}

function mapActiveGesture(gesture: GestureState, input: InputFrame | null): ActiveGesture {
  if (input && input.source !== 'gesture') {
    if (input.ultimateIntent) return 'fist';
    if (input.basicAttackIntent) return 'pinch';
    return 'palm';
  }
  return gesture.activeGesture;
}

class GestureMageEngine implements GameEngineBridge {
  private cfg: GameConfigV2;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private video: HTMLVideoElement | null = null;
  private dpr = 1;
  private world: World;
  private rafId = 0;
  private visionRafId = 0;
  private lastFrameMs = 0;
  private running = false;

  private readonly input = new InputAdapter();
  private readonly filter: GestureFilter;
  private readonly tracker = new HandTracker();
  private readonly sound = new SoundEngine();
  private camera: CameraSession | null = null;
  private cameraReady = false;
  private cameraError: string | null = null;
  private visionReady = false;
  private cameraStarting: Promise<void> | null = null;
  private startSeq = 0;

  private startMode: 'gesture' | 'mouse' = 'mouse';
  private preferredSource: InputSource = 'mouse';
  private gesture: GestureState = { ...EMPTY_GESTURE };
  private lastInput: InputFrame | null = null;

  private fps = 60;
  private fpsFrames = 0;
  private fpsAccum = 0;
  private lastDtMs = 16.67;

  private readonly subscribers = new Set<(hud: HudSnapshot | HudSnapshotV2 | HudSnapshotV3) => void>();
  private lastNotifyMs = 0;
  private lastHudKey = '';

  constructor(options: GameEngineBridgeOptions = {}) {
    this.cfg = cloneConfigV2(options.config);
    this.filter = new GestureFilter(this.cfg);
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' ? window.innerHeight : 720;
    this.world = createWorld(Math.max(320, w), Math.max(240, h), this.cfg);
  }

  private hudDisplayKey(snap: HudSnapshotV3): string {
    const boss = snap.boss;
    return [
      snap.phase,
      Math.round(snap.hp),
      Math.round(snap.ultCharge),
      snap.ultReady ? 1 : 0,
      snap.waveIndex,
      Math.floor(snap.waveRemainingSec),
      snap.score,
      snap.kills,
      snap.activeSource,
      snap.isHandTracked ? 1 : 0,
      snap.isTrackingGrace ? 1 : 0,
      snap.cameraReady ? 1 : 0,
      snap.cameraError ?? '',
      snap.inputMode,
      snap.activeGesture,
      snap.ultCharging ? 1 : 0,
      Math.round(snap.ultChargeHoldRatio * 20),
      snap.ultReadyToRelease ? 1 : 0,
      Math.round(snap.gestureConfidence * 10),
      snap.tutorial.active ? 1 : 0,
      snap.tutorial.step,
      Math.round(snap.tutorial.progress * 20),
      snap.combo,
      snap.maxCombo,
      snap.comboMultiplier,
      Math.round(snap.comboDecayRatio * 20),
      snap.grazeCount,
      snap.shield,
      Math.round(snap.fistCooldownRatio * 20),
      boss ? `${boss.active}|${Math.round(boss.hp)}|${boss.phase}|${boss.shieldCrystalsLeft}` : '',
      snap.upgradeModal.open ? 1 : 0,
      snap.upgradeModal.hoverIndex ?? '',
      Math.round((snap.upgradeModal.hoverProgress ?? 0) * 20),
      snap.upgradeModal.detectedFingerCount ?? '',
      Math.round(snap.upgradeModal.confirmProgress * 20),
      snap.ownedUpgrades.reduce((sum, u) => sum + (u.count ?? 1), 0),
    ].join('|');
  }

  private notifySubscribers(force = false): void {
    if (this.subscribers.size === 0) return;
    const now = performance.now();
    if (!force && now - this.lastNotifyMs < 90) return;
    const snap = this.getHudSnapshotV3();
    const key = this.hudDisplayKey(snap);
    if (!force && key === this.lastHudKey) return;
    this.lastHudKey = key;
    this.lastNotifyMs = now;
    for (const cb of this.subscribers) {
      try {
        cb(snap);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  // ---------- 尺寸与事件 ----------
  private resize = (): void => {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.floor(rect.width || window.innerWidth));
    const cssH = Math.max(1, Math.floor(rect.height || window.innerHeight));
    this.dpr = Math.min(window.devicePixelRatio || 1, canvasDprCap());
    this.canvas.width = Math.floor(cssW * this.dpr);
    this.canvas.height = Math.floor(cssH * this.dpr);
    resizeWorld(this.world, cssW, cssH);
  };

  private onVisibility = (): void => {
    if (document.hidden && this.world.phase === 'playing' && !this.world.upgradeModal.open) {
      this.world.phase = 'paused';
      this.notifySubscribers(true);
    }
  };

  private onKeyToggle = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
    const key = e.key.toLowerCase();

    // 肉鸽选卡界面：仅响应 1 / 2 / 3 选卡，禁止 ESC/P 叠加暂停层
    if (this.world.phase === 'playing' && this.world.upgradeModal.open) {
      if (key === '1' || key === '2' || key === '3') {
        const opt = this.world.upgradeModal.options[Number(key) - 1];
        if (opt) this.selectUpgrade(opt.id);
      }
      return;
    }

    // 教学中按 ESC 直接跳过教学
    if (key === 'escape' && this.world.phase === 'playing' && this.world.tutorial.active) {
      e.preventDefault();
      this.skipTutorial();
      return;
    }

    if ((key === 'p' || key === 'escape') && (this.world.phase === 'playing' || this.world.phase === 'paused')) {
      this.togglePause();
    } else if (key === 'm') {
      this.sound.toggleMute();
      this.notifySubscribers(true);
    }
  };

  // ---------- GameEngineBridge ----------
  mount(canvas: HTMLCanvasElement, video: HTMLVideoElement): void {
    this.canvas = canvas;
    this.video = video;
    this.ctx = canvas.getContext('2d');
    video.muted = true;
    video.playsInline = true;
    this.input.attach(canvas);
    this.resize();
    window.addEventListener('resize', this.resize);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('keydown', this.onKeyToggle);
    if (!this.running) {
      this.running = true;
      this.lastFrameMs = performance.now();
      this.rafId = requestAnimationFrame(this.loop);
      this.scheduleVision();
    }
  }

  unmount(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    cancelAnimationFrame(this.visionRafId);
    window.removeEventListener('resize', this.resize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('keydown', this.onKeyToggle);
    this.input.detach();
    this.canvas = null;
    this.ctx = null;
  }

  dispose(): void {
    this.startSeq += 1;
    this.unmount();
    this.camera?.stop();
    this.camera = null;
    this.cameraReady = false;
    this.visionReady = false;
    this.input.gestureEnabled = false;
    this.tracker.close();
    this.sound.dispose();
  }

  private onCameraEnded(): void {
    this.camera = null;
    this.cameraReady = false;
    this.input.gestureEnabled = false;
    this.cameraError = '摄像头连接已断开，已自动切换至键鼠模式';
    this.tracker.reset();
    this.filter.reset();
    this.gesture = { ...EMPTY_GESTURE };
    this.notifySubscribers(true);
  }

  private async ensureVision(): Promise<boolean> {
    if (!this.video) return false;
    if (this.cameraStarting) {
      await this.cameraStarting;
      return this.cameraReady && this.visionReady;
    }
    this.cameraStarting = (async () => {
      try {
        if (!this.camera) {
          const session = await startCamera(this.video as HTMLVideoElement, {
            onEnded: () => this.onCameraEnded(),
          });
          if (!this.running) {
            session.stop();
            return;
          }
          this.camera = session;
        }
        this.cameraReady = true;
        this.cameraError = null;
      } catch (err) {
        this.cameraReady = false;
        this.cameraError = err instanceof CameraError ? err.message : describeCameraError(err);
        return;
      }
      try {
        if (!this.tracker.ready) await this.tracker.init();
        if (!this.running) return;
        this.visionReady = true;
      } catch (err) {
        this.visionReady = false;
        // 模型初始化失败时释放已开启的摄像头流，避免摄像头指示灯常亮泄漏
        this.camera?.stop();
        this.camera = null;
        this.cameraReady = false;
        this.cameraError = `手势识别模型加载失败：${err instanceof Error ? err.message : String(err)}`;
      }
    })();
    try {
      await this.cameraStarting;
    } finally {
      this.cameraStarting = null;
    }
    return this.cameraReady && this.visionReady;
  }

  async startGesture(opts?: { replayTutorial?: boolean }): Promise<void> {
    const seq = ++this.startSeq;
    this.sound.unlock();
    const ok = await this.ensureVision();
    // 若加载期间玩家切换了键鼠开局、返回标题或卸载了引擎，直接放弃覆盖
    if (seq !== this.startSeq || !this.running) return;
    this.startMode = ok ? 'gesture' : 'mouse';
    this.preferredSource = ok ? 'gesture' : 'mouse';
    this.input.gestureEnabled = ok;
    if (!ok && !this.cameraError) this.cameraError = '摄像头不可用';
    this.beginRun(opts);
  }

  startMouse(opts?: { replayTutorial?: boolean }): void {
    this.startSeq += 1;
    this.sound.unlock();
    this.startMode = 'mouse';
    this.preferredSource = 'mouse';
    this.input.gestureEnabled = this.cameraReady && this.visionReady;
    this.beginRun(opts);
  }

  private beginRun(opts?: { replayTutorial?: boolean }): void {
    this.filter.reset();
    this.gesture = { ...EMPTY_GESTURE };
    resetRun(this.world, this.cfg, { ...opts, inputMode: this.startMode === 'gesture' ? 'gesture' : 'mouse_keyboard' });
    this.input.syncPointerTo(this.world.player.x / this.world.width, this.world.player.y / this.world.height);
    this.lastFrameMs = performance.now();
    this.notifySubscribers(true);
  }

  togglePause(): void {
    if (this.world.phase === 'playing') {
      if (this.world.upgradeModal.open) return;
      this.world.phase = 'paused';
    } else if (this.world.phase === 'paused') {
      this.world.phase = 'playing';
      this.lastFrameMs = performance.now();
    }
    this.notifySubscribers(true);
  }

  restart(): void {
    this.startSeq += 1;
    this.sound.unlock();
    this.preferredSource = this.startMode;
    this.beginRun({ replayTutorial: false });
  }

  returnToTitle(): void {
    this.startSeq += 1;
    this.filter.reset();
    this.gesture = { ...EMPTY_GESTURE };
    resetRun(this.world, this.cfg, { replayTutorial: false });
    this.world.phase = 'title';
    this.world.events = [];
    this.notifySubscribers(true);
  }

  triggerUltimate(): void {
    this.sound.unlock();
    const canUlt = !this.world.tutorial.active || this.world.tutorial.step === 'clear';
    if (!canUlt) return;
    if (castUltimate(this.world, this.cfg, false)) {
      this.flushEvents();
      this.notifySubscribers(true);
    }
  }

  skipTutorial(): void {
    if (!this.world.tutorial.active) return;
    completeTutorial(this.world, this.cfg, true);
    this.notifySubscribers(true);
  }

  replayTutorial(): void {
    this.sound.unlock();
    this.preferredSource = this.startMode;
    this.beginRun({ replayTutorial: true });
  }

  selectUpgrade(upgradeId: string): void {
    if (applyUpgradeSelection(this.world, upgradeId)) {
      this.flushEvents();
      this.notifySubscribers(true);
    }
  }

  setMuted(muted: boolean): void {
    this.sound.setMuted(muted);
    this.notifySubscribers(true);
  }

  getMuted(): boolean {
    return this.sound.getMuted();
  }

  subscribe(listener: (hud: HudSnapshot | HudSnapshotV2 | HudSnapshotV3) => void): () => void {
    this.subscribers.add(listener);
    listener(this.getHudSnapshotV3());
    return () => {
      this.subscribers.delete(listener);
    };
  }

  setModeOverride(mode: InputModeOverride): void {
    this.input.modeOverride = mode;
    if (mode === 'gesture' && !(this.cameraReady && this.visionReady)) {
      void this.ensureVision().then((ok) => {
        this.input.gestureEnabled = ok;
      });
    }
  }

  forceUltimate(): void {
    castUltimate(this.world, this.cfg, true);
    this.flushEvents();
    this.notifySubscribers(true);
  }

  patchConfig(patch: GameConfigPatch): void {
    applyPatch(this.cfg, patch);
    this.filter.setConfig(this.cfg);
  }

  getHudSnapshot(): HudSnapshot {
    return this.getHudSnapshotV3();
  }

  getHudSnapshotV2(): HudSnapshotV2 {
    return this.getHudSnapshotV3();
  }

  getHudSnapshotV3(): HudSnapshotV3 {
    const w = this.world;
    const activeSource = this.lastInput?.source ?? this.preferredSource;
    const isGesture = activeSource === 'gesture';
    let gestureConfidence = 1;
    if (isGesture) {
      if (this.gesture.isHandTracked) {
        gestureConfidence = this.gesture.confidence || 1;
      } else if (this.gesture.isTrackingGrace) {
        gestureConfidence = Math.max(
          0,
          1 - this.gesture.lostFrameElapsedMs / Math.max(1, this.cfg.gesture.trackingGraceMs),
        );
      } else {
        gestureConfidence = 0;
      }
    }

    const ultRatio = Math.max(0, Math.min(1, w.ultCharge / Math.max(1, this.cfg.player.ultMaxCharge)));

    return {
      // v1 字段
      phase: w.phase,
      hp: Math.max(0, w.hp),
      maxHp: this.cfg.player.maxHp,
      ultCharge: w.ultCharge,
      ultMaxCharge: this.cfg.player.ultMaxCharge,
      ultReady: w.ultCharge >= this.cfg.player.ultMaxCharge,
      waveIndex: displayWaveIndex(w),
      totalWaves: WAVE_CONFIGS.length,
      waveRemainingSec: waveRemainingSec(w),
      score: Math.floor(w.score),
      kills: w.kills,
      activeSource,
      isTrackingGrace: this.lastInput?.isTrackingGrace ?? false,
      cameraReady: this.cameraReady && this.visionReady,
      cameraError: this.cameraError,
      // v2 / v3 字段
      inputMode: isGesture ? 'gesture' : 'mouse_keyboard',
      activeGesture: mapActiveGesture(this.gesture, this.lastInput),
      isHandTracked: this.gesture.isHandTracked,
      ultCharging: isGesture ? this.gesture.ultCharging : false,
      ultChargeHoldRatio: isGesture ? this.gesture.ultChargeHoldRatio : 0,
      ultReadyToRelease: isGesture ? this.gesture.ultReadyToRelease : false,
      gestureConfidence,
      tutorial: {
        active: w.tutorial.active,
        step: w.tutorial.step,
        progress: w.tutorial.progress,
      },
      combo: w.combo,
      maxCombo: w.maxCombo,
      comboMultiplier: getComboMultiplier(w.combo),
      comboDecayRatio:
        w.combo > 0 ? Math.max(0, Math.min(1, w.comboTimerMs / Math.max(1, this.cfg.comboDecayMs))) : 0,
      grazeCount: w.grazeCount,
      shield: w.shield,
      maxShield: w.maxShield,
      fistCooldownRatio: 1 - ultRatio,
      boss: getBossSnapshot(w),
      upgradeModal: {
        open: w.upgradeModal.open,
        options: w.upgradeModal.options,
        hoverIndex: w.upgradeModal.hoverIndex,
        hoverProgress: w.upgradeModal.hoverProgress,
        detectedFingerCount: w.upgradeModal.detectedFingerCount,
        confirmProgress: w.upgradeModal.confirmProgress,
      },
      ownedUpgrades: w.ownedUpgrades.map((u) => ({
        ...u,
        count: w.ownedUpgradeCounts[u.id] ?? 1,
      })),
    };
  }

  getHandPreview(): {
    detected: boolean;
    trackingGrace: boolean;
    landmarks: Array<{ x: number; y: number; z: number }> | null;
  } {
    return {
      detected: this.gesture.isHandTracked,
      trackingGrace: this.gesture.isTrackingGrace,
      landmarks: this.tracker.latest(performance.now()).landmarks,
    };
  }

  getDebugSnapshot(): DebugSnapshot {
    const w = this.world;
    const input = this.lastInput;
    return {
      fps: this.fps,
      dtMs: this.lastDtMs,
      modeOverride: this.input.modeOverride,
      activeSource: input?.source ?? this.preferredSource,
      isHandTracked: this.gesture.isHandTracked,
      isTrackingGrace: this.gesture.isTrackingGrace,
      holdPosition: input?.holdPosition ?? false,
      gesturePose: this.gesture.gesturePose,
      pinchRatio: this.gesture.pinchRatio,
      fistCurlRatio: this.gesture.fistCurlRatio,
      fistHoldMs: this.gesture.fistHoldMs,
      basicCooldownRemainingMs: w.basicCooldownMs,
      lostFrameElapsedMs: this.gesture.lostFrameElapsedMs,
      aimNormX: input?.aimNormX ?? 0.5,
      aimNormY: input?.aimNormY ?? 0.5,
      enemyCount: w.enemies.length,
      enemyBulletCount: w.enemyBullets.length,
      playerBulletCount: w.playerBullets.length,
    };
  }

  // ---------- 主循环 ----------
  private flushEvents(): void {
    const events: WorldEvent[] = this.world.events;
    if (events.length === 0) return;
    this.world.events = [];
    for (const ev of events) {
      switch (ev.type) {
        case 'shoot':
          this.sound.shoot(ev.overdrive);
          break;
        case 'hit':
          this.sound.hit();
          break;
        case 'kill':
          this.sound.kill(ev.combo);
          break;
        case 'graze':
          this.sound.graze(ev.combo);
          break;
        case 'pickup':
          this.sound.pickup(ev.kind);
          break;
        case 'shieldBreak':
          this.sound.shieldBreak();
          break;
        case 'tutorialStep':
          this.sound.tutorialStep();
          break;
        case 'upgrade':
          this.sound.upgrade();
          break;
        case 'bossPhase':
          this.sound.bossPhase();
          break;
        case 'dashWarn':
          this.sound.dashWarn();
          break;
        case 'hurt':
          this.sound.hurt();
          break;
        case 'ult':
          this.sound.ult();
          break;
        case 'wave':
          this.sound.wave();
          break;
        case 'gameover':
          this.sound.gameover();
          break;
        default:
          break;
      }
    }
  }

  private loop = (now: number): void => {
    if (!this.running) return;
    const rawDt = Math.max(0, (now - this.lastFrameMs) / 1000);
    this.lastFrameMs = now;
    const dt = Math.min(rawDt, this.cfg.maxDeltaSec);
    this.lastDtMs = rawDt * 1000;

    this.fpsFrames += 1;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.5) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    const ultEnergyFull = this.world.ultCharge >= this.cfg.player.ultMaxCharge;
    const upgradeModalOpen = this.world.phase === 'playing' && this.world.upgradeModal.open;

    // 游戏循环只读取最近一次手势结果，传入 frameSeq 与真实推理时间戳避免高刷屏重复投票
    if (this.video && this.tracker.ready && this.cameraReady) {
      const res = this.tracker.latest(now);
      this.gesture = this.filter.update(
        res.detected ? res.landmarks : null,
        now,
        res.detected ? res.worldLandmarks : null,
        {
          ultEnergyFull,
          upgradeModalOpen,
          confidence: res.confidence,
          frameSeq: res.frameSeq,
          inferenceTimestampMs: res.timestampMs,
        },
      );
    } else if (this.input.gestureEnabled) {
      this.gesture = this.filter.update(null, now, null, { ultEnergyFull, upgradeModalOpen, confidence: 0 });
    }

    const input = this.input.getFrame(this.gesture, now, dt);
    this.lastInput = input;

    const worldExtras = {
      moveSpeedWeight: input.source === 'gesture' ? this.gesture.moveSpeedWeight : 1,
      ultCharging: input.source === 'gesture' ? this.gesture.ultCharging : false,
      detectedFingerCount: this.gesture.detectedFingerCount,
      upgradeConfirmProgress: this.gesture.upgradeConfirmProgress,
      upgradeConfirmedIndex: this.gesture.upgradeConfirmedIndex,
    };

    if (this.world.phase === 'playing') {
      updateWorld(this.world, this.cfg, input, dt, worldExtras);
      if (!this.world.upgradeModal.open) {
        resolveCombat(this.world, this.cfg, input);
      }
    } else {
      updateWorld(this.world, this.cfg, input, dt, worldExtras);
    }
    this.flushEvents();
    this.notifySubscribers(false);

    if (this.ctx && this.canvas) {
      renderWorld(
        this.ctx,
        this.world,
        this.cfg,
        {
          input,
          fistHoldMs: this.gesture.fistHoldMs,
          fistHoldTargetMs: this.cfg.gesture.fistHoldDurationMs,
          ultReady: this.world.ultCharge >= this.cfg.player.ultMaxCharge,
          activeGesture: this.gesture.activeGesture,
          ultCharging: input.source === 'gesture' ? this.gesture.ultCharging : false,
          ultChargeHoldRatio: input.source === 'gesture' ? this.gesture.ultChargeHoldRatio : 0,
          ultReadyToRelease: input.source === 'gesture' ? this.gesture.ultReadyToRelease : false,
        },
        this.dpr,
      );
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  /** 识别循环与渲染解耦：detectForVideo 仅在画面时间前进时执行。 */
  private scheduleVision = (): void => {
    if (!this.running) return;
    this.visionRafId = requestAnimationFrame((now) => this.runVision(now));
  };

  private runVision = (now: number): void => {
    if (!this.running) return;
    const shouldDetect =
      !document.hidden &&
      this.world.phase !== 'paused' &&
      this.world.phase !== 'gameover' &&
      this.world.phase !== 'title';
    if (shouldDetect && this.video && this.tracker.ready && this.cameraReady) {
      this.tracker.detect(this.video, now);
    }
    this.scheduleVision();
  };
}

/** 创建核心引擎桥接实例，供 App 注入或默认使用。 */
export function createGameEngineBridge(options: GameEngineBridgeOptions = {}): GameEngineBridge {
  return new GestureMageEngine(options);
}
