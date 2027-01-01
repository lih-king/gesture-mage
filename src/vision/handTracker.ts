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
  /** 单调递增推理帧序号，仅在新推理结果到达时递增。 */
  frameSeq: number;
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
  /** 最近一次真实推理的时间戳（ms）。 */
  timestampMs: number;
}

export type Delegate = 'GPU' | 'CPU';

const DESKTOP_INTERVAL_MS = 33;
const MOBILE_INTERVAL_MS = 45;
const INFER_WIDTH = 256;
const INFER_HEIGHT = 192;

interface WorkerHand {
  landmarks: Landmark2D[];
  worldLandmarks: Landmark2D[] | null;
  handedness: string;
  score: number;
}

function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 768;
}

function workerSupported(): boolean {
  if (
    typeof Worker === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap !== 'function'
  ) {
    return false;
  }
  try {
    const canvas = new OffscreenCanvas(1, 1);
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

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
  private frameSeq = 0;
  private lastResultTimestampMs = 0;
  private lastAnchorX: number | null = null;
  private lastAnchorY: number | null = null;
  private delegateInUse: Delegate | null = null;
  private worker: Worker | null = null;
  private workerReady = false;
  private inferBusy = false;
  private lastInferMs = 0;
  private useWorker = false;
  private workerErrors = 0;
  private bitmapResizeSupported = true;
  private bitmapErrors = 0;
  private fallbackInProgress = false;

  get ready(): boolean {
    return this.landmarker !== null || this.workerReady;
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
    if (workerSupported()) {
      try {
        return await this.createWorker();
      } catch (err) {
        console.warn('[handTracker] worker 初始化失败，回退主线程识别', err);
        this.teardownWorker();
      }
    }
    return this.createMainThread();
  }

  private createWorker(): Promise<Delegate> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./handWorker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      const timer = window.setTimeout(() => {
        reject(new Error('worker init timeout'));
      }, 12000);
      worker.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: string; delegate?: Delegate; message?: string };
        if (data.type === 'ready' && data.delegate) {
          window.clearTimeout(timer);
          this.workerReady = true;
          this.useWorker = true;
          this.delegateInUse = data.delegate;
          worker.onmessage = (resultEvent: MessageEvent) => this.onWorkerMessage(resultEvent);
          worker.onerror = (errEvent: ErrorEvent) => {
            console.warn('[handTracker] worker 运行期崩溃，回退主线程识别', errEvent.message);
            this.fallbackToMainThread();
          };
          worker.onmessageerror = () => {
            console.warn('[handTracker] worker 消息反序列化异常，回退主线程识别');
            this.fallbackToMainThread();
          };
          resolve(data.delegate);
        } else if (data.type === 'error') {
          window.clearTimeout(timer);
          reject(new Error(data.message || 'worker init failed'));
        }
      };
      worker.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('worker failed to start'));
      };
      const abs = (path: string): string => new URL(path, window.location.href).href;
      worker.postMessage({
        type: 'init',
        wasmUrl: abs(assetUrl('mediapipe/wasm')),
        cdnWasmUrl: CDN_WASM,
        modelUrl: abs(assetUrl('mediapipe/models/hand_landmarker.task')),
        cdnModelUrl: CDN_MODEL,
      });
    });
  }

  private onWorkerMessage(event: MessageEvent): void {
    const data = event.data as {
      type?: string;
      timestampMs?: number;
      inferMs?: number;
      hands?: WorkerHand[];
      message?: string;
    };
    this.inferBusy = false;
    if (data.type === 'error') {
      this.workerErrors += 1;
      console.warn('[handTracker] worker 推理失败', data.message);
      if (this.workerErrors >= 3) {
        this.fallbackToMainThread();
      }
      return;
    }
    if (data.type !== 'result') return;
    this.workerErrors = 0;
    this.lastInferMs = data.inferMs ?? 0;
    this.applyHands(data.hands ?? [], data.timestampMs ?? performance.now());
  }

  private fallbackToMainThread(): void {
    this.teardownWorker();
    if (this.landmarker || this.fallbackInProgress) return;
    this.fallbackInProgress = true;
    void this.createMainThread()
      .catch((err: unknown) => {
        console.warn('[handTracker] 主线程回退失败', err);
      })
      .finally(() => {
        this.fallbackInProgress = false;
      });
  }

  private teardownWorker(): void {
    try {
      this.worker?.postMessage({ type: 'close' });
    } catch {
      // worker may already be gone
    }
    this.worker?.terminate();
    this.worker = null;
    this.workerReady = false;
    this.useWorker = false;
    this.inferBusy = false;
    this.workerErrors = 0;
    this.bitmapErrors = 0;
  }

  private async createMainThread(): Promise<Delegate> {
    const localWasm = assetUrl('mediapipe/wasm');
    const localModel = assetUrl('mediapipe/models/hand_landmarker.task');
    // FilesetResolver.forVisionTasks 本身不发起网络请求，必须将 local/CDN WASM + 模型成对放入 createFromOptions 的 try/catch 中回退。
    const attempts: Array<{ wasm: string; model: string; delegate: Delegate }> = [
      { wasm: localWasm, model: localModel, delegate: 'GPU' },
      { wasm: localWasm, model: localModel, delegate: 'CPU' },
      { wasm: CDN_WASM, model: CDN_MODEL, delegate: 'GPU' },
      { wasm: CDN_WASM, model: CDN_MODEL, delegate: 'CPU' },
    ];
    let lastError: unknown = null;
    for (const attempt of attempts) {
      try {
        const fileset = await FilesetResolver.forVisionTasks(attempt.wasm);
        this.landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: attempt.model, delegate: attempt.delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.2,
          minHandPresenceConfidence: 0.2,
          minTrackingConfidence: 0.18,
        });
        this.delegateInUse = attempt.delegate;
        return attempt.delegate;
      } catch (err) {
        lastError = err;
        this.landmarker = null;
        console.warn(`[handTracker] ${attempt.delegate} 初始化失败 (${attempt.wasm}, ${attempt.model})`, err);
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
      frameSeq: this.frameSeq,
      detected: this.lastDetected,
      landmarks: this.lastLandmarks,
      worldLandmarks: this.lastWorldLandmarks,
      confidence: this.lastConfidence,
      handedness: this.lastHandedness,
      timestampMs: this.lastResultTimestampMs || nowMs,
    };
  }

  private detectIntervalMs(): number {
    const base = isMobileViewport() ? MOBILE_INTERVAL_MS : DESKTOP_INTERVAL_MS;
    if (!this.useWorker && this.lastInferMs > 0) {
      return Math.max(base, Math.min(80, this.lastInferMs * 1.2));
    }
    return base;
  }

  private applyHands(hands: WorkerHand[], timestampMs: number): void {
    this.frameSeq += 1;
    this.lastResultTimestampMs = timestampMs;
    if (hands.length === 0) {
      this.lastDetected = false;
      this.lastLandmarks = null;
      this.lastWorldLandmarks = null;
      this.lastConfidence = 0;
      this.lastHandedness = 'Unknown';
      return;
    }
    const list = hands.map((hand) => hand.landmarks);
    const idx = this.pickPrimaryHandIndex(list);
    const chosen = hands[idx];
    const hand = chosen?.landmarks;
    this.lastDetected = !!hand && hand.length >= 21;
    this.lastLandmarks = this.lastDetected ? hand.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null;
    this.lastWorldLandmarks =
      this.lastDetected && chosen.worldLandmarks && chosen.worldLandmarks.length >= 21
        ? chosen.worldLandmarks.map((p) => ({ x: p.x, y: p.y, z: p.z }))
        : null;
    this.lastConfidence = this.lastDetected ? Math.max(0, Math.min(1, chosen.score ?? 0.9)) : 0;
    this.lastHandedness = this.lastDetected ? parseHandedness(chosen.handedness) : 'Unknown';
    if (this.lastDetected && this.lastLandmarks) {
      this.lastAnchorX = (this.lastLandmarks[0].x + this.lastLandmarks[9].x) * 0.5;
      this.lastAnchorY = (this.lastLandmarks[0].y + this.lastLandmarks[9].y) * 0.5;
    }
  }

  private captureVideoBitmap(video: HTMLVideoElement): Promise<ImageBitmap> {
    if (!this.bitmapResizeSupported) {
      return createImageBitmap(video);
    }
    return createImageBitmap(video, {
      resizeWidth: INFER_WIDTH,
      resizeHeight: INFER_HEIGHT,
      resizeQuality: 'low',
    }).catch(() => {
      // Safari 等浏览器不支持 createImageBitmap 的 resize 选项时自动降级为无缩放抓帧
      this.bitmapResizeSupported = false;
      return createImageBitmap(video);
    });
  }

  /** 对 video 当前帧做推理。Worker 忙碌时直接丢帧，绝不排队。 */
  detect(video: HTMLVideoElement, nowMs: number): HandTrackResult {
    const reusable = this.latest(nowMs);
    if (video.readyState < 2) return reusable;
    if (nowMs - this.lastDetectMs < this.detectIntervalMs()) return reusable;
    if (video.currentTime === this.lastVideoTime) return reusable;

    if (this.useWorker && this.worker) {
      if (this.inferBusy) return reusable;
      this.lastDetectMs = nowMs;
      this.lastVideoTime = video.currentTime;
      this.inferBusy = true;
      void this.captureVideoBitmap(video)
        .then((bitmap) => {
          this.bitmapErrors = 0;
          if (!this.worker || !this.useWorker) {
            bitmap.close();
            this.inferBusy = false;
            return;
          }
          this.worker.postMessage({ type: 'frame', bitmap, timestampMs: nowMs }, [bitmap]);
        })
        .catch(() => {
          this.inferBusy = false;
          this.bitmapErrors += 1;
          if (this.bitmapErrors >= 3) {
            console.warn('[handTracker] createImageBitmap 不可用，回退主线程识别');
            this.fallbackToMainThread();
          }
        });
      return reusable;
    }

    if (!this.landmarker) return reusable;
    this.lastDetectMs = nowMs;
    this.lastVideoTime = video.currentTime;
    const started = performance.now();
    try {
      const result = this.landmarker.detectForVideo(video, nowMs);
      const list = result.landmarks ?? [];
      const hands: WorkerHand[] = list.map((landmarks, idx) => {
        const world = result.worldLandmarks?.[idx];
        const category = result.handednesses?.[idx]?.[0];
        return {
          landmarks: landmarks.map((p) => ({ x: p.x, y: p.y, z: p.z })),
          worldLandmarks: world ? world.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null,
          handedness: category?.categoryName ?? '',
          score: category?.score ?? 0.9,
        };
      });
      this.applyHands(hands, nowMs);
    } catch (err) {
      console.warn('[handTracker] detectForVideo 失败', err);
      return reusable;
    }
    this.lastInferMs = performance.now() - started;
    return {
      fresh: true,
      frameSeq: this.frameSeq,
      detected: this.lastDetected,
      landmarks: this.lastLandmarks,
      worldLandmarks: this.lastWorldLandmarks,
      confidence: this.lastConfidence,
      handedness: this.lastHandedness,
      timestampMs: this.lastResultTimestampMs || nowMs,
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
    this.lastResultTimestampMs = 0;
    this.lastAnchorX = null;
    this.lastAnchorY = null;
  }

  close(): void {
    this.teardownWorker();
    this.landmarker?.close();
    this.landmarker = null;
    this.initPromise = null;
    this.delegateInUse = null;
    this.reset();
  }
}
