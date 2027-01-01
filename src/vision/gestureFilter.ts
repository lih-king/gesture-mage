/**
 * 手势滤波与状态机（v3）：
 * - 坐标：掌心加权锚点 0.75*LM[9]+0.25*LM[0] 经低延迟 One-Euro 滤波，映射舒适区 x∈[0.16,0.84] y∈[0.14,0.70] 到全屏
 * - 丢手 280ms 内不冻结走位：前 140ms 按 exp(-8t) 惯性滑行，随后减速停稳，避免 1 帧闪断就停步
 * - 手指伸直：优先用 3D worldLandmarks 关节夹角 + 掌长归一化（带双阈值迟滞），2D 自动兜底
 * - 时序防抖：4 帧滑动窗口多数投票，消除临界过渡帧闪烁
 * - 战斗状态机：IDLE ⇄ AIM_FIRE（右手枪形/单食指自动连发）→ ULT_CHARGING（满能握拳 100ms 蓄力，移速降为 0.25）→ ULT_RELEASE（≥250ms 张掌瞬放 / 2.5s 自动过载释放）
 * - 防卡死：蓄力中切回枪形 200ms 取消且保留能量；丢手 >300ms 安全取消且保留能量
 * - 全暂停选卡：忽略大拇指，识别 1=[1,0,0,0]、2=[1,1,0,0]、3=[1,1,1,0]或[0,1,1,1]（兼容中式比3），保持 800ms 确认（容忍 120ms 抖动）
 */
import type { ActiveGestureV3, GameConfig, GesturePose } from '../types/game';
import type { Landmark2D } from './handTracker';

export interface GestureFilterOptions {
  ultEnergyFull?: boolean;
  upgradeModalOpen?: boolean;
  confidence?: number;
  /** 单调递增推理帧序号；未变化时跳过重复关键点滤波与投票，仅推进时间状态机。 */
  frameSeq?: number;
  /** 本次推理的真实时间戳（ms），供 One-Euro 滤波与速度估计使用。 */
  inferenceTimestampMs?: number;
}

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
  // ---------- v3 新增字段 ----------
  activeGesture: ActiveGestureV3;
  ultCharging: boolean;
  ultChargeHoldRatio: number; // 0 ~ 1（0.1 = 250ms 可释放，1.0 = 2.5s 过载）
  ultReadyToRelease: boolean;
  moveSpeedWeight: number; // 正常 1.0，蓄力 0.25
  confidence: number;
  detectedFingerCount: 1 | 2 | 3 | null;
  upgradeConfirmProgress: number; // 0 ~ 1（0 ~ 800ms）
  upgradeConfirmedIndex: 0 | 1 | 2 | null;
}

type RawCombatClass = 'pistol' | 'fist' | 'open_palm' | 'other';
type CombatPhase = 'IDLE' | 'AIM_FIRE' | 'ULT_CHARGING';

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const PINKY_TIP = 20;
const FINGER_TIPS = [8, 12, 16, 20] as const;
const FINGER_JOINTS: ReadonlyArray<readonly [number, number, number]> = [
  [5, 6, 8],   // index: MCP, PIP, TIP
  [9, 10, 12], // middle
  [13, 14, 16], // ring
  [17, 18, 20], // pinky
];

export const COMFORT_X_MIN = 0.16;
export const COMFORT_X_MAX = 0.84;
export const COMFORT_Y_MIN = 0.14;
export const COMFORT_Y_MAX = 0.7;
const MOVE_HOLD_MS = 280;
const COAST_FULL_MS = 140;
const DEADZONE_NORM = 0.004;

const FIST_ENTER_HOLD_MS = 100;
const ULT_READY_HOLD_MS = 250;
const ULT_OVERLOAD_MS = 2500;
const ULT_CANCEL_PISTOL_MS = 200;
const ULT_LOST_CANCEL_MS = 300;
const PALM_RELEASE_FEEDBACK_MS = 240;

const UPGRADE_CONFIRM_MS = 800;
const UPGRADE_ARMING_DELAY_MS = 750;
const UPGRADE_JITTER_TOLERANCE_MS = 120;
const VOTE_WINDOW_SIZE = 5;
const VOTE_CONSENSUS_MIN = 4;

