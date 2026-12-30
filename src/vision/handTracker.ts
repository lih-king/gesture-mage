/**
 * MediaPipe HandLandmarker（v3 VIDEO 模式）：
 * - 优先 GPU，失败自动降级 CPU；模型与 wasm 优先从本地 public/mediapipe/ 加载，缺失时回退 CDN
 * - 开启 numHands: 2 并优先锁定用户右手（单手时自动兜底），避免另一只手入镜抢焦点
 * - 同时输出 2D 归一化 landmarks（用于屏幕走位）与 3D 米制 worldLandmarks（用于抗旋转手指夹角判定）
 */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

export interface Landmark2D {
  x: number;
  y: number;
  z: number;
}

export type HandednessLabel = 'Right' | 'Left' | 'Unknown';

export interface HandTrackResult {
  /** 本帧是否执行了一次新的推理。 */
  fresh: boolean;
  /** 最新一次推理是否检测到手。 */
  detected: boolean;
  /** 最新一次推理的 21 个 2D 归一化关键点；未检测到时为 null。 */
  landmarks: Landmark2D[] | null;
  /** 最新一次推理的 21 个 3D 米制世界坐标关键点；不可用或未检测到时为 null。 */
  worldLandmarks: Landmark2D[] | null;
  /** 选中手部的识别置信度（0 ~ 1）。 */
  confidence: number;
  /** 选中手部的左右手标签。 */
  handedness: HandednessLabel;
  timestampMs: number;
}

export type Delegate = 'GPU' | 'CPU';

const DETECT_INTERVAL_MS = 33;

const assetUrl = (path: string): string => {
  const base = import.meta.env.BASE_URL ?? '/';
  return `${base.endsWith('/') ? base : `${base}/`}${path}`;
};

const CDN_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const CDN_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

