/**
 * 手势滤波与状态机：
 * - palmSize（手腕 0 → 中指根 9）尺度归一化，消除远近误差
 * - 掌心锚点 EMA 平滑 + 水平镜像 + 安全边距
 * - 捏合双阈值迟滞（0.28 进入 / 0.40 退出）
 * - 握拳迟滞（curl < 0.52 进入 / > 0.65 退出）+ 150ms 蓄力，握拳优先于捏合
 * - 丢帧保护：260ms 内保位停火；320ms 内保持原位；重新捕获后 140ms 停火
 */
import type { GameConfig, GesturePose } from '../types/game';
import type { Landmark2D } from './handTracker';

export interface GestureState {
  isHandTracked: boolean;
  isTrackingGrace: boolean;
  holdPosition: boolean;
  /** 是否处于重新捕获后的停火窗口。 */
  reacquireCeasefire: boolean;
  aimNormX: number;
  aimNormY: number;
  pinchRatio: number | null;
  fistCurlRatio: number | null;
  fistHoldMs: number;
  gesturePose: GesturePose;
  basicAttack: boolean;
  ultimate: boolean;
  lostFrameElapsedMs: number;
}

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const FINGER_TIPS = [8, 12, 16, 20];
const PALM_POINTS = [0, 5, 9, 13, 17];