const dist2 = (a: Landmark2D, b: Landmark2D): number => Math.hypot(a.x - b.x, a.y - b.y);
const dist3 = (a: Landmark2D, b: Landmark2D): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** 标准 One-Euro Filter（一维自适应低通滤波器）：慢移强平滑、快移低延迟。 */
class OneEuroFilter1D {
  private xPrev: number | null = null;
  private dxPrev = 0;

  constructor(
    private readonly minCutoff = 2.6,
    private readonly beta = 0.16,
    private readonly dCutoff = 1.2,
  ) {}

  reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
  }

  private alpha(cutoff: number, dtSec: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / Math.max(dtSec, 1e-3));
  }

  filter(x: number, dtSec: number): number {
    if (this.xPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      return x;
    }
    const dt = Math.max(dtSec, 1 / 240);
    const dx = (x - this.xPrev) / dt;
    const aD = this.alpha(this.dCutoff, dt);
    const dxHat = aD * dx + (1 - aD) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const aX = this.alpha(cutoff, dt);
    const xHat = aX * x + (1 - aX) * this.xPrev;
    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }
}

function consensusVote<T>(window: T[], current: T): T {
  if (window.length === 0) return current;
  const counts = new Map<T, number>();
  let best = current;
  let bestCount = 0;
  for (const item of window) {
    const next = (counts.get(item) ?? 0) + 1;
    counts.set(item, next);
    if (next > bestCount) {
      bestCount = next;
      best = item;
    }
  }
  // 5 帧滑窗中 >= 4/5 才切换候选态，未达共识时保持上一帧稳定态
  const needed = window.length >= VOTE_WINDOW_SIZE ? VOTE_CONSENSUS_MIN : Math.ceil(window.length * 0.75);
  return bestCount >= needed ? best : current;
}

export class GestureFilter {
  private cfg: GameConfig;
  private aimX = 0.5;
  private aimY = 0.72;
  private readonly filterX = new OneEuroFilter1D(2.6, 0.16, 1.2);
  private readonly filterY = new OneEuroFilter1D(2.6, 0.16, 1.2);
  private aimVx = 0;
  private aimVy = 0;

  private pinchRatio: number | null = null;
  private fistCurlRatio: number | null = null;
  private fingerExtended: [boolean, boolean, boolean, boolean] = [false, false, false, false];
  private poseWindow: RawCombatClass[] = [];
  private lastVotedPose: RawCombatClass = 'other';
  private fingerCountWindow: Array<1 | 2 | 3 | null> = [];
  private lastVotedFingerCount: 1 | 2 | 3 | null = null;

  private combatPhase: CombatPhase = 'IDLE';
  private fistCandidateMs = 0;
  private ultChargeHoldMs = 0;
  private pistolCancelMs = 0;
  private palmReleaseFeedbackUntilMs = 0;
  private pendingUltRelease = false;
  private lastIsOpenPalmReleaseRaw = false;

  // 推理帧去重
  private lastFrameSeq = -1;
  private lastInferenceMs = 0;