function parseHandedness(raw?: string): HandednessLabel {
  if (!raw) return 'Unknown';
  const low = raw.toLowerCase();
  if (low === 'right') return 'Right';
  if (low === 'left') return 'Left';
  return 'Unknown';
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private initPromise: Promise<Delegate> | null = null;
  private lastDetectMs = -Infinity;
  private lastVideoTime = -1;
  private lastLandmarks: Landmark2D[] | null = null;
  private lastWorldLandmarks: Landmark2D[] | null = null;
  private lastConfidence = 0;
  private lastHandedness: HandednessLabel = 'Unknown';
  private lastDetected = false;
  private lastAnchorX: number | null = null;
  private lastAnchorY: number | null = null;
  private delegateInUse: Delegate | null = null;

  get ready(): boolean {
    return this.landmarker !== null;
  }

  get delegate(): Delegate | null {
    return this.delegateInUse;
  }

  /** 加载模型（幂等）。返回实际使用的 delegate。 */
  init(): Promise<Delegate> {
    if (!this.initPromise) {
      this.initPromise = this.create().catch((err: unknown) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async create(): Promise<Delegate> {
    let fileset;
    try {
      fileset = await FilesetResolver.forVisionTasks(assetUrl('mediapipe/wasm'));
    } catch {
      fileset = await FilesetResolver.forVisionTasks(CDN_WASM);
    }

    const build = async (modelAssetPath: string, delegate: Delegate): Promise<HandLandmarker> =>
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.2,
        minHandPresenceConfidence: 0.2,
        minTrackingConfidence: 0.18,
      });

    const localModel = assetUrl('mediapipe/models/hand_landmarker.task');
    const attempts: Array<[string, Delegate]> = [
      [localModel, 'GPU'],
      [localModel, 'CPU'],
      [CDN_MODEL, 'GPU'],
      [CDN_MODEL, 'CPU'],
    ];
    let lastError: unknown = null;
    for (const [model, delegate] of attempts) {
      try {
        this.landmarker = await build(model, delegate);
        this.delegateInUse = delegate;
        return delegate;
      } catch (err) {
        lastError = err;
        console.warn(`[handTracker] ${delegate} 初始化失败 (${model})`, err);
      }
    }
    throw lastError instanceof Error ? lastError : new Error('手势识别模型加载失败');
  }

  /**
   * 双手同时入镜时优先锁定用户物理右手：
   * 镜像显示下，用户的物理右手位于原始未镜像画面的偏左侧（LM[9].x 更小），
   * 单手入镜时直接兜底使用该手。
   */
  private pickPrimaryHandIndex(landmarksList: Landmark2D[][]): number {
    if (landmarksList.length <= 1) return 0;
    // 若上一帧已有锁定锚点，优先按欧氏距离锁定同一只手（防另一只手入镜抢焦点）
    if (this.lastAnchorX !== null && this.lastAnchorY !== null) {
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < landmarksList.length; i += 1) {
        const lm = landmarksList[i];
        if (!lm || lm.length < 21) continue;
        const ax = (lm[0].x + lm[9].x) * 0.5;
        const ay = (lm[0].y + lm[9].y) * 0.5;
        const d = Math.hypot(ax - this.lastAnchorX, ay - this.lastAnchorY);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      // 快速挥手时允许更大位移，避免把真实跳变当成换手噪声丢掉
      if (bestDist < 0.45) return bestIdx;
    }
    // 初始锁定：物理右手在未镜像画面偏左侧（palmX 更小）
    let bestIdx = 0;
    let bestRawX = Number.POSITIVE_INFINITY;
    for (let i = 0; i < landmarksList.length; i += 1) {
      const lm = landmarksList[i];
      if (!lm || lm.length < 21) continue;
      const palmX = (lm[0].x + lm[9].x) * 0.5;
      if (palmX < bestRawX) {
        bestRawX = palmX;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  /** 读取最近一次推理结果，不触发新的 detectForVideo。 */
  latest(nowMs: number): HandTrackResult {
    return {
      fresh: false,
      detected: this.lastDetected,
      landmarks: this.lastLandmarks,
      worldLandmarks: this.lastWorldLandmarks,
      confidence: this.lastConfidence,
      handedness: this.lastHandedness,
      timestampMs: nowMs,
    };
  }

  /** 对 video 当前帧做推理（仅在画面时间前进且不超过约 30Hz 时执行）。 */
  detect(video: HTMLVideoElement, nowMs: number): HandTrackResult {
    const reusable: HandTrackResult = {
      fresh: false,
      detected: this.lastDetected,
      landmarks: this.lastLandmarks,
      worldLandmarks: this.lastWorldLandmarks,
      confidence: this.lastConfidence,
      handedness: this.lastHandedness,
      timestampMs: nowMs,
    };
    if (!this.landmarker || video.readyState < 2) return reusable;
    if (nowMs - this.lastDetectMs < DETECT_INTERVAL_MS) return reusable;
    if (video.currentTime === this.lastVideoTime) return reusable;

    this.lastDetectMs = nowMs;
    this.lastVideoTime = video.currentTime;
    try {
      const result = this.landmarker.detectForVideo(video, nowMs);
      const list = result.landmarks ?? [];
      if (list.length === 0) {
        this.lastDetected = false;
        this.lastLandmarks = null;
        this.lastWorldLandmarks = null;
        this.lastConfidence = 0;
        this.lastHandedness = 'Unknown';
        // 短暂丢手时保留锚点，方便 280ms 内重新锁定同一只手
      } else {
        const idx = this.pickPrimaryHandIndex(list);
        const hand = list[idx];
        const worldHand = result.worldLandmarks?.[idx];
        const handedCategory = result.handednesses?.[idx]?.[0];
        this.lastDetected = !!hand && hand.length >= 21;
        this.lastLandmarks = this.lastDetected ? hand.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null;
        this.lastWorldLandmarks =
          this.lastDetected && worldHand && worldHand.length >= 21
            ? worldHand.map((p) => ({ x: p.x, y: p.y, z: p.z }))
            : null;
        this.lastConfidence = this.lastDetected ? Math.max(0, Math.min(1, handedCategory?.score ?? 0.9)) : 0;
        this.lastHandedness = this.lastDetected ? parseHandedness(handedCategory?.categoryName) : 'Unknown';
        if (this.lastDetected && this.lastLandmarks) {
          this.lastAnchorX = (this.lastLandmarks[0].x + this.lastLandmarks[9].x) * 0.5;
          this.lastAnchorY = (this.lastLandmarks[0].y + this.lastLandmarks[9].y) * 0.5;
        }
      }
    } catch (err) {
      console.warn('[handTracker] detectForVideo 失败', err);
      return reusable;
    }
    return {
      fresh: true,
      detected: this.lastDetected,
      landmarks: this.lastLandmarks,
      worldLandmarks: this.lastWorldLandmarks,
      confidence: this.lastConfidence,
      handedness: this.lastHandedness,
      timestampMs: nowMs,
    };
  }

  reset(): void {
    this.lastDetectMs = -Infinity;
    this.lastVideoTime = -1;
    this.lastLandmarks = null;
    this.lastWorldLandmarks = null;
    this.lastConfidence = 0;
    this.lastHandedness = 'Unknown';
    this.lastDetected = false;
    this.lastAnchorX = null;
    this.lastAnchorY = null;
  }

  close(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.initPromise = null;
    this.delegateInUse = null;
    this.reset();
  }
}
