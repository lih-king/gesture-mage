/**
 * MediaPipe HandLandmarker（VIDEO 模式）：优先 GPU，失败自动降级 CPU。
 * 推理按 ~33ms 节流；两次推理之间复用上一次结果，不会被误判为丢帧。
 * 模型与 wasm 默认从本地 public/mediapipe/ 加载，本地缺失时回退到官方 CDN。
 */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

export interface Landmark2D {
  x: number;
  y: number;
  z: number;
}

export interface HandTrackResult {
  /** 本帧是否执行了一次新的推理。 */
  fresh: boolean;
  /** 最新一次推理是否检测到手。 */
  detected: boolean;
  /** 最新一次推理的 21 个关键点；未检测到时为 null。 */
  landmarks: Landmark2D[] | null;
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

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private initPromise: Promise<Delegate> | null = null;
  private lastDetectMs = -Infinity;
  private lastVideoTime = -1;
  private lastLandmarks: Landmark2D[] | null = null;
  private lastDetected = false;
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
        numHands: 1,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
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

  /** 对 video 当前帧做推理（节流）。返回最新结果。 */
  detect(video: HTMLVideoElement, nowMs: number): HandTrackResult {
    const reusable: HandTrackResult = {
      fresh: false,
      detected: this.lastDetected,
      landmarks: this.lastLandmarks,
      timestampMs: nowMs,
    };
    if (!this.landmarker || video.readyState < 2) return reusable;
    if (nowMs - this.lastDetectMs < DETECT_INTERVAL_MS) return reusable;
    if (video.currentTime === this.lastVideoTime) return reusable;

    this.lastDetectMs = nowMs;
    this.lastVideoTime = video.currentTime;
    try {
      const result = this.landmarker.detectForVideo(video, nowMs);
      const hand = result.landmarks?.[0];
      this.lastDetected = !!hand && hand.length >= 21;
      this.lastLandmarks = this.lastDetected ? hand.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null;
    } catch (err) {
      console.warn('[handTracker] detectForVideo 失败', err);
      return reusable;
    }
    return { fresh: true, detected: this.lastDetected, landmarks: this.lastLandmarks, timestampMs: nowMs };
  }

  reset(): void {
    this.lastDetectMs = -Infinity;
    this.lastVideoTime = -1;
    this.lastLandmarks = null;
    this.lastDetected = false;
  }

  close(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.initPromise = null;
    this.delegateInUse = null;
    this.reset();
  }
}