  // 选卡读条状态
  private wasUpgradeModalOpen = false;
  private upgradeArmingMs = 0;
  private lockedFingerCount: 1 | 2 | 3 | null = null;
  private upgradeHoldMs = 0;
  private upgradeJitterMs = 0;
  private upgradeConsumedForCount = false;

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
    this.aimY = 0.72;
    this.filterX.reset();
    this.filterY.reset();
    this.aimVx = 0;
    this.aimVy = 0;
    this.pinchRatio = null;
    this.fistCurlRatio = null;
    this.fingerExtended = [false, false, false, false];
    this.poseWindow = [];
    this.lastVotedPose = 'other';
    this.fingerCountWindow = [];
    this.lastVotedFingerCount = null;
    this.combatPhase = 'IDLE';
    this.fistCandidateMs = 0;
    this.ultChargeHoldMs = 0;
    this.pistolCancelMs = 0;
    this.palmReleaseFeedbackUntilMs = 0;
    this.pendingUltRelease = false;
    this.lastIsOpenPalmReleaseRaw = false;
    this.lastFrameSeq = -1;
    this.lastInferenceMs = 0;
    this.wasUpgradeModalOpen = false;
    this.upgradeArmingMs = 0;
    this.resetUpgradeSelection();
    this.tracked = false;
    this.everSeen = false;
    this.lostStartMs = 0;
    this.reacquireUntilMs = 0;
    this.lastUpdateMs = 0;
  }

  private resetUpgradeSelection(): void {
    this.lockedFingerCount = null;
    this.upgradeHoldMs = 0;
    this.upgradeJitterMs = 0;
    this.upgradeConsumedForCount = false;
    this.fingerCountWindow = [];
    this.lastVotedFingerCount = null;
  }

  private landmarkOk(point: Landmark2D | undefined): point is Landmark2D {
    return !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
  }

  /** 掌心加权锚点；单点噪声时回退到仍可用的腕/掌关键点。 */
  private pickMoveAnchor(lm: Landmark2D[]): { x: number; y: number } {
    const wrist = lm[WRIST];
    const palm = lm[MIDDLE_MCP];
    const tip = lm[INDEX_TIP];
    const wristOk = this.landmarkOk(wrist);
    const palmOk = this.landmarkOk(palm);
    if (wristOk && palmOk) {
      return { x: palm.x * 0.75 + wrist.x * 0.25, y: palm.y * 0.75 + wrist.y * 0.25 };
    }
    if (palmOk) return { x: palm.x, y: palm.y };
    if (wristOk) return { x: wrist.x, y: wrist.y };
    if (this.landmarkOk(tip)) return { x: tip.x, y: tip.y };
    return { x: 1 - this.aimX, y: this.aimY };
  }

  /** 丢手前 140ms 按帧率无关 exp(-8*dt) 惯性滑行，随后在剩余窗口内减速停稳。 */
  private coastAim(lostElapsedMs: number, dtSec: number): void {
    let stepDecay = Math.exp(-8 * dtSec);
    if (lostElapsedMs > COAST_FULL_MS) {
      const t = clamp((lostElapsedMs - COAST_FULL_MS) / Math.max(1, MOVE_HOLD_MS - COAST_FULL_MS), 0, 1);
      stepDecay *= Math.exp(-12 * t * dtSec);
    }
    this.aimVx *= stepDecay;
    this.aimVy *= stepDecay;
    this.aimX = clamp(this.aimX + this.aimVx * dtSec, 0, 1);
    this.aimY = clamp(this.aimY + this.aimVy * dtSec, 0, 1);
  }

  private computePalmLen(lm: Landmark2D[], use3D: boolean): number {
    const d = use3D ? dist3(lm[WRIST], lm[MIDDLE_MCP]) : dist2(lm[WRIST], lm[MIDDLE_MCP]);
    return Math.max(d, 1e-4);
  }

  /**
   * 3D worldLandmarks 优先的旋转不变手指伸直判定（带进出双阈值迟滞）。
   * 3D 不可用时无缝回退到 2D 掌长距离比（tip 到手腕 > pip 到手腕 * 1.15）。
   */
  private updateFingerExtension(
    lm2D: Landmark2D[],
    worldLm: Landmark2D[] | null,
  ): [boolean, boolean, boolean, boolean] {
    const use3D = !!worldLm && worldLm.length >= 21;
    const pts = use3D ? (worldLm as Landmark2D[]) : lm2D;
    const dFn = use3D ? dist3 : dist2;

    for (let i = 0; i < 4; i += 1) {
      const [mcpIdx, pipIdx, tipIdx] = FINGER_JOINTS[i];
      const dTip = dFn(pts[tipIdx], pts[WRIST]);
      const dPip = Math.max(dFn(pts[pipIdx], pts[WRIST]), 1e-4);
      const ratio = dTip / dPip;
      const prev = this.fingerExtended[i];

      if (use3D) {
        // 计算 PIP 关节 3D 夹角：向量 (MCP - PIP) 与 (TIP - PIP)
        const v1x = pts[mcpIdx].x - pts[pipIdx].x;
        const v1y = pts[mcpIdx].y - pts[pipIdx].y;
        const v1z = pts[mcpIdx].z - pts[pipIdx].z;
        const v2x = pts[tipIdx].x - pts[pipIdx].x;
        const v2y = pts[tipIdx].y - pts[pipIdx].y;
        const v2z = pts[tipIdx].z - pts[pipIdx].z;
        const len1 = Math.hypot(v1x, v1y, v1z);
        const len2 = Math.hypot(v2x, v2y, v2z);
        const cos = len1 > 1e-5 && len2 > 1e-5 ? clamp((v1x * v2x + v1y * v2y + v1z * v2z) / (len1 * len2), -1, 1) : 0;
        const angleDeg = (Math.acos(cos) * 180) / Math.PI;

        if (!prev) {
          this.fingerExtended[i] = angleDeg > 128 && ratio > 1.08;
        } else {
          this.fingerExtended[i] = angleDeg > 112 && ratio > 1.02;
        }
      } else {
        if (!prev) {
          this.fingerExtended[i] = ratio > 1.1;
        } else {
          this.fingerExtended[i] = ratio > 1.03;
        }
      }
    }
    return this.fingerExtended;
  }

  private classifyFingerCount(ext: readonly [boolean, boolean, boolean, boolean]): 1 | 2 | 3 | null {
    const [idx, mid, ring, pinky] = ext;
    if (idx && !mid && !ring && !pinky) return 1;
    if (idx && mid && !ring && !pinky) return 2;
    // 同时兼容常规比 3 [1,1,1,0] 与中式比 3 / OK 手势 [0,1,1,1]
    if ((idx && mid && ring && !pinky) || (!idx && mid && ring && pinky)) return 3;
    return null;
  }

  /**
   * @param landmarks 最新 21 点 2D 关键点；未检测到手时传 null
   * @param nowMs 当前时间
   * @param worldLandmarks 可选 21 点 3D 世界坐标
   * @param options 战斗与选卡上下文
   */
  update(
    landmarks: Landmark2D[] | null,
    nowMs: number,
    worldLandmarks: Landmark2D[] | null = null,
    options: GestureFilterOptions = {},
  ): GestureState {
    const g = this.cfg.gesture;
    const dtMs = this.lastUpdateMs > 0 ? Math.max(0, Math.min(100, nowMs - this.lastUpdateMs)) : 16;
    const dtSec = dtMs / 1000;
    this.lastUpdateMs = nowMs;

    const ultEnergyFull = options.ultEnergyFull ?? false;
    const upgradeModalOpen = options.upgradeModalOpen ?? false;
    const rawConfidence = options.confidence ?? (landmarks ? 0.9 : 0);

    // 选卡界面刚打开时重置手指投票并启用 750ms 武装延迟，避免战斗枪形 [1,0,0,0] 误选 1 号卡
    if (upgradeModalOpen && !this.wasUpgradeModalOpen) {
      this.resetUpgradeSelection();
      this.upgradeArmingMs = UPGRADE_ARMING_DELAY_MS;
    } else if (!upgradeModalOpen && this.wasUpgradeModalOpen) {
      this.resetUpgradeSelection();
      this.upgradeArmingMs = 0;
      this.poseWindow = [];
      this.lastVotedPose = 'other';
      this.lastIsOpenPalmReleaseRaw = false;
    }
    this.wasUpgradeModalOpen = upgradeModalOpen;

    // ---------- 丢手保护：280ms 内继续滑行，不立刻冻结 ----------
    if (!landmarks || landmarks.length < 21) {
      if (options.frameSeq !== undefined) {
        this.lastFrameSeq = options.frameSeq;
      }
      if (this.tracked) {
        this.tracked = false;
        this.lostStartMs = nowMs;
      }
      const lostElapsed = this.everSeen ? nowMs - this.lostStartMs : Number.POSITIVE_INFINITY;
      const graceMs = Math.max(MOVE_HOLD_MS, g.trackingGraceMs);
      const grace = lostElapsed < graceMs;
      const bridging = this.everSeen && lostElapsed <= MOVE_HOLD_MS;

      if (bridging) {
        this.coastAim(lostElapsed, dtSec);
      } else {
        this.aimVx = 0;
        this.aimVy = 0;
      }

      // 丢手 > 300ms 安全取消蓄力，保留大招能量
      if (lostElapsed > ULT_LOST_CANCEL_MS) {
        this.combatPhase = 'IDLE';
        this.ultChargeHoldMs = 0;
        this.fistCandidateMs = 0;
        this.pistolCancelMs = 0;
        this.pendingUltRelease = false;
        this.poseWindow = [];
      }

      if (upgradeModalOpen) {
        if (this.upgradeArmingMs > 0) {
          this.upgradeArmingMs = Math.max(0, this.upgradeArmingMs - dtMs);
        } else {
          this.upgradeJitterMs += dtMs;
          if (this.upgradeJitterMs > UPGRADE_JITTER_TOLERANCE_MS) {
            this.upgradeHoldMs = Math.max(0, this.upgradeHoldMs - dtMs * 1.4);
            if (this.upgradeHoldMs <= 0) this.lockedFingerCount = null;
          }
        }
      }

      const charging = this.combatPhase === 'ULT_CHARGING';
      const aiming = bridging && this.combatPhase === 'AIM_FIRE';
      return {
        isHandTracked: false,
        isTrackingGrace: grace,
        holdPosition: !bridging,
        reacquireCeasefire: false,
        aimNormX: this.aimX,
        aimNormY: this.aimY,
        pinchRatio: this.pinchRatio,
        fistCurlRatio: this.fistCurlRatio,
        fistHoldMs: charging ? this.ultChargeHoldMs : 0,
        gesturePose: charging ? 'fist' : aiming ? 'pinch' : 'none',
        basicAttack: false,
        ultimate: false,
        lostFrameElapsedMs: Number.isFinite(lostElapsed) ? lostElapsed : 0,
        activeGesture: charging ? 'fist_charge' : aiming ? 'pistol' : 'none',
        ultCharging: charging,
        ultChargeHoldRatio: charging ? clamp(this.ultChargeHoldMs / ULT_OVERLOAD_MS, 0, 1) : 0,
        ultReadyToRelease: charging && this.ultChargeHoldMs >= ULT_READY_HOLD_MS,
        moveSpeedWeight: charging ? 0.25 : 1,
        confidence: grace ? Math.max(0, 1 - lostElapsed / Math.max(1, graceMs)) : 0,
        detectedFingerCount: this.upgradeArmingMs > 0 ? null : this.lockedFingerCount,
        upgradeConfirmProgress: this.upgradeArmingMs > 0 ? 0 : clamp(this.upgradeHoldMs / UPGRADE_CONFIRM_MS, 0, 1),
        upgradeConfirmedIndex: null,
      };
    }

    if (!this.tracked) {
      if (this.everSeen) this.reacquireUntilMs = nowMs + g.reacquireCeasefireMs;
      this.tracked = true;
    }
    this.everSeen = true;

    const isNewInference = options.frameSeq === undefined || options.frameSeq !== this.lastFrameSeq;

    // ---------- 1 & 2. 仅在新推理帧更新 One-Euro、速度、特征与手指伸直（避免 120/144Hz 重复投票与速度锯齿） ----------
    let ext = this.fingerExtended;
    let isFistRaw = false;
    let isPistolRaw = false;
    if (isNewInference) {
      this.lastFrameSeq = options.frameSeq ?? this.lastFrameSeq + 1;
      const inferTs = options.inferenceTimestampMs ?? nowMs;
      const inferDtSec =
        this.lastInferenceMs > 0
          ? clamp((inferTs - this.lastInferenceMs) / 1000, 1 / 120, 0.25)
          : Math.max(dtSec, 1 / 60);
      this.lastInferenceMs = inferTs;

      const anchor = this.pickMoveAnchor(landmarks);
      const mirroredX = 1 - anchor.x;
      const mappedX = clamp((mirroredX - COMFORT_X_MIN) / (COMFORT_X_MAX - COMFORT_X_MIN), 0, 1);
      const mappedY = clamp((anchor.y - COMFORT_Y_MIN) / (COMFORT_Y_MAX - COMFORT_Y_MIN), 0, 1);

      const prevAimX = this.aimX;
      const prevAimY = this.aimY;
      const filteredX = clamp(this.filterX.filter(mappedX, inferDtSec), 0, 1);
      const filteredY = clamp(this.filterY.filter(mappedY, inferDtSec), 0, 1);
      if (Math.hypot(filteredX - this.aimX, filteredY - this.aimY) >= DEADZONE_NORM) {
        this.aimX = filteredX;
        this.aimY = filteredY;
      }
      if (inferDtSec > 1e-4) {
        this.aimVx = (this.aimX - prevAimX) / inferDtSec;
        this.aimVy = (this.aimY - prevAimY) / inferDtSec;
      }

      const use3D = !!worldLandmarks && worldLandmarks.length >= 21;
      const featLm = use3D ? (worldLandmarks as Landmark2D[]) : landmarks;
      const dFn = use3D ? dist3 : dist2;
      const palmLen = this.computePalmLen(featLm, use3D);

      let tipDistSum = 0;
      for (const tip of FINGER_TIPS) {
        tipDistSum += dFn(featLm[tip], featLm[WRIST]);
      }
      const avgTipRatio = tipDistSum / FINGER_TIPS.length / palmLen;
      const spreadRatio = dFn(featLm[INDEX_TIP], featLm[PINKY_TIP]) / palmLen;
      const rawPinch = dFn(featLm[THUMB_TIP], featLm[INDEX_TIP]) / palmLen;

      const ma = g.metricEmaAlpha;
      this.pinchRatio = this.pinchRatio === null ? rawPinch : this.pinchRatio + ma * (rawPinch - this.pinchRatio);
      this.fistCurlRatio =
        this.fistCurlRatio === null ? avgTipRatio : this.fistCurlRatio + ma * (avgTipRatio - this.fistCurlRatio);

      ext = this.updateFingerExtension(landmarks, worldLandmarks);
      const allFourExtended = ext[0] && ext[1] && ext[2] && ext[3];
      isPistolRaw = ext[0] && !ext[1] && !ext[2] && !ext[3];
      isFistRaw =
        this.combatPhase === 'ULT_CHARGING'
          ? avgTipRatio < 1.38 && !allFourExtended
          : avgTipRatio < 1.12 && !(ext[0] && !ext[1] && !ext[2] && !ext[3]);
      const extendedCount = Number(ext[0]) + Number(ext[1]) + Number(ext[2]) + Number(ext[3]);
      // 放宽张掌释放判定：改用 avgTipRatio > 1.52 与 spreadRatio > 0.62，避免小指偏短阻塞释放
      this.lastIsOpenPalmReleaseRaw = extendedCount >= 3 && avgTipRatio > 1.52 && spreadRatio > 0.62;
    }

    // ---------- 3. 全暂停选卡模式（750ms 武装延迟 + 1 / 2 / 3 指计数） ----------
    if (upgradeModalOpen) {
      this.combatPhase = 'IDLE';
      this.ultChargeHoldMs = 0;
      this.fistCandidateMs = 0;
      this.pistolCancelMs = 0;
      this.pendingUltRelease = false;

      if (this.upgradeArmingMs > 0) {
        this.upgradeArmingMs = Math.max(0, this.upgradeArmingMs - dtMs);
        this.fingerCountWindow = [];
        this.lastVotedFingerCount = null;
        this.lockedFingerCount = null;
        this.upgradeHoldMs = 0;
        this.upgradeJitterMs = 0;
        this.upgradeConsumedForCount = false;
        return {
          isHandTracked: true,
          isTrackingGrace: false,
          holdPosition: true,
          reacquireCeasefire: false,
          aimNormX: this.aimX,
          aimNormY: this.aimY,
          pinchRatio: this.pinchRatio,
          fistCurlRatio: this.fistCurlRatio,
          fistHoldMs: 0,
          gesturePose: 'none',
          basicAttack: false,
          ultimate: false,
          lostFrameElapsedMs: 0,
          activeGesture: 'none',
          ultCharging: false,
          ultChargeHoldRatio: 0,
          ultReadyToRelease: false,
          moveSpeedWeight: 0,
          confidence: rawConfidence,
          detectedFingerCount: null,
          upgradeConfirmProgress: 0,
          upgradeConfirmedIndex: null,
        };
      }

      if (isNewInference) {
        const rawCount = this.classifyFingerCount(ext);
        this.fingerCountWindow.push(rawCount);
        if (this.fingerCountWindow.length > VOTE_WINDOW_SIZE) this.fingerCountWindow.shift();
        this.lastVotedFingerCount = consensusVote<1 | 2 | 3 | null>(
          this.fingerCountWindow,
          this.lastVotedFingerCount,
        );
      }
      const votedCount = this.lastVotedFingerCount;

      let confirmedIndex: 0 | 1 | 2 | null = null;
      if (votedCount !== null) {
        if (this.lockedFingerCount === votedCount) {
          this.upgradeJitterMs = 0;
          if (!this.upgradeConsumedForCount) {
            this.upgradeHoldMs = Math.min(UPGRADE_CONFIRM_MS, this.upgradeHoldMs + dtMs);
            if (this.upgradeHoldMs >= UPGRADE_CONFIRM_MS) {
              confirmedIndex = (votedCount - 1) as 0 | 1 | 2;
              this.upgradeConsumedForCount = true;
            }
          }
        } else {
          this.lockedFingerCount = votedCount;
          this.upgradeHoldMs = dtMs;
          this.upgradeJitterMs = 0;
          this.upgradeConsumedForCount = false;
        }
      } else if (this.lockedFingerCount !== null) {
        // 120ms 抖动容错内不立刻归零，超过后平滑衰减
        this.upgradeJitterMs += dtMs;
        if (this.upgradeJitterMs > UPGRADE_JITTER_TOLERANCE_MS) {
          this.upgradeHoldMs = Math.max(0, this.upgradeHoldMs - dtMs * 1.4);
          if (this.upgradeHoldMs <= 0) {
            this.lockedFingerCount = null;
            this.upgradeConsumedForCount = false;
          }
        }
      }

      return {
        isHandTracked: true,
        isTrackingGrace: false,
        holdPosition: true,
        reacquireCeasefire: false,
        aimNormX: this.aimX,
        aimNormY: this.aimY,
        pinchRatio: this.pinchRatio,
        fistCurlRatio: this.fistCurlRatio,
        fistHoldMs: 0,
        gesturePose: 'none',
        basicAttack: false,
        ultimate: false,
        lostFrameElapsedMs: 0,
        activeGesture: 'none',
        ultCharging: false,
        ultChargeHoldRatio: 0,
        ultReadyToRelease: false,
        moveSpeedWeight: 0,
        confidence: rawConfidence,
        detectedFingerCount: this.lockedFingerCount,
        upgradeConfirmProgress: clamp(this.upgradeHoldMs / UPGRADE_CONFIRM_MS, 0, 1),
        upgradeConfirmedIndex: confirmedIndex,
      };
    }

    // ---------- 4. 战斗滑窗投票（仅新推理帧进窗）+ 迟滞状态机（逐帧推进计时） ----------
    if (isNewInference) {
      const rawClass: RawCombatClass = this.lastIsOpenPalmReleaseRaw
        ? 'open_palm'
        : isFistRaw
          ? 'fist'
          : isPistolRaw
            ? 'pistol'
            : 'other';
      this.poseWindow.push(rawClass);
      if (this.poseWindow.length > VOTE_WINDOW_SIZE) this.poseWindow.shift();
      this.lastVotedPose = consensusVote<RawCombatClass>(this.poseWindow, this.lastVotedPose);
    }
    const votedClass = this.lastVotedPose;

    const ceasefire = nowMs < this.reacquireUntilMs;
    let ultimateTriggered = false;

    if (this.combatPhase === 'ULT_CHARGING') {
      this.ultChargeHoldMs += dtMs;
      const readyToRelease = this.ultChargeHoldMs >= ULT_READY_HOLD_MS;
      const wantsRelease =
        this.pendingUltRelease ||
        (readyToRelease && (votedClass === 'open_palm' || this.lastIsOpenPalmReleaseRaw)) ||
        this.ultChargeHoldMs >= ULT_OVERLOAD_MS;

      if (!ultEnergyFull) {
        // 能量已被外部消耗（例如调试面板强制放招）
        this.combatPhase = votedClass === 'pistol' ? 'AIM_FIRE' : 'IDLE';
        this.ultChargeHoldMs = 0;
        this.pistolCancelMs = 0;
        this.pendingUltRelease = false;
      } else if (wantsRelease) {
        if (ceasefire) {
          // 停火保护窗口内延后触发，绝不吞掉大招并白白清空蓄力
          this.pendingUltRelease = true;
        } else {
          ultimateTriggered = true;
          this.pendingUltRelease = false;
          this.palmReleaseFeedbackUntilMs = nowMs + PALM_RELEASE_FEEDBACK_MS;
          this.combatPhase = 'AIM_FIRE';
          this.ultChargeHoldMs = 0;
          this.pistolCancelMs = 0;
          this.fistCandidateMs = 0;
        }
      } else if (votedClass === 'pistol') {
        // 切回枪形保持 200ms -> 主动取消蓄力并保留能量
        this.pistolCancelMs += dtMs;
        if (this.pistolCancelMs >= ULT_CANCEL_PISTOL_MS) {
          this.combatPhase = 'AIM_FIRE';
          this.ultChargeHoldMs = 0;
          this.pistolCancelMs = 0;
          this.fistCandidateMs = 0;
          this.pendingUltRelease = false;
        }
      } else {
        this.pistolCancelMs = 0;
      }
    } else {
      this.pendingUltRelease = false;
      // IDLE 或 AIM_FIRE 状态
      if (ultEnergyFull && votedClass === 'fist') {
        this.fistCandidateMs += dtMs;
        if (this.fistCandidateMs >= FIST_ENTER_HOLD_MS) {
          this.combatPhase = 'ULT_CHARGING';
          this.ultChargeHoldMs = this.fistCandidateMs;
          this.pistolCancelMs = 0;
        }
      } else {
        this.fistCandidateMs = 0;
        // 非握拳即可持续连发，走位不再依赖严格枪形
        this.combatPhase = votedClass === 'fist' ? 'IDLE' : 'AIM_FIRE';
      }
    }

    const ultCharging = this.combatPhase === 'ULT_CHARGING';
    const ultChargeHoldRatio = ultCharging ? clamp(this.ultChargeHoldMs / ULT_OVERLOAD_MS, 0, 1) : 0;
    const ultReadyToRelease = ultCharging && this.ultChargeHoldMs >= ULT_READY_HOLD_MS;

    let activeGesture: ActiveGestureV3 = 'none';
    if (ultimateTriggered || nowMs < this.palmReleaseFeedbackUntilMs) {
      activeGesture = 'palm_release';
    } else if (ultCharging) {
      activeGesture = 'fist_charge';
    } else if (this.combatPhase === 'AIM_FIRE') {
      activeGesture = 'pistol';
    }

    const gesturePose: GesturePose = ultCharging
      ? 'fist'
      : this.combatPhase === 'AIM_FIRE'
        ? 'pinch'
        : 'open_palm';

    const basicAttack = this.combatPhase === 'AIM_FIRE' && !ultCharging && !ceasefire;

    return {
      isHandTracked: true,
      isTrackingGrace: false,
      holdPosition: false,
      reacquireCeasefire: ceasefire,
      aimNormX: this.aimX,
      aimNormY: this.aimY,
      pinchRatio: this.pinchRatio,
      fistCurlRatio: this.fistCurlRatio,
      fistHoldMs: ultCharging ? this.ultChargeHoldMs : 0,
      gesturePose,
      basicAttack,
      ultimate: ultimateTriggered,
      lostFrameElapsedMs: 0,
      activeGesture,
      ultCharging,
      ultChargeHoldRatio,
      ultReadyToRelease,
      moveSpeedWeight: ultCharging ? 0.25 : 1,
      confidence: rawConfidence,
      detectedFingerCount: null,
      upgradeConfirmProgress: 0,
      upgradeConfirmedIndex: null,
    };
  }
}