const dist = (a: Landmark2D, b: Landmark2D): number => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export class GestureFilter {
  private cfg: GameConfig;
  private aimX = 0.5;
  private aimY = 0.5;
  private pinchRatio: number | null = null;
  private fistCurlRatio: number | null = null;
  private pinchActive = false;
  private fistActive = false;
  private fistHoldMs = 0;
  private ultFiredForThisFist = false;
  private tracked = false;
  private everSeen = false;
  private lostStartMs = 0;
  private reacquireUntilMs = 0;
  private lastUpdateMs = 0;

  constructor(cfg: GameConfig) {
    this.cfg = cfg;
  }

  setConfig(cfg: GameConfig): void {
    this.cfg = cfg;
  }

  reset(): void {
    this.aimX = 0.5;
    this.aimY = 0.5;
    this.pinchRatio = null;
    this.fistCurlRatio = null;
    this.pinchActive = false;
    this.fistActive = false;
    this.fistHoldMs = 0;
    this.ultFiredForThisFist = false;
    this.tracked = false;
    this.everSeen = false;
    this.lostStartMs = 0;
    this.reacquireUntilMs = 0;
    this.lastUpdateMs = 0;
  }

  computePalmSize(lm: Landmark2D[]): number {
    return Math.max(dist(lm[WRIST], lm[MIDDLE_MCP]), 1e-3);
  }

  computePinchRatio(lm: Landmark2D[], palm: number): number {
    return dist(lm[THUMB_TIP], lm[INDEX_TIP]) / palm;
  }

  computePalmCenter(lm: Landmark2D[]): Landmark2D {
    let x = 0;
    let y = 0;
    let z = 0;
    for (const i of PALM_POINTS) {
      x += lm[i].x;
      y += lm[i].y;
      z += lm[i].z;
    }
    return { x: x / PALM_POINTS.length, y: y / PALM_POINTS.length, z: z / PALM_POINTS.length };
  }

  /** 四指指尖到掌心中心的平均距离 / palmSize，越小越接近握拳。 */
  computeFistCurl(lm: Landmark2D[], palm: number, palmCenter?: Landmark2D): number {
    const center = palmCenter ?? this.computePalmCenter(lm);
    let sum = 0;
    for (const i of FINGER_TIPS) sum += dist(lm[i], center);
    return sum / FINGER_TIPS.length / palm;
  }

  /**
   * @param landmarks 最新 21 点；未检测到手时传 null
   * @param nowMs 当前时间
   */
  update(landmarks: Landmark2D[] | null, nowMs: number): GestureState {
    const g = this.cfg.gesture;
    const dtMs = this.lastUpdateMs > 0 ? Math.max(0, Math.min(100, nowMs - this.lastUpdateMs)) : 16;
    this.lastUpdateMs = nowMs;

    if (!landmarks || landmarks.length < 21) {
      if (this.tracked) {
        this.tracked = false;
        this.lostStartMs = nowMs;
      }
      const lostElapsed = this.everSeen ? nowMs - this.lostStartMs : Number.POSITIVE_INFINITY;
      const grace = lostElapsed < g.trackingGraceMs;
      const hold = !this.everSeen || lostElapsed < g.holdPositionAfterLostMs;
      this.fistHoldMs = 0;
      this.ultFiredForThisFist = false;
      this.pinchActive = false;
      this.fistActive = false;
      return {
        isHandTracked: false,
        isTrackingGrace: grace,
        holdPosition: hold,
        reacquireCeasefire: false,
        aimNormX: this.aimX,
        aimNormY: this.aimY,
        pinchRatio: this.pinchRatio,
        fistCurlRatio: this.fistCurlRatio,
        fistHoldMs: 0,
        gesturePose: 'none',
        basicAttack: false,
        ultimate: false,
        lostFrameElapsedMs: Number.isFinite(lostElapsed) ? lostElapsed : 0,
      };
    }

    if (!this.tracked) {
      // 重新捕获：若之前丢失过，开启短暂停火窗口
      if (this.everSeen) this.reacquireUntilMs = nowMs + g.reacquireCeasefireMs;
      this.tracked = true;
    }
    const firstSeen = !this.everSeen;
    this.everSeen = true;

    const palm = this.computePalmSize(landmarks);
    const palmCenter = this.computePalmCenter(landmarks);
    const rawPinch = this.computePinchRatio(landmarks, palm);
    const rawFist = this.computeFistCurl(landmarks, palm, palmCenter);
    const ma = g.metricEmaAlpha;
    this.pinchRatio = this.pinchRatio === null ? rawPinch : this.pinchRatio + ma * (rawPinch - this.pinchRatio);
    this.fistCurlRatio =
      this.fistCurlRatio === null ? rawFist : this.fistCurlRatio + ma * (rawFist - this.fistCurlRatio);

    // 掌心锚点：手腕 + 四个掌指关节的平均
    const cx = palmCenter.x;
    const cy = palmCenter.y;
    const m = this.cfg.arenaMarginRatio;
    // 镜像：摄像头画面左右翻转，让用户向右移动手时角色也向右
    const nx = clamp(1 - cx, m, 1 - m);
    const ny = clamp(cy, m, 1 - m);
    if (firstSeen) {
      this.aimX = nx;
      this.aimY = ny;
    } else {
      const pa = g.positionEmaAlpha;
      this.aimX += pa * (nx - this.aimX);
      this.aimY += pa * (ny - this.aimY);
    }

    // 捏合迟滞
    if (!this.pinchActive && this.pinchRatio < g.pinchEnterThreshold) this.pinchActive = true;
    else if (this.pinchActive && this.pinchRatio > g.pinchExitThreshold) this.pinchActive = false;

    // 握拳迟滞（curl 越小越握拳）
    if (!this.fistActive && this.fistCurlRatio < g.fistEnterThreshold) this.fistActive = true;
    else if (this.fistActive && this.fistCurlRatio > g.fistExitThreshold) this.fistActive = false;

    if (this.fistActive) {
      this.fistHoldMs += dtMs;
    } else {
      this.fistHoldMs = 0;
      this.ultFiredForThisFist = false;
    }

    // 优先级：握拳 > 捏合
    let pose: GesturePose = 'open_palm';
    if (this.fistActive) pose = 'fist';
    else if (this.pinchActive) pose = 'pinch';

    const ceasefire = nowMs < this.reacquireUntilMs;
    const basicAttack = this.pinchActive && !this.fistActive && !ceasefire;
    let ultimate = false;
    if (this.fistActive && this.fistHoldMs >= g.fistHoldDurationMs && !ceasefire && !this.ultFiredForThisFist) {
      ultimate = true;
      this.ultFiredForThisFist = true;
    }

    return {
      isHandTracked: true,
      isTrackingGrace: false,
      holdPosition: false,
      reacquireCeasefire: ceasefire,
      aimNormX: this.aimX,
      aimNormY: this.aimY,
      pinchRatio: this.pinchRatio,
      fistCurlRatio: this.fistCurlRatio,
      fistHoldMs: this.fistHoldMs,
      gesturePose: pose,
      basicAttack,
      ultimate,
      lostFrameElapsedMs: 0,
    };
  }
}
